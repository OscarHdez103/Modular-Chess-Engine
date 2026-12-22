/**
 * UI-side game controller: wraps an authoritative GameSession for the play screen. It never
 * mutates game state itself — every change goes through session.submit / resolveChoice / … —
 * and adds what only the interface needs: history snapshots for browsing, premove queues,
 * clock ticking, sound cues and presentation outputs. Framework-free (React subscribes to it).
 */
import { pieceTypeValue } from "../rules/engine.js";
import { log } from "../core/log.js";
import type { JsonObject } from "../core/json.js";
import { cardDuration, type NoticeInput, type NoticeTiming } from "./notices.js";
import type { PresentationItem } from "../actions/types.js";
import { interactionOf } from "./interactions.js";
import { AnalysisService } from "../engines/analysis.js";
import { BotRunner, type BotSeat } from "../engines/runner.js";
import type { EngineProvider, SearchLimits } from "../engines/types.js";
import type { GameAction } from "../rules/types.js";
import type { GameSession, MoveInput, SubmitResult } from "../session/session.js";
import type { GameState, PieceInstance } from "../state/types.js";

export type SoundCue = "move" | "capture" | "check" | "castle" | "promote" | "start" | "end" | "lowTime" | "illegal" | "ability" | "notify" | "premove";

export interface Premove {
  player: string;
  /** Moving piece (premoves of one piece may be chained). */
  pieceId?: string;
  /** Pieces moved along with it (e.g. the rook when castling), for the preview. */
  partners?: { pieceId: string; from: string; to: string }[];
  from: string;
  to: string;
  /** Pre-selected choice (e.g. promotion piece) for when it executes. */
  choice?: string;
}

export interface ControllerOptions {
  /** Players controlled by humans on this device (premoves are offered to them). */
  humanPlayers: string[];
  premovesEnabled: boolean;
  autoQueen: boolean;
  lowTimeMs: number;
  onSound?: (cue: SoundCue) => void;
  onNotice?: (text: string, opts?: Omit<NoticeInput, "text">) => void;
  /** Reading-time settings for pop-ups over the board (messages use them in the panel). */
  noticeTiming?: () => NoticeTiming;
  /** Whether a visual may be shown on this screen (hidden information, recipients, settings). */
  visualFilter?: (data: VisualData) => boolean;
  /** Watching a game played elsewhere (engine matches): no moves or takebacks, only browsing and analysis lines. */
  spectator?: boolean;
}

export interface MoveRecord {
  ply: number;
  player: string | null;
  san: string;
  from: string | null;
  to: string | null;
}

type MoveRecordAnalysis = NonNullable<GameState["history"]["actions"][number]["analysis"]>;

export interface Branch {
  /** Game position (actions played) the branch starts from. */
  from: number;
  /** Action keys of the branch. */
  keys: string[];
  /** Session at the branch's end (a rebuilt copy; the game is untouched). */
  session: GameSession;
  /** Position after each branch move (index 0 = the starting position). */
  snapshots: GameState[];
  /** Displayed branch position, or null for its end. */
  view: number | null;
  analysis: AnalysisService | null;
}

export class GameController {
  private listeners = new Set<() => void>();
  /** Snapshot of the position after each recorded action (index 0 = start). */
  readonly snapshots: GameState[] = [];
  premoves: Premove[] = [];
  /** History index being viewed, or null for the live position. */
  viewIndex: number | null = null;
  version = 0;
  private lowTimeWarned = new Set<string>();
  /** Bot-controlled seats (engine play), if any. */
  bots: BotRunner | null = null;
  /** Bot currently searching, for the "thinking" indicator. */
  thinking: string | null = null;
  private lastResult: string | null = null;

  constructor(
    readonly session: GameSession,
    public options: ControllerOptions,
  ) {
    this.snapshots.push(structuredClone(session.state));
    this.lastResult = session.state.result ? JSON.stringify(session.state.result) : null;
    this.drainOutputs();
  }

  /** Connects bot seats: bots act through the same validated path as humans (play/resolveChoice). */
  attachBots(seats: Map<string, BotSeat>): BotRunner {
    this.bots?.dispose();
    const runner = new BotRunner(this.session, seats, {
      play: (key, player) => this.play(key, { player }).ok,
      choose: (value) => void this.resolveChoice(value),
      onThinking: (p) => {
        if (this.thinking !== p) {
          this.thinking = p;
          this.changed();
        }
      },
      onError: (p, m) => {
        log("bot", "warn", `${this.playerName(p)}: ${m}`);
        this.options.onNotice?.(`${this.playerName(p)}: ${m}`, { kind: "error" });
      },
    });
    this.bots = runner;
    // Bots react to every change of the game (moves, choices, results, resuming).
    this.subscribe(() => queueMicrotask(() => runner.poke()));
    queueMicrotask(() => runner.poke());
    return runner;
  }

  /** Background analysis: evaluations, move quality, rule engine requests. */
  analysis: AnalysisService | null = null;

  /** Engine assistance the gamemode permits during live play (evaluation bar, move-quality marks). */
  assistance = { evaluation: false, moveQuality: false, suggestions: false };
  /** Last analysis failure (shown discreetly in the analysis panel; details in the debug log). */
  analysisError: string | null = null;
  /** Analysis engine compatibility: partial engines ignore some rules (evaluations approximate). */
  analysisInfo: { engine: string; id?: string; level: "full" | "partial"; approximations: string[] } | null = null;
  /** The player wants background analysis (settings) / explicitly asked for it. */
  private analysisWanted = false;
  private reviewing = false;

  /**
   * Analysis playground: free play for every side with live analysis, no clocks or statistics;
   * moves played at an earlier position start a new line there (the study tree keeps the others).
   */
  playground = false;

  /** Analysis mode: the game is over (or the player chose to review it, or it is the playground). Assistance is always permitted there. */
  get analysisMode(): boolean {
    return !!this.session.state.result || this.reviewing || this.playground;
  }

  private analysisUnsub: (() => void) | null = null;

  attachAnalysis(provider: EngineProvider, opts: { limits?: SearchLimits; deepLimits?: SearchLimits; books?: JsonObject[]; replay?: () => GameSession; wanted: boolean; info: { engine: string; id?: string; level: "full" | "partial"; approximations: string[] } }): AnalysisService {
    this.analysis?.dispose();
    this.analysisUnsub?.();
    this.analysisError = null;
    this.analysisOpts = { provider, limits: opts.limits, deepLimits: opts.deepLimits ?? null, books: opts.books ?? [] };
    this.replayFn = opts.replay ?? null;
    const a = new AnalysisService(this.session, provider, {
      play: (key, player) => this.play(key, { player }).ok,
      // Analysis errors go to the debug log; the analysis panel shows a short status instead of chat notices.
      onError: (m) => {
        log("analysis", "warn", m);
        this.analysisError = m;
        this.changed();
      },
      onUpdate: () => this.changed(),
    }, opts.limits, opts.replay ?? null);
    a.books = opts.books ?? [];
    this.analysis = a;
    this.analysisWanted = opts.wanted;
    this.analysisInfo = opts.info;
    this.syncAnalysis();
    this.analysisUnsub = this.subscribe(() => queueMicrotask(() => {
      this.syncAnalysis();
      a.poke();
    }));
    queueMicrotask(() => a.poke());
    this.changed();
    return a;
  }

  /** Background evaluation runs only where permitted: in analysis mode, or live if the gamemode allows assistance. */
  private syncAnalysis(): void {
    const a = this.analysis;
    if (!a) return;
    const live = this.assistance.evaluation || this.assistance.moveQuality || this.assistance.suggestions;
    // While an analysis branch is shown, its own service analyses; the game's sweep waits.
    a.enabled = this.analysisWanted && (this.analysisMode || live) && !this.branch;
    a.sweep = this.analysisMode && this.analysisWanted;
    // Deeper progressive lines only in analysis mode (they would compete with bots during play).
    a.deepLimits = this.analysisMode ? (this.analysisOpts?.deepLimits ?? null) : null;
    a.focus(this.analysisMode ? this.viewIndex : null);
  }

  // ───────────── analysis branches (review) ─────────────

  private analysisOpts: { provider: EngineProvider; limits?: SearchLimits; deepLimits: SearchLimits | null; books: JsonObject[] } | null = null;
  private replayFn: (() => GameSession) | null = null;
  /** Alternative line explored from a historical position; the game itself is never changed. */
  branch: Branch | null = null;
  private exploreCache: { index: number; session: GameSession } | null = null;

  /** Moves on the board explore variations (analysis mode with a way to rebuild positions). */
  get exploring(): boolean {
    return this.analysisMode && !!this.replayFn && !this.playground;
  }

  /** The analysis service for what is displayed (the branch's own while a branch is shown). */
  get activeAnalysis(): AnalysisService | null {
    return this.branch?.analysis ?? this.analysis;
  }

  /** Index (actions from the start) of the displayed position, in the active analysis' numbering. */
  get activeIndex(): number {
    return this.branch ? this.branch.from + (this.branch.view ?? this.branch.keys.length) : this.displayedIndex;
  }

  /** Branch moves (SAN) for the move list. */
  get branchMoves(): { san: string; index: number; analysis?: MoveRecordAnalysis }[] {
    const b = this.branch;
    if (!b) return [];
    return b.session.state.history.actions.slice(b.from).map((r, i) => ({ san: String((r.data as { san?: string }).san ?? ""), index: i + 1, ...(r.analysis ? { analysis: r.analysis } : {}) }));
  }

  /** The game rebuilt after `index` main-line actions and then `extra` keys (a fresh session). */
  private rebuild(index: number, extra: string[] = []): GameSession | null {
    if (!this.replayFn) return null;
    // From the saved position (cheap: browsing a review must stay instant); replaying the game is
    // the fallback when there is none.
    let r: GameSession;
    const snap = this.snapshots[index];
    if (snap) {
      r = this.session.forkWith(snap);
    } else {
      r = this.replayFn();
      const acts = this.session.state.history.actions;
      for (let i = 0; i < index; i++) {
        const rec = acts[i]!;
        if (!r.replayRecord(rec).ok) return null;
      }
    }
    for (const k of extra) {
      const p = r.actingPlayers()[0];
      if (!r.submit(k, p ? { player: p } : {}).ok) return null;
    }
    return r;
  }

  /** Session at the displayed position that moves can be tried on (never the game itself). */
  private exploreTarget(): GameSession | null {
    const b = this.branch;
    if (b) {
      const j = b.view ?? b.keys.length;
      if (j === b.keys.length) return b.session;
      const key = `b${b.from}:${b.keys.slice(0, j).join(",")}`;
      if (this.exploreCache?.index === -1 && (this.exploreCache.session as unknown as { _k?: string })._k === key) return this.exploreCache.session;
      const r = this.rebuild(b.from, b.keys.slice(0, j));
      if (r) {
        (r as unknown as { _k?: string })._k = key;
        this.exploreCache = { index: -1, session: r };
      }
      return r;
    }
    const idx = this.displayedIndex;
    if (this.exploreCache?.index === idx) return this.exploreCache.session;
    const r = this.rebuild(idx);
    if (r) this.exploreCache = { index: idx, session: r };
    return r;
  }

  /** Tries a move in analysis mode: follows the game, extends or starts a branch. */
  private explore(input: MoveInput, opts: { player?: string; choice?: string }): SubmitResult {
    const base = this.exploreTarget();
    if (!base) return { ok: false, error: "This position cannot be rebuilt for analysis" } as SubmitResult;
    const player = opts.player ?? base.actingPlayers()[0];
    const before = base.state.history.actions.length;
    const r = base.submit(input, player ? { player } : {});
    if (!r.ok) {
      if (r.failed) this.reportFailure(r.error ?? "unknown error");
      return r;
    }
    // A choice the move asks (e.g. the promotion piece): given, or the automatic one.
    if (base.pendingChoice) {
      const pc = base.pendingChoice as { kind?: string; options?: { value: unknown }[] };
      const auto = pc.kind === "transformation" ? pc.options?.find((o) => typeof o.value === "string" && /(^|[:/])queen$/.test(o.value))?.value : undefined;
      const v = (opts as { choice?: string }).choice ?? auto ?? pc.options?.[0]?.value;
      if (v !== undefined) base.resolveChoice(v);
    }
    this.exploreCache = null;
    const rec = base.state.history.actions[before];
    const key = String((rec?.data as { key?: string } | undefined)?.key ?? "");
    this.options.onSound?.(base.state.history.actions[before] && (rec?.data as { captures?: string[] }).captures?.length ? "capture" : "move");
    const b = this.branch;
    const mainNext = this.session.state.history.actions[this.displayedIndex];
    if (!b && mainNext && String((mainNext.data as { key?: string }).key) === key) {
      // The game's own move: just step forward.
      this.view(this.displayedIndex + 1 >= this.session.state.history.actions.length ? null : this.displayedIndex + 1);
      return r;
    }
    if (b) {
      const j = b.view ?? b.keys.length;
      if (j < b.keys.length && b.keys[j] === key) {
        b.view = j + 1 === b.keys.length ? null : j + 1;
        this.syncBranch();
        return r;
      }
      if (j === b.keys.length && base === b.session) {
        b.keys.push(key);
        b.snapshots.push(structuredClone(base.state));
        this.syncBranch();
        return r;
      }
      this.setBranch(b.from, [...b.keys.slice(0, j), key], base);
      return r;
    }
    this.setBranch(this.displayedIndex, [key], base);
    return r;
  }

  private setBranch(from: number, keys: string[], session: GameSession): void {
    this.branch?.analysis?.detach();
    const snapshots: GameState[] = [];
    // Positions of the branch: rebuilt once (cheap compared to engine work).
    const r = this.rebuild(from);
    if (r) {
      snapshots.push(structuredClone(r.state));
      for (const k of keys) {
        const p = r.actingPlayers()[0];
        r.submit(k, p ? { player: p } : {});
        snapshots.push(structuredClone(r.state));
      }
    }
    this.branch = { from, keys, session, snapshots, view: null, analysis: null };
    const o = this.analysisOpts;
    if (o && this.analysisWanted) {
      const a = new AnalysisService(session, o.provider, { play: () => false, onError: (m) => log("analysis", "warn", `branch: ${m}`), onUpdate: () => this.changed() }, o.limits, this.replayFn);
      a.books = o.books;
      a.sweep = true;
      a.sweepFrom = from;
      a.deepLimits = o.deepLimits;
      this.branch.analysis = a;
    }
    log("analysis", "info", `branch from position ${from}: ${keys.length} move(s)`);
    this.syncBranch();
  }

  private syncBranch(): void {
    const b = this.branch;
    this.syncAnalysis();
    this.analysis?.poke(); // stops the game's own search while the branch is analysed
    if (b?.analysis) {
      b.analysis.focus(b.view === null ? null : b.from + b.view);
      b.analysis.poke();
    }
    this.changed();
  }

  /** Leaves the branch and shows the game position it started from. */
  exitBranch(): void {
    const b = this.branch;
    if (!b) return;
    b.analysis?.detach();
    this.branch = null;
    this.exploreCache = null;
    this.view(b.from >= this.session.state.history.actions.length ? null : b.from);
    this.analysis?.poke();
  }

  /** Shows position `i` of the branch (0 = where it left the game; null = its last move). */
  viewBranch(i: number | null): void {
    const b = this.branch;
    if (!b) return;
    b.view = i === null || i >= b.keys.length ? null : Math.max(0, i);
    this.syncBranch();
  }

  /** Steps through the displayed line (branch or game), like the arrow keys. */
  step(delta: number): void {
    const b = this.branch;
    if (b) {
      const j = (b.view ?? b.keys.length) + delta;
      if (j < 0) return this.exitBranch();
      return this.viewBranch(j);
    }
    const cur = this.viewIndex ?? this.snapshots.length - 1;
    this.view(delta < 0 ? Math.max(0, cur + delta) : this.viewIndex === null ? null : cur + delta);
  }

  /** Analyse the game now (analysis mode, every position), regardless of the background setting. */
  startAnalysis(): void {
    this.analysisWanted = true;
    this.reviewing = true;
    this.syncAnalysis();
    this.analysis?.poke();
    this.changed();
  }

  /** Engine-versus-engine playback: minimum time between bot actions. */
  setBotInterval(ms: number): void {
    if (this.bots) this.bots.minIntervalMs = ms;
    this.changed();
  }

  /** Plays one bot action while paused. */
  stepBots(): void {
    this.bots?.step();
  }

  isBot(player: string): boolean {
    return this.bots?.seats.has(player) ?? false;
  }

  /** A local game where every player is human at this device (pass and play). */
  get passAndPlay(): boolean {
    return this.session.state.playerOrder.every((p) => this.options.humanPlayers.includes(p));
  }

  private menuPaused = false;
  /**
   * The in-game menu (settings) opened or closed: local pass-and-play games pause their clocks
   * meanwhile (games against engines and online games keep running).
   */
  setMenuOpen(open: boolean): void {
    if (open && !this.menuPaused && this.passAndPlay && !this.session.clocksPaused && !this.session.result) {
      this.session.setClocksPaused(true);
      this.menuPaused = true;
      this.changed();
    } else if (!open && this.menuPaused) {
      this.menuPaused = false;
      this.session.setClocksPaused(false);
      this.changed();
    }
  }

  setBotsPaused(paused: boolean): void {
    if (!this.bots) return;
    this.bots.paused = paused;
    if (paused) this.bots.cancel();
    this.changed();
  }

  /** Development mode: hands a player to a bot (seat) or back to a human (null). */
  setController(player: string, seat: BotSeat | null): void {
    const humans = this.options.humanPlayers.filter((p) => p !== player);
    if (seat) {
      if (this.bots) {
        this.bots.seats.get(player)?.provider.dispose();
        this.bots.seats.set(player, seat);
      } else this.attachBots(new Map([[player, seat]]));
    } else {
      this.bots?.seats.get(player)?.provider.dispose();
      this.bots?.seats.delete(player);
      humans.push(player);
    }
    this.options.humanPlayers = humans;
    log("bot", "info", `${this.playerName(player)} is now controlled by ${seat ? seat.profileId : "a human"}`);
    this.changed();
    queueMicrotask(() => this.bots?.poke());
  }

  /** Test-mode changes made outside the rules (the game is a sandbox from then on, R32.43). */
  modifications: string[] = [];
  markModified(reason: string): void {
    this.modifications.push(reason);
    log("analysis", "info", `Game modified in test mode: ${reason}`);
  }

  /** State was changed directly (development tools): refresh views and bots. */
  notify(): void {
    this.drainOutputs();
    this.checkResult();
    this.changed();
    queueMicrotask(() => this.bots?.poke());
  }

  dispose(): void {
    this.bots?.dispose();
    this.bots = null;
    this.analysis?.dispose();
    this.analysis = null;
    this.listeners.clear();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Re-renders after external changes (e.g. game analysis annotations). */
  refresh(): void {
    this.changed();
  }

  private changed(): void {
    this.version++;
    for (const l of this.listeners) l();
  }

  // ───────────── reading ─────────────

  /** State to display: live or a history snapshot. */
  get displayState(): GameState {
    const b = this.branch;
    if (b) return b.view === null ? b.session.state : (b.snapshots[b.view] ?? b.session.state);
    return this.viewIndex === null ? this.session.state : this.snapshots[this.viewIndex]!;
  }

  /** From/to of the move leading to the displayed position (last-move highlight). */
  get shownMove(): { from: string | null; to: string | null } | null {
    const b = this.branch;
    if (b) {
      const j = b.view ?? b.keys.length;
      const rec = j > 0 ? b.session.state.history.actions[b.from + j - 1] : this.session.state.history.actions[b.from - 1];
      const d = rec?.data as { from?: string | null; to?: string | null } | undefined;
      return d ? { from: d.from ?? null, to: d.to ?? null } : null;
    }
    const m = this.moves;
    const last = this.viewIndex === null ? m.at(-1) : this.viewIndex > 0 ? m[this.viewIndex - 1] : undefined;
    return last ? { from: last.from, to: last.to } : null;
  }

  get live(): boolean {
    return this.viewIndex === null;
  }

  get moves(): MoveRecord[] {
    return this.session.state.history.actions.map((r) => {
      const d = r.data as { san?: string; from?: string | null; to?: string | null };
      return { ply: r.ply, player: r.player, san: String(d.san ?? ""), from: d.from ?? null, to: d.to ?? null };
    });
  }

  /** Legal actions of the acting player (empty while browsing history or after the game). */
  legal(): GameAction[] {
    if (this.exploring) {
      const t = this.exploreTarget();
      return t && !t.result && !t.pendingChoice ? t.legalActions() : [];
    }
    if (!this.live || this.session.result || this.session.pendingChoice) return [];
    return this.session.legalActions();
  }

  /** Actions a human may take now from a cell, or premove candidates for a waiting human. */
  /**
   * Abilities of the piece on `cell` that have a board interaction (content `interaction`), for the
   * human player to act (none while premoving or exploring).
   */
  pieceAbilitiesAt(cell: string): GameAction[] {
    const s = this.session;
    if (this.exploring || !this.live || s.result || s.pendingChoice) return [];
    const id = s.state.occupancy[cell];
    const owner = id ? s.state.pieces[id]?.owner : undefined;
    if (!owner || !s.actingPlayers().includes(owner) || !this.options.humanPlayers.includes(owner)) return [];
    return s.legalActions(owner).filter((a) => a.kind === "ability" && a.piece === id && interactionOf(s.world, a) !== null);
  }

  targetsFrom(cell: string): { actions: GameAction[]; premove: boolean } {
    if (this.exploring) {
      // Analysis: either side may be moved to try ideas (the game is not changed).
      const t = this.exploreTarget();
      if (!t || t.result || t.pendingChoice) return { actions: [], premove: false };
      const id = t.state.occupancy[cell];
      const owner = id ? t.state.pieces[id]?.owner : undefined;
      if (!owner || !t.actingPlayers().includes(owner)) return { actions: [], premove: false };
      return { actions: t.legalActions(owner).filter((a) => a.from === cell), premove: false };
    }
    const s = this.session;
    if (!this.live || s.result) return { actions: [], premove: false };
    const acting = s.actingPlayers();
    const realId = s.state.occupancy[cell];
    const real = realId ? s.state.pieces[realId] : undefined;
    if (real?.owner && acting.includes(real.owner) && this.options.humanPlayers.includes(real.owner) && !s.pendingChoice) {
      return { actions: s.legalActions(real.owner).filter((a) => a.from === cell), premove: false };
    }
    const view = this.previewState() ?? s.state;
    const pieceId = view.occupancy[cell];
    const piece = pieceId ? view.pieces[pieceId] : undefined;
    if (!piece || !piece.owner) return { actions: [], premove: false };
    // Premove candidates are geometric moves from the position after the queued premoves.
    if (this.canPremove(piece.owner)) return { actions: s.rules.premoves(piece.owner, view).filter((a) => a.from === cell), premove: true };
    return { actions: [], premove: false };
  }

  private previewCache: { key: string; state: GameState | null } = { key: "", state: null };

  /**
   * The position as it will look after the queued premoves (UI-only copy for display and for
   * planning premove chains; never authoritative). Null when nothing is queued.
   */
  previewState(): GameState | null {
    if (!this.premoves.length || !this.live) return null;
    const key = `${this.session.writer.version}|${JSON.stringify(this.premoves)}`;
    if (this.previewCache.key === key) return this.previewCache.state;
    const st = structuredClone(this.session.state);
    const relocate = (pieceId: string, to: string) => {
      const pc = st.pieces[pieceId];
      if (!pc || pc.location !== "board") return;
      // A piece standing on the target stays visible (drawn under the premoved piece): it still
      // belongs to the live position and its owner may still move it.
      if (pc.cell && st.occupancy[pc.cell] === pieceId) delete st.occupancy[pc.cell];
      pc.cell = to;
      st.occupancy[to] = pieceId;
    };
    for (const pm of this.premoves) {
      const id = pm.pieceId ?? st.occupancy[pm.from];
      if (!id) continue;
      for (const pt of pm.partners ?? []) if (pt.pieceId !== id) relocate(pt.pieceId, pt.to);
      relocate(id, pm.to);
    }
    this.previewCache = { key, state: st };
    return st;
  }

  /** Premoves exist only when some opponent is not a local human (engine/online); never in pass-and-play. */
  get premovesAvailable(): boolean {
    return this.options.humanPlayers.length < this.session.state.playerOrder.length;
  }

  canPremove(player: string): boolean {
    if (!this.premovesAvailable) return false;
    const gm = this.session.world.gamemode as { premoves?: { enabled?: boolean } } | null;
    if (gm?.premoves?.enabled === false || this.session.state.options?.premoves === false || !this.options.premovesEnabled) return false;
    return this.options.humanPlayers.includes(player) && !this.session.actingPlayers().includes(player) && !this.session.result;
  }

  get multiplePremoves(): boolean {
    const gm = this.session.world.gamemode as { premoves?: { multiple?: boolean } } | null;
    return gm?.premoves?.multiple !== false; // chains allowed unless the gamemode forbids them
  }

  // ───────────── acting ─────────────

  /** Plays an action (or from/to input). Returns the session result; plays sounds. */
  play(input: MoveInput, opts: { player?: string; choice?: string } = {}): SubmitResult {
    if (this.exploring) return this.explore(input, opts);
    if (this.options.spectator) return { ok: false, error: "You are watching this game." };
    const s = this.session;
    // Playground: a move at an earlier position continues from there (a new line).
    if (this.playground && this.viewIndex !== null) this.jumpTo(this.viewIndex);
    const before = s.state.history.actions.length;
    const r = s.submit(input, opts.player ? { player: opts.player } : {});
    if (!r.ok) {
      this.options.onSound?.("illegal");
      if (r.failed) this.reportFailure(r.error ?? "unknown error");
      this.changed();
      return r;
    }
    if (s.pendingChoice) {
      const forced = opts.choice ?? this.autoChoice();
      if (forced !== undefined) s.resolveChoice(forced);
    }
    this.afterCommit(before);
    return r;
  }

  /** A legal move failed while running (content error) and was undone: tell the player why. */
  private reportFailure(error: string): void {
    this.options.onNotice?.(`⚠ That move failed and was undone — ${error} (details: logs, and the test mode's Why? tab)`, { kind: "error" });
  }

  resolveChoice(value: unknown): SubmitResult {
    const before = this.session.state.history.actions.length;
    // A move variant (movement-rule choice) is played by the answer; other choices follow a move.
    const playsMove = (this.session.pendingChoice as { kind?: string } | null)?.kind === "move";
    const r = this.session.resolveChoice(value);
    if (!r.ok && r.failed) this.reportFailure(r.error ?? "unknown error");
    this.afterCommit(playsMove ? before : before - 1);
    return r;
  }

  /** Auto-queen: only when a queen is among the offered options (spec §39). */
  private autoChoice(): string | undefined {
    if (!this.options.autoQueen) return undefined;
    const pc = this.session.pendingChoice as { kind?: string; options?: { value: unknown }[] } | null;
    if (!pc || pc.kind !== "transformation") return undefined;
    const q = pc.options?.find((o) => typeof o.value === "string" && /(^|[:/])queen$/.test(o.value));
    return q ? String(q.value) : undefined;
  }

  private afterCommit(historyBefore: number): void {
    this.recordSnapshots();
    const last = this.session.state.history.actions.at(-1);
    if (this.session.state.history.actions.length > historyBefore && last) this.cueFor(last.kind, last.data as never);
    this.drainOutputs();
    this.checkResult();
    this.changed();
    this.runPremoves();
  }

  // Undo / redo (local and sandbox games) -----------------------------------------------------

  /** Positions removed by undo, most recent last (each entry: the states undone at once). */
  private redoStack: GameState[][] = [];
  /** Undo is offered in local games: no remote players; with bots, back to the last human move. */
  undoEnabled = true;

  /** The history index undo goes back to, or null when nothing can be undone. */
  private undoTarget(): number | null {
    const acts = this.session.state.history.actions;
    if (!this.undoEnabled || !acts.length || this.snapshots.length !== acts.length + 1) return null;
    const humans = new Set(this.options.humanPlayers);
    // Back to before the last action of a human seat (the bots' replies go with it); without humans, one action.
    let i = acts.length - 1;
    if (humans.size) while (i > 0 && !humans.has(acts[i]!.player ?? "")) i--;
    return i >= 0 && (!humans.size || humans.has(acts[i]!.player ?? "")) ? i : null;
  }

  get canUndo(): boolean {
    return this.undoTarget() !== null && !this.branch;
  }
  get canRedo(): boolean {
    return this.redoStack.length > 0 && !this.branch;
  }

  /**
   * Takes back the last move (complete state: variables, clocks, effects, randomness and pending
   * choices are those of the earlier position). Bots' replies are taken back with the human move.
   */
  undo(): boolean {
    if (this.options.spectator) return false;
    const t = this.undoTarget();
    if (t === null || this.branch) return false;
    this.redoStack.push(this.snapshots.slice(t + 1));
    this.jumpTo(t);
    this.options.onNotice?.("Move taken back");
    return true;
  }

  /** Plays again what the last undo took back (exactly, including random outcomes). */
  redo(): boolean {
    const seg = this.redoStack.pop();
    if (!seg?.length || this.branch) return false;
    const base = this.snapshots.length;
    this.snapshots.push(...seg.map((x) => structuredClone(x)));
    this.session.restoreState(seg[seg.length - 1]!);
    this.afterRestore(base - 1);
    return true;
  }

  private positionCache: { key: string; session: GameSession } | null = null;

  /**
   * A session at the displayed position (the variation's, or the game's at the shown index): for
   * reading the position (opening explorer, legal moves). Never the live session unless it is the
   * live position; do not play moves on it.
   */
  get shownPosition(): GameSession | null {
    if (this.branch) return this.exploreTarget();
    const i = this.displayedIndex;
    if (i >= this.session.state.history.actions.length) return this.session;
    const key = `${i}|${this.session.writer.version}`;
    if (this.positionCache?.key === key) return this.positionCache.session;
    const snap = this.snapshots[i];
    if (!snap) return null;
    const f = this.session.forkWith(snap);
    this.positionCache = { key, session: f };
    return f;
  }

  /** Action keys of the game so far (the current line). */
  get lineKeys(): string[] {
    return this.session.state.history.actions.map((a) => String((a.data as { key?: string }).key ?? ""));
  }

  /**
   * Playground navigation: makes `keys` the current line (moves shared with the current line are
   * kept with their analysis; the rest is played again) and shows position `viewAt` of it.
   */
  followLine(keys: string[], viewAt: number | null = null): boolean {
    const cur = this.lineKeys;
    let same = 0;
    while (same < cur.length && same < keys.length && cur[same] === keys[same]) same++;
    if (same < cur.length) this.jumpTo(same);
    const s = this.session;
    let ok = true;
    for (const k of keys.slice(same)) {
      const player = s.actingPlayers()[0];
      const r = s.submit(k, player ? { player } : {});
      if (!r.ok) {
        ok = false;
        break;
      }
      if (s.pendingChoice) {
        const v = this.autoChoice() ?? (s.pendingChoice as { options?: { value: unknown }[] }).options?.[0]?.value;
        if (v !== undefined) s.resolveChoice(v);
      }
      this.snapshots.push(structuredClone(s.state));
    }
    this.redoStack = [];
    this.lastResult = s.state.result ? JSON.stringify(s.state.result) : null;
    this.viewIndex = viewAt !== null && viewAt < s.state.history.actions.length ? viewAt : null;
    if (this.analysis) this.analysis.focus(this.viewIndex);
    this.changed();
    return ok;
  }

  /** Restores the position after `index` actions and forgets later ones. */
  private jumpTo(index: number): void {
    const snap = this.snapshots[index]!;
    this.snapshots.length = index + 1;
    this.session.restoreState(snap);
    this.afterRestore(index);
  }

  private afterRestore(index: number): void {
    this.viewIndex = null;
    this.premoves = [];
    this.exploreCache = null;
    this.lastResult = this.session.state.result ? JSON.stringify(this.session.state.result) : null;
    this.analysis?.invalidateFrom(index);
    for (const k of [...this.annotations.keys()]) if (k > this.session.state.history.actions.length) this.annotations.delete(k);
    this.changed();
  }

  /**
   * Network games: replaces the position with the host's (after any action, a correction of an
   * optimistic move, or a reconnection). Positions both sides agree on keep their history
   * snapshots; new actions get sounds; premoves continue.
   */
  syncRemote(state: GameState = this.session.state): void {
    const external = state === this.session.state; // already applied to the session (host side)
    const mine = external ? this.snapshots.slice(1).map((x) => x.history.actions.at(-1)!) : this.session.state.history.actions;
    const theirs = state.history.actions;
    let same = 0;
    while (same < mine.length && same < theirs.length && (mine[same]!.data as { key?: string }).key === (theirs[same]!.data as { key?: string }).key) same++;
    const before = mine.length;
    if (!external) this.session.restoreState(state);
    if (same < this.snapshots.length - 1) {
      this.snapshots.length = same + 1;
      this.analysis?.invalidateFrom(same);
    }
    this.recordSnapshots();
    const last = theirs.at(-1);
    if (theirs.length > Math.max(before, same) && last) this.cueFor(last.kind, last.data as never);
    this.drainOutputs();
    this.checkResult();
    this.changed();
    this.runPremoves();
  }

  /** History of a loaded game: the position after each recorded action (index 0 = start). */
  seedHistory(states: GameState[]): void {
    if (states.length !== this.session.state.history.actions.length + 1) throw new Error("History does not match the game");
    this.snapshots.length = 0;
    this.snapshots.push(...states);
    this.redoStack = [];
    this.changed();
  }

  // Annotations ---------------------------------------------------------------------------------

  /** Comments on positions: index = the position after that many actions. */
  readonly annotations = new Map<number, string>();

  annotate(index: number, text: string): void {
    if (text.trim()) this.annotations.set(index, text.trim());
    else this.annotations.delete(index);
    this.changed();
  }

  /** snapshots[i] = position after i recorded actions. */
  private recordSnapshots(): void {
    this.redoStack = [];
    const n = this.session.state.history.actions.length;
    const snap = structuredClone(this.session.state);
    for (let i = Math.min(this.snapshots.length, n); i <= n; i++) this.snapshots[i] = snap;
    this.snapshots[n] = snap;
    this.snapshots.length = n + 1;
    this.viewIndex = null;
  }

  private cueFor(kind: string, d: { tags?: string[]; captures?: string[]; choices?: Record<string, string>; san?: string }): void {
    const cue = this.options.onSound;
    if (!cue) return;
    if (this.session.result) return; // the end sound follows
    if (kind === "ability") return cue("ability");
    const san = d.san ?? "";
    if (/[+#]$/.test(san)) return cue("check");
    if (Object.keys(d.choices ?? {}).length || /=/.test(san)) return cue("promote");
    if ((d.tags ?? []).includes("castling")) return cue("castle");
    if ((d.captures ?? []).length) return cue("capture");
    cue("move");
  }

  private checkResult(): void {
    const r = this.session.state.result ? JSON.stringify(this.session.state.result) : null;
    if (r && r !== this.lastResult) {
      this.premoves = [];
      this.options.onSound?.("end");
    }
    this.lastResult = r;
  }

  private drainOutputs(): void {
    const out = this.session.outputs.splice(0);
    for (const o of out) {
      const text = typeof o.data.text === "string" ? o.data.text : null;
      if ((o.kind === "message" || o.kind === "notification") && text) {
        const important = o.data.importance === "important" || (o.kind === "notification" && o.data.importance !== "info");
        this.options.onNotice?.(text, {
          kind: important ? "important" : "message",
          ...(typeof o.data.title === "string" && o.data.title ? { title: o.data.title } : {}),
          ...(typeof o.data.durationMs === "number" ? { durationMs: o.data.durationMs } : {}),
          ...(o.data.untilDismissed === true ? { sticky: true } : {}),
        });
      }
      if (o.kind === "sound" || o.kind === "notification") this.options.onSound?.("notify");
      if (o.kind === "visual") this.playVisual(o);
    }
  }

  // ───────────── visuals (content-defined feedback; never authoritative) ─────────────

  /** Visuals playing now (the board and the screen draw them; they expire by themselves). */
  activeVisuals: ActiveVisual[] = [];
  private visualSeq = 0;

  /** Shows a visual: it is dropped for this screen's viewer when it touches something they may not see. */
  playVisual(item: PresentationItem): void {
    let d = item.data as VisualData;
    if (this.options.visualFilter && !this.options.visualFilter(d)) return;
    // Cards with text stay long enough to read (the player's settings scale it); effects keep their own time.
    const card = d.style === "popup" || d.style === "flip";
    const timing = this.options.noticeTiming?.();
    const sticky = card && (d.untilDismissed === true || !!timing?.noticeKeep);
    if (card) d = { ...d, durationMs: Math.round(cardDuration([d.title, d.text].filter(Boolean).join(" "), Math.max(50, Number(d.durationMs ?? 900)), timing ?? { noticeScale: 1 })), ...(sticky ? { untilDismissed: true } : {}) };
    const ms = Math.max(50, Number(d.durationMs ?? 900)) + Math.max(0, Number(d.delayMs ?? 0));
    const v: ActiveVisual = { id: ++this.visualSeq, startedAt: Date.now(), data: d };
    this.activeVisuals = [...this.activeVisuals.filter((x, i, a) => x.data.untilDismissed === true || i >= a.length - 24), v];
    if (typeof d.sound === "string" && d.sound) this.options.onSound?.(d.sound as never);
    // Pop-ups and coin flips also leave a line in the messages (for players who missed them).
    if (card && (d.text || d.title)) this.options.onNotice?.([d.title, d.text].filter(Boolean).join(": "), { kind: "event" });
    if (!sticky)
      setTimeout(() => {
        this.activeVisuals = this.activeVisuals.filter((x) => x.id !== v.id);
        this.changed();
      }, ms + 60);
    this.changed();
  }

  /** Closes a visual (pop-ups that stay until dismissed, or any card the player closes). */
  dismissVisual(id: number): void {
    this.activeVisuals = this.activeVisuals.filter((x) => x.id !== id);
    this.changed();
  }

  /** The visuals of the action that led to the shown position (replay browsing shows them again). */
  visualsOfIndex(index: number): PresentationItem[] {
    const recs = this.session.state.history.actions;
    const rec = recs[index - 1];
    if (!rec) return [];
    const next = recs[index]?.ply ?? Infinity;
    return this.session.presentationLog.filter((x) => x.kind === "visual" && (x.ply ?? -1) >= rec.ply && (x.ply ?? -1) < next);
  }

  // ───────────── premoves ─────────────

  queuePremove(p: Premove): void {
    if (!this.canPremove(p.player)) return;
    if (this.multiplePremoves) this.premoves.push(p);
    else this.premoves = [...this.premoves.filter((x) => x.player !== p.player), p];
    this.options.onSound?.("premove");
    this.changed();
  }

  cancelPremoves(player?: string): void {
    this.premoves = player ? this.premoves.filter((p) => p.player !== player) : [];
    this.changed();
  }

  /** Executes queued premoves of the acting player, validated against the authoritative state. */
  runPremoves(): void {
    const s = this.session;
    for (let guard = 0; guard < 64; guard++) {
      if (s.result || s.pendingChoice) return;
      const acting = s.actingPlayers();
      const idx = this.premoves.findIndex((p) => acting.includes(p.player));
      if (idx < 0) return;
      const p = this.premoves[idx]!;
      this.premoves.splice(idx, 1);
      const legal = s.legalActions(p.player).filter((a) => a.from === p.from && (a.to === p.to || a.candidate?.partners.some((x) => x.from === p.to)));
      if (legal.length === 0) {
        // Illegal now: cancel this and the player's later premoves (spec §29).
        this.premoves = this.premoves.filter((x) => x.player !== p.player);
        this.changed();
        return;
      }
      const choice = p.choice ?? this.autoChoice();
      const pick = choice ? legal.find((a) => Object.values(a.choices ?? {}).includes(choice)) ?? legal[0]! : legal[0]!;
      const needsChoice = legal.length > 1 && !choice;
      const before = s.state.history.actions.length;
      const r = needsChoice ? s.submit({ from: p.from, to: p.to }, { player: p.player, premove: true }) : s.submit(pick.key, { player: p.player, premove: true });
      if (!r.ok) {
        this.premoves = this.premoves.filter((x) => x.player !== p.player);
        this.changed();
        return;
      }
      this.afterCommitNoPremoves(before);
    }
  }

  private afterCommitNoPremoves(_before: number): void {
    this.recordSnapshots();
    const last = this.session.state.history.actions.at(-1);
    if (last) this.cueFor(last.kind, last.data as never);
    this.drainOutputs();
    this.checkResult();
    this.changed();
  }

  // ───────────── game-level commands ─────────────

  resign(player: string): void {
    this.session.resign(player);
    this.checkResult();
    this.changed();
  }
  offerDraw(player: string): void {
    this.session.offerDraw(player);
    this.options.onNotice?.(`${this.playerName(player)} offers a draw`);
    this.changed();
  }
  respondToDraw(player: string, accept: boolean): void {
    this.session.respondToDraw(player, accept);
    this.checkResult();
    this.changed();
  }
  claimDraw(player: string): void {
    this.session.claimDraw(player);
    this.checkResult();
    this.changed();
  }

  /** Advances clocks; call from a timer. */
  tick(): void {
    const s = this.session;
    if (!s.clocks.enabled() || s.result) return;
    s.tick();
    for (const p of s.actingPlayers()) {
      const rem = s.clocks.remaining(p);
      if (rem !== null && rem <= this.options.lowTimeMs && !this.lowTimeWarned.has(p)) {
        this.lowTimeWarned.add(p);
        this.options.onSound?.("lowTime");
      }
    }
    this.checkResult();
    this.changed();
  }

  view(index: number | null): void {
    if (this.branch) {
      this.branch.analysis?.detach();
      this.branch = null;
      this.exploreCache = null;
      this.syncAnalysis();
    }
    if (index !== null && (index < 0 || index >= this.snapshots.length - 1)) index = null;
    const forward = index !== null && index === (this.viewIndex ?? Infinity) + 1;
    this.viewIndex = index;
    // Stepping forward through a game shows what happened in that move again.
    if (forward && index !== null) for (const v of this.visualsOfIndex(index)) this.playVisual(v);
    // Analysis follows the displayed position (outdated requests are cancelled by the service).
    if (this.analysis && this.analysisMode) this.analysis.focus(index);
    this.changed();
  }

  /** Index (actions played) of the displayed position. */
  get displayedIndex(): number {
    return this.viewIndex ?? this.session.state.history.actions.length;
  }

  playerName(id: string): string {
    if (this.playerDisplay(id).showName === false) return "a player";
    return this.session.state.players[id]?.name ?? id;
  }

  /** The player's display settings (player definition `display`). */
  playerDisplay(id: string): { hidden?: boolean; showName?: boolean; showCapturedPieces?: boolean; piecesCountAsCaptured?: boolean } {
    const defId = this.session.state.players[id]?.definition;
    return ((defId ? this.session.world.snapshot.definitions[defId]?.display : undefined) ?? {}) as never;
  }

  /** Players shown in the interface (not `display.hidden`), in turn order. */
  get shownPlayers(): string[] {
    return this.session.state.playerOrder.filter((p) => !this.playerDisplay(p).hidden);
  }

  /** Captured pieces grouped by the player who captured them. */
  capturedBy(player: string): PieceInstance[] {
    if (this.playerDisplay(player).showCapturedPieces === false) return [];
    return Object.values(this.displayState.pieces).filter((p) => p.location === "captured" && p.heldBy === player && (!p.owner || this.playerDisplay(p.owner).piecesCountAsCaptured !== false));
  }

  /** On-board material per player (effect-aware values via the expression host). */
  material(player: string): number {
    const st = this.displayState;
    let sum = 0;
    for (const p of Object.values(st.pieces)) {
      if (p.location !== "board" || p.owner !== player) continue;
      const t = this.session.world.pieceType(p.type);
      // The gamemode's piece values count here, as for the engines.
      if (!t.royal) sum += pieceTypeValue(this.session.world, p);
    }
    return sum;
  }
}

/** A visual's data as the showVisual action produced it (see VISUAL_SPEC_PROPS). */
export interface VisualData {
  style?: string;
  cells?: string[];
  pieces?: string[];
  from?: string | null;
  to?: string | null;
  text?: string;
  title?: string;
  result?: unknown;
  players?: string[];
  durationMs?: number;
  delayMs?: number;
  [k: string]: unknown;
}
export interface ActiveVisual {
  id: number;
  startedAt: number;
  data: VisualData;
}
