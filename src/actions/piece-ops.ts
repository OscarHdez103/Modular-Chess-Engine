/**
 * Shared piece operations with event emission. Used by action primitives and by the rules
 * layer's move execution, so a capture by an ordinary move and a capture by a trigger behave the
 * same (same events, same outcomes).
 */
import { makeRef } from "../expressions/values.js";
import { isDynamic } from "../expressions/syntax.js";
import { deepClone, type JsonValue } from "../core/json.js";
import { createPiece, movePiece, placePiece, takeOffBoard } from "../state/mutations.js";
import type { CellId, PieceId, PlayerId } from "../state/types.js";
import type { ActionHost } from "./types.js";
import { ActionError } from "./types.js";

const pr = (id: string | null) => (id ? makeRef("piece", id) : null);
const plr = (id: string | null) => (id ? makeRef("player", id) : null);
const cr = (id: string | null) => (id ? makeRef("cell", id) : null);

export type CaptureOutcome = "remove" | "reserve" | "convert";

/**
 * Captures a piece. Returns false if a before-handler cancelled the capture.
 *  - remove:  the piece leaves the board ("captured", held by the capturing player)
 *  - reserve: the piece joins the capturing player's reserve, owned by that player
 *  - convert: the piece changes owner; it stays on its cell unless `vacate` is true, in which
 *             case it goes to the new owner's reserve
 */
export function capturePiece(host: ActionHost, pieceId: PieceId, capturerId: PieceId | null, outcome: CaptureOutcome = "remove", opts: { capturingPlayer?: PlayerId | null; vacate?: boolean } = {}): boolean {
  const s = host.state;
  const victim = s.pieces[pieceId];
  if (!victim || victim.location !== "board") throw new ActionError(`Piece "${pieceId}" is not on the board and cannot be captured`, "capturePiece");
  const capturer = capturerId ? s.pieces[capturerId] : null;
  const capturingPlayer = opts.capturingPlayer ?? capturer?.owner ?? null;
  const cell = victim.cell;
  const payload = () => ({ capturedPiece: pr(pieceId), capturingPiece: pr(capturerId), cell: cr(cell), affectedPlayer: plr(victim.owner), actingPlayer: plr(capturingPlayer), outcome });
  if (host.bus.hasListeners("piece.captured", "before", host.writer.inSimulation)) {
    if (host.emit("piece.captured", "before", payload()).cancelled) return false;
  }
  const w = host.writer;
  switch (outcome) {
    case "remove":
      takeOffBoard(w, pieceId, "captured", capturingPlayer);
      break;
    case "reserve":
      takeOffBoard(w, pieceId, "reserve", capturingPlayer);
      w.set(victim, "owner", capturingPlayer);
      w.set(victim, "color", null);
      break;
    case "convert":
      w.set(victim, "owner", capturingPlayer);
      w.set(victim, "color", null);
      if (opts.vacate) takeOffBoard(w, pieceId, "reserve", capturingPlayer);
      break;
  }
  if (capturer) w.set(capturer, "captureCount", capturer.captureCount + 1);
  if (host.bus.hasListeners("piece.captured", "after", host.writer.inSimulation)) host.emit("piece.captured", "after", payload());
  return true;
}

export function movePieceTo(host: ActionHost, pieceId: PieceId, to: CellId): void {
  const p = host.state.pieces[pieceId]!;
  const from = p.cell;
  movePiece(host.writer, pieceId, to);
  if (host.bus.hasListeners("piece.moved", "after", host.writer.inSimulation)) {
    host.emit("piece.moved", "after", { movingPiece: pr(pieceId), piece: pr(pieceId), from: cr(from), to: cr(to), actingPlayer: plr(p.owner) });
  }
}

/** Moves several pieces simultaneously (castling, swaps): all leave, then all land. */
export function moveTogether(host: ActionHost, moves: { pieceId: PieceId; to: CellId }[]): void {
  const w = host.writer;
  const s = host.state;
  const origins = moves.map((m) => s.pieces[m.pieceId]!.cell!);
  for (const m of moves) {
    const p = s.pieces[m.pieceId]!;
    w.delete(s.occupancy, p.cell!);
  }
  moves.forEach((m, i) => {
    const p = s.pieces[m.pieceId]!;
    if (s.occupancy[m.to] !== undefined) throw new ActionError(`Cannot move to "${m.to}": occupied`, "moveTogether");
    w.set(s.occupancy, m.to, m.pieceId);
    w.set(p, "cell", m.to);
    w.set(p, "previousCell", origins[i]!);
    if (origins[i] !== m.to) w.set(p, "moveCount", p.moveCount + 1);
  });
  if (host.bus.hasListeners("piece.moved", "after", w.inSimulation)) {
    moves.forEach((m, i) => host.emit("piece.moved", "after", { movingPiece: pr(m.pieceId), piece: pr(m.pieceId), from: cr(origins[i]!), to: cr(m.to), actingPlayer: plr(s.pieces[m.pieceId]!.owner) }));
  }
}

export type OccupiedPolicy = "fail" | "replace" | "skip" | "nearestEmpty" | "randomEmpty";

/** Resolves a target cell under an occupied-cell policy; returns null to skip. */
export function resolvePlacement(host: ActionHost, cell: CellId, policy: OccupiedPolicy, rngPick: <T>(xs: T[]) => T): CellId | null {
  const s = host.state;
  const c = s.board.cells[cell];
  const free = (id: string) => s.board.cells[id]?.exists && !s.board.cells[id]!.blocked && s.occupancy[id] === undefined;
  if (c?.exists && s.occupancy[cell] === undefined) return cell;
  switch (policy) {
    case "skip":
      return null;
    case "replace": {
      if (!c?.exists) throw new ActionError(`Cell "${cell}" does not exist`, "placement");
      const occ = s.occupancy[cell];
      if (occ) {
        takeOffBoard(host.writer, occ, "removed");
        if (host.bus.hasListeners("piece.removed", "after", host.writer.inSimulation)) host.emit("piece.removed", "after", { piece: pr(occ), cell: cr(cell) });
      }
      return cell;
    }
    case "nearestEmpty": {
      const topo = host.world.topology;
      const [x0, y0] = topo.coordOf(cell)!;
      let best: { id: string; d: number } | null = null;
      for (const id of topo.allCellIds) {
        if (!free(id)) continue;
        const [x, y] = topo.coordOf(id)!;
        const d = Math.max(Math.abs(x - x0), Math.abs(y - y0));
        if (!best || d < best.d) best = { id, d };
      }
      return best?.id ?? null;
    }
    case "randomEmpty": {
      const ids = host.world.topology.allCellIds.filter(free);
      return ids.length ? rngPick(ids) : null;
    }
    default:
      throw new ActionError(`Cell "${cell}" is ${c?.exists ? "occupied" : "not a playable cell"}`, "placement");
  }
}

/**
 * Initial values of the piece variables declared for `type` (inline on the piece definition, or in
 * piece-scope variable files) that `existing` does not have yet; expression defaults are evaluated
 * with $piece and $owner bound.
 */
export function pieceVarDefaults(host: ActionHost, type: string, pieceId: PieceId, owner: PlayerId | null, existing: Record<string, unknown> = {}): Record<string, never> {
  const out: Record<string, never> = {};
  const decls = host.world.variables.list("piece", type).filter((d) => d.derived === undefined && !(d.key in existing));
  if (!decls.length) return out;
  const ev = host.world.evaluator(host.state, { purity: "pure" });
  const bindings = { state: makeRef("state", "state"), params: host.state.params, piece: makeRef("piece", pieceId), owner: owner ? makeRef("player", owner) : null };
  for (const d of decls) {
    try {
      out[d.key] = (isDynamic(d.default) ? ev.evaluate(d.default as never, bindings as never) : deepClone(d.default as JsonValue)) as never;
    } catch (e) {
      throw new ActionError(`Initial value of piece variable "${d.key}" (${type}) failed: ${(e as Error).message}`, "variables");
    }
  }
  return out;
}

export function createPieceAt(host: ActionHost, spec: { type: string; owner: PlayerId | null; cell: CellId | null; vars?: Record<string, never> }): PieceId {
  host.world.pieceType(spec.type); // validates the type
  const id = createPiece(host.writer, { type: spec.type, owner: spec.owner, cell: spec.cell, vars: spec.vars });
  // Declared variables of the new piece start at their initial values (given values win).
  const defaults = pieceVarDefaults(host, spec.type, id, spec.owner, spec.vars ?? {});
  if (Object.keys(defaults).length) host.writer.set(host.state.pieces[id]!, "vars", { ...defaults, ...host.state.pieces[id]!.vars });
  if (host.bus.hasListeners("piece.created", "after", host.writer.inSimulation)) host.emit("piece.created", "after", { piece: pr(id), cell: cr(spec.cell) });
  return id;
}

export function removePiece(host: ActionHost, pieceId: PieceId): void {
  const p = host.state.pieces[pieceId];
  if (!p) throw new ActionError(`Piece "${pieceId}" does not exist`, "removePiece");
  const cell = p.cell;
  takeOffBoard(host.writer, pieceId, "removed");
  if (host.bus.hasListeners("piece.removed", "after", host.writer.inSimulation)) host.emit("piece.removed", "after", { piece: pr(pieceId), cell: cr(cell) });
}

/** Changes a piece's type. preserve: keep variables/effects/counters (true) or reset them (false). */
export function transformPiece(host: ActionHost, pieceId: PieceId, toType: string, preserve: boolean): boolean {
  const w = host.writer;
  const p = host.state.pieces[pieceId];
  if (!p) throw new ActionError(`Piece "${pieceId}" does not exist`, "transformPiece");
  let target = toType;
  if (host.bus.hasListeners("piece.transformed", "before", w.inSimulation)) {
    const r = host.emit("piece.transformed", "before", { piece: pr(pieceId), fromType: makeRef("pieceType", p.type), toType: makeRef("pieceType", target) });
    if (r.cancelled) return false;
    const t = r.event.payload.toType as { id?: string } | string;
    target = typeof t === "string" ? t : (t.id ?? target);
  }
  host.world.pieceType(target);
  const from = p.type;
  w.set(p, "type", target);
  w.set(p, "transformations", [...p.transformations, { from, to: target, ply: host.state.control.ply }]);
  if (!preserve) {
    // Reset: only the new type's variables, at their initial values.
    w.set(p, "vars", pieceVarDefaults(host, target, pieceId, p.owner));
    w.set(p, "effects", []);
  } else {
    // Kept: existing values stay; variables only the new type declares are added.
    const add = pieceVarDefaults(host, target, pieceId, p.owner, p.vars);
    if (Object.keys(add).length) w.set(p, "vars", { ...p.vars, ...add });
  }
  if (host.bus.hasListeners("piece.transformed", "after", w.inSimulation)) host.emit("piece.transformed", "after", { piece: pr(pieceId), fromType: makeRef("pieceType", from), toType: makeRef("pieceType", target) });
  return true;
}

export function changeOwner(host: ActionHost, pieceId: PieceId, owner: PlayerId | null): void {
  const p = host.state.pieces[pieceId];
  if (!p) throw new ActionError(`Piece "${pieceId}" does not exist`, "changeOwner");
  const old = p.owner;
  if (old === owner) return;
  host.writer.set(p, "owner", owner);
  host.writer.set(p, "color", null);
  if (host.bus.hasListeners("piece.owner_changed", "after", host.writer.inSimulation)) host.emit("piece.owner_changed", "after", { piece: pr(pieceId), oldOwner: plr(old), newOwner: plr(owner) });
}

export function dropFromReserve(host: ActionHost, pieceId: PieceId, cell: CellId): void {
  const p = host.state.pieces[pieceId];
  if (!p || p.location !== "reserve") throw new ActionError(`Piece "${pieceId}" is not in a reserve`, "dropFromReserve");
  placePiece(host.writer, pieceId, cell);
  if (host.bus.hasListeners("piece.moved", "after", host.writer.inSimulation)) host.emit("piece.moved", "after", { movingPiece: pr(pieceId), piece: pr(pieceId), from: null, to: cr(cell), actingPlayer: plr(p.owner) });
}
