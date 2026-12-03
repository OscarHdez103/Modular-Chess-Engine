/**
 * Read-only queries over GameState + topology. Cell status distinguishes nonexistent, blocked,
 * temporarily inaccessible, empty and occupied cells (spec §11) — a missing cell is never empty.
 */
import type { Topology } from "../board/topology.js";
import type { CellId, GameState, PieceInstance } from "./types.js";

export type CellStatus = "nonexistent" | "blocked" | "inaccessible" | "empty" | "occupied";

export function cellStatus(state: GameState, cell: CellId): CellStatus {
  const c = state.board.cells[cell];
  if (!c || !c.exists) return "nonexistent";
  if (c.blocked) return "blocked";
  if (c.inaccessibleUntilPly !== null && state.control.ply < c.inaccessibleUntilPly) return "inaccessible";
  return state.occupancy[cell] !== undefined ? "occupied" : "empty";
}

export function cellExists(state: GameState, cell: CellId): boolean {
  return state.board.cells[cell]?.exists === true;
}

export function occupantOf(state: GameState, cell: CellId): PieceInstance | null {
  const id = state.occupancy[cell];
  return id === undefined ? null : state.pieces[id]!;
}

export function piecesOnBoard(state: GameState): PieceInstance[] {
  return Object.values(state.pieces).filter((p) => p.location === "board");
}

/** ASCII rendering for debugging, CLI and test failure messages. */
export function renderAscii(state: GameState, topo: Topology, symbol: (p: PieceInstance) => string): string {
  const { minX, minY, maxX, maxY } = topo.bounds;
  const lines: string[] = [];
  for (let y = maxY; y >= minY; y--) {
    let row = `${String(y + 1).padStart(2)} `;
    for (let x = minX; x <= maxX; x++) {
      const id = topo.idAt([x, y]);
      if (!id || !cellExists(state, id)) row += "  ";
      else {
        const occ = occupantOf(state, id);
        const st = cellStatus(state, id);
        row += " " + (occ ? symbol(occ) : st === "blocked" ? "#" : ".");
      }
    }
    lines.push(row);
  }
  let files = "   ";
  for (let x = minX; x <= maxX; x++) files += " " + (topo.idAt([x, minY])?.replace(/[0-9,-]+$/, "") ?? "?").slice(0, 1);
  lines.push(files);
  return lines.join("\n");
}

/** Steps from a cell by a vector honouring runtime link overrides, then static topology. */
export function stepCell(topo: Topology, state: GameState, from: CellId, vector: [number, number]): CellId | undefined {
  const links = state.board.links;
  for (const _ in links) {
    const k = `${from}|${vector[0]},${vector[1]}`;
    if (k in links) return links[k] ?? undefined;
    break;
  }
  return topo.step(from, vector);
}
