/**
 * Builds the initial GameState from a GameWorld (rule snapshot + starting board).
 *
 * Deterministic initialisation order (randomness in variable defaults is drawn in this order, so
 * a seed always reproduces the same game): game variables → players (turn order) → piece-type
 * variables (definition ID order) → cells (rank-major) → pieces (starting-board order).
 *
 * Phase 1 scope: fixed placements. Generated placements, initial effects, clocks and control
 * initialisation are Phase 2 (they need actions/control).
 */
import { resolveOrientation } from "../board/orientation.js";
import { EngineError } from "../core/errors.js";
import { deepClone, type JsonValue } from "../core/json.js";
import { createRngState } from "../core/rng.js";
import { isDynamic } from "../expressions/syntax.js";
import { makeRef } from "../expressions/values.js";
import { valueMatchesType } from "../variables/operations.js";
import type { VariableDecl, VariableScope } from "../variables/catalog.js";
import { createPiece, takeOffBoard } from "./mutations.js";
import { runGenerators } from "./generators.js";
import type { CellState, GameState, PlayerState, TeamState, Vars } from "./types.js";
import type { GameWorld } from "./world.js";
import { StateWriter } from "./writer.js";

export class GameSetupError extends EngineError {
  constructor(readonly problems: string[]) {
    super("setup.invalid", `The game cannot start:\n- ${problems.join("\n- ")}`, { problems });
  }
}

export interface InitialStateOptions {
  seed: string;
  params?: Record<string, JsonValue>;
  sandbox?: boolean;
}

export function createInitialState(world: GameWorld, options: InitialStateOptions): GameState {
  const problems: string[] = [...world.declarationErrors];
  const sb = world.startingBoard;

  const cells: Record<string, CellState> = {};
  for (const c of world.topology.initialCells()) {
    cells[c.id] = {
      exists: c.exists,
      blocked: c.blocked,
      inaccessibleUntilPly: null,
      terrain: c.terrain,
      tags: c.tags,
      owner: c.owner,
      color: c.color,
      vars: c.vars as Vars,
      effects: [],
      portal: c.portal,
      occupancy: c.occupancy,
    };
  }

  const players: Record<string, PlayerState> = {};
  const teams: Record<string, TeamState> = {};
  const order: string[] = [];
  for (const def of world.playerDefs) {
    const id = String(def.playerId);
    if (players[id]) {
      problems.push(`Two player configurations use the player ID "${id}".`);
      continue;
    }
    const o = resolveOrientation(def.orientation as never);
    const team = (def.team as string | undefined) ?? null;
    players[id] = {
      id,
      definition: String(def.id),
      name: String(def.name),
      color: String(def.color),
      pieceColor: String(def.pieceColor ?? def.color),
      team,
      forward: o.forward,
      right: o.right,
      regions: (def.regions as Record<string, string> | undefined) ?? {},
      controller: String(def.controller ?? "any"),
      status: "active",
      vars: {},
      effects: [],
      abilities: (def.abilities as string[] | undefined) ?? [],
    };
    order.push(id);
    if (team) {
      teams[team] ??= { id: team, players: [], vars: {}, effects: [] };
      teams[team]!.players.push(id);
    }
    for (const [role, region] of Object.entries(players[id]!.regions)) {
      if (!world.regions.has(region)) problems.push(`Player "${id}" maps role "${role}" to region "${region}", which board "${world.boardDef.name}" does not define.`);
    }
  }

  const state: GameState = {
    stateVersion: 1,
    snapshotHash: world.snapshot.hash,
    startingBoard: world.startingBoardId,
    board: { boardId: String(world.boardDef.id), cells, links: {}, regionEdits: {} },
    pieces: {},
    occupancy: {},
    players,
    playerOrder: order,
    teams,
    relationships: {},
    vars: { game: {}, turn: {}, pieceType: {}, triggers: {}, engine: {} },
    memo: {},
    params: options.params ?? {},
    effects: [],
    toggles: { rules: {}, triggers: {} },
    abilityUses: {},
    control: {
      phase: "initialized",
      currentPlayer: null,
      turnNumber: 1,
      moveNumber: 1,
      ply: 0,
      actionsThisTurn: 0,
      turnOrder: [...order],
      pendingChoice: null,
      machine: {},
    },
    clocks: {},
    history: { actions: [], positionCounts: {} },
    rng: createRngState(options.seed),
    result: null,
    counters: { piece: 0, event: 0, action: 0, effect: 0 },
    flags: { sandbox: options.sandbox ?? false, modified: false },
  };

  const w = new StateWriter(state);
  const overrides = (sb.variables ?? {}) as { game?: Vars; players?: Record<string, Vars>; cells?: Record<string, Vars> };

  w.withRng((rng) => {
    const ev = world.evaluator(state, { purity: "effectful", writer: w, rng });
    const init = (decls: VariableDecl[], target: Vars, given: Vars | undefined, bindings: Record<string, unknown>, where: string) => {
      for (const [k] of Object.entries(given ?? {})) {
        if (!decls.some((d) => d.key === k)) problems.push(`${where} sets undeclared variable "${k}".`);
      }
      for (const d of decls) {
        if (d.derived !== undefined) continue;
        let v: unknown;
        try {
          v = given && d.key in given ? given[d.key] : isDynamic(d.default) ? ev.evaluate(d.default, bindings) : deepClone(d.default);
        } catch (e) {
          problems.push(`${where}: initial value of "${d.key}" failed: ${(e as Error).message}`);
          continue;
        }
        if (!valueMatchesType(v, d.type)) {
          problems.push(`${where}: variable "${d.key}" expects ${d.typeText} but its initial value is ${JSON.stringify(v)}.`);
          continue;
        }
        target[d.key] = v as JsonValue;
      }
    };
    const base = { state: makeRef("state", "state") };
    init(world.variables.list("game"), state.vars.game, overrides.game, base, "Game");
    for (const pid of order) {
      init(world.variables.list("player", pid), players[pid]!.vars, overrides.players?.[pid], { ...base, player: makeRef("player", pid) }, `Player "${pid}"`);
    }
    for (const typeId of [...world.pieceTypes.keys()].sort()) {
      const decls = world.variables.list("pieceType" as VariableScope, typeId).filter((d) => d.source === typeId);
      if (decls.length) {
        state.vars.pieceType[typeId] = {};
        init(decls, state.vars.pieceType[typeId]!, undefined, base, `Piece type "${typeId}"`);
      }
    }
    const cellDecls = world.variables.list("cell");
    for (const id of world.topology.allCellIds) {
      init(cellDecls, cells[id]!.vars, overrides.cells?.[id], { ...base, cell: makeRef("cell", id) }, `Cell "${id}"`);
    }
    for (const id of Object.keys(overrides.players ?? {})) if (!players[id]) problems.push(`Starting variables refer to unknown player "${id}".`);
    for (const id of Object.keys(overrides.cells ?? {})) if (!cells[id]) problems.push(`Starting variables refer to unknown cell "${id}".`);

    // Pieces, in starting-board order (deterministic runtime IDs p1, p2, …).
    const placements = (sb.pieces ?? []) as { type: string; owner: string; cell: string | [number, number]; color?: string; vars?: Vars }[];
    placements.forEach((pl, i) => {
      const where = `Starting board "${sb.name}" piece #${i + 1} (${pl.type} on ${Array.isArray(pl.cell) ? `[${pl.cell.join(", ")}]` : pl.cell})`;
      if (!world.pieceTypes.has(pl.type)) return problems.push(`${where}: unknown piece type.`);
      if (!players[pl.owner]) return problems.push(`${where}: owner "${pl.owner}" is not one of the players (${order.join(", ")}).`);
      let cellId: string;
      try {
        cellId = world.topology.resolveId(pl.cell);
      } catch (e) {
        return problems.push(`${where}: ${(e as Error).message}`);
      }
      if (!cells[cellId]!.exists) return problems.push(`${where}: places a piece on a nonexistent cell.`);
      if (state.occupancy[cellId] !== undefined) return problems.push(`${where}: the cell is already occupied.`);
      const pieceId = createPiece(w, { type: pl.type, owner: pl.owner, cell: cellId, color: pl.color ?? null });
      const piece = state.pieces[pieceId]!;
      init(world.variables.list("piece", pl.type).filter((d) => d.source === pl.type), piece.vars, pl.vars, { ...base, piece: makeRef("piece", pieceId), owner: makeRef("player", pl.owner) }, where);
      return undefined;
    });

    // Generated placements (random, shuffled with constraints, mirrored).
    const before = new Set(Object.keys(state.pieces));
    try {
      runGenerators(world, state, w, rng, ev, problems);
    } catch (e) {
      problems.push(`Starting-position generator failed: ${(e as Error).message}`);
    }
    for (const id of Object.keys(state.pieces)) {
      if (before.has(id)) continue;
      const p = state.pieces[id]!;
      init(world.variables.list("piece", p.type).filter((d) => d.source === p.type), p.vars, undefined, { ...base, piece: makeRef("piece", id), owner: p.owner ? makeRef("player", p.owner) : null }, `Generated piece ${id}`);
    }

    // Reserves.
    for (const r of (sb.reserves ?? []) as { type: string; player: string; count?: number }[]) {
      if (!players[r.player]) {
        problems.push(`Reserve refers to unknown player "${r.player}".`);
        continue;
      }
      for (let i = 0; i < (r.count ?? 1); i++) {
        const id = createPiece(w, { type: r.type, owner: r.player });
        takeOffBoard(w, id, "reserve", r.player);
        init(world.variables.list("piece", r.type).filter((d) => d.source === r.type), state.pieces[id]!.vars, undefined, { ...base, piece: makeRef("piece", id), owner: makeRef("player", r.player) }, `Reserve piece ${id}`);
      }
    }
  });
  w.commit();

  if (problems.length) throw new GameSetupError(problems);
  return state;
}
