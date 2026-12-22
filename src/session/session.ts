/**
 * GameSession: the authoritative facade over one game (docs/ARCHITECTURE.md §8).
 *
 * It owns the state and is the only component that commits actions. UIs, bots and network
 * servers call submit()/resolveChoice()/claimDraw()/… and read state; they never mutate it.
 *
 * Commit pipeline for an action:
 *   validate (legal, right player, clocks) → root transaction → execute consequences (rules) →
 *   history record → ply++ → pending choice? (stop) → control.afterAction (turn flow) →
 *   clocks.press → position key (repetition) → end conditions → commit
 */
import { log } from "../core/log.js";
import type { PieceSelector } from "../rules/compile.js";
import { ActionExecutor, type ActionRegistry } from "../actions/executor.js";
import { transformPiece } from "../actions/piece-ops.js";
import type { ActionHost, ChoiceApi, ChoiceRequest, EngineApi, EngineRequest, PresentationApi, PresentationItem, ResultApi, RuleToggleApi } from "../actions/types.js";
import { AbilitySystem } from "../abilities/system.js";
import { ClockSystem } from "../clocks/system.js";
import { ControlSystem } from "../control/system.js";
import { EngineError } from "../core/errors.js";
import { stableStringify, type JsonObject, type JsonValue } from "../core/json.js";
import { EffectSystem } from "../effects/system.js";
import { EventBus, type EmitResult, type EventTiming, type GameEvent } from "../events/bus.js";
import { EventCatalog } from "../events/catalog.js";
import { makeRef, refId } from "../expressions/values.js";
import { MovementGenerator, type MovementRegistry } from "../movement/generator.js";
import { notationDef, sanBase } from "../persistence/notation.js";
import { exportFen } from "../persistence/fen.js";
import { compileRulesets } from "../rules/compile.js";
import { RulesEngine } from "../rules/engine.js";
import { actionSummary, shortKey, type GameAction } from "../rules/types.js";
import type { ActionRecord, GameResult, GameState, MoveAnalysis } from "../state/types.js";
import type { GameWorld } from "../state/world.js";
import { StateWriter } from "../state/writer.js";
import { TriggerSystem } from "../triggers/system.js";
import { readVariable, modifyVariable } from "../variables/operations.js";
import type { VariableScope } from "../variables/catalog.js";

export interface SessionOptions {
  /** Time source in milliseconds (default Date.now). */
  now?: () => number;
  /** Clock definition to use (default: the gamemode's defaultClock; null = untimed). */
  clock?: string | null;
  /** Keep a log of committed events (default true). */
  keepEventLog?: boolean;
  /** Called before the game starts (e.g. to set up a FEN position). Returns an optional first player. */
  setup?: (session: GameSession) => { firstPlayer?: string } | void;
}

export interface SubmitResult {
  ok: boolean;
  error?: string;
  /** The action was legal but failed while running (content error: trigger, action, variable…) and was undone. */
  failed?: boolean;
  action?: GameAction;
  san?: string;
  pendingChoice?: JsonValue;
}

export type MoveInput = GameAction | string | { from: string; to: string; choice?: string; player?: string };

interface PendingChoice {
  id: string;
  player: string;
  kind: "transformation" | "request" | "move";
  prompt: string;
  options: { value: JsonValue; label: string }[];
  // transformation
  key?: string;
  piece?: string;
  preserve?: boolean;
  // request continuation
  storeAs?: string;
  then?: JsonValue[];
  bindings?: JsonObject;
  resume: boolean;
  consumes: boolean;
  actor: string;
}

const STATE_REF = makeRef("state", "state");

export class GameSession {
  readonly writer: StateWriter;
  readonly bus: EventBus;
  readonly catalog: EventCatalog;
  readonly executor: ActionExecutor;
  readonly host: ActionHost;
  readonly effects: EffectSystem;
  private endCache = new Map<string, ReturnType<RulesEngine["entries"]>>();
  private endCacheSource: unknown = null;
  /** The last legal action that failed while running and was undone (content errors). */
  lastFailure: { ply: number; player: string; key: string; san: string; error: string; at: number } | null = null;
  readonly movement: MovementGenerator;
  readonly rules: RulesEngine;
  readonly control: ControlSystem;
  readonly clocks: ClockSystem;
  readonly triggers: TriggerSystem;
  readonly abilities: AbilitySystem;
  /** Presentation outputs for the UI (messages, sounds, highlights). Not authoritative. */
  readonly outputs: PresentationItem[] = [];
  /**
   * Every presentation item of this session in order (not drained; at most the last 2000), with
   * its ply: replays show a ply's visuals again and the host forwards new ones to guests.
   */
  readonly presentationLog: PresentationItem[] = [];
  presentationSeq = 0;
  /** Pending engine requests created by engine actions (fulfilled by Phase 4 providers or tests). */
  readonly engineRequests = new Map<string, EngineRequest>();
  readonly now: () => number;
  private positionKeyCache: { version: number; key: string } | null = null;
  private started = false;

  constructor(readonly world: GameWorld, readonly state: GameState, private readonly registries: { actions: ActionRegistry; movement: MovementRegistry; events: EventCatalog }, private readonly options: SessionOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    const gm = world.gamemode;
    if (!gm) throw new EngineError("session.no-gamemode", "A game session needs a gamemode");
    this.writer = new StateWriter(state);
    this.catalog = new EventCatalog();
    for (const ce of (gm.customEvents ?? []) as { type: string; description?: string; payload?: Record<string, string> }[]) {
      this.catalog.declare({ type: ce.type, description: ce.description ?? "", payload: ce.payload ?? {}, hasBefore: false, cancellable: false, modifiable: [] });
    }
    this.bus = new EventBus(this.catalog, world.limits, { keepLog: options.keepEventLog !== false, nextId: () => this.writer.nextId("event", "e") });
    this.executor = new ActionExecutor(registries.actions);
    const self = this;
    const results: ResultApi = {
      win: (players, reason) => self.declareResult("won", players, reason),
      lose: (players, reason) => self.lose(players, reason),
      draw: (reason) => self.declareResult("drawn", [], reason),
      end: (reason) => self.declareResult("aborted", [], reason),
      eliminate: (player, reason) => self.eliminate(player, reason),
      restore: (player) => {
        const p = self.state.players[player];
        if (p) self.writer.set(p, "status", "active");
      },
    };
    const choices: ChoiceApi = { request: (c) => self.requestChoice(c) };
    const engine: EngineApi = {
      request: (req) => {
        const id = `eng${self.engineRequests.size + 1}`;
        if (!self.writer.inSimulation) self.engineRequests.set(id, req);
        return id;
      },
    };
    const presentation: PresentationApi = {
      push: (item) => {
        const it = { ...item, ply: self.state.control.ply, seq: ++self.presentationSeq };
        self.outputs.push(it);
        self.presentationLog.push(it);
        if (self.presentationLog.length > 2000) self.presentationLog.splice(0, self.presentationLog.length - 2000);
      },
    };
    const ruleToggles: RuleToggleApi = {
      setRuleEnabled: (key, on) => self.writer.set(self.state.toggles.rules, key, on),
      setTriggerEnabled: (id, on) => self.writer.set(self.state.toggles.triggers, id, on),
    };
    const host: ActionHost = {
      world,
      state,
      writer: this.writer,
      bus: this.bus,
      emit: (type: string, timing: EventTiming, payload: Record<string, unknown>): EmitResult => {
        const simulated = self.writer.inSimulation;
        if (!self.bus.hasListeners(type, timing, simulated)) {
          // Nobody listens (and it is not logged): skip building the event entirely.
          return { event: { id: "", type, timing, payload, parentId: null, rootActionId: null, depth: 0, simulated, source: "engine" }, cancelled: false };
        }
        const cp = state.control.currentPlayer;
        return self.bus.emit(type, timing, { actingPlayer: cp ? makeRef("player", cp) : null, turnNumber: state.control.turnNumber, ply: state.control.ply, ...payload }, { simulated: self.writer.inSimulation });
      },
      results,
      choices,
      engine,
      presentation,
      rules: ruleToggles,
    };
    this.host = host;
    this.effects = new EffectSystem({ host, executor: this.executor, now: this.now });
    host.effects = this.effects;
    this.movement = new MovementGenerator(world, registries.movement);
    const compiled = compileRulesets(world.snapshot, (gm.rulesets ?? []) as string[]);
    this.control = new ControlSystem({ host, executor: this.executor, effects: this.effects }, world.def(String(gm.control)));
    host.control = this.control;
    this.clocks = new ClockSystem(host, this.now);
    host.clocks = this.clocks;
    const grants: Record<string, string[]> = {};
    const pieceGrants: { ability: string; pieces: PieceSelector; players?: string[] }[] = [];
    for (const g of (gm.abilityGrants ?? []) as unknown as { ability: string; players?: string[]; pieces?: PieceSelector }[]) {
      if (g.pieces) pieceGrants.push({ ability: g.ability, pieces: g.pieces, ...(g.players ? { players: g.players } : {}) });
      else for (const p of g.players ?? state.playerOrder) (grants[p] ??= []).push(g.ability);
    }
    this.abilities = new AbilitySystem(host, this.executor, this.effects, () => state.control.phase, grants, pieceGrants);
    this.rules = new RulesEngine(
      {
        world,
        host,
        executor: this.executor,
        effects: this.effects,
        movement: this.movement,
        abilities: this.abilities,
        permits: () => this.control.permits(),
        actingPlayers: () => this.control.actingPlayers(),
        clockRemaining: (p) => this.clocks.remaining(p),
        positionCount: () => this.state.history.positionCounts[this.positionKey()] ?? 0,
      },
      compiled,
    );
    this.triggers = new TriggerSystem(host, this.executor, this.catalog);
    const triggerIds: string[] = [];
    for (const e of compiled.byType("triggers")) triggerIds.push(...((e.raw.triggers ?? []) as string[]));
    triggerIds.push(...((gm.triggers ?? []) as string[]));
    this.triggers.install(this.bus, [...new Set(triggerIds)], compiled.triggerConditions);
    for (const ev of this.effects.expireEvents()) {
      const r = this.catalog.resolve(ev);
      if (r) this.bus.on({ id: `effects:${ev}`, event: ev, timing: r.timing, priority: -1000, includeSimulated: true, handle: (e) => this.effects.handleEvent(e) });
    }
    this.installVariableResets();
  }

  // ───────────────────────── setup ─────────────────────────

  /** Starts the game: clocks, control (first player, phase), initial position, end checks. */
  /**
   * For searches: evaluates the end conditions in the current (simulated) position and returns
   * the result they would declare. Must be called inside a simulation (it is rolled back).
   */
  endResultForSearch(): GameResult | null {
    if (!this.writer.inSimulation) throw new EngineError("session.search", "endResultForSearch must run inside a simulation");
    if (!this.state.result) this.evaluateEndConditions("afterAction");
    return this.state.result;
  }

  /**
   * Independent copy of this game (same rules, cloned state) for searches and analysis: engines
   * explore it freely without touching the authoritative session.
   */
  /** A session continuing from an existing state (engine workers, restored games). */
  static resume(world: GameWorld, state: GameState, registries: { actions: ActionRegistry; movement: MovementRegistry; events: EventCatalog }, options: SessionOptions = {}): GameSession {
    const s = new GameSession(world, state, registries, options);
    s.started = true;
    return s;
  }

  fork(): GameSession {
    const copy = new GameSession(this.world, structuredClone(this.state), this.registries, { ...this.options, keepEventLog: false, now: this.now });
    copy.started = true;
    return copy;
  }

  /** A copy of this game at another of its positions (a saved state, e.g. from its history). */
  forkWith(state: GameState): GameSession {
    const copy = new GameSession(this.world, structuredClone(state), this.registries, { ...this.options, keepEventLog: false, now: this.now });
    copy.started = true;
    return copy;
  }

  start(): void {
    if (this.started) throw new EngineError("session.started", "The game has already started");
    this.started = true;
    const w = this.writer;
    w.transaction(() => {
      this.bus.beginRoot("start");
      const sb = this.world.startingBoard;
      const setup = this.options.setup?.(this) ?? {};
      const clock = this.options.clock !== undefined ? this.options.clock : ((this.world.gamemode!.defaultClock as string | null | undefined) ?? null);
      this.clocks.init(clock);
      for (const [p, secs] of Object.entries((sb.clocks ?? {}) as Record<string, number>)) if (this.clocks.enabled()) this.clocks.set(p, secs * 1000);
      for (const ie of (sb.initialEffects ?? []) as { effect: string; targetKind: string; target?: unknown }[]) {
        const t = ie.targetKind;
        const id = t === "piece" ? `p${Number(ie.target) + 1}` : t === "cell" && Array.isArray(ie.target) ? this.world.topology.idAt(ie.target as [number, number])! : String(ie.target ?? "");
        this.effects.apply(ie.effect, t === "game" ? { kind: "game" } : { kind: t as "piece", id }, {});
      }
      // Effects written on a board cell or on a placed piece of the starting board.
      const topo = this.world.topology as unknown as { resolveId?(ref: unknown): string };
      for (const c of (this.world.boardDef.cells ?? []) as { at: unknown; effects?: string[] }[]) {
        if (!c.effects?.length || !topo.resolveId) continue;
        const id = topo.resolveId(c.at);
        for (const e of c.effects) this.effects.apply(e, { kind: "cell", id }, {});
      }
      for (const pl of (sb.pieces ?? []) as { cell: unknown; effects?: string[] }[]) {
        if (!pl.effects?.length || !topo.resolveId) continue;
        const id = this.state.occupancy[topo.resolveId(pl.cell)];
        if (id) for (const e of pl.effects) this.effects.apply(e, { kind: "piece", id }, {});
      }
      this.host.emit("game.initialized", "after", {});
      const ctl = (sb.control ?? {}) as { currentPlayer?: string; phase?: string; moveNumber?: number };
      const first = setup.firstPlayer ?? ctl.currentPlayer;
      this.control.start(first);
      if (ctl.phase && ctl.phase !== this.state.control.phase) this.control.setPhase(ctl.phase);
      if (ctl.moveNumber) this.writer.set(this.state.control, "moveNumber", ctl.moveNumber);
      if (this.state.control.currentPlayer) this.clocks.start(this.state.control.currentPlayer);
      this.writer.set(this.state.history, "initialFen", this.currentFen());
      this.recordPosition();
      this.evaluateEndConditions("afterAction");
      this.bus.endRoot();
    });
    w.commit();
  }

  // ───────────────────────── queries ─────────────────────────

  /** FEN of the current position, or null when the notation has no FEN mapping for this board. */
  currentFen(): string | null {
    try {
      return exportFen(this.world, this.state);
    } catch {
      return null;
    }
  }

  /** SAN of a legal action in the current position (without check marks). */
  sanOf(action: GameAction, legal?: GameAction[]): string {
    return sanBase(this.world, this.state, notationDef(this.world, (this.world.gamemode!.notation as string | null) ?? null), action, legal ?? this.legalActions(action.player));
  }

  get result() {
    return this.state.result;
  }
  get currentPlayer(): string | null {
    return this.state.control.currentPlayer;
  }
  get pendingChoice(): PendingChoice | null {
    return this.state.control.pendingChoice as unknown as PendingChoice | null;
  }

  actingPlayers(): string[] {
    if (this.state.result || this.pendingChoice) return [];
    return this.control.actingPlayers();
  }

  legalActions(player?: string): GameAction[] {
    const p = player ?? this.currentPlayer;
    if (!p || this.state.result || this.pendingChoice) return [];
    if (!this.control.actingPlayers().includes(p)) return [];
    return this.rules.legal(p);
  }

  inCheck(player: string): boolean {
    return this.rules.inCheck(player);
  }

  /** Repetition key: placement, reserves, board changes, side to move and ruleset components. */
  positionKey(): string {
    if (this.positionKeyCache && this.positionKeyCache.version === this.writer.version) return this.positionKeyCache.key;
    const s = this.state;
    const parts: string[] = [];
    for (const id of this.world.topology.allCellIds) {
      const c = s.board.cells[id]!;
      const occ = s.occupancy[id];
      if (occ) {
        const p = s.pieces[occ]!;
        // A transformed piece (e.g. a promoted pawn) is a different position from an original one:
        // with reserveAs "original" it returns to the reserve as something else.
        // Effects on a piece (frozen, shielded …) make a different position too.
        parts.push(`${id}:${p.type}:${p.owner}${p.transformations.length && p.transformations[0]!.from !== p.type ? "~" : ""}${p.effects.length ? `+${p.effects.map((e) => e.effect).sort().join("+")}` : ""}`);
      }
      if (!c.exists) parts.push(`${id}:x`);
      if (c.blocked) parts.push(`${id}:#`);
    }
    const reserves = Object.values(s.pieces).filter((p) => p.location === "reserve").map((p) => `${p.heldBy}:${p.type}`).sort();
    const comps: Record<string, unknown> = {};
    const ev = this.world.evaluator(s, { purity: "pure" });
    for (const e of this.rules.entries("positionKey")) {
      for (const c of (e.raw.components ?? []) as { name: string; value: unknown }[]) {
        comps[c.name] = ev.evaluate(c.value, { state: STATE_REF, params: s.params, player: s.control.currentPlayer ? makeRef("player", s.control.currentPlayer) : null });
      }
    }
    const key = `${parts.join(",")}|R${reserves.join(",")}|${s.control.currentPlayer}|${s.control.phase}|${stableStringify(comps)}`;
    this.positionKeyCache = { version: this.writer.version, key };
    return key;
  }

  private recordPosition(): void {
    const key = this.positionKey();
    const counts = this.state.history.positionCounts;
    this.writer.set(counts, key, (counts[key] ?? 0) + 1);
  }

  /** Finds the legal action matching an input (key, short key, from/to with optional choice). */
  resolveAction(input: MoveInput, player?: string): { action?: GameAction; ambiguousChoices?: GameAction[]; error?: string } {
    const p = player ?? (typeof input === "object" && "player" in input && input.player ? input.player : null) ?? this.currentPlayer;
    if (!p) return { error: "No player can act now" };
    const legal = this.legalActions(p);
    if (typeof input === "string") {
      const a = legal.find((x) => x.key === input || shortKey(x) === input);
      if (a) return { action: a };
      // Move notation (SAN): compared with the notation generated for every legal action.
      const want = normaliseSan(input);
      const bySan = legal.filter((x) => normaliseSan(this.sanOf(x, legal)) === want);
      if (bySan.length === 1) return { action: bySan[0]! };
      if (bySan.length > 1) return { error: `"${input}" is ambiguous`, ambiguousChoices: bySan };
      // Over-specified notation (e.g. "Ngf6" when only one knight can go to f6, common in PGN):
      // the piece letter, destination and given origin file/rank must single out one action.
      const m = /^([A-Z])([a-z]*)(\d*)x?([a-z]+\d+)(.*)$/.exec(want);
      if (m && (m[2] || m[3])) {
        const [, sym, file, rank, to, rest] = m;
        const hits = legal.filter((x) => {
          if (x.kind !== "move" || x.to !== to || !x.from) return false;
          const san = normaliseSan(this.sanOf(x, legal));
          const fm = /^([a-z]+)(\d+)$/.exec(x.from);
          return san.startsWith(sym!) && san.endsWith(`${to}${rest}`) && (!file || fm?.[1] === file) && (!rank || fm?.[2] === rank);
        });
        if (hits.length === 1) return { action: hits[0]! };
      }
      return { error: `"${input}" is not a legal action` };
    }
    if ("kind" in input && "key" in input) {
      const a = legal.find((x) => x.key === input.key);
      return a ? { action: a } : { error: `"${input.key}" is not a legal action` };
    }
    const m = input as { from: string; to: string; choice?: string };
    let matches = legal.filter((a) => a.from === m.from && (a.to === m.to || a.candidate?.partners.some((pp) => pp.from === m.to)));
    if (m.choice) matches = matches.filter((a) => Object.values(a.choices ?? {}).includes(m.choice!));
    if (matches.length === 0) return { error: `No legal action from ${m.from} to ${m.to}` };
    const groups = new Set(matches.map((a) => a.key.split(/[=#]/)[0]));
    if (groups.size > 1) return { error: `Several different actions go from ${m.from} to ${m.to}; submit one by key`, ambiguousChoices: matches };
    if (matches.length > 1) return { ambiguousChoices: matches };
    return { action: matches[0]! };
  }

  // ───────────────────────── submitting ─────────────────────────

  submit(input: MoveInput, opts: { player?: string; premove?: boolean } = {}): SubmitResult {
    if (!this.started) return { ok: false, error: "The game has not started" };
    if (this.state.result) return { ok: false, error: "The game is over" };
    if (this.pendingChoice) return { ok: false, error: "A choice must be resolved first" };
    this.tick();
    if (this.state.result) return { ok: false, error: "The game is over (time)" };
    const r = this.resolveAction(input, opts.player);
    let action = r.action;
    let deferChoice = false;
    if (!action && r.ambiguousChoices?.length && r.ambiguousChoices.some((a) => a.ruleChoices) && typeof input === "object" && "from" in input) {
      // A move whose own rule asks a choice (and possibly a promotion): ask which variant, then play it.
      return this.askMoveVariant(r.ambiguousChoices);
    }
    if (!action && r.ambiguousChoices?.length) {
      // Same move, different choices (e.g. promotion piece): play it and ask for the choice.
      action = { ...r.ambiguousChoices[0]!, choices: undefined, key: r.ambiguousChoices[0]!.key.split("=")[0]! };
      deferChoice = true;
    }
    if (!action) return { ok: false, error: r.error };
    if (this.control.isSimultaneous()) {
      this.writer.transaction(() => this.control.bufferAction(action!.player, action as unknown as JsonValue));
      this.writer.commit();
      if (this.control.actingPlayers().length === 0) this.resolveSimultaneous();
      return { ok: true, action };
    }
    const res = this.commit(action, deferChoice);
    // A played premove costs the mover the game's premove time (game option, same for everyone).
    const cost = opts.premove ? (this.state.options?.premoveCostMs ?? 0) : 0;
    if (res.ok && cost > 0 && this.clocks.enabled() && !this.state.result) {
      this.writer.transaction(() => this.clocks.adjust(action!.player, -cost));
      this.writer.commit();
    }
    return res;
  }

  private commit(action: GameAction, _deferChoice = false): SubmitResult {
    const w = this.writer;
    let san = "";
    try {
      w.transaction(() => {
        const rootId = w.nextId("action", "a");
        this.bus.beginRoot(rootId);
        const legalBefore = this.rules.legal(action.player);
        san = sanBase(this.world, this.state, notationDef(this.world, (this.world.gamemode!.notation as string | null) ?? null), action, legalBefore);
        const pieceType = action.piece ? this.state.pieces[action.piece]?.type ?? null : null;
        if (this.bus.hasListeners("move.requested", "after", false)) this.host.emit("move.requested", "after", { move: actionSummary(action) });
        const { pending } = this.rules.execute(action, { simulated: false });
        const record = { ply: this.state.control.ply, player: action.player, kind: action.kind, data: { key: action.key, piece: action.piece ?? null, pieceType, from: action.from ?? null, to: action.to ?? null, tags: action.tags, captures: action.captures, choices: (action.choices ?? {}) as JsonObject, ...(action.ruleChoices ? { ruleChoices: action.ruleChoices as JsonObject } : {}), san, ability: action.ability ?? null } as unknown as JsonObject };
        w.push(this.state.history.actions, record);
        w.set(this.state.control, "ply", this.state.control.ply + 1);
        this.clearDrawOfferAfterMove(action.player);
        this.emitChecks(action.player);
        const consumes = action.consumesTurn ?? action.candidate?.consumesTurn ?? true;
        if (pending.length) {
          const t = pending[0]!;
          this.setPending({
            id: w.nextId("event", "choice"),
            player: action.player,
            kind: "transformation",
            prompt: "Choose",
            options: t.options.map((o) => ({ value: o, label: o === "none" ? "No change" : String(this.world.snapshot.definitions[o]?.name ?? o) })),
            key: t.key,
            piece: action.piece!,
            preserve: t.preserve,
            resume: true,
            consumes,
            actor: action.player,
          });
        } else if (!this.pendingChoice) this.afterAction(action.player, consumes);
        else this.writer.set(this.state.control, "pendingChoice", { ...(this.pendingChoice as object), resume: true, consumes, actor: action.player } as unknown as JsonValue);
        this.bus.endRoot();
      });
    } catch (e) {
      this.bus.endRoot();
      const error = (e as Error).message;
      // A legal action that failed while running: everything it did is undone. Say why (log, test
      // mode, the player's notice) — otherwise the move would just silently not happen.
      this.lastFailure = { ply: this.state.control.ply, player: action.player, key: action.key, san, error, at: Date.now() };
      log("rules", "error", `${san || action.key} by ${action.player} failed and was undone: ${error}`);
      return { ok: false, failed: true, error };
    }
    w.commit();
    san = this.finishSan(san);
    return { ok: true, action, san, pendingChoice: this.state.control.pendingChoice };
  }

  /** Emits player.checked for every other active player whose royal piece is now attacked (only when listened to). */
  private emitChecks(actor: string): void {
    if (!this.bus.hasListeners("player.checked", "after", false)) return;
    for (const p of this.state.playerOrder) {
      if (p === actor || this.state.players[p]?.status !== "active" || this.rules.royalsOf(p).length === 0 || !this.rules.inCheck(p)) continue;
      this.host.emit("player.checked", "after", { affectedPlayer: makeRef("player", p), checkers: this.rules.checkers(p).map((id) => makeRef("piece", id)) });
    }
  }

  /** Adds check/mate marks to the last history record. */
  private finishSan(san: string): string {
    const def = notationDef(this.world, (this.world.gamemode!.notation as string | null) ?? null);
    const next = this.currentPlayer;
    let suffix = "";
    if (next && !this.pendingChoice) {
      const check = this.rules.royalsOf(next).length > 0 && this.rules.inCheck(next);
      if (check) suffix = this.state.result?.reason === "checkmate" || (!this.state.result && this.rules.legal(next).length === 0) ? def.mateMark ?? "#" : def.checkMark ?? "+";
    }
    if (this.state.result?.reason === "checkmate") suffix = def.mateMark ?? "#";
    const full = san + suffix;
    const last = this.state.history.actions.at(-1);
    if (last && suffix) {
      this.writer.set(last.data, "san", full);
      this.writer.commit();
    }
    return full;
  }

  private afterAction(actor: string, consumes: boolean): void {
    const advanced = this.control.afterAction(consumes);
    if (!this.state.result) this.clocks.noteAction(actor, !advanced);
    if (this.state.result) this.clocksStopAll();
    else if (advanced) this.clocks.press(actor, this.state.control.currentPlayer);
    this.recordPosition();
    if (!this.state.result) this.evaluateEndConditions("afterAction");
  }

  // ───────────────────────── choices ─────────────────────────

  /** Asks which of several variants of the same move to play (movement-rule choices). */
  private askMoveVariant(variants: GameAction[]): SubmitResult {
    const a0 = variants[0]!;
    const piece = this.state.pieces[a0.piece!]!;
    const specs = a0.candidate ? this.rules.ruleChoiceOptions(a0.candidate, piece) : [];
    const label = (a: GameAction) =>
      [
        ...Object.entries(a.ruleChoices ?? {}).map(([k, v]) => specs.find((x) => x.key === k)?.options.find((o) => o.value === v)?.label ?? v),
        ...Object.values(a.choices ?? {}).map((v) => (v === "none" ? "no change" : String(this.world.snapshot.definitions[v]?.name ?? v))),
      ].join(" · ");
    this.writer.transaction(() =>
      this.setPending({
        id: this.writer.nextId("event", "choice"),
        player: a0.player,
        kind: "move",
        prompt: specs.map((x) => x.prompt).join(" · ") || "Choose",
        options: variants.map((a) => ({ value: a.key, label: label(a) })),
        resume: false,
        consumes: false,
        actor: a0.player,
      }),
    );
    this.writer.commit();
    return { ok: true, pendingChoice: this.state.control.pendingChoice };
  }

  private setPending(p: PendingChoice): void {
    this.writer.set(this.state.control, "pendingChoice", p as unknown as JsonValue);
    this.clocks.setFlag("choice", true);
  }

  private requestChoice(c: ChoiceRequest): void {
    if (this.writer.inSimulation) {
      // Hypothetical play cannot ask anyone: continue with the first option.
      this.executor.execute(this.host, c.then, { ...c.bindings, [c.storeAs]: c.options[0]?.value });
      return;
    }
    if (this.pendingChoice) throw new EngineError("session.choice", "Only one choice can be pending at a time");
    this.setPending({
      id: this.writer.nextId("event", "choice"),
      player: c.player,
      kind: "request",
      prompt: c.prompt,
      options: c.options as { value: JsonValue; label: string }[],
      storeAs: c.storeAs,
      then: c.then as JsonValue[],
      bindings: c.bindings as JsonObject,
      resume: false,
      consumes: false,
      actor: c.player,
    });
    if (this.bus.hasListeners("choice.requested", "after", false)) this.host.emit("choice.requested", "after", { choice: { prompt: c.prompt, player: c.player } });
  }

  /**
   * Plays a recorded action again, answering the choices it raised as they were answered (e.g. the
   * promotion piece): rebuilding a position from history must use this, not the bare key.
   */
  replayRecord(rec: ActionRecord, opts2: { allowPending?: boolean } = {}): SubmitResult {
    const d = rec.data as { key?: string; choices?: Record<string, JsonValue>; choiceSequence?: JsonValue[]; from?: string | null; to?: string | null };
    const key = String(d.key ?? "");
    const opts = rec.player ? { player: rec.player } : {};
    let answers = d.choiceSequence ?? Object.values(d.choices ?? {});
    let r = this.submit(key, opts);
    if (!r.ok && answers.length) {
      // A move whose choice (e.g. the promotion piece) was asked after it was played is recorded
      // with its key without the choice: play the legal action carrying the recorded choice.
      const same = this.legalActions(rec.player ?? undefined).filter((a) => a.key.split("=")[0] === key);
      const chosen = same.find((a) => JSON.stringify(Object.values(a.choices ?? {})) === JSON.stringify(Object.values(d.choices ?? {})));
      if (chosen) {
        r = this.submit(chosen, opts);
        answers = answers.slice(Object.keys(chosen.choices ?? {}).length);
      }
    }
    if (!r.ok && !answers.length && d.from && d.to && this.legalActions(rec.player ?? undefined).some((a) => a.key.split("=")[0] === key)) {
      // Played while its choice was still open (e.g. saved during the promotion dialog): ask it again.
      r = this.submit({ from: d.from, to: d.to }, opts);
    }
    if (!r.ok) return r;
    for (const v of answers) {
      if (!this.pendingChoice) break;
      const c = this.resolveChoice(v);
      if (!c.ok) return c;
    }
    return this.pendingChoice && !opts2.allowPending ? { ok: false, error: "The recorded action asks a choice that was not recorded" } : r;
  }

  resolveChoice(value: unknown, player?: string): SubmitResult {
    const p = this.pendingChoice;
    if (!p) return { ok: false, error: "No choice is pending" };
    if (player && player !== p.player) return { ok: false, error: `It is ${p.player}'s choice` };
    const opt = p.options.find((o) => JSON.stringify(o.value) === JSON.stringify(value) || refId(o.value) === refId(value));
    if (!opt) return { ok: false, error: `"${String(refId(value) ?? JSON.stringify(value))}" is not one of the options` };
    if (p.kind === "move") {
      // The chosen variant of the move is played now (nothing was played before the question).
      this.writer.transaction(() => {
        this.writer.set(this.state.control, "pendingChoice", null);
        this.clocks.setFlag("choice", false);
      });
      this.writer.commit();
      return this.submit(String(opt.value), { player: p.player });
    }
    try {
      this.writer.transaction(() => {
        this.bus.beginRoot(this.writer.nextId("action", "a"));
        this.writer.set(this.state.control, "pendingChoice", null);
        this.clocks.setFlag("choice", false);
        // Every answer is kept, in order, on the record it followed: replays answer the same way.
        const rec = this.state.history.actions.at(-1);
        if (rec) this.writer.set(rec.data, "choiceSequence", [...((rec.data.choiceSequence as JsonValue[] | undefined) ?? []), opt.value as JsonValue]);
        if (p.kind === "transformation") {
          if (opt.value !== "none") transformPiece(this.host, p.piece!, String(opt.value), p.preserve === true);
          const last = this.state.history.actions.at(-1);
          if (last) {
            this.writer.set(last.data, "choices", { ...(last.data.choices as JsonObject), [p.key!]: opt.value });
            // The record now names the action that was actually played (the same key as the legal
            // action with this choice), so replays, engines and branches recognise it.
            this.writer.set(last.data, "key", `${String(last.data.key)}=${String(opt.value)}`);
            this.writer.set(last.data, "san", `${last.data.san}${opt.value !== "none" ? `=${this.world.pieceType(String(opt.value)).symbol}` : ""}`);
          }
        } else {
          this.executor.execute(this.host, p.then, { ...(p.bindings ?? {}), [p.storeAs!]: opt.value });
        }
        if (this.bus.hasListeners("choice.completed", "after", false)) this.host.emit("choice.completed", "after", { choice: { prompt: p.prompt }, value: opt.value as JsonValue });
        if (p.resume && !this.pendingChoice) this.afterAction(p.actor, p.consumes);
        this.bus.endRoot();
      });
    } catch (e) {
      this.bus.endRoot();
      const error = (e as Error).message;
      this.lastFailure = { ply: this.state.control.ply, player: String(this.state.control.currentPlayer ?? ""), key: `choice ${JSON.stringify(value)}`, san: "", error, at: Date.now() };
      log("rules", "error", `Choice ${JSON.stringify(value)} failed and was undone: ${error}`);
      return { ok: false, failed: true, error };
    }
    this.writer.commit();
    if (p.kind === "transformation") {
      const last = this.state.history.actions.at(-1);
      if (last) this.finishSan(String(last.data.san));
    }
    return { ok: true };
  }

  // ───────────────────────── simultaneous phases ─────────────────────────

  private resolveSimultaneous(): void {
    const buffer = this.control.buffer() as unknown as Record<string, GameAction>;
    let order = this.state.control.turnOrder.filter((p) => buffer[p]);
    const policy = this.control.conflictPolicy();
    if (policy === "random") order = this.writer.withRng((rng) => rng.shuffle(order));
    let drop = new Set<string>();
    if (policy === "cancelConflicting") {
      const byDest = new Map<string, string[]>();
      for (const p of order) {
        const d = buffer[p]!.to;
        if (d) byDest.set(d, [...(byDest.get(d) ?? []), p]);
      }
      for (const ps of byDest.values()) if (ps.length > 1) ps.forEach((p) => drop.add(p));
    }
    this.writer.transaction(() => {
      this.bus.beginRoot(this.writer.nextId("action", "a"));
      for (const p of order) {
        if (drop.has(p)) continue;
        const a = buffer[p]!;
        const still = this.rules.pseudoLegal(p).find((x) => x.key === a.key);
        if (!still) continue; // firstWins: an earlier action made it impossible
        this.rules.execute(still, { simulated: false });
        this.writer.push(this.state.history.actions, { ply: this.state.control.ply, player: p, kind: still.kind, data: { key: still.key, from: still.from ?? null, to: still.to ?? null, tags: still.tags, captures: still.captures, simultaneous: true } as unknown as JsonObject });
        this.writer.set(this.state.control, "ply", this.state.control.ply + 1);
      }
      drop = new Set();
      this.control.finishTurn();
      this.recordPosition();
      this.evaluateEndConditions("afterAction");
      this.bus.endRoot();
    });
    this.writer.commit();
  }

  // ───────────────────────── results ─────────────────────────

  private active(): string[] {
    return this.state.playerOrder.filter((p) => this.state.players[p]!.status === "active");
  }

  private declareResult(status: "won" | "drawn" | "aborted", winners: string[], reason: string): void {
    if (this.state.result) return;
    const s = this.state;
    const losers = status === "won" ? s.playerOrder.filter((p) => !winners.includes(p)) : [];
    this.writer.set(s, "result", { status, winners, losers, reason });
    for (const p of s.playerOrder) {
      const pl = s.players[p]!;
      if (status === "won") {
        if (winners.includes(p)) this.writer.set(pl, "status", "won");
        else if (pl.status === "active") this.writer.set(pl, "status", "lost");
      } else if (status === "drawn" && pl.status === "active") this.writer.set(pl, "status", "drawn");
    }
    if (!this.writer.inSimulation) this.clocksStopAll();
    const refs = (ids: string[]) => ids.map((id) => makeRef("player", id));
    this.host.emit("game.ended", "after", { result: { status, winners, losers, reason }, winners: refs(winners), losers: refs(losers), reason, status });
  }

  private lose(players: string[], reason: string): void {
    const remaining = this.active().filter((p) => !players.includes(p));
    if (remaining.length <= 1 || this.state.playerOrder.length === 2) this.declareResult("won", remaining, reason);
    else for (const p of players) this.eliminate(p, reason);
  }

  private eliminate(player: string, reason: string): void {
    const pl = this.state.players[player];
    if (!pl || pl.status !== "active") return;
    this.writer.set(pl, "status", "eliminated");
    const last = this.state.history.actions.at(-1)?.player ?? null;
    this.host.emit("player.eliminated", "after", { affectedPlayer: makeRef("player", player), reason, lastPlayer: last ? makeRef("player", last) : null, remainingPlayers: this.active().map((p) => makeRef("player", p)) });
    const act = this.active();
    if (act.length <= 1 && !this.state.result) {
      this.declareResult("won", act, reason);
      return;
    }
    if (this.state.control.currentPlayer === player && !this.state.result) this.control.endTurn();
  }

  private clocksStopAll(): void {
    for (const p of this.state.playerOrder) this.clocks.stop(p);
  }

  /**
   * Bindings of end conditions, draw claims and engine objectives: $player (the player to act or
   * claiming), $lastPlayer (who made the last move), $opponents (the other active players).
   */
  endBindings(player: string | null): Record<string, unknown> {
    const s = this.state;
    const last = s.history.actions.at(-1);
    return {
      state: STATE_REF,
      params: s.params,
      player: player ? makeRef("player", player) : null,
      lastPlayer: last?.player ? makeRef("player", last.player) : null,
      opponents: this.active().filter((p) => p !== player).map((p) => makeRef("player", p)),
    };
  }

  /** Evaluates ruleset end conditions at a checkpoint (highest priority first). */
  evaluateEndConditions(checkpoint: string): void {
    if (this.state.result) return;
    const s = this.state;
    const player = s.control.currentPlayer;
    const last = s.history.actions.at(-1);
    // Enabled end conditions of this checkpoint by priority (cached while the enabled set is the same).
    const all = this.rules.entries("endCondition");
    let entries = this.endCache.get(checkpoint);
    if (!entries || this.endCacheSource !== all) {
      if (this.endCacheSource !== all) this.endCache.clear();
      this.endCacheSource = all;
      entries = all.filter((e) => ((e.raw.checkpoint as string | undefined) ?? "afterAction") === checkpoint).sort((a, b) => Number(b.raw.priority ?? 0) - Number(a.raw.priority ?? 0));
      this.endCache.set(checkpoint, entries);
    }
    const ev = this.world.evaluator(s, { purity: "pure" });
    const bindings = this.endBindings(player);
    for (const e of entries) {
      const ok = ev.evaluate(this.world.expandCondition(e.raw.condition), bindings) === true;
      if (!ok) continue;
      const out = (e.raw.outcome ?? {}) as { result: string; players?: unknown };
      const reason = String(e.raw.reason ?? e.key);
      const listOf = (dflt: string[]) => {
        if (out.players === undefined) return dflt;
        const v = ev.evaluate(out.players, bindings);
        return (Array.isArray(v) ? v : [v]).map((x) => String(refId(x)));
      };
      this.writer.transaction(() => {
        switch (out.result) {
          case "draw":
            this.declareResult("drawn", [], reason);
            break;
          case "win":
            this.declareResult("won", listOf(this.active().filter((p) => p !== player)), reason);
            break;
          case "loss":
            this.lose(listOf(player ? [player] : []), reason);
            break;
          case "eliminate":
            for (const p of listOf(player ? [player] : [])) this.eliminate(p, reason);
            break;
          default:
            throw new EngineError("session.end-condition", `End condition "${e.key}" has unknown result "${out.result}"`);
        }
      });
      if (this.state.result) return;
      if (out.result === "eliminate") break;
    }
    // A player eliminated while it is their turn hands the turn on; the new player's position is
    // checked in turn (they may be checkmated too). Bounded by the number of players.
    if (!this.state.result && this.passFromEliminated(checkpoint)) return;
    if (checkpoint === "afterAction" && !this.writer.inSimulation) this.resolveNoLegalActions();
  }

  private passDepth = 0;
  private passFromEliminated(checkpoint: string): boolean {
    if (this.passDepth > this.state.playerOrder.length) return false;
    let moved = false;
    this.writer.transaction(() => (moved = this.control.passFromInactive()));
    if (!moved) return false;
    this.passDepth++;
    try {
      this.evaluateEndConditions(checkpoint);
    } finally {
      this.passDepth--;
    }
    return true;
  }

  /**
   * Safety net when the rulesets declare no outcome for a player who cannot act (a custom
   * gamemode without a stalemate rule, a frozen army …). The gamemode's `noLegalActions` policy
   * decides — `pass` (skip the turn), `draw`, `loss` or `none` — so the game never hangs. Rulesets'
   * own end conditions (checkmate, stalemate …) always take precedence.
   */
  private resolveNoLegalActions(): void {
    const policy = (this.world.gamemode?.noLegalActions ?? {}) as { result?: string; reason?: string };
    const result = policy.result ?? "draw";
    if (result === "none") return;
    for (let guard = 0; guard <= this.state.playerOrder.length; guard++) {
      if (this.state.result || this.pendingChoice) return;
      const acting = this.actingPlayers();
      if (!acting.length || acting.some((p) => this.rules.legal(p).length > 0)) return;
      const reason = policy.reason ?? "no legal action";
      if (result === "pass" && guard < this.state.playerOrder.length - 1) {
        this.writer.transaction(() => this.control.finishTurn());
        continue;
      }
      this.writer.transaction(() => (result === "loss" ? this.lose(acting, reason) : this.declareResult("drawn", [], reason)));
      return;
    }
  }

  // ───────────────────────── draws, resignation, time ─────────────────────────

  /** Draw claim (threefold repetition, fifty-move rule …), optionally with an intended move. */
  claimDraw(player: string, intended?: MoveInput): { drawn: boolean; reason?: string; movePlayed?: boolean; error?: string } {
    if (this.state.result) return { drawn: false, error: "The game is over" };
    const claims = this.rules.entries("drawClaim");
    const check = (): string | null => {
      const ev = this.world.evaluator(this.state, { purity: "pure" });
      for (const c of claims) {
        if (ev.evaluate(this.world.expandCondition(c.raw.condition), this.endBindings(player)) === true) return String(c.raw.reason ?? c.key);
      }
      return null;
    };
    if (intended === undefined) {
      if (player !== this.currentPlayer) return { drawn: false, error: "Only the player to move can claim a draw" };
      const reason = check();
      if (!reason) return { drawn: false, error: "No draw claim applies" };
      this.writer.transaction(() => this.declareResult("drawn", [], reason));
      this.writer.commit();
      return { drawn: true, reason };
    }
    const r = this.submit(intended, { player });
    if (!r.ok) return { drawn: false, error: r.error };
    const reason = this.state.result ? null : check();
    if (!reason) return { drawn: false, movePlayed: true, error: "The claim is not valid; the move stands" };
    this.writer.transaction(() => this.declareResult("drawn", [], reason));
    this.writer.commit();
    return { drawn: true, reason, movePlayed: true };
  }

  /** Reason of a draw the player could claim right now (without claiming), or null. */
  claimableDraw(player: string): string | null {
    if (this.state.result || player !== this.currentPlayer) return null;
    const ev = this.world.evaluator(this.state, { purity: "pure" });
    for (const c of this.rules.entries("drawClaim")) {
      if (ev.evaluate(this.world.expandCondition(c.raw.condition), this.endBindings(player)) === true) return String(c.raw.reason ?? c.key);
    }
    return null;
  }

  offerDraw(player: string): { ok: boolean; error?: string } {
    if (this.world.gamemode!.drawOffers === false) return { ok: false, error: "Draw offers are disabled in this gamemode" };
    if (this.state.result) return { ok: false, error: "The game is over" };
    this.writer.transaction(() => {
      this.writer.set(this.state.control.machine, "drawOffer", { by: player, ply: this.state.control.ply });
      this.host.emit("draw.offered", "after", { player: makeRef("player", player) });
    });
    this.writer.commit();
    return { ok: true };
  }

  respondToDraw(player: string, accept: boolean): { ok: boolean; error?: string } {
    const offer = this.state.control.machine.drawOffer as { by: string } | undefined | null;
    if (!offer) return { ok: false, error: "No draw offer is pending" };
    if (offer.by === player) return { ok: false, error: "You cannot answer your own offer" };
    this.writer.transaction(() => {
      this.writer.set(this.state.control.machine, "drawOffer", null);
      if (accept) this.declareResult("drawn", [], "agreement");
      else this.host.emit("draw.declined", "after", { player: makeRef("player", player) });
    });
    this.writer.commit();
    return { ok: true };
  }

  private clearDrawOfferAfterMove(mover: string): void {
    const offer = this.state.control.machine.drawOffer as { by: string } | undefined | null;
    if (offer && offer.by !== mover) this.writer.set(this.state.control.machine, "drawOffer", null);
  }

  resign(player: string): { ok: boolean; error?: string } {
    const pl = this.state.players[player];
    if (!pl || pl.status !== "active") return { ok: false, error: "This player cannot resign" };
    if (this.state.result) return { ok: false, error: "The game is over" };
    this.writer.transaction(() => {
      this.bus.beginRoot(this.writer.nextId("action", "a"));
      this.writer.set(pl, "status", "resigned");
      this.host.emit("player.resigned", "after", { affectedPlayer: makeRef("player", player), player: makeRef("player", player) });
      // Generic fallback when content does not decide: the last remaining player wins.
      const act = this.active();
      if (!this.state.result && act.length <= 1) this.declareResult("won", act, "resignation");
      else if (!this.state.result && this.state.control.currentPlayer === player) this.control.finishTurn();
      this.bus.endRoot();
    });
    this.writer.commit();
    return { ok: true };
  }

  /** Advances clocks to now; flag falls emit clock.expired (content decides the outcome). */
  tick(): void {
    if (!this.started || this.state.result || !this.clocks.enabled()) return;
    this.writer.transaction(() => {
      this.bus.beginRoot(this.writer.nextId("action", "a"));
      const flagged = this.clocks.update();
      for (const p of flagged) {
        // Fallback when nothing reacts to clock expiry: the flagged player loses.
        if (!this.state.result && this.state.players[p]?.status === "active" && !this.bus.hasListeners("clock.expired", "after", false)) this.lose([p], "timeout");
      }
      this.effects.advance("ms");
      this.bus.endRoot();
    });
    this.writer.commit();
  }

  /**
   * Network games: charges a remote player's own measured thinking time for the current turn
   * (their device stops their clock when they act; latency is never charged). A flag fall is
   * handled like tick().
   */
  chargeClock(player: string, elapsedMs: number): void {
    if (!this.started || this.state.result || !this.clocks.enabled()) return;
    this.writer.transaction(() => {
      this.bus.beginRoot(this.writer.nextId("action", "a"));
      this.clocks.chargeExternal(player, elapsedMs);
      const flagged = this.clocks.update();
      const e = this.clocks.entry(player);
      if (e?.flagged && !flagged.includes(player)) flagged.push(player);
      for (const p of flagged) {
        if (!this.state.result && this.state.players[p]?.status === "active" && !this.bus.hasListeners("clock.expired", "after", false)) this.lose([p], "timeout");
      }
      this.bus.endRoot();
    });
    this.writer.commit();
  }

  /** Network games: marks a player (dis)connected; clocks may pause per pauseDuring.disconnection. */
  setPlayerConnected(player: string, connected: boolean): void {
    if (!this.started || this.state.result || !this.clocks.enabled()) return;
    this.writer.transaction(() => this.clocks.setDisconnected(player, !connected));
    this.writer.commit();
  }

  /** Pauses or resumes every clock (e.g. while a local game's settings are open). */
  setClocksPaused(paused: boolean): void {
    if (!this.started || this.state.result || !this.clocks.enabled()) return;
    this.writer.transaction(() => (paused ? this.clocks.pause() : this.clocks.resume()));
    this.writer.commit();
  }

  /**
   * Replaces the whole game state with `snapshot` (undo/redo, loading): every part — pieces,
   * variables, effects, clocks, RNG, pending choices, history — comes from it. Running clocks
   * restart from now (time spent while the game was stored does not count).
   */
  restoreState(snapshot: GameState): void {
    if (this.writer.inSimulation) throw new EngineError("session.restore", "Cannot restore a position during a search");
    const copy = structuredClone(snapshot) as unknown as Record<string, unknown>;
    const st = this.state as unknown as Record<string, unknown>;
    for (const k of Object.keys(st)) if (!(k in copy)) delete st[k];
    for (const [k, v] of Object.entries(copy)) st[k] = v;
    // Undo bug (2026-12-22): only the version moved on, so the rules engine's per-player piece
    // index (state object + piece epoch) still described the undone position — a piece captured
    // by the undone move had no moves until something else changed the piece set.
    this.writer.replaced();
    this.rules.invalidate();
    this.positionKeyCache = null;
    this.rebaseClocks();
  }

  /** Running clocks count from now (after restoring or loading a stored position). */
  rebaseClocks(): void {
    const now = this.now();
    for (const [k, e] of Object.entries(this.state.clocks)) {
      if (k !== "_meta" && e && typeof e === "object" && typeof (e as { lastUpdate?: unknown }).lastUpdate === "number") (e as { lastUpdate: number }).lastUpdate = now;
    }
  }

  /** Whether the clocks are paused. */
  get clocksPaused(): boolean {
    return !!(this.state.clocks._meta as { paused?: boolean } | undefined)?.paused;
  }

  /** Fulfils an engine request created by an engine action (Phase 4 providers call this). */
  fulfilEngineRequest(id: string, result: JsonValue): void {
    const req = this.engineRequests.get(id);
    if (!req) throw new EngineError("session.engine", `Unknown engine request "${id}"`);
    this.engineRequests.delete(id);
    this.writer.transaction(() => {
      if (req.storeIn) modifyVariable(this.world.variables, this.writer, req.storeIn.scope as VariableScope, req.storeIn.key, req.storeIn.target ?? req.player, "set", result);
      this.host.emit("engine.analysis_completed", "after", { analysis: result, player: req.player ? makeRef("player", req.player) : null });
    });
    this.writer.commit();
  }

  /**
   * Records engine analysis of a committed action (move quality, R26.9) and announces it. A later
   * call replaces it (better evidence: a deeper search); only the first one is announced.
   */
  annotateAction(index: number, analysis: MoveAnalysis): void {
    const rec = this.state.history.actions[index];
    if (!rec) return;
    const first = !rec.analysis;
    this.writer.transaction(() => {
      this.writer.set(rec as unknown as JsonObject, "analysis", analysis as unknown as JsonValue);
      if (first && rec.player) this.host.emit("engine.move_quality", "after", { player: makeRef("player", rec.player), quality: analysis.quality, loss: analysis.loss });
    });
    this.writer.commit();
  }

  /** Stores the analysis engine's evaluation of the current position, per player (centipawns, R6.35). */
  recordEvaluation(scores: Record<string, number>): void {
    this.writer.transaction(() => {
      for (const [p, v] of Object.entries(scores)) {
        if (!this.state.players[p]) continue;
        const bag = this.state.vars.engine;
        if (!bag[p]) this.writer.set(bag, p, {});
        this.writer.set(bag[p]!, "evaluation", Math.round(v));
      }
      for (const [p, v] of Object.entries(scores)) if (this.state.players[p]) this.host.emit("engine.evaluation_updated", "after", { player: makeRef("player", p), evaluation: Math.round(v) });
    });
    this.writer.commit();
  }

  /** Sets engine-scope settings of a player (initial bot strength; readable/modifiable by rules). */
  setEngineSettings(player: string, values: Record<string, JsonValue>): void {
    if (!this.state.players[player]) return;
    this.writer.transaction(() => {
      const bag = this.state.vars.engine;
      if (!bag[player]) this.writer.set(bag, player, {});
      for (const [k, v] of Object.entries(values)) this.writer.set(bag[player]!, k, v);
    });
    this.writer.commit();
  }

  readVariable(scope: VariableScope, key: string, target: string | null): JsonValue {
    return readVariable(this.world.variables, this.state, scope, key, target);
  }

  /** Applies a legal action without validation, history or end checks (search, perft). Call inside writer.simulate. */
  applyForSearch(action: GameAction): void {
    this.rules.execute(action, { simulated: true });
    this.writer.set(this.state.control, "ply", this.state.control.ply + 1);
    this.control.afterAction(action.consumesTurn ?? action.candidate?.consumesTurn ?? true);
  }

  // ───────────────────────── variable resets ─────────────────────────

  private installVariableResets(): void {
    const decls = this.world.variables.all().filter((d) => d.resetOn);
    for (const d of decls) {
      const r = this.catalog.resolve(d.resetOn!);
      if (!r) throw new EngineError("session.reset-event", `Variable "${d.key}" resets on unknown event "${d.resetOn}"`);
      this.bus.on({
        id: `reset:${d.scope}:${d.key}`,
        event: d.resetOn!,
        timing: r.timing,
        priority: 1000,
        includeSimulated: true,
        handle: (e: GameEvent) => {
          const targets: (string | null)[] = [];
          if (d.scope === "game" || d.scope === "turn") targets.push(null);
          else if (d.scope === "player") {
            const pl = refId(e.payload.player ?? e.payload.affectedPlayer);
            targets.push(...(pl ? [pl] : this.state.playerOrder));
          } else if (d.scope === "piece") {
            const pc = refId(e.payload.piece ?? e.payload.movingPiece);
            targets.push(...(pc ? [pc] : Object.keys(this.state.pieces).filter((id) => this.state.pieces[id]!.type === d.source)));
          } else return;
          for (const t of targets) modifyVariable(this.world.variables, this.writer, d.scope, d.key, t, "reset", undefined, { bypassReadOnly: true });
        },
      });
    }
  }
}

/** Normalises move notation for comparison: strips check/mate/annotation marks, accepts 0-0 and e8Q. */
export function normaliseSan(san: string): string {
  let s = san.trim().replace(/[+#!?]+$/g, "").replace(/^0-0-0$/, "O-O-O").replace(/^0-0$/, "O-O");
  s = s.replace(/^([a-z]\d+|[a-z]x[a-z]\d+)([QRBNK])$/, "$1=$2");
  return s;
}
