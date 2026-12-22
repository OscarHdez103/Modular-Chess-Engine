/**
 * Drives bot-controlled players (spec §27 R27.42–R27.43, §28): when a bot is to act it asks its
 * engine asynchronously, then plays the selected action through the caller (which submits it to
 * the authoritative session). Requests are cancellable, time out, and results that arrive for a
 * position that no longer exists are discarded (stale-result rejection). Nothing runs once the
 * game has a result.
 *
 * Strength can change during a game (R27.17, R27.38): before every search the seat's settings are
 * recomputed from the profile's `dynamic` expressions and from the player's engine-scope
 * variables (`targetElo`, `depth`, `timeMs`, `nodes`, `randomness`), which rules can
 * change with the setEngineSettings action.
 */
import type { JsonObject, JsonValue } from "../core/json.js";
import { bookMove, openingConfig } from "./openings.js";
import { log } from "../core/log.js";
import { makeRef } from "../expressions/values.js";
import { matchesSelector, type PieceSelector } from "../rules/compile.js";
import type { GameAction } from "../rules/types.js";
import type { GameSession } from "../session/session.js";
import { botSettings, selectAction, type BotSettings, type SelectionContext, type Strength } from "./bots.js";
import { EngineAbortedError, type EngineProvider, type RankedAction, type SearchResult } from "./types.js";

export interface BotSeat {
  player: string;
  engineId: string;
  engine: JsonObject;
  profileId: string;
  profile: JsonObject;
  strength: Strength;
  /** Settings at the start of the game (before dynamic changes). */
  settings: BotSettings;
  provider: EngineProvider;
  /** Last search score (centipawns, bot's view) for $evaluation in dynamic expressions. */
  lastScore?: number;
}

export interface RunnerHooks {
  /** Plays an action for a bot; returns false if the session rejected it. */
  play(key: string, player: string): boolean;
  /** Answers a pending choice for a bot. */
  choose(value: unknown): void;
  onThinking?(player: string | null): void;
  onError?(player: string, message: string): void;
  /** Called after each bot decision (for logs and the "why" view). */
  onDecision?(player: string, info: { key: string; settings: BotSettings; result: SearchResult }): void;
}

export function makeSeat(player: string, engineId: string, engine: JsonObject, profileId: string, profile: JsonObject, provider: EngineProvider, strength: Strength = {}): BotSeat {
  const st: Strength = strength;
  return { player, engineId, engine, profileId, profile, strength: st, settings: botSettings(engine, profile, st), provider };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const ENGINE_VARS = ["targetElo", "depth", "timeMs", "nodes", "randomness"] as const;

/** Settings for this move: profile → dynamic expressions → engine-scope variables set by rules. */
export function currentSettings(session: GameSession, seat: BotSeat): BotSettings {
  const dyn = (seat.profile.dynamic ?? {}) as Record<string, unknown>;
  const vars = (session.state.vars.engine[seat.player] ?? {}) as Record<string, JsonValue>;
  if (!Object.keys(dyn).length && !ENGINE_VARS.some((k) => vars[k] !== undefined && vars[k] !== seat.strength[k as keyof Strength])) return seat.settings;
  const values: Record<string, unknown> = {};
  if (Object.keys(dyn).length) {
    const ev = session.world.evaluator(session.state, { purity: "pure" });
    const opp = session.state.playerOrder.find((p) => p !== seat.player) ?? null;
    const bindings = {
      state: makeRef("state", "state"),
      params: session.state.params,
      player: makeRef("player", seat.player),
      opponent: opp ? makeRef("player", opp) : null,
      evaluation: seat.lastScore ?? (vars.evaluation as number | undefined) ?? 0,
    };
    for (const [k, expr] of Object.entries(dyn)) {
      try {
        values[k] = ev.evaluate(expr, bindings);
      } catch {
        /* a failing expression keeps the profile value */
      }
    }
  }
  for (const k of ENGINE_VARS) if (typeof vars[k] === "number") values[k] = vars[k];
  const strength: Strength = { ...seat.strength };
  if (typeof values.targetElo === "number") strength.elo = values.targetElo;
  if (values.targetElo === "max") strength.elo = "max";
  const profile: JsonObject = { ...seat.profile };
  const limits = { ...((profile.limits ?? {}) as JsonObject) };
  for (const k of ["depth", "timeMs", "nodes"] as const) if (typeof values[k] === "number") limits[k] = Math.max(1, Math.round(values[k] as number));
  if (Object.keys(limits).length) profile.limits = limits;
  if (typeof values.randomness === "number") profile.randomness = Math.max(0, Math.min(1, values.randomness));
  return botSettings(seat.engine, profile, strength);
}

export class BotRunner {
  private seq = 0;
  private inflight: { id: number; controller: AbortController; player: string; position: string } | null = null;
  paused = false;
  /** Minimum time between bot actions (playback speed, ms). */
  minIntervalMs = 0;
  /** When paused, allow exactly one more bot action (step). */
  private stepping = false;
  private lastActionAt = 0;
  /** Actions the rules rejected in a position (never submitted again there). */
  private rejected = new Map<string, Set<string>>();
  /** Searches whose choice was rejected, per position (bounded recovery). */
  static readonly MAX_SEARCHES_AFTER_REJECTION = 2;

  constructor(
    private readonly session: GameSession,
    readonly seats: Map<string, BotSeat>,
    private readonly hooks: RunnerHooks,
    private readonly opts: { defaultTimeoutMs?: number; opponentLoss?: (player: string) => number | null } = {},
  ) {}

  get thinking(): string | null {
    return this.inflight?.player ?? null;
  }

  /** Position identity for stale-result checks (clock ticks do not change it). */
  private positionKey(): string {
    const s = this.session.state;
    // The placement is part of it: after an undo, a different move reaches the same ply count,
    // and a search (or rejected actions) of the old position must not carry over.
    return `${s.history.actions.length}|${s.control.ply}|${s.control.currentPlayer}|${s.control.pendingChoice ? "c" : ""}|${s.result ? "end" : ""}|${this.session.positionKey()}`;
  }

  /** Plays one bot action even while paused (engine-versus-engine stepping). */
  step(): void {
    this.stepping = true;
    this.poke();
  }

  poke(): void {
    const s = this.session;
    if (s.result) {
      // The game is over (checkmate, draw, resignation, time …): stop any search in progress.
      if (this.inflight) this.cancel();
      return;
    }
    if (this.inflight && this.inflight.position !== this.positionKey()) this.cancel();
    if (this.inflight) return;
    if (this.paused && !this.stepping) return;
    const pc = s.pendingChoice as { player?: string; options?: { value: unknown }[] } | null;
    if (pc) {
      if (pc.player && this.seats.has(pc.player) && pc.options?.length) this.hooks.choose(pc.options[0]!.value);
      return;
    }
    const player = s.actingPlayers().find((p) => this.seats.has(p));
    if (!player) return;
    const here = this.positionKey();
    const bad = this.rejected.get(here);
    // Actions are regenerated for every search; those the rules already rejected here are excluded.
    const legalNow = s.legalActions(player).filter((a) => !bad?.has(a.key));
    if (!legalNow.length) {
      if (bad?.size && !bad.has("")) {
        bad.add(""); // reported once
        this.hooks.onError?.(player, "Every legal action was rejected by the rules in this position; the bot stops");
      }
      return; // the rules resolve positions without legal actions; never search them
    }
    if (bad && bad.size > BotRunner.MAX_SEARCHES_AFTER_REJECTION) return void this.recover(player);
    this.stepping = false;
    const seat = this.seats.get(player)!;
    let settings = currentSettings(s, seat);
    // Opening books serve bots that play their best; challenge strategies follow their own rule
    // (unless their profile names books explicitly).
    const named = ((seat.profile.openings as { books?: unknown[] } | undefined)?.books?.length ?? 0) > 0;
    const openings = settings.strategy === "best" || named ? openingConfig(seat.profile) : null;
    const ply = s.state.history.actions.length;
    const bookKey = openings ? bookMove(s, openings.books, `${JSON.stringify(s.state.rng)}|${ply}|${player}|book`) : null;
    if (openings && ply < openings.plies) settings = { ...settings, openingTolerance: openings.tolerance, multiPV: Math.max(settings.multiPV, 4) };
    const id = ++this.seq;
    const controller = new AbortController();
    const position = this.positionKey();
    this.inflight = { id, controller, player, position };
    const lim = settings.limits;
    const timeout = setTimeout(() => controller.abort(), lim.timeMs ? lim.timeMs * 3 + 3000 : (this.opts.defaultTimeoutMs ?? 30_000));
    this.hooks.onThinking?.(player);
    const started = Date.now();
    const current = () => this.inflight?.id === id && this.positionKey() === position && !this.session.result;
    const finish = () => {
      clearTimeout(timeout);
      if (this.inflight?.id === id) this.inflight = null;
      this.hooks.onThinking?.(null);
    };
    const fallback = (message: string) => {
      // Error recovery: report, then play a legal action so the game is not stuck.
      this.hooks.onError?.(player, message);
      finish();
      this.recover(player);
    };
    const search = bookKey ? Promise.resolve({ ranked: [], depth: 0, nodes: 0, provider: "book", best: bookKey }) : this.analyse(seat, settings, player, legalNow, controller.signal);
    search
      .then(async (res) => {
        if (!current()) return finish();
        const wait = Math.max(settings.thinkDelayMs - (Date.now() - started), this.minIntervalMs - (Date.now() - this.lastActionAt));
        if (wait > 0) await sleep(wait);
        if (!current()) return finish();
        const rejectedHere = this.rejected.get(position);
        const legal = this.session.legalActions(player).filter((a) => !rejectedHere?.has(a.key));
        if (res.ranked[0]) seat.lastScore = res.ranked[0].score;
        const ranked = rejectedHere ? res.ranked.filter((r) => !rejectedHere.has(r.key)) : res.ranked;
        const key = bookKey && legal.some((a) => a.key === bookKey) ? bookKey : selectAction(settings, ranked, legal, `${JSON.stringify(this.session.state.rng)}|${this.session.state.control.ply}|${player}`, { ...this.context(player, settings), ...(res.best && !rejectedHere?.has(res.best) ? { engineChoice: res.best } : {}) });
        finish();
        if (!key) return;
        const why = key === bookKey ? "opening book" : key === res.best ? `engine choice (${settings.strategy})` : key === res.ranked[0]?.key ? `top line (${settings.strategy})` : `${settings.strategy}${settings.randomness ? `, mistake rate ${settings.randomness}` : ""}`;
        log("bot", "debug", `${player}: ${key} — ${why}; ${res.ranked.slice(0, 3).map((r) => `${r.key} ${r.score}`).join(", ")} · depth ${res.depth}`);
        this.hooks.onDecision?.(player, { key, settings, result: res });
        if (!this.play(key, player)) this.reject(position, player, key);
      })
      .catch((e: unknown) => {
        if (e instanceof EngineAbortedError || controller.signal.aborted) {
          const timedOut = this.inflight?.id === id && current();
          finish();
          if (timedOut) fallback("The engine did not answer in time");
          return;
        }
        if (!current()) return finish();
        fallback(e instanceof Error ? e.message : String(e));
      });
  }

  /** Records a rejected action and tries again (a new search without it, bounded). */
  private reject(position: string, player: string, key: string): void {
    const set = this.rejected.get(position) ?? new Set<string>();
    set.add(key);
    this.rejected.set(position, set);
    if (this.rejected.size > 50) this.rejected.delete(this.rejected.keys().next().value!);
    this.hooks.onError?.(player, `The rules rejected the engine's action ${key}; choosing another (${set.size})`);
    log("bot", "warn", `${player}: action ${key} rejected in this position (${set.size} so far)`);
    setTimeout(() => this.poke(), 0);
  }

  /** Plays the first legal action the rules accept (bounded; rejected ones are remembered). */
  private recover(player: string): void {
    const position = this.positionKey();
    const bad = this.rejected.get(position) ?? new Set<string>();
    this.rejected.set(position, bad);
    for (const a of this.session.legalActions(player).slice(0, 64)) {
      if (this.session.result) return;
      if (bad.has(a.key)) continue;
      if (this.play(a.key, player)) return;
      bad.add(a.key);
      log("bot", "warn", `${player}: fallback action ${a.key} rejected`);
    }
    this.hooks.onError?.(player, "No legal action was accepted by the rules; the bot stops in this position");
  }

  private play(key: string, player: string): boolean {
    this.lastActionAt = Date.now();
    return this.hooks.play(key, player);
  }

  /** One search, or one per candidate group (piece-specific settings) merged into a single ranking. */
  private async analyse(seat: BotSeat, settings: BotSettings, player: string, legal: GameAction[], signal: AbortSignal): Promise<SearchResult> {
    const s = this.session;
    const base = {
      session: s,
      player,
      multiPV: settings.multiPV,
      ...(settings.targetElo !== undefined ? { targetElo: settings.targetElo } : {}),
      ...(settings.evaluation ? { evaluation: settings.evaluation } : {}),
      signal,
    };
    if (settings.strategy === "random" && !settings.randomness) return { ranked: [], depth: 0, nodes: 0, provider: seat.engineId }; // no search needed
    if (!settings.candidateGroups?.length) return seat.provider.analyse({ ...base, limits: settings.limits });
    const ranked: RankedAction[] = [];
    let depth = 0;
    let nodes = 0;
    const assigned = new Set<string>();
    const groups = [...settings.candidateGroups, { pieces: undefined, limits: settings.limits }];
    for (const g of groups) {
      const keys = legal
        .filter((a) => !assigned.has(a.key))
        .filter((a) => {
          if (g.pieces === undefined) return true;
          const p = a.piece ? s.state.pieces[a.piece] : undefined;
          return !!p && matchesSelector(g.pieces as PieceSelector, p, s.world.pieceType(p.type).tags);
        })
        .map((a) => a.key);
      if (!keys.length) continue;
      for (const k of keys) assigned.add(k);
      const r = await seat.provider.analyse({ ...base, limits: { ...settings.limits, ...(g.limits ?? {}) }, multiPV: Math.max(base.multiPV, 1), restrictTo: keys });
      ranked.push(...r.ranked.filter((x) => keys.includes(x.key)));
      depth = Math.max(depth, r.depth);
      nodes += r.nodes;
    }
    ranked.sort((a, b) => b.score - a.score);
    return { ranked, depth, nodes, provider: seat.engineId };
  }

  private context(player: string, settings: BotSettings): SelectionContext {
    const s = this.session;
    const ctx: SelectionContext = {
      captureValue: (a) => a.captures.reduce((n, id) => n + (s.state.pieces[id] ? s.rules.materialValue(id) : 0), 0),
      opponentLoss: this.opts.opponentLoss?.(player) ?? lastOpponentLoss(s, player),
    };
    const bindingsFor = (a: GameAction) => {
      const p = a.piece ? s.state.pieces[a.piece] : undefined;
      return {
        state: makeRef("state", "state"),
        params: s.state.params,
        player: makeRef("player", player),
        action: { kind: a.kind, piece: a.piece ?? null, from: a.from ?? null, to: a.to ?? null, tags: a.tags, captures: a.captures } as unknown as JsonValue,
        piece: p ? makeRef("piece", p.id) : null,
        destination: a.to ? makeRef("cell", a.to) : null,
      };
    };
    if (settings.preference !== undefined) {
      const ev = s.world.evaluator(s.state, { purity: "pure" });
      ctx.preference = (a) => {
        try {
          const v = ev.evaluate(settings.preference, bindingsFor(a));
          return typeof v === "number" ? v : v === true ? 1 : 0;
        } catch {
          return 0;
        }
      };
    }
    if (settings.condition !== undefined) {
      const ev = s.world.evaluator(s.state, { purity: "pure" });
      const expr = s.world.expandCondition(settings.condition);
      ctx.condition = (a) => {
        try {
          return ev.evaluate(expr, bindingsFor(a)) === true;
        } catch {
          return false;
        }
      };
    }
    return ctx;
  }

  cancel(): void {
    const f = this.inflight;
    this.inflight = null;
    f?.controller.abort();
    this.hooks.onThinking?.(null);
  }

  dispose(): void {
    this.cancel();
    for (const s of new Set([...this.seats.values()].map((x) => x.provider))) s.dispose();
  }
}

/** Centipawn loss of the most recent analysed action by another player (move-quality imitation). */
export function lastOpponentLoss(s: GameSession, player: string): number | null {
  const a = s.state.history.actions;
  for (let i = a.length - 1; i >= 0; i--) {
    if (a[i]!.player && a[i]!.player !== player) return a[i]!.analysis?.loss ?? null;
  }
  return null;
}

export { bookMove, openingConfig } from "./openings.js";
