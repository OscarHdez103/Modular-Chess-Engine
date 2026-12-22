/**
 * Analysis service (spec §26 R26.3–R26.11, R6.35, R17.58–R17.64): a background analysis engine
 * that
 *  - evaluates each new position and records the evaluation per player ($player.evaluation,
 *    event engine.evaluation_updated) — readable by conditions, triggers and bot profiles;
 *  - classifies every committed action (best … blunder) from the evaluations before and after it
 *    (move-quality tracking; $player.lastMoveQuality, event engine.move_quality);
 *  - answers engine requests raised by gamemode rules (requestEvaluation, requestRankedMoves,
 *    requestBotMove), storing results in variables or playing the engine's move.
 * It never blocks: one search at a time, small limits, stale results discarded.
 * `analyseGame` replays a finished game to classify every action (game analysis, R26.7).
 */
import type { JsonValue } from "../core/json.js";
import type { GameSession } from "../session/session.js";
import type { JsonObject } from "../core/json.js";
import { explainMove, reviewConfigOf, type MoveExplanation, type ReviewConfig } from "./insight/index.js";
import { log } from "../core/log.js";
import { bookPlies, sanHistory } from "./openings.js";
import { classifyMove, expectedPoints } from "./quality.js";
import { EngineAbortedError, MATE, type EngineProvider, type SearchLimits, type SearchResult } from "./types.js";

export interface Suggestion {
  key: string;
  /** Centipawns from the view of the player to act. */
  score: number;
  from: string | null;
  to: string | null;
  san: string;
  /** Predicted continuation (SAN, starting with this move). */
  pv: string[];
  depth: number;
  mate?: number | null;
}

/** Engine lines for one position: progressive while the search runs, final afterwards. */
export interface PositionLines {
  lines: Suggestion[];
  depth: number;
  final: boolean;
  /** Player to act in that position (scores are from this player's view). */
  toMove: string;
  approximate: boolean;
  /**
   * The best line is clearly preferable: searched reliably deep and ahead of the second by a
   * margin in winning chances (definitive best-move arrow). Otherwise lines are only candidates.
   */
  confident: boolean;
  /** The game is over in this position (no search): e.g. "checkmate", "stalemate". */
  terminal?: string;
  /** The position could not be analysed (why); never shown as an evaluation. */
  unavailable?: string;
}

interface PositionEval {
  /** Score for the player to act, centipawns. */
  score: number;
  toMove: string;
  best: string | null;
  /** Score of the second-best action (same view), when known. */
  second?: number | null;
  legalCount?: number;
  /** Deep enough to trust extreme classifications. */
  reliable?: boolean;
  depth?: number;
  /** Ranked lines of this search (scores comparable with `score`). */
  lines?: Suggestion[];
  /** Game over in this position (by the rules): the score is the result, not a search. */
  terminal?: string;
  /** No evaluation could be made (why): never displayed as 0.00 nor used to classify moves. */
  unavailable?: string;
}

/** Search depth from which great/brilliant/blunder classifications are trusted. */
const reliableDepth = (provider: string, depth: number) => (provider.includes("generic") ? depth >= 3 : depth >= 10);

/**
 * Does the action give up material? The moved piece (worth ≥ 3) stands attacked afterwards and
 * either undefended or attacked by a cheaper piece, net of what it captured.
 */
export function isSacrifice(after: GameSession, rec: { player: string | null; data: unknown }): boolean {
  const d = rec.data as { piece?: string | null; to?: string | null; captures?: string[] };
  if (!rec.player || !d.piece || !d.to) return false;
  const p = after.state.pieces[d.piece];
  if (!p || p.location !== "board" || p.cell !== d.to) return false;
  const v = after.rules.materialValue(p.id);
  if (v < 3) return false;
  const got = (d.captures ?? []).reduce((n, id) => n + (after.state.pieces[id] ? after.rules.materialValue(id) : 0), 0);
  if (v - got < 2) return false;
  for (const o of after.state.playerOrder) {
    if (o === rec.player) continue;
    const attackers = after.rules.threatMap(o).get(d.to) ?? [];
    if (!attackers.length) continue;
    const defended = (after.rules.threatMap(rec.player).get(d.to) ?? []).length > 0;
    const cheapest = Math.min(...attackers.map((id) => after.rules.materialValue(id)));
    if (!defended || cheapest < v) return true;
  }
  return false;
}

export interface AnalysisHooks {
  /** Plays an engine-selected action (requestBotMove); returns false if rejected. */
  play(key: string, player: string): boolean;
  onError?(message: string): void;
  /** After the session was annotated (evaluation, quality, request results). */
  onUpdate?(): void;
}

const clampMate = (v: number) => Math.max(-MATE, Math.min(MATE, v));

export function lossOf(before: PositionEval, after: PositionEval, mover: string, playedKey: string): number {
  if (before.best === playedKey) return 0;
  const b = before.toMove === mover ? before.score : -before.score;
  const a = after.toMove === mover ? after.score : -after.score;
  // Mate scores dominate: losing a forced mate or walking into one is a blunder, not "100 000 cp".
  const cap = (v: number) => (Math.abs(v) >= MATE - 1000 ? Math.sign(v) * 2000 : Math.max(-2000, Math.min(2000, v)));
  return Math.max(0, Math.round(cap(b) - cap(a)));
}

/** Clear preference: reliable depth and the best line ahead of the second by ≥ 5 % winning chances. */
function confidentOf(provider: string, lines: Suggestion[], depth: number): boolean {
  if (!lines.length || !reliableDepth(provider, depth)) return false;
  if (lines.length === 1) return true;
  return expectedPoints(lines[0]!.score) - expectedPoints(lines[1]!.score) >= 0.05;
}

export class AnalysisService {
  private evals = new Map<number, PositionEval>();
  private busy = false;
  private controller: AbortController | null = null;
  private disposed = false;
  private analysing = -1;
  /** Deeper, progressive lines for the displayed position (review panel and arrows). */
  private deep = new Map<number, PositionLines>();
  private deepRunning = -1;
  private replaySession: GameSession | null = null;
  private replayIndex = -1;
  /** Ranked actions kept per position (best-move suggestions; at least 2 for classification). */
  suggestions = 3;
  /** Background evaluation of positions (live: only where the gamemode permits it). */
  enabled = true;
  /** Position to evaluate first (the one displayed); null = the live position. */
  private focusIndex: number | null = null;
  /** Analysis mode: after the focused position, evaluate every position of the game (move quality for all moves). */
  sweep = false;
  /** First position the sweep covers (analysis branches only sweep their own moves). */
  sweepFrom = 0;
  /** Limits of the deeper progressive search of the displayed position (null: none). */
  deepLimits: SearchLimits | null = null;
  /** Opening books recognised for "Book" classifications. */
  books: JsonObject[] = [];
  /** Review explanations: the gamemode's settings and pack concepts (default: from the game's snapshot). */
  review: ReviewConfig | null = null;

  constructor(
    private readonly session: GameSession,
    private readonly provider: EngineProvider,
    private readonly hooks: AnalysisHooks,
    private limits: SearchLimits = { timeMs: 300 },
    /** Recreates the game from its start (needed to evaluate earlier positions). */
    private readonly replay: (() => GameSession) | null = null,
  ) {}

  get engineId(): string {
    return this.provider.id;
  }

  /** Evaluation of position `index` (number of actions played) from a player's view, or null. */
  evaluationAt(index: number, player: string): number | null {
    const e = this.evals.get(index);
    if (!e || e.unavailable) return null;
    return e.toMove === player ? e.score : -e.score;
  }

  /** Player to act in position `index` as analysed (null until analysed). */
  toMoveAt(index: number): string | null {
    return this.evals.get(index)?.toMove || null;
  }

  /** Why position `index` has no evaluation (null when it has one or is not analysed yet). */
  unavailableAt(index: number): string | null {
    return this.evals.get(index)?.unavailable ?? null;
  }

  /** Whether position `index` has been evaluated (or found unavailable / game over). */
  analysed(index: number): boolean {
    return this.evals.has(index);
  }

  /** Latest evaluation of the current position from a player's view (null until analysed). */
  evaluationFor(player: string): number | null {
    return this.evaluationAt(this.session.state.history.actions.length, player);
  }

  /** The engine's best actions for position `index` (best first), for suggestion arrows. */
  suggestionsAt(index: number): Suggestion[] {
    return this.linesAt(index)?.lines ?? [];
  }

  /**
   * Engine lines for position `index`: the deeper progressive search when it has reached at least
   * the classification depth, otherwise the classification search itself (so lines, arrows and
   * move-quality marks come from the same numbers until better ones exist).
   */
  linesAt(index: number): PositionLines | null {
    const d = this.deep.get(index);
    const e = this.evals.get(index);
    if (e?.terminal || e?.unavailable) return { lines: [], depth: 0, final: true, toMove: e.toMove, approximate: false, confident: false, ...(e.terminal ? { terminal: e.terminal } : { unavailable: e.unavailable }) };
    if (d && (!e?.lines || d.depth >= (e.depth ?? 0))) return d;
    if (!e?.lines?.length) return d ?? null;
    return { lines: e.lines, depth: e.depth ?? 0, final: true, toMove: e.toMove, approximate: !e.reliable && !!e.lines, confident: confidentOf(this.provider.id, e.lines, e.depth ?? 0) };
  }

  /**
   * Changes the search limits and the number of lines (analysis playground settings). Positions
   * are evaluated again with the new settings (comparable evaluations need the same limits).
   */
  configure(o: { limits?: SearchLimits; deepLimits?: SearchLimits | null; lines?: number }): void {
    if (o.limits) this.limits = o.limits;
    if (o.deepLimits !== undefined) this.deepLimits = o.deepLimits;
    if (o.lines) this.suggestions = Math.max(1, Math.min(8, Math.round(o.lines)));
    const w = this.session.writer;
    if (!w.inSimulation) {
      w.transaction(() => {
        for (const a of this.session.state.history.actions) if (a.analysis) w.delete(a as unknown as JsonObject, "analysis" as never);
      });
      w.commit();
    }
    this.invalidateFrom(0);
  }

  get searchLimits(): SearchLimits {
    return this.limits;
  }

  /** Classifications still waiting for a deeper search to confirm them. */
  get pendingVerifications(): number {
    return this.verify.size;
  }

  /** Whether position `index` has a deeper search in progress. */
  deepening(index: number): boolean {
    return this.deepRunning === index;
  }

  /** Shows position `index` (null = live): its evaluation is computed first; outdated work is cancelled. */
  focus(index: number | null): void {
    if (this.focusIndex === index) return;
    this.focusIndex = index;
    this.lastStep = Date.now();
    // Stop work for a position no longer shown right away (cheap) …
    if (this.busy && this.analysing !== index && this.analysing >= 0 && this.analysing === this.lastShown) this.controller?.abort();
    if (this.busy && this.deepRunning >= 0 && this.deepRunning !== index) this.controller?.abort();
    this.lastShown = index ?? this.session.state.history.actions.length;
    // … but start the new work (rebuilding the position, legal moves, the search) only once the
    // position has been displayed and the user stopped stepping: browsing never waits for the engine.
    if (this.focusTimer) clearTimeout(this.focusTimer);
    this.focusTimer = setTimeout(() => {
      this.focusTimer = null;
      this.poke();
    }, AnalysisService.QUIET_MS + 10);
  }

  /** Delay before analysing a newly shown position (lets rapid stepping skip positions). */
  static FOCUS_DELAY_MS = 120;
  /** Replayed positions are saved every this many actions, so going back is cheap. */
  static CHECKPOINT_EVERY = 8;
  private checkpoints = new Map<number, GameSession>();
  private focusTimer: ReturnType<typeof setTimeout> | null = null;
  private lastShown = -1;

  private target(): number | null {
    const n = this.session.state.history.actions.length;
    const f = this.focusIndex ?? n;
    if (!this.evals.has(f) && (f === n || this.replay)) return f;
    // The displayed position deepens before the rest of the game is swept.
    const ef = this.evals.get(f);
    if (this.deepLimits && ef && !ef.terminal && !ef.unavailable && !this.deep.get(f)?.final && (f === n || this.replay)) return null;
    if (this.sweep && this.replay) for (let i = n; i >= this.sweepFrom; i--) if (!this.evals.has(i)) return i;
    if (!this.evals.has(n)) return n;
    return null;
  }

  private pokeTimer: ReturnType<typeof setTimeout> | null = null;

  poke(): void {
    if (this.disposed) return;
    // While the user steps through positions, background work (rebuilding positions, starting
    // searches) waits: the board must follow the keys at once.
    const busyStepping = Date.now() - this.lastStep;
    if (busyStepping < AnalysisService.QUIET_MS && this.session.engineRequests.size === 0) {
      if (!this.pokeTimer) this.pokeTimer = setTimeout(() => {
        this.pokeTimer = null;
        this.poke();
      }, AnalysisService.QUIET_MS - busyStepping + 10);
      return;
    }
    const s = this.session;
    const req = s.engineRequests.entries().next().value as [string, { player: string | null; kind: string; count?: number; play?: boolean }] | undefined;
    const target = this.enabled ? this.target() : null;
    // Only the displayed position (or an engine request) preempts an evaluation still running for
    // another one; short classification searches otherwise finish (deep searches wait for them).
    if (this.busy && this.analysing >= 0 && (req || (target !== null && this.analysing !== target && target === this.displayIndex()))) this.controller?.abort();
    // A deeper search of a position no longer displayed (or while evaluations are missing) stops;
    // a verification search gives way to the displayed position's own deeper search.
    const display = this.displayIndex();
    const displayNeedsDeep = !!this.deepLimits && this.evals.has(display) && !this.evals.get(display)!.terminal && !this.evals.get(display)!.unavailable && !this.deep.get(display)?.final;
    if (this.busy && this.deepRunning >= 0 && (req || target !== null || (this.verifying ? displayNeedsDeep : this.deepRunning !== display))) this.controller?.abort();
    if (this.busy) return;
    if (req) return void this.run(() => this.answer(req[0], req[1]));
    if (target === null) {
      if (displayNeedsDeep || !this.deepLimits) return this.deepen();
      const v = this.nextVerification();
      return v === null ? this.deepen() : this.deepen(v, true);
    }
    this.deepRunning = -1;
    const pos = this.positionAt(target);
    const live = pos === s;
    if (!pos) {
      // Cannot be reconstructed: no evaluation (never 0.00) and no classification from it.
      this.evals.set(target, { score: 0, toMove: "", best: null, unavailable: "this position could not be rebuilt from the game's moves" });
      log("analysis", "warn", `position ${target} could not be rebuilt for analysis`);
      this.hooks.onUpdate?.();
      return void setTimeout(() => this.poke(), 0);
    }
    if (pos.result) {
      // Game over by the rules in this position: the result is the evaluation.
      const last = pos.state.history.actions[target - 1];
      const r = pos.result;
      const v = r.status === "drawn" || !last?.player ? 0 : r.winners.includes(last.player) ? MATE : -MATE;
      this.evals.set(target, { score: v, toMove: last?.player ?? "", best: null, terminal: r.reason ?? r.status, reliable: true });
      this.annotate(target);
      return void setTimeout(() => this.poke(), 0);
    }
    const toMove = pos.actingPlayers()[0];
    if (!toMove || !pos.legalActions(toMove).length) {
      this.evals.set(target, { score: 0, toMove: toMove ?? "", best: null, unavailable: "no player can act in this position" });
      this.hooks.onUpdate?.();
      return void setTimeout(() => this.poke(), 0);
    }
    this.analysing = target;
    this.run(async (signal) => {
      const legalHere = pos.legalActions(toMove);
      const legalCount = legalHere.length;
      const res = await this.provider.analyse({ session: pos, player: toMove, limits: this.limits, multiPV: Math.min(this.suggestions, legalCount), signal });
      if (live && s.state.history.actions.length !== target) return; // stale
      const top = res.ranked[0];
      if (!top) {
        this.evals.set(target, { score: 0, toMove, best: null, unavailable: "the engine returned no move" });
        return;
      }
      const lines = this.toLines(pos, legalHere, res.ranked, res.depth);
      const reliable = !res.approximate && (reliableDepth(this.provider.id, res.depth) || Math.abs(top.score) >= MATE - 1000);
      this.evals.set(target, { score: clampMate(top.score), toMove, best: top.key, second: res.ranked[1] ? clampMate(res.ranked[1].score) : null, legalCount, reliable, depth: res.depth, lines });
      log("analysis", "debug", `position ${target}: ${lines.map((l) => `${l.san} ${l.score}`).join(", ")} · depth ${res.depth}${reliable ? "" : " (shallow)"}`);
      if (live) {
        const scores: Record<string, number> = {};
        for (const p of s.state.playerOrder) scores[p] = p === toMove ? top.score : -top.score;
        s.recordEvaluation(scores);
      }
      this.annotate(target);
      this.annotate(target + 1);
    });
  }

  /** Position the user is looking at (deep search target). */
  private displayIndex(): number {
    return this.focusIndex ?? this.session.state.history.actions.length;
  }

  /** The next position whose deeper search would confirm a provisional classification. */
  private nextVerification(): number | null {
    for (const i of [...this.verify].sort((a, b) => a - b)) {
      const e = this.evals.get(i);
      if (!e || e.terminal || e.unavailable || this.deep.get(i)?.final) {
        if (e) this.verify.delete(i);
        continue;
      }
      return i;
    }
    return null;
  }

  /** Deeper progressive search of the displayed position (or of `at`, verifying a classification), once its classification eval exists. */
  private deepen(at?: number, verification = false): void {
    const index = at ?? this.displayIndex();
    if (!this.deepLimits || this.busy || this.deep.get(index)?.final || !this.evals.has(index)) return;
    if (this.evals.get(index)?.terminal || this.evals.get(index)?.unavailable) return;
    const pos = this.positionAt(index);
    const live = pos === this.session;
    const toMove = pos?.actingPlayers()[0];
    const legalHere = pos && toMove && !pos.result ? pos.legalActions(toMove) : [];
    const skip = () => {
      this.deep.set(index, { lines: [], depth: 0, final: true, toMove: toMove ?? "", approximate: false, confident: false });
      setTimeout(() => this.poke(), 0);
    };
    if (!pos || !toMove || !legalHere.length) return skip();
    const multiPV = Math.min(this.suggestions, legalHere.length);
    this.deepRunning = index;
    this.verifying = verification;
    const publish = (ranked: SearchResult["ranked"], depth: number, final: boolean, approximate: boolean) => {
      if (live && this.session.state.history.actions.length !== index) return;
      const lines = this.toLines(pos, legalHere, ranked, depth);
      if (!lines.length) return;
      const prev = this.deep.get(index);
      if (prev && prev.depth > depth && !final) return;
      this.deep.set(index, { lines, depth, final, toMove, approximate, confident: !approximate && confidentOf(this.provider.id, lines, depth) });
      this.hooks.onUpdate?.();
    };
    this.run(async (signal) => {
      let res: SearchResult;
      try {
        res = await this.provider.analyse({
        session: pos,
        player: toMove,
        limits: this.deepLimits!,
        multiPV,
        signal,
        onProgress: (r) => publish(r.ranked, r.depth, false, !!r.approximate),
      });
      } catch (e) {
        if (!signal.aborted && !(e instanceof EngineAbortedError)) {
          const d = this.deep.get(index);
          this.deep.set(index, d ? { ...d, final: true } : { lines: [], depth: 0, final: true, toMove, approximate: false, confident: false });
        }
        throw e;
      }
      publish(res.ranked, res.depth, true, !!res.approximate);
      log("analysis", "debug", `deep ${index}${verification ? " (verification)" : ""}: depth ${res.depth}, ${res.nodes} nodes`);
      this.verify.delete(index);
      // Better evidence for the moves into and out of this position: classify them again.
      this.annotate(index);
      this.annotate(index + 1);
    });
  }

  private toLines(pos: GameSession, legalHere: ReturnType<GameSession["legalActions"]>, ranked: SearchResult["ranked"], depth: number): Suggestion[] {
    return ranked.slice(0, this.suggestions).map((r) => {
      const a = legalHere.find((x) => x.key === r.key);
      const san = a ? pos.sanOf(a) : r.key;
      return { key: r.key, score: r.score, mate: r.mate ?? null, from: a?.from ?? null, to: a?.to ?? null, san, pv: r.pv?.length ? r.pv : [san], depth: r.depth ?? depth };
    });
  }

  /**
   * The game after `index` actions. The live session is used for its current position unless its
   * result does not come from the position (resignation, time, agreement…): the position itself
   * is then rebuilt, so it is analysed instead of being shown as the result.
   */
  private positionAt(index: number): GameSession | null {
    const s = this.session;
    if (index === s.state.history.actions.length && (!s.result || !this.replay)) return s;
    return this.replayAt(index);
  }

  /** A replayed session positioned after `index` actions (reused while moving forward). */
  private replayAt(index: number): GameSession | null {
    if (!this.replay) return null;
    const actions = this.session.state.history.actions;
    if (!this.replaySession || this.replayIndex > index) {
      // Going back: restart from the nearest saved position at or before `index`, not from move 0
      // (sweeps run backwards; without checkpoints each step would replay the whole game).
      let best = -1;
      for (const k of this.checkpoints.keys()) if (k <= index && k > best) best = k;
      if (best >= 0) {
        this.replaySession = this.checkpoints.get(best)!.fork();
        this.replayIndex = best;
      } else {
        this.replaySession = this.replay();
        this.replayIndex = 0;
      }
    }
    let r = this.replaySession;
    while (this.replayIndex < index) {
      const rec = actions[this.replayIndex]!;
      if (!r.replayRecord(rec).ok) {
        this.replaySession = null;
        return null;
      }
      this.replayIndex++;
      if (this.replayIndex % AnalysisService.CHECKPOINT_EVERY === 0 && !this.checkpoints.has(this.replayIndex)) this.checkpoints.set(this.replayIndex, r.fork());
    }
    r = this.replaySession!;
    return r;
  }

  /**
   * What the analysis knows about position i, for classification: the deeper search once it has
   * finished (what the review panel shows), otherwise the classification search. Both are from
   * the same engine and the same side's view.
   */
  private evidence(i: number): (PositionEval & { deep: boolean }) | null {
    const e = this.evals.get(i);
    if (!e) return null;
    const d = this.deep.get(i);
    if (e.terminal || e.unavailable || !d?.final || !d.lines.length || d.depth < (e.depth ?? 0) || d.approximate) return { ...e, deep: false };
    const top = d.lines[0]!;
    return {
      score: clampMate(top.score),
      toMove: d.toMove || e.toMove,
      best: top.key,
      second: d.lines[1] ? clampMate(d.lines[1].score) : (e.second ?? null),
      legalCount: e.legalCount,
      reliable: reliableDepth(this.provider.id, d.depth) || Math.abs(top.score) >= MATE - 1000,
      depth: d.depth,
      lines: d.lines,
      deep: true,
    };
  }

  /** Positions whose deeper search checks a provisional error classification (verification queue). */
  private verify = new Set<number>();
  /** The deep search running is a verification (not the displayed position). */
  private verifying = false;

  /**
   * Classifies action n−1 once the evaluations before and after it are known; classifies again
   * when better evidence arrives (a finished deeper search of either position), so the mark always
   * matches the lines shown for the position before the move.
   */
  private annotate(n: number): void {
    const s = this.session;
    const rec = s.state.history.actions[n - 1];
    const before = this.evidence(n - 1);
    const after = this.evidence(n);
    if (!rec?.player || !before?.toMove || !after || before.unavailable || after.unavailable || before.terminal) return this.hooks.onUpdate?.();
    const basis = `${this.provider.id}|${before.depth ?? 0}${before.deep ? "d" : ""}|${after.depth ?? 0}${after.deep ? "d" : ""}|${after.terminal ?? ""}`;
    const prior = rec.analysis as (typeof rec.analysis & { basis?: string }) | undefined;
    if (prior && (prior.basis === basis || !prior.basis || prior.quality === "book" || prior.quality === "forced")) return this.hooks.onUpdate?.();
    const mover = rec.player;
    const b = before.toMove === mover ? before.score : -before.score;
    const playedKey = String((rec.data as { key?: string }).key ?? "");
    // Same search, same depth: when the played action is one of the ranked lines, its own score is
    // compared with the best (what the review lines show); otherwise the next position's evaluation.
    const inLines = before.toMove === mover ? before.lines?.find((l) => l.key === playedKey) : undefined;
    let a = inLines ? clampMate(inLines.score) : after.toMove === mover ? after.score : -after.score;
    // A move the engine had not ranked can still be as good as its choice (shallow search); it is
    // never better than "best" and never worse than what the lines show for it.
    if (!inLines && a > b) a = b;
    const afterSession = this.positionAt(n);
    const book = this.books.length ? bookPlies(sanHistory(s).slice(0, n), this.books) : { plies: 0, name: null };
    const c = classifyMove({
      before: b,
      after: a,
      playedKey,
      bestKey: before.best,
      secondBest: before.second === undefined || before.second === null ? null : before.toMove === mover ? before.second : -before.second,
      legalCount: before.legalCount ?? 2,
      reliable: !!before.reliable && (after.reliable ?? true),
      sacrifice: afterSession ? isSacrifice(afterSession, rec) : false,
      book: book.plies >= n,
    });
    // An error judged from a comparison across two different searches (the move was not among the
    // ranked lines) is provisional until a deeper search of both positions confirms it.
    const crossSearch = !inLines && before.best !== playedKey;
    const provisional = ["inaccuracy", "mistake", "blunder"].includes(c.quality) && crossSearch && !(before.deep && after.deep) && !!this.deepLimits && !after.terminal;
    if (provisional) {
      this.verify.add(n - 1);
      this.verify.add(n);
    }
    const bestLine = before.lines?.find((l) => l.key === before.best) ?? null;
    const bestSan = bestLine?.san ?? null;
    const playedSan = String((rec.data as { san?: string }).san ?? "");
    const reply = after.toMove !== mover ? (after.lines?.[0]?.pv ?? []) : [];
    const record = {
      quality: c.quality,
      loss: c.loss,
      before: Math.round(b),
      after: Math.round(a),
      best: before.best,
      bestSan,
      depth: Math.min(before.depth ?? 0, inLines ? (before.depth ?? 0) : (after.depth ?? before.depth ?? 0)),
      ...(c.quality === "book" ? { book: book.name } : {}),
      ...(bestLine?.pv.length && before.best !== playedKey ? { bestLine: bestLine.pv.slice(0, 8) } : {}),
      ...(reply.length ? { replyLine: reply.slice(0, 8) } : {}),
      ...(provisional ? { provisional: true } : {}),
      basis,
      engine: this.provider.id,
    };
    // Until the new explanation is ready, an unchanged mark keeps the previous one (no flicker).
    const keep = prior && prior.quality === c.quality ? { ...(prior.summary ? { summary: prior.summary } : {}), ...(prior.insights ? { insights: prior.insights } : {}), ...(prior.notes ? { notes: prior.notes } : {}), ...(prior.does ? { does: prior.does } : {}) } : {};
    s.annotateAction(n - 1, { ...keep, ...record } as never);
    // The explanation (rule work on copies of the positions) is made later, one move at a time and
    // never while the user is stepping through positions: browsing a review stays instant.
    const sacrifice = afterSession ? isSacrifice(afterSession, rec) : false;
    this.pendingExplain.set(n, () => {
      if ((rec.analysis as { basis?: string } | undefined)?.basis !== basis) return;
      let explanation: MoveExplanation | null = null;
      try {
        const beforeSession = this.positionAt(n - 1)?.fork() ?? null;
        const afterNow = this.positionAt(n)?.fork() ?? null;
        if (beforeSession && afterNow) {
          explanation = explainMove({
            before: beforeSession,
            after: afterNow,
            mover,
            quality: c.quality,
            scores: { best: b, played: a },
            bestLine: bestLine ? { san: bestLine.san, pv: bestLine.pv, score: bestLine.score, mate: bestLine.mate ?? null } : null,
            bestDiffers: before.best !== playedKey,
            secondLine: before.lines?.[1] ? { pv: before.lines[1].pv, score: before.lines[1].score, mate: before.lines[1].mate ?? null } : null,
            replyLine: after.toMove !== mover && after.lines?.[0] ? { pv: after.lines[0].pv, score: after.lines[0].score, mate: after.lines[0].mate ?? null } : null,
            sacrifice,
            config: this.review ?? reviewConfigOf(s),
          });
        }
      } catch (e) {
        log("analysis", "debug", `explanation of move ${n}: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (!explanation) return;
      const ins = explanation.insights;
      s.annotateAction(n - 1, {
        ...(rec.analysis as object),
        // Older readers: the same findings as plain sentences.
        ...(ins.some((x) => x.about !== "played") ? { notes: ins.filter((x) => x.about !== "played").slice(0, 3).map((x) => x.text) } : {}),
        ...(ins.some((x) => x.about === "played") ? { does: ins.filter((x) => x.about === "played").slice(0, 3).map((x) => x.text) } : {}),
        summary: explanation.summary,
        insights: ins.slice(0, 12) as unknown as JsonValue[],
      } as never);
      this.hooks.onUpdate?.();
    });
    this.scheduleExplain();
    this.hooks.onUpdate?.();
  }

  /** Explanations still to be made, by move number (position after the move). */
  private pendingExplain = new Map<number, () => void>();
  private explainTimer: ReturnType<typeof setTimeout> | null = null;
  /** When the shown position last changed (explanations wait until stepping stops). */
  private lastStep = 0;
  static QUIET_MS = 350;

  /** Whether move `n` still waits for its explanation. */
  explanationPending(n: number): boolean {
    return this.pendingExplain.has(n);
  }

  private scheduleExplain(): void {
    if (this.explainTimer || this.disposed || !this.pendingExplain.size) return;
    const quiet = Date.now() - this.lastStep;
    this.explainTimer = setTimeout(() => {
      this.explainTimer = null;
      if (this.disposed) return;
      if (Date.now() - this.lastStep < AnalysisService.QUIET_MS) return this.scheduleExplain();
      const shown = this.focusIndex ?? this.session.state.history.actions.length;
      const keys = [...this.pendingExplain.keys()];
      const n = this.pendingExplain.has(shown) ? shown : this.pendingExplain.has(shown + 1) ? shown + 1 : Math.min(...keys);
      const f = this.pendingExplain.get(n)!;
      this.pendingExplain.delete(n);
      try {
        f();
      } catch (e) {
        log("analysis", "debug", `explanation ${n}: ${e instanceof Error ? e.message : String(e)}`);
      }
      this.scheduleExplain();
    }, quiet < AnalysisService.QUIET_MS ? AnalysisService.QUIET_MS - quiet + 10 : 10);
  }

  private async answer(id: string, req: { player: string | null; kind: string; count?: number; play?: boolean }): Promise<void> {
    const s = this.session;
    const player = req.player ?? s.actingPlayers()[0] ?? s.state.playerOrder[0]!;
    const toMove = s.actingPlayers()[0];
    let res: SearchResult | null = null;
    if (toMove && s.legalActions(toMove).length) {
      res = await this.provider.analyse({ session: s, player: toMove, limits: this.limits, multiPV: req.kind === "rank" ? Math.max(1, req.count ?? 3) : 1, signal: this.controller!.signal });
    }
    if (!s.engineRequests.has(id)) return;
    const view = (v: number) => (toMove === player ? v : -v);
    const describe = (key: string, score: number) => {
      const a = s.legalActions(toMove).find((x) => x.key === key);
      return { key, san: a ? s.sanOf(a) : key, score: view(score) };
    };
    let result: JsonValue;
    if (req.kind === "evaluate") result = res?.ranked[0] ? view(res.ranked[0].score) : null; // no analysis is not 0.00
    else if (req.kind === "rank") result = (res?.ranked ?? []).slice(0, req.count ?? 3).map((r) => describe(r.key, r.score)) as unknown as JsonValue;
    else result = res?.ranked[0] ? (describe(res.ranked[0].key, res.ranked[0].score) as unknown as JsonValue) : null;
    s.fulfilEngineRequest(id, result);
    // requestBotMove: the engine plays for the player (engine-controlled phases), validated as usual.
    if (req.kind === "move" && req.play && res?.ranked[0] && toMove && (!req.player || req.player === toMove)) {
      if (!this.hooks.play(res.ranked[0].key, toMove)) this.hooks.onError?.(`The rules rejected the engine's move ${res.ranked[0].key}`);
    }
    this.hooks.onUpdate?.();
  }

  private run(task: (signal: AbortSignal) => Promise<void>): void {
    this.busy = true;
    this.controller = new AbortController();
    const signal = this.controller.signal;
    task(signal)
      .catch((e: unknown) => {
        if (!(e instanceof EngineAbortedError) && !signal.aborted) this.hooks.onError?.(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        this.busy = false;
        this.analysing = -1;
        this.deepRunning = -1;
        this.verifying = false;
        this.controller = null;
        if (!this.disposed) setTimeout(() => this.poke(), 0);
      });
  }

  /** The game's history changed from `index` on (undo, loaded game): forget what was computed there. */
  invalidateFrom(index: number): void {
    this.controller?.abort();
    for (const m of [this.evals, this.deep] as Map<number, unknown>[]) for (const k of [...m.keys()]) if (k >= index) m.delete(k);
    for (const k of [...this.checkpoints.keys()]) if (k > index) this.checkpoints.delete(k);
    for (const k of [...this.verify]) if (k >= index) this.verify.delete(k);
    for (const k of [...this.pendingExplain.keys()]) if (k > index) this.pendingExplain.delete(k);
    if (this.replayIndex > index) {
      this.replaySession = null;
      this.replayIndex = -1;
    }
    this.poke();
  }

  dispose(): void {
    this.detach();
    this.provider.dispose();
  }

  /** Stops working without disposing the provider (owned by the caller). */
  detach(): void {
    this.disposed = true;
    if (this.focusTimer) clearTimeout(this.focusTimer);
    if (this.explainTimer) clearTimeout(this.explainTimer);
    if (this.pokeTimer) clearTimeout(this.pokeTimer);
    this.pendingExplain.clear();
    this.controller?.abort();
  }
}

/**
 * Game analysis (R26.7): replays the game on a fresh session and classifies every action of the
 * original session. `replay()` must return a new session at the game's start; actions are
 * re-submitted by key (games are deterministic for a seed).
 */
export async function analyseGame(original: GameSession, replay: () => GameSession, provider: EngineProvider, opts: { limits?: SearchLimits; signal?: AbortSignal; onProgress?(done: number, total: number): void } = {}): Promise<number> {
  const before = original.state.history.actions.filter((a) => a.analysis).length;
  const total = original.state.history.actions.length;
  await new Promise<void>((resolve, reject) => {
    let svc: AnalysisService;
    let idle: ReturnType<typeof setTimeout> | null = null;
    const check = () => {
      const done = original.state.history.actions.filter((a) => (a.analysis && !a.analysis.provisional) || !a.player).length;
      opts.onProgress?.(done, total);
      if (done >= total) finish();
      else {
        if (idle) clearTimeout(idle);
        idle = setTimeout(finish, 20_000); // nothing more can be classified
      }
    };
    const finish = () => {
      if (idle) clearTimeout(idle);
      svc.detach();
      resolve();
    };
    svc = new AnalysisService(original, provider, { play: () => false, onUpdate: check }, opts.limits ?? { timeMs: 300 }, replay);
    svc.sweep = true;
    svc.focus(0);
    opts.signal?.addEventListener("abort", () => {
      svc.detach();
      reject(new EngineAbortedError());
    });
    check();
  });
  return original.state.history.actions.filter((a) => a.analysis).length - before;
}
