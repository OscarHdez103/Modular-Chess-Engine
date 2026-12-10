/**
 * Control and game flow (spec §21): a declarative state machine of phases with turn order,
 * actions per turn, extra/skipped turns, rounds, eliminated-player skipping, shared team turns,
 * simultaneous phases, automatic phases and conditional transitions.
 *
 * Nothing is chess-specific: "White moves first, players alternate, one move per turn" is the
 * standard control definition in content.
 */
import type { ActionExecutor } from "../actions/executor.js";
import type { ActionHost, ControlApi } from "../actions/types.js";
import { EngineError } from "../core/errors.js";
import type { JsonObject, JsonValue } from "../core/json.js";
import { isDynamic } from "../expressions/syntax.js";
import { makeRef, refId } from "../expressions/values.js";
import type { EffectSystem } from "../effects/system.js";

export interface PhaseDef {
  id: string;
  permits?: string[];
  actionsPerTurn?: unknown;
  simultaneous?: boolean;
  conflict?: "firstWins" | "cancelConflicting" | "random";
  entryActions?: unknown[];
  exitActions?: unknown[];
  automatic?: unknown[];
  transitions?: { to: string; when?: unknown; at?: string }[];
}

interface Machine {
  extraTurns: Record<string, number>;
  skipTurns: Record<string, number>;
  allowed: number;
  round: number;
  turnEndRequested: boolean;
  buffer: Record<string, JsonValue>;
  [k: string]: JsonValue;
}

export interface ControlRuntime {
  host: ActionHost;
  executor: ActionExecutor;
  effects: EffectSystem;
}

const STATE_REF = makeRef("state", "state");

export class ControlSystem implements ControlApi {
  private readonly phases: PhaseDef[];

  constructor(private readonly rt: ControlRuntime, readonly def: JsonObject) {
    const phases = (def.phases as unknown as PhaseDef[] | undefined) ?? [];
    this.phases = phases.length ? phases : [{ id: "play", permits: ["move", "drop", "ability", "pass"] }];
  }

  private get state() {
    return this.rt.host.state;
  }
  private get w() {
    return this.rt.host.writer;
  }
  private machine(): Machine {
    return this.state.control.machine as unknown as Machine;
  }
  private setMachine<K extends keyof Machine>(k: K, v: Machine[K]): void {
    this.w.set(this.state.control.machine as unknown as Machine, k, v);
  }

  phase(): PhaseDef {
    const id = this.state.control.phase;
    return this.phases.find((p) => p.id === id) ?? this.phases[0]!;
  }

  permits(): ReadonlySet<string> {
    return new Set(this.phase().permits ?? ["move", "drop", "ability", "pass"]);
  }

  private bindings(player: string | null): Record<string, unknown> {
    return { state: STATE_REF, params: this.state.params, player: player ? makeRef("player", player) : null };
  }

  private evalPure(expr: unknown, player: string | null): unknown {
    if (!isDynamic(expr)) return expr;
    return this.rt.host.world.evaluator(this.state, { purity: "pure" }).evaluate(expr, this.bindings(player));
  }

  private evalEffectful(expr: unknown, player: string | null): unknown {
    if (!isDynamic(expr)) return expr;
    return this.w.withRng((rng) => this.rt.host.world.evaluator(this.state, { purity: "effectful", writer: this.w, rng }).evaluate(expr, this.bindings(player)));
  }

  private active(p: string): boolean {
    return this.state.players[p]?.status === "active";
  }

  /** Initialises turn order, first player and phase, then starts the first turn. */
  start(firstOverride?: string): void {
    const s = this.state;
    const w = this.w;
    w.set(s.control, "machine", { extraTurns: {}, skipTurns: {}, allowed: 1, round: 1, turnEndRequested: false, buffer: {} });
    let order = [...s.playerOrder];
    if (this.def.turnOrder !== undefined) {
      const v = this.evalEffectful(this.def.turnOrder, null);
      if (!Array.isArray(v)) throw new EngineError("control.turn-order", "turnOrder must produce a list of players");
      order = v.map((x) => String(refId(x)));
    }
    if (this.def.orderMode === "reverse") order.reverse();
    if (this.def.orderMode === "randomEachRound") order = w.withRng((rng) => rng.shuffle(order));
    for (const p of order) if (!s.players[p]) throw new EngineError("control.turn-order", `Turn order names unknown player "${p}"`);
    w.set(s.control, "turnOrder", order);
    let first: string | null = order[0] ?? null;
    if (this.def.initialPlayer !== undefined) first = refId(this.evalEffectful(this.def.initialPlayer, null)) ?? null;
    if (!first || !s.players[first]) throw new EngineError("control.initial-player", `Initial player "${first}" is not a player of this game`);
    // The first player opens the round: rotate the cyclic order so rounds are complete.
    const at = order.indexOf(first);
    if (at > 0) w.set(s.control, "turnOrder", [...order.slice(at), ...order.slice(0, at)]);
    w.set(s.control, "phase", (this.def.initialPhase as string | undefined) ?? this.phases[0]!.id);
    this.rt.host.emit("game.started", "after", {});
    this.enterPhase(this.phase());
    let start: string = firstOverride ?? first;
    if (!this.active(start)) start = this.nextFrom(start, false) ?? start;
    this.beginTurn(start, true);
  }

  private beginTurn(player: string, first = false): void {
    const s = this.state;
    const w = this.w;
    w.set(s.control, "currentPlayer", player);
    if (!first) w.set(s.control, "turnNumber", s.control.turnNumber + 1);
    w.set(s.control, "actionsThisTurn", 0);
    const ps = s.players[player];
    if (ps) w.set(ps, "turnsTaken", (ps.turnsTaken ?? 0) + 1);
    this.setMachine("turnEndRequested", false);
    this.setMachine("buffer", {});
    let allowed = Number(this.evalPure(this.phase().actionsPerTurn ?? this.def.actionsPerTurn ?? 1, player));
    if (!Number.isInteger(allowed) || allowed < 1) throw new EngineError("control.actions-per-turn", `actionsPerTurn must be a positive integer (got ${allowed})`);
    for (const m of this.rt.effects.playerModifiers(player)) if (m.type === "extraActions") allowed += Number(m.delta ?? 1);
    this.setMachine("allowed", Math.max(1, allowed));
    this.rt.host.emit("turn.started", "after", { player: makeRef("player", player) });
    this.transitions("turnStart");
  }

  /** Actions still allowed in the current turn. */
  remainingActions(): number {
    return this.machine().allowed - this.state.control.actionsThisTurn;
  }

  /** Bookkeeping after a committed action. Returns true if the turn advanced. */
  afterAction(consumesTurn: boolean): boolean {
    const s = this.state;
    if (consumesTurn) this.w.set(s.control, "actionsThisTurn", s.control.actionsThisTurn + 1);
    this.rt.effects.advance("plies");
    if (s.control.pendingChoice !== null || s.result) return false;
    this.transitions("afterAction");
    if (s.result) return false;
    if (this.machine().turnEndRequested || s.control.actionsThisTurn >= this.machine().allowed) {
      this.finishTurn();
      return true;
    }
    return false;
  }

  /** Ends the current turn now. */
  endTurn(): void {
    this.setMachine("turnEndRequested", true);
  }

  finishTurn(): void {
    const s = this.state;
    const cur = s.control.currentPlayer;
    if (cur) this.rt.host.emit("turn.ended", "after", { player: makeRef("player", cur) });
    this.rt.effects.advance("turns");
    this.rt.effects.advance("ownerTurns", { player: cur });
    this.rt.effects.advance("ms");
    this.transitions("turnEnd");
    if (s.result) return;
    this.w.set(s.vars, "turn", {});
    const extra = cur ? this.machine().extraTurns[cur] ?? 0 : 0;
    if (cur && extra > 0 && this.active(cur)) {
      this.setMachine("extraTurns", { ...this.machine().extraTurns, [cur]: extra - 1 });
      this.beginTurn(cur);
      return;
    }
    const next = cur ? this.nextFrom(cur, true) : null;
    if (!next) {
      this.w.set(s.control, "currentPlayer", null);
      return;
    }
    this.beginTurn(next);
  }

  /**
   * The current player is no longer active (eliminated between turns, e.g. checkmated in a game of
   * more than two players): play passes to the next player the turn order allows. Returns true if
   * the turn moved on.
   */
  passFromInactive(): boolean {
    const s = this.state;
    const cur = s.control.currentPlayer;
    if (!cur || s.result || this.active(cur) || this.def.skipEliminated === false) return false;
    this.setMachine("turnEndRequested", false);
    const next = this.nextFrom(cur, true);
    if (!next) this.w.set(s.control, "currentPlayer", null);
    else this.beginTurn(next);
    return true;
  }

  /** Next player after `from` in turn order, skipping inactive and skip-turn players. */
  private nextFrom(from: string, emitRounds: boolean): string | null {
    const s = this.state;
    const order = s.control.turnOrder;
    if (order.length === 0) return null;
    let idx = order.indexOf(from);
    const skipEliminated = this.def.skipEliminated !== false;
    for (let guard = 0; guard < order.length * 4 + 4; guard++) {
      idx++;
      if (idx >= order.length) {
        idx = 0;
        if (emitRounds) this.wrapRound();
        if (s.result) return null;
      }
      const p = s.control.turnOrder[idx]!;
      if (skipEliminated && !this.active(p)) continue;
      const skip = this.machine().skipTurns[p] ?? 0;
      if (skip > 0) {
        this.setMachine("skipTurns", { ...this.machine().skipTurns, [p]: skip - 1 });
        continue;
      }
      return p;
    }
    return null;
  }

  private wrapRound(): void {
    const s = this.state;
    const round = this.machine().round;
    this.rt.host.emit("round.ended", "after", { round });
    this.rt.effects.advance("rounds");
    this.transitions("roundEnd");
    this.w.set(s.control, "moveNumber", s.control.moveNumber + 1);
    this.setMachine("round", round + 1);
    if (this.def.orderMode === "randomEachRound") this.w.set(s.control, "turnOrder", this.w.withRng((rng) => rng.shuffle(s.control.turnOrder)));
    this.rt.host.emit("round.started", "after", { round: round + 1 });
  }

  private transitions(at: string): void {
    const ph = this.phase();
    for (const t of ph.transitions ?? []) {
      if ((t.at ?? "afterAction") !== at) continue;
      const cond = t.when === undefined ? true : this.rt.host.world.evaluator(this.state, { purity: "pure" }).evaluate(this.rt.host.world.expandCondition(t.when), this.bindings(this.state.control.currentPlayer));
      if (cond === true) {
        this.setPhase(t.to);
        return;
      }
    }
  }

  private enterPhase(ph: PhaseDef, depth = 0): void {
    const host = this.rt.host;
    const b = this.bindings(this.state.control.currentPlayer);
    if (ph.entryActions?.length) this.rt.executor.execute(host, ph.entryActions, b);
    if (ph.automatic?.length) {
      if (depth > 16) throw new EngineError("control.automatic-loop", "Automatic phases transitioned more than 16 times in a row");
      this.rt.executor.execute(host, ph.automatic, b);
      const before = this.state.control.phase;
      this.transitions("afterAction");
      if (this.state.control.phase === before) this.transitions("auto");
      if (this.state.control.phase !== before) return;
    }
  }

  setPhase(phase: string): void {
    const s = this.state;
    const from = s.control.phase;
    const target = this.phases.find((p) => p.id === phase);
    if (!target) throw new EngineError("control.phase", `Unknown phase "${phase}"`);
    const old = this.phase();
    if (old.exitActions?.length) this.rt.executor.execute(this.rt.host, old.exitActions, this.bindings(s.control.currentPlayer));
    this.w.set(s.control, "phase", phase);
    this.rt.host.emit("phase.changed", "after", { from, to: phase });
    this.enterPhase(target);
  }

  grantExtraTurns(player: string, turns: number): void {
    const m = this.machine();
    this.setMachine("extraTurns", { ...m.extraTurns, [player]: (m.extraTurns[player] ?? 0) + turns });
  }
  skipTurns(player: string, turns: number): void {
    const m = this.machine();
    this.setMachine("skipTurns", { ...m.skipTurns, [player]: (m.skipTurns[player] ?? 0) + turns });
  }
  setCurrentPlayer(player: string): void {
    if (!this.state.players[player]) throw new EngineError("control.player", `Unknown player "${player}"`);
    const cur = this.state.control.currentPlayer;
    if (cur) this.rt.host.emit("turn.ended", "after", { player: makeRef("player", cur) });
    this.beginTurn(player);
  }
  setTurnOrder(players: string[]): void {
    this.w.set(this.state.control, "turnOrder", [...players]);
  }

  /** Players who may act now. */
  actingPlayers(): string[] {
    const s = this.state;
    if (s.result) return [];
    if (this.phase().simultaneous) return s.control.turnOrder.filter((p) => this.active(p) && !(p in this.machine().buffer));
    const cur = s.control.currentPlayer;
    if (!cur) return [];
    if (this.def.sharedTeamTurns === true) {
      const team = s.players[cur]?.team;
      if (team) return s.teams[team]!.players.filter((p) => this.active(p));
    }
    return [cur];
  }

  isSimultaneous(): boolean {
    return this.phase().simultaneous === true;
  }
  buffer(): Record<string, JsonValue> {
    return this.machine().buffer;
  }
  bufferAction(player: string, action: JsonValue): void {
    this.setMachine("buffer", { ...this.machine().buffer, [player]: action });
  }
  conflictPolicy(): string {
    return this.phase().conflict ?? "firstWins";
  }
}
