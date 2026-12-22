/**
 * Positions given as a list of pieces (analysis playground's position editor): replaces every
 * piece of a new game's starting state and names the player to move. Works for any gamemode and
 * board; pieces that stand where the game's own start puts that type count as unmoved (so castling
 * and first moves stay available), all others as moved.
 */
import type { GameWorld } from "../state/world.js";
import { createPiece } from "../state/mutations.js";
import type { StateWriter } from "../state/writer.js";
import type { GameState } from "../state/types.js";

export interface Placement {
  pieces: { type: string; owner: string; cell: string }[];
  /** Player to act first. */
  toMove: string;
}

/** The placement of a position (for the editor). */
export function placementOf(state: GameState): Placement {
  return {
    pieces: Object.values(state.pieces).filter((p) => p.location === "board" && p.cell && p.owner).map((p) => ({ type: p.type, owner: p.owner!, cell: p.cell! })),
    toMove: state.control.currentPlayer ?? state.playerOrder[0]!,
  };
}

export function applyPlacement(world: GameWorld, state: GameState, w: StateWriter, placement: Placement): { firstPlayer: string } {
  if (!state.players[placement.toMove]) throw new Error(`Unknown player "${placement.toMove}"`);
  const start = new Map<string, string>();
  for (const p of Object.values(state.pieces)) if (p.location === "board" && p.cell) start.set(p.cell, `${p.type}|${p.owner}`);
  for (const id of Object.keys(state.pieces)) {
    const p = state.pieces[id]!;
    if (p.cell) w.delete(state.occupancy, p.cell);
    w.delete(state.pieces, id);
  }
  const used = new Set<string>();
  for (const p of placement.pieces) {
    if (!world.topology.has(p.cell) || !state.board.cells[p.cell]?.exists) throw new Error(`There is no cell "${p.cell}" on this board`);
    if (used.has(p.cell)) throw new Error(`Two pieces on ${p.cell}`);
    if (!state.players[p.owner]) throw new Error(`Unknown player "${p.owner}"`);
    world.pieceType(p.type); // throws for unknown types
    used.add(p.cell);
    const id = createPiece(w, { type: p.type, owner: p.owner, cell: p.cell });
    w.set(state.pieces[id]!, "moveCount", start.get(p.cell) === `${p.type}|${p.owner}` ? 0 : 1);
  }
  return { firstPlayer: placement.toMove };
}
