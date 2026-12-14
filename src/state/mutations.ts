/**
 * Primitive state mutations. Every function writes through the StateWriter (journaled) and keeps
 * the occupancy index consistent. These are building blocks for the Phase 2 action primitives;
 * they enforce structural invariants only (no game rules).
 */
import { StateError } from "../core/errors.js";
import type { JsonValue } from "../core/json.js";
import type { CellId, PieceId, PieceInstance, PieceLocation, PlayerId } from "./types.js";
import type { StateWriter } from "./writer.js";

export function createPiece(
  w: StateWriter,
  spec: { type: string; owner: PlayerId | null; cell?: CellId | null; color?: string | null; vars?: Record<string, JsonValue> },
): PieceId {
  const id = w.nextId("piece", "p");
  const piece: PieceInstance = {
    id,
    type: spec.type,
    owner: spec.owner,
    color: spec.color ?? null,
    location: "removed",
    cell: null,
    heldBy: null,
    previousCell: null,
    moveCount: 0,
    captureCount: 0,
    createdPly: w.state.control.ply,
    transformations: [],
    vars: { ...(spec.vars ?? {}) },
    effects: [],
  };
  if (spec.cell) piece.startCell = spec.cell;
  w.set(w.state.pieces, id, piece);
  if (spec.cell) placePiece(w, id, spec.cell);
  return id;
}

export function placePiece(w: StateWriter, pieceId: PieceId, cell: CellId): void {
  const s = w.state;
  const p = s.pieces[pieceId];
  if (!p) throw new StateError(`Piece "${pieceId}" does not exist`);
  const c = s.board.cells[cell];
  if (!c || !c.exists) throw new StateError(`Cannot place a piece on "${cell}": the cell does not exist`, { cell });
  if (s.occupancy[cell] !== undefined) throw new StateError(`Cannot place a piece on "${cell}": it is occupied by ${s.occupancy[cell]}`, { cell });
  if (p.location === "board" && p.cell) w.delete(s.occupancy, p.cell);
  w.set(p, "location", "board");
  w.set(p, "cell", cell);
  w.set(p, "heldBy", null);
  w.set(s.occupancy, cell, pieceId);
}

/** Moves a piece already on the board to an empty existing cell; updates move bookkeeping. */
export function movePiece(w: StateWriter, pieceId: PieceId, to: CellId): void {
  const s = w.state;
  const p = s.pieces[pieceId];
  if (!p || p.location !== "board" || !p.cell) throw new StateError(`Piece "${pieceId}" is not on the board`);
  const from = p.cell;
  if (from === to) throw new StateError(`Piece "${pieceId}" is already on "${to}"`);
  const c = s.board.cells[to];
  if (!c || !c.exists) throw new StateError(`Cannot move to "${to}": the cell does not exist`, { cell: to });
  if (s.occupancy[to] !== undefined) throw new StateError(`Cannot move to "${to}": it is occupied`, { cell: to });
  w.delete(s.occupancy, from);
  w.set(s.occupancy, to, pieceId);
  w.set(p, "cell", to);
  w.set(p, "previousCell", from);
  w.set(p, "moveCount", p.moveCount + 1);
}

/** Takes a piece off the board into reserve/captured/removed. */
export function takeOffBoard(w: StateWriter, pieceId: PieceId, location: Exclude<PieceLocation, "board">, heldBy: PlayerId | null = null): void {
  const s = w.state;
  const p = s.pieces[pieceId];
  if (!p) throw new StateError(`Piece "${pieceId}" does not exist`);
  if (p.location === "board" && p.cell) {
    w.delete(s.occupancy, p.cell);
    w.set(p, "previousCell", p.cell);
  }
  w.set(p, "cell", null);
  w.set(p, "location", location);
  w.set(p, "heldBy", heldBy);
}

export function setCellExists(w: StateWriter, cell: CellId, exists: boolean): void {
  const s = w.state;
  const c = s.board.cells[cell];
  if (!c) throw new StateError(`"${cell}" is not a potential cell of this board (outside maxBounds)`);
  if (!exists && s.occupancy[cell] !== undefined) throw new StateError(`Cannot remove cell "${cell}" while it is occupied`);
  w.set(c, "exists", exists);
}

export function setCellBlocked(w: StateWriter, cell: CellId, blocked: boolean): void {
  const c = w.state.board.cells[cell];
  if (!c || !c.exists) throw new StateError(`Cell "${cell}" does not exist`);
  w.set(c, "blocked", blocked);
}
