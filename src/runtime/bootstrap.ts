/**
 * Composition root: wires the registries of every layer together. This is the only module that
 * knows all primitives; adding a primitive = registering it here (or from a plugin module) —
 * existing content and subsystems are untouched (spec §41 "register additional primitives").
 */
import { GridTopology } from "../board/topology.js";
import { RegionTable, registerRegionPrimitives } from "../board/regions.js";
import { registerModifierPrimitives } from "../effects/modifiers.js";
import { resolveOrientation } from "../board/orientation.js";
import type { Diagnostic } from "../core/diagnostics.js";
import { DEFAULT_LIMITS, type Limits } from "../core/limits.js";
import { generateSeed } from "../core/rng.js";
import { ContentExtensions } from "../content/extensions.js";
import { ContentManager } from "../content/manager.js";
import { MigrationRegistry } from "../content/migrations.js";
import { contentFixups } from "../content/fixups.js";
import { CURRENT_SCHEMA_VERSION } from "../content/schema/common.js";
import type { ContentSource } from "../content/loader.js";
import type { RuleSnapshot } from "../content/snapshot.js";
import { createOperatorRegistry } from "../expressions/index.js";
import type { OperatorRegistry } from "../expressions/registry.js";
import { T, parseType } from "../expressions/types.js";
import { EventBus } from "../events/bus.js";
import { EventCatalog } from "../events/catalog.js";
import { MovementGenerator, MovementRegistry } from "../movement/generator.js";
import { registerMovementPrimitives } from "../movement/primitives.js";
import { registerMovement } from "../movement/schemas.js";
import { createInitialState } from "../state/factory.js";
import { registerPlacementPrimitives } from "../state/generators.js";
import { createConditionRegistry, type ConditionRegistry } from "../conditions/index.js";
import { createActionRegistry, type ActionRegistry } from "../actions/index.js";
import { registerRuleEntries } from "../rules/schemas.js";
import { GameSession, type SessionOptions } from "../session/session.js";
import { normalizeGameOptions } from "../session/options.js";
import type { GameOptions } from "../state/types.js";
import { applyFen } from "../persistence/fen.js";
import type { JsonValue } from "../core/json.js";
import type { ExprType } from "../expressions/types.js";
import type { GameState } from "../state/types.js";
import { GameWorld } from "../state/world.js";
import { StateWriter } from "../state/writer.js";

export interface Registries {
  conditions: ConditionRegistry;
  actions: ActionRegistry;
  extensions: ContentExtensions;
  operators: OperatorRegistry;
  migrations: MigrationRegistry;
  movement: MovementRegistry;
  events: EventCatalog;
}

export function createRegistries(): Registries {
  const extensions = new ContentExtensions();
  extensions.registerContext({ name: "static", description: "a static value", purity: "pure", bindings: {} });
  const initBindings = { state: T.state, player: T.nullable(T.player), piece: T.nullable(T.piece), owner: T.nullable(T.player), cell: T.nullable(T.cell) };
  extensions.registerContext({ name: "initialization", description: "an initial value (evaluated once at game initialisation)", purity: "effectful", bindings: initBindings });
  extensions.registerContext({ name: "derivedVariable", description: "a derived variable", purity: "pure", bindings: initBindings });
  registerRegionPrimitives(extensions);
  registerModifierPrimitives(extensions);
  registerMovement(extensions);
  registerRuleEntries(extensions);
  registerPlacementPrimitives(extensions);
  registerDomainValidators(extensions);
  const gameBindings: Record<string, ExprType> = {
    state: T.state, params: T.object,
    player: T.nullable(T.player), owner: T.nullable(T.player), actingPlayer: T.nullable(T.player), affectedPlayer: T.nullable(T.player), lastPlayer: T.nullable(T.player),
    piece: T.nullable(T.piece), movingPiece: T.nullable(T.piece), capturedPiece: T.nullable(T.piece), capturingPiece: T.nullable(T.piece), source: T.nullable(T.piece), created: T.nullable(T.piece),
    cell: T.nullable(T.cell), origin: T.nullable(T.cell), destination: T.nullable(T.cell), from: T.nullable(T.cell), to: T.nullable(T.cell),
    path: T.list(T.cell), captured: T.list(T.piece), tags: T.list(T.string),
    action: T.object, event: T.object, move: T.object, effect: T.any, target: T.any, targets: T.object, candidate: T.any, choice: T.any, item: T.any, index: T.integer, trigger: T.any,
    result: T.any, analysis: T.any, assignment: T.object, order: T.list(T.string), cells: T.list(T.cell),
  };
  extensions.registerContext({ name: "condition", description: "a game condition", purity: "pure", bindings: gameBindings });
  extensions.registerContext({ name: "action", description: "an action (evaluated when it runs)", purity: "effectful", bindings: gameBindings });
  // Only what is really bound where these are evaluated (session end conditions, draw claims, engine objectives).
  extensions.registerContext({ name: "cellAppearance", description: "how a cell looks (cell appearances; evaluated after every action)", purity: "pure", bindings: { state: T.state, params: T.object, cell: T.cell, viewer: T.nullable(T.player) } });
  extensions.registerContext({ name: "pieceAppearance", description: "how a piece is drawn (indicators; evaluated after every action)", purity: "pure", bindings: { state: T.state, params: T.object, piece: T.piece, owner: T.nullable(T.player), player: T.nullable(T.player) } });
  extensions.registerContext({ name: "endCondition", description: "an end condition or draw claim", purity: "pure", bindings: { state: T.state, params: T.object, player: T.player, lastPlayer: T.nullable(T.player), opponents: T.list(T.player) } });
  // Triggers bind their event's payload (added per trigger) on top of these.
  extensions.registerContext({ name: "trigger", description: "a trigger's conditions and actions", purity: "effectful", bindings: { state: T.state, params: T.object, player: T.nullable(T.player), event: T.object, trigger: T.any } });
  extensions.registerContext({ name: "bot", description: "a bot profile setting (evaluated before each of the bot's moves)", purity: "pure", bindings: { ...gameBindings, player: T.player, opponent: T.nullable(T.player), evaluation: T.number } });
  extensions.registerContext({ name: "transformation", description: "a transformation condition", purity: "pure", bindings: { ...gameBindings, piece: T.piece, owner: T.player, player: T.player, origin: T.cell, destination: T.cell } });
  const conditions = createConditionRegistry();
  extensions.conditionExpander = (node, pointer) => conditions.expand(node, pointer);
  const actions = createActionRegistry();
  for (const a of actions.list()) extensions.registerPrimitive("action", { type: a.type, description: a.description, schema: a.schema, status: "implemented", ...(a.category ? { category: a.category } : {}) });

  const events = new EventCatalog();
  extensions.eventBindings = (name) => {
    const r = events.resolve(name);
    const info = r ? events.get(r.type) : undefined;
    if (!info) return null;
    const out: Record<string, ExprType> = { event: T.object };
    for (const [k, t] of Object.entries(info.payload)) {
      try {
        out[k] = parseType(t);
      } catch {
        out[k] = T.any;
      }
    }
    return out;
  };
  extensions.registerContext({ name: "generator", description: "a starting-position constraint", purity: "pure", bindings: { state: T.state, params: T.object, assignment: T.object, order: T.list(T.string), cells: T.list(T.cell) } });
  const movement = new MovementRegistry();
  registerMovementPrimitives(movement);

  return {
    conditions,
    actions,
    extensions,
    operators: createOperatorRegistry(),
    migrations: contentFixups(new MigrationRegistry(CURRENT_SCHEMA_VERSION)),
    movement,
    events,
  };
}

/** Domain checks run at load time (spec §38: "Starting Board … places a piece on a nonexistent cell"). */
function registerDomainValidators(ext: ContentExtensions): void {
  ext.registerValidator("board", (def) => {
    const out: Diagnostic[] = [];
    const topo = new GridTopology(def, DEFAULT_LIMITS);
    const existing = new Set(topo.initialCells().filter((c) => c.exists).map((c) => c.id));
    if (existing.size === 0) out.push({ severity: "error", code: "board.empty", message: `Board "${def.name}" has no cells.` });
    const regions = new RegionTable(topo, (def.regions ?? {}) as never, existing);
    for (const name of Object.keys((def.regions ?? {}) as object)) {
      try {
        regions.get(name);
      } catch (e) {
        out.push({ severity: "error", code: "board.region", message: `Region "${name}" of board "${def.name}": ${(e as Error).message}`, pointer: `/regions/${name}` });
      }
    }
    return out;
  });

  ext.registerValidator("player", (def) => {
    try {
      resolveOrientation(def.orientation as never);
      return [];
    } catch (e) {
      return [{ severity: "error", code: "player.orientation", message: (e as Error).message, pointer: "/orientation" }];
    }
  });

  ext.registerValidator("starting_board", (def, { lookup }) => {
    const out: Diagnostic[] = [];
    const board = lookup(String(def.board));
    if (!board) return out; // reported as a reference problem
    const topo = new GridTopology(board, DEFAULT_LIMITS);
    const exists = new Map(topo.initialCells().map((c) => [c.id, c.exists]));
    const regions = new RegionTable(topo, (board.regions ?? {}) as never, new Set([...exists].filter(([, e]) => e).map(([id]) => id)));
    const playerIds = new Map<string, string>();
    for (const pid of (def.players ?? []) as string[]) {
      const p = lookup(pid);
      if (!p) continue;
      const inGame = String(p.playerId);
      if (playerIds.has(inGame)) out.push({ severity: "error", code: "starting_board.duplicate-player", message: `Players "${playerIds.get(inGame)}" and "${pid}" both use the in-game ID "${inGame}".`, pointer: "/players" });
      playerIds.set(inGame, pid);
      for (const [role, region] of Object.entries((p.regions ?? {}) as Record<string, string>)) {
        if (!regions.has(region)) out.push({ severity: "error", code: "starting_board.player-region", message: `Player "${p.name}" maps "${role}" to region "${region}", which board "${board.name}" does not have.`, relatedIds: [pid, String(board.id)] });
      }
    }
    // Role coverage: region names in a piece's rules that are not board regions must be roles
    // mapped by every player owning that piece type here (e.g. "pawnStart", "promotion").
    const roleChecked = new Set<string>();
    for (const pl of (def.pieces ?? []) as { type: string; owner: string }[]) {
      const key = `${pl.type}|${pl.owner}`;
      if (roleChecked.has(key)) continue;
      roleChecked.add(key);
      const piece = lookup(pl.type);
      const player = lookup(playerIds.get(pl.owner) ?? "");
      if (!piece || !player) continue;
      const mapped = (player.regions ?? {}) as Record<string, string>;
      for (const name of literalRegionNames(piece)) {
        if (regions.has(name) || name in mapped) continue;
        out.push({ severity: "error", code: "starting_board.unmapped-role", message: `Piece type "${piece.name}" refers to region or role "${name}", but board "${board.name}" has no such region and player "${player.name}" (who owns one here) does not map that role.`, relatedIds: [pl.type, String(playerIds.get(pl.owner))] });
      }
    }
    const occupied = new Map<string, number>();
    ((def.pieces ?? []) as { type: string; owner: string; cell: string | [number, number]; vars?: Record<string, unknown> }[]).forEach((pl, i) => {
      const at = `/pieces/${i}`;
      let id: string;
      try {
        id = topo.resolveId(pl.cell);
      } catch (e) {
        out.push({ severity: "error", code: "starting_board.unknown-cell", message: `Starting board "${def.name}" places a piece on a nonexistent cell: ${(e as Error).message}`, pointer: `${at}/cell` });
        return;
      }
      if (!exists.get(id)) out.push({ severity: "error", code: "starting_board.nonexistent-cell", message: `Starting board "${def.name}" places a piece on "${id}", which is not a playable cell of board "${board.name}".`, pointer: `${at}/cell` });
      if (occupied.has(id)) out.push({ severity: "error", code: "starting_board.occupied", message: `Starting board "${def.name}" places two pieces on "${id}" (pieces #${occupied.get(id)! + 1} and #${i + 1}).`, pointer: `${at}/cell` });
      occupied.set(id, i);
      if (!playerIds.has(pl.owner)) out.push({ severity: "error", code: "starting_board.unknown-owner", message: `Piece #${i + 1} is owned by "${pl.owner}", which is not one of this starting board's players (${[...playerIds.keys()].join(", ")}).`, pointer: `${at}/owner` });
      const piece = lookup(pl.type);
      if (piece && pl.vars) {
        const declared = new Set(((piece.variables ?? []) as { key: string }[]).map((v) => v.key));
        for (const k of Object.keys(pl.vars)) {
          if (!declared.has(k)) out.push({ severity: "error", code: "starting_board.undeclared-variable", message: `Piece #${i + 1} sets variable "${k}", which "${piece.name}" does not declare.`, pointer: `${at}/vars/${k}` });
        }
      }
    });
    return out;
  });
}

export interface RuntimeOptions {
  sources: ContentSource[];
  safeMode?: boolean;
  disabledPacks?: string[];
  limits?: Limits;
}

/** Headless runtime: content + registries. Used by the CLI, tests, the server and the UI. */
export class Runtime {
  readonly registries: Registries;
  readonly content: ContentManager;
  readonly limits: Limits;

  constructor(options: RuntimeOptions) {
    this.registries = createRegistries();
    this.limits = options.limits ?? DEFAULT_LIMITS;
    this.content = new ContentManager({
      sources: options.sources,
      safeMode: options.safeMode,
      disabledPacks: options.disabledPacks,
      extensions: this.registries.extensions,
      operators: this.registries.operators,
      migrations: this.registries.migrations,
    });
  }

  /**
   * Phase-1 game setup: compiles a snapshot rooted at a starting board and builds the initial
   * state. (Phase 2 replaces the root with a gamemode and adds control/rules.)
   */
  createGame(startingBoardId: string, opts: { seed?: string; snapshot?: RuleSnapshot } = {}): GameInstance {
    let snapshot = opts.snapshot;
    if (!snapshot) {
      const r = this.content.snapshot([startingBoardId]);
      if ("diagnostics" in r) throw new Error(`Cannot start: ${r.diagnostics.map((d) => d.message).join("; ")}`);
      snapshot = r.snapshot;
    }
    const world = new GameWorld(snapshot, startingBoardId, { operators: this.registries.operators, limits: this.limits });
    world.expandCondition = memoExpand((n) => this.registries.conditions.expandOrThrow(n));
    const state = createInitialState(world, { seed: opts.seed ?? generateSeed() });
    return new GameInstance(world, state, this.registries);
  }

  /**
   * Creates an authoritative game session for a gamemode (Phase 2). The rule snapshot is rooted at
   * the gamemode, so the game keeps its rules even if content is edited or reloaded later.
   */
  /** A session whose position comes from a FEN (gamemode must define a FEN mapping). */
  createSessionFromFen(gamemodeId: string, fen: string, opts: Parameters<Runtime["createSession"]>[1] = {}): GameSession {
    return this.createSession(gamemodeId, { ...opts, setup: (s) => applyFen(s.world, s.state, s.writer, fen) });
  }

  createSession(gamemodeId: string, opts: { startingBoard?: string; seed?: string; params?: Record<string, JsonValue>; snapshot?: RuleSnapshot; start?: boolean; options?: GameOptions; extensions?: string[] | null } & SessionOptions = {}): GameSession {
    let snapshot = opts.snapshot;
    if (!snapshot) {
      // Gamemode extensions of enabled packs: additions always, options / rule changes as chosen.
      const r = this.content.snapshot([gamemodeId], { extensions: opts.extensions ?? null });
      if ("diagnostics" in r) throw new Error(`Cannot start "${gamemodeId}": ${r.diagnostics.map((d) => d.message).join("; ")}`);
      snapshot = r.snapshot;
    }
    const gm = snapshot.definitions[gamemodeId];
    if (!gm) throw new Error(`"${gamemodeId}" is not in the snapshot`);
    const boards = gm.startingBoards as string[];
    const startingBoard = opts.startingBoard ?? boards[0]!;
    if (!boards.includes(startingBoard)) throw new Error(`Starting board "${startingBoard}" is not compatible with gamemode "${gm.name}"`);
    const params: Record<string, JsonValue> = {};
    for (const p of (gm.parameters ?? []) as { key: string; default: JsonValue; min?: number; max?: number; type: string; options?: { value: JsonValue }[] }[]) {
      const v = opts.params && p.key in opts.params ? opts.params[p.key]! : p.default;
      if ((p.type === "integer" || p.type === "number") && (typeof v !== "number" || (p.min !== undefined && v < p.min) || (p.max !== undefined && v > p.max))) throw new Error(`Parameter "${p.key}" must be a number in [${p.min ?? "-∞"}, ${p.max ?? "∞"}]`);
      if (p.type === "integer" && !Number.isInteger(v)) throw new Error(`Parameter "${p.key}" must be an integer`);
      if (p.type === "boolean" && typeof v !== "boolean") throw new Error(`Parameter "${p.key}" must be true or false`);
      if (p.type === "choice" && p.options && !p.options.some((o) => JSON.stringify(o.value) === JSON.stringify(v))) throw new Error(`Parameter "${p.key}" must be one of the options`);
      params[p.key] = v;
    }
    for (const k of Object.keys(opts.params ?? {})) if (!(gm.parameters as { key: string }[] | undefined)?.some((p) => p.key === k)) throw new Error(`Gamemode "${gm.name}" has no parameter "${k}"`);
    const world = new GameWorld(snapshot, startingBoard, { operators: this.registries.operators, limits: this.limits, gamemodeId });
    world.expandCondition = memoExpand((n) => this.registries.conditions.expandOrThrow(n));
    // A starting board given as a FEN (no piece list) is set up from it: pieces, side to move,
    // castling, en passant and move counters.
    const sbDef = snapshot.definitions[startingBoard] as { fen?: string; pieces?: unknown[] } | undefined;
    if (typeof sbDef?.fen === "string" && sbDef.fen.trim() && !sbDef.pieces?.length && !opts.setup) {
      const fen = sbDef.fen;
      opts = { ...opts, setup: (s) => applyFen(s.world, s.state, s.writer, fen) };
    }
    const state = createInitialState(world, { seed: opts.seed ?? generateSeed(), params, ...(opts.options ? { gameOptions: normalizeGameOptions(opts.options) } : {}) });
    const session = new GameSession(world, state, { actions: this.registries.actions, movement: this.registries.movement, events: this.registries.events }, opts);
    if (opts.start !== false) session.start();
    return session;
  }
}

/**
 * Rebuilds a session from a rule snapshot and a game state, e.g. inside an engine worker (the
 * snapshot is self-contained, so no content needs to be loaded there).
 */
export function resumeSession(runtime: Runtime, snapshot: RuleSnapshot, gamemodeId: string, startingBoard: string, state: GameState): GameSession {
  const world = new GameWorld(snapshot, startingBoard, { operators: runtime.registries.operators, limits: runtime.limits, gamemodeId });
  world.expandCondition = memoExpand((n) => runtime.registries.conditions.expandOrThrow(n));
  return GameSession.resume(world, state, { actions: runtime.registries.actions, movement: runtime.registries.movement, events: runtime.registries.events }, { keepEventLog: false });
}

export class GameInstance {
  readonly writer: StateWriter;
  readonly movement: MovementGenerator;
  readonly events: EventBus;

  constructor(readonly world: GameWorld, readonly state: GameState, registries: Registries) {
    this.writer = new StateWriter(state);
    this.movement = new MovementGenerator(world, registries.movement);
    this.events = new EventBus(registries.events, world.limits, {
      keepLog: true,
      nextId: () => this.writer.nextId("event", "e"),
    });
  }
}

/** Literal region/role names used under a "region" key anywhere in a definition. */
function literalRegionNames(node: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(node)) for (const n of node) literalRegionNames(n, out);
  else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (k === "region" && typeof v === "string" && !v.startsWith("$")) out.add(v);
      else literalRegionNames(v, out);
    }
  }
  return out;
}

/**
 * Condition expansion is pure for a game (fixed content), and the same content objects are
 * expanded on every evaluation (end conditions after each searched move): memoised by identity.
 */
function memoExpand(f: (n: unknown) => unknown): (n: unknown) => unknown {
  const memo = new WeakMap<object, unknown>();
  return (n) => {
    if (!n || typeof n !== "object") return f(n);
    if (memo.has(n)) return memo.get(n);
    const v = f(n);
    memo.set(n, v);
    return v;
  };
}
