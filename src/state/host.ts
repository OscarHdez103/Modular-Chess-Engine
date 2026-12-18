/**
 * GameHost: implements the expression language's read-only view of a game
 * (expressions/catalog.ts is the contract; tests verify every field is implemented).
 */
import { tagsMatch, type TagMatch } from "../core/tags.js";
import { ExpressionError } from "../core/errors.js";
import type { JsonValue } from "../core/json.js";
import type { ExpressionHost, GameServices } from "../expressions/registry.js";
import { isRef, makeRef, refId, type Ref } from "../expressions/values.js";
import { declOwner, readVariable } from "../variables/operations.js";
import type { VariableScope } from "../variables/catalog.js";
import { cellStatus, occupantOf, stepCell } from "./queries.js";
import type { GameState, PieceInstance } from "./types.js";
import type { GameWorld } from "./world.js";
import type { StateWriter } from "./writer.js";

const STATE_REF = makeRef("state", "state");

export class GameHost implements ExpressionHost {
  constructor(
    private readonly world: GameWorld,
    private readonly state: GameState,
    private readonly writer?: StateWriter,
  ) {}

  static stateRef(): Ref {
    return STATE_REF;
  }

  get services(): GameServices | undefined {
    return this.world.servicesFor(this.state);
  }

  cellInRegion(cell: Ref, region: string, player: Ref | null): boolean {
    const name = this.resolveRegionName(region, player?.id ?? null);
    const edits = this.state.board.regionEdits[name];
    if (edits) {
      if (edits.removed.includes(cell.id)) return false;
      if (edits.added.includes(cell.id)) return true;
    }
    const set = this.world.regionSet(name);
    if (!set) throw new ExpressionError(`Unknown region "${name}"${player && name === region ? ` (player "${player.id}" does not map a role "${region}")` : ""}`);
    return set.has(cell.id);
  }

  getField(ref: Ref, field: string): unknown {
    switch (ref.ref) {
      case "piece":
        return this.pieceField(ref.id, field);
      case "player":
        return this.playerField(ref.id, field);
      case "cell":
        return this.cellField(ref.id, field);
      case "pieceType":
        return this.pieceTypeField(ref.id, field);
      case "team":
        return this.teamField(ref.id, field);
      case "state":
        return this.stateField(field);
      default:
        throw new ExpressionError(`Cannot read "${field}" of a ${ref.ref} reference`);
    }
  }

  private piece(id: string): PieceInstance {
    const p = this.state.pieces[id];
    if (!p) throw new ExpressionError(`Piece "${id}" does not exist`);
    return p;
  }

  private pieceField(id: string, field: string): unknown {
    const p = this.piece(id);
    const t = this.world.pieceType(p.type);
    switch (field) {
      case "id": return p.id;
      case "type": return makeRef("pieceType", p.type);
      case "originalType": return makeRef("pieceType", p.transformations[0]?.from ?? p.type);
      case "startCell": return p.startCell && this.state.board.cells[p.startCell] ? makeRef("cell", p.startCell) : null;
      case "previousType": {
        const last = p.transformations[p.transformations.length - 1];
        return last ? makeRef("pieceType", last.from) : null;
      }
      case "transformed": return (p.transformations[0]?.from ?? p.type) !== p.type;
      case "transformations": return p.transformations.map((t) => ({ ...t }));
      case "owner": return p.owner === null ? null : makeRef("player", p.owner);
      case "color": return p.color ?? (p.owner ? this.state.players[p.owner]?.pieceColor ?? null : null);
      case "team": {
        const team = p.owner ? this.state.players[p.owner]?.team : null;
        return team ? makeRef("team", team) : null;
      }
      case "cell": return p.cell === null ? null : makeRef("cell", p.cell);
      case "location": return p.location;
      case "previousCell": return p.previousCell === null ? null : makeRef("cell", p.previousCell);
      case "moveCount": return p.moveCount;
      case "captureCount": return p.captureCount;
      case "hasMoved": return p.moveCount > 0;
      case "tags": return t.tags;
      case "materialValue": return this.services?.materialValue ? this.services.materialValue(p.id) : t.materialValue;
      case "royal": return t.royal;
      case "effects": return p.effects.map((e) => e.effect);
      case "vars": return this.varsView("piece", p.id, p.vars);
    }
    throw new ExpressionError(`piece has no field "${field}"`);
  }

  private playerField(id: string, field: string): unknown {
    const p = this.state.players[id];
    if (!p) throw new ExpressionError(`Player "${id}" does not exist`);
    switch (field) {
      case "id": return p.id;
      case "name": return p.name;
      case "color": return p.color;
      case "team": return p.team ? makeRef("team", p.team) : null;
      case "status": return p.status;
      case "forward": return p.forward;
      case "right": return p.right;
      case "regions": return p.regions;
      case "reserve": return Object.values(this.state.pieces).filter((x) => x.location === "reserve" && x.heldBy === id).map((x) => makeRef("piece", x.id));
      case "inCheck": {
        if (!this.services) throw new ExpressionError("inCheck needs a game session");
        return this.services.inCheck(id);
      }
      case "effects": return p.effects.map((e) => e.effect);
      case "pieces": return Object.values(this.state.pieces).filter((x) => x.location === "board" && x.owner === id).map((x) => makeRef("piece", x.id));
      case "vars": return this.varsView("player", id, p.vars);
      case "movesMade": return this.state.history.actions.reduce((n, a) => n + (a.player === id ? 1 : 0), 0);
      case "turnsTaken": return p.turnsTaken ?? 0;
      case "engine": return (this.state.vars.engine[id] ?? {}) as JsonValue;
      case "evaluation": return (this.state.vars.engine[id]?.evaluation as number | undefined) ?? null;
      case "lastMoveQuality":
      case "lastMoveLoss": {
        const a = this.state.history.actions;
        for (let i = a.length - 1; i >= 0; i--) {
          if (a[i]!.player !== id) continue;
          const an = a[i]!.analysis;
          if (!an) return null;
          return field === "lastMoveQuality" ? an.quality : an.loss;
        }
        return null;
      }
    }
    throw new ExpressionError(`player has no field "${field}"`);
  }

  private cellField(id: string, field: string): unknown {
    const c = this.state.board.cells[id];
    const coord = this.world.topology.coordOf(id);
    if (!coord) throw new ExpressionError(`Cell "${id}" is not on this board`);
    switch (field) {
      case "id": return id;
      case "x": return coord[0];
      case "y": return coord[1];
      case "coordinate": return [coord[0], coord[1]];
      case "exists": return c?.exists === true;
      case "blocked": return c?.blocked === true;
      case "empty": return cellStatus(this.state, id) === "empty";
      case "occupant": {
        const o = occupantOf(this.state, id);
        return o ? makeRef("piece", o.id) : null;
      }
      case "terrain": return c?.terrain ?? null;
      case "tags": return c?.tags ?? [];
      case "regions": return this.world.regions.regionsOf(id);
      case "owner": return c?.owner ? makeRef("player", c.owner) : null;
      case "color": return c?.color ?? "none";
      case "portal": return c?.portal ? makeRef("cell", c.portal) : null;
      case "inaccessible": return !!c && c.inaccessibleUntilPly !== null && this.state.control.ply < c.inaccessibleUntilPly;
      case "inaccessibleFor": return c && c.inaccessibleUntilPly !== null ? Math.max(0, c.inaccessibleUntilPly - this.state.control.ply) : 0;
      case "inaccessibleFraction": {
        if (!c || c.inaccessibleUntilPly === null || this.state.control.ply >= c.inaccessibleUntilPly) return 0;
        const total = c.inaccessibleUntilPly - (c.inaccessibleFromPly ?? this.state.control.ply);
        return total > 0 ? Math.min(1, (c.inaccessibleUntilPly - this.state.control.ply) / total) : 1;
      }
      case "effects": return (c?.effects ?? []).map((e) => e.effect);
      case "vars": return this.varsView("cell", id, c?.vars ?? {});
    }
    throw new ExpressionError(`cell has no field "${field}"`);
  }

  private pieceTypeField(id: string, field: string): unknown {
    const t = this.world.pieceType(id);
    switch (field) {
      case "id": return t.id;
      case "name": return t.name;
      case "symbol": return t.symbol;
      case "tags": return t.tags;
      case "materialValue": return t.materialValue;
      case "royal": return t.royal;
      case "vars": return this.varsView("pieceType", id, this.state.vars.pieceType[id] ?? {});
    }
    throw new ExpressionError(`pieceType has no field "${field}"`);
  }

  private teamField(id: string, field: string): unknown {
    const t = this.state.teams[id];
    if (!t) throw new ExpressionError(`Team "${id}" does not exist`);
    switch (field) {
      case "id": return t.id;
      case "players": return t.players.map((p) => makeRef("player", p));
      case "vars": return this.varsView("team", id, t.vars);
    }
    throw new ExpressionError(`team has no field "${field}"`);
  }

  private stateField(field: string): unknown {
    const s = this.state;
    const actions = s.history.actions;
    switch (field) {
      case "ply": return s.control.ply;
      case "turnNumber": return s.control.turnNumber;
      case "moveNumber": return s.control.moveNumber;
      case "currentPlayer": return s.control.currentPlayer ? makeRef("player", s.control.currentPlayer) : null;
      case "phase": return s.control.phase;
      case "actionsThisTurn": return s.control.actionsThisTurn;
      case "actionsAllowed": return turnActions(s).allowed;
      case "actionsLeft": return turnActions(s).left;
      case "lastMove": return actions.length ? (actions[actions.length - 1] as unknown as JsonValue) : null;
      case "lastCapture": {
        for (let i = actions.length - 1; i >= 0; i--) if ((actions[i]!.data.captures as unknown[] | undefined)?.length) return actions[i] as unknown as JsonValue;
        return null;
      }
      case "history": return actions as unknown as JsonValue;
      case "players": return s.playerOrder.map((p) => makeRef("player", p));
      case "activePlayers": return s.playerOrder.filter((p) => s.players[p]!.status === "active").map((p) => makeRef("player", p));
      case "pieces": return Object.values(s.pieces).filter((p) => p.location === "board").map((p) => makeRef("piece", p.id));
      case "vars": return this.varsView("game", null, s.vars.game);
      case "turnVars": return this.varsView("turn", null, s.vars.turn);
      case "seed": return s.rng.seed;
    }
    throw new ExpressionError(`state has no field "${field}"`);
  }

  /** Vars object including declared defaults and derived values. */
  private varsView(scope: VariableScope, target: string | null, stored: Record<string, JsonValue>): Record<string, unknown> {
    const out: Record<string, unknown> = { ...stored };
    for (const d of this.world.variables.list(scope, declOwner(this.state, scope, target))) {
      if (d.derived !== undefined) out[d.key] = this.evalDerived(d.derived, scope, target);
      else if (!(d.key in out)) out[d.key] = d.default;
    }
    return out;
  }

  private evalDerived(expr: unknown, scope: VariableScope, target: string | null): unknown {
    const ev = this.world.evaluator(this.state, { purity: "pure" });
    return ev.evaluate(expr, this.bindingsFor(scope, target));
  }

  private bindingsFor(scope: VariableScope, target: string | null): Record<string, unknown> {
    const b: Record<string, unknown> = { state: STATE_REF };
    if (scope === "piece" && target) {
      b.piece = makeRef("piece", target);
      const o = this.state.pieces[target]?.owner;
      b.owner = o ? makeRef("player", o) : null;
    }
    if (scope === "player" && target) b.player = makeRef("player", target);
    if (scope === "cell" && target) b.cell = makeRef("cell", target);
    return b;
  }

  readVariable(scope: string, key: string, target: unknown, bindings: Readonly<Record<string, unknown>>): unknown {
    const sc = scope as VariableScope;
    let t = refId(target);
    if (t === null) {
      // Context defaults.
      const pick = (...names: string[]) => {
        for (const n of names) {
          const v = bindings[n];
          if (isRef(v)) return v.id;
        }
        return null;
      };
      if (sc === "piece") t = pick("piece", "movingPiece");
      else if (sc === "player" || sc === "engine") t = pick("player", "owner", "actingPlayer");
      else if (sc === "cell") t = pick("cell", "destination");
      else if (sc === "pieceType") {
        const p = pick("piece", "movingPiece");
        t = p ? this.state.pieces[p]?.type ?? null : null;
      } else if (sc === "team") {
        const p = pick("player", "owner");
        t = p ? this.state.players[p]?.team ?? null : null;
      } else if (sc === "event") {
        const ev = bindings.event as Record<string, unknown> | undefined;
        if (!ev) throw new ExpressionError("event variables are only available while handling an event");
        return (ev.vars as Record<string, unknown> | undefined)?.[key] ?? null;
      }
    }
    const decl = this.world.variables.lookup(sc, key, declOwner(this.state, sc, t));
    if (decl?.derived !== undefined) return this.evalDerived(decl.derived, sc, t);
    try {
      return readVariable(this.world.variables, this.state, sc, key, t);
    } catch (e) {
      throw new ExpressionError((e as Error).message);
    }
  }

  cellAt(coordinate: [number, number]): Ref | null {
    const id = this.world.topology.idAt(coordinate);
    return id && this.state.board.cells[id]?.exists ? makeRef("cell", id) : null;
  }
  cellById(id: string): Ref | null {
    return this.state.board.cells[id]?.exists ? makeRef("cell", id) : null;
  }
  offsetCell(cell: Ref, vector: [number, number]): Ref | null {
    const id = stepCell(this.world.topology, this.state, cell.id, vector);
    return id && this.state.board.cells[id]?.exists ? makeRef("cell", id) : null;
  }

  /** Region name, or a player role resolved through the player's region mapping. */
  resolveRegionName(region: string, player: string | null): string {
    if (player) {
      const mapped = this.state.players[player]?.regions[region];
      if (mapped) return mapped;
    }
    return region;
  }

  regionCells(region: string, player: Ref | null): Ref[] {
    const name = this.resolveRegionName(region, player?.id ?? null);
    const set = this.world.regionSet(name);
    if (!set) throw new ExpressionError(`Unknown region "${name}"`);
    const edits = this.state.board.regionEdits[name];
    return this.world.topology.allCellIds
      .filter((id) => (edits?.added.includes(id) || (set.has(id) && !edits?.removed.includes(id))) && this.state.board.cells[id]?.exists)
      .map((id) => makeRef("cell", id));
  }

  pieces(filter: { owner?: string | null; type?: string | null; tag?: string | null; tags?: TagMatch | null; region?: string | null }): Ref[] {
    let regionSet: ReadonlySet<string> | null = null;
    if (filter.region) regionSet = this.world.regions.get(this.resolveRegionName(filter.region, filter.owner ?? null));
    const out: Ref[] = [];
    for (const p of Object.values(this.state.pieces)) {
      if (p.location !== "board") continue;
      if (filter.owner && p.owner !== filter.owner) continue;
      if (filter.type && p.type !== filter.type) continue;
      if (filter.tag && !tagsMatch([filter.tag], this.world.pieceType(p.type).tags)) continue;
      if (filter.tags && !tagsMatch(filter.tags, this.world.pieceType(p.type).tags)) continue;
      if (regionSet && (!p.cell || !regionSet.has(p.cell))) continue;
      out.push(makeRef("piece", p.id));
    }
    return out;
  }

  memoGet(key: string) {
    return key in this.state.memo ? { found: true, value: this.state.memo[key] } : { found: false };
  }
  memoSet(key: string, value: unknown): void {
    if (!this.writer) throw new ExpressionError("Memoised values can only be stored in effectful contexts");
    this.writer.set(this.state.memo, key, value as JsonValue);
  }
}

/** Actions allowed in the current turn and those left (from the control's bookkeeping). */
export function turnActions(s: GameState): { allowed: number; used: number; left: number } {
  const allowed = Math.max(1, Number((s.control.machine as { allowed?: unknown } | null | undefined)?.allowed ?? 1) || 1);
  const used = s.control.actionsThisTurn;
  return { allowed, used, left: Math.max(0, allowed - used) };
}
