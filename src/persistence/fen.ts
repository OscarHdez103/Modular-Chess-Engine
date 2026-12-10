/**
 * FEN import/export for compatible positions (spec §12, §24). The mapping (piece letters, players,
 * castling partners, en-passant and halfmove variables) comes from the gamemode's notation
 * definition, so FEN works for any gamemode built on a rectangular board with letter-mapped pieces.
 *
 * Castling field: "KQkq" (outermost partner on each side) and Shredder/X-FEN file letters
 * ("HAha") are both accepted; export uses KQkq unless a file letter is needed.
 * En passant: the target square is exported whenever the last action was a double step (traditional
 * FEN); import records it so an en passant capture is possible on the next move.
 */
import { EngineError } from "../core/errors.js";
import type { JsonObject, JsonValue } from "../core/json.js";
import { makeRef } from "../expressions/values.js";
import { createPiece } from "../state/mutations.js";
import type { GameState } from "../state/types.js";
import type { GameWorld } from "../state/world.js";
import type { StateWriter } from "../state/writer.js";
import { fileLabel, fileIndex } from "../board/topology.js";

export interface FenMapping {
  pieces: Record<string, string>;
  players: [string, string];
  sideToMove: Record<string, string>;
  castlingPartnerTag?: string;
  royalTag?: string;
  enPassantVariable?: string;
  halfmoveVariable?: string;
}

export function fenMapping(world: GameWorld): FenMapping {
  const id = world.gamemode?.notation as string | undefined;
  const fen = id ? (world.snapshot.definitions[id]?.fen as unknown as FenMapping | undefined) : undefined;
  if (!fen) throw new EngineError("fen.unsupported", `Gamemode "${world.gamemode?.name}" does not define a FEN mapping`);
  return fen;
}

function rectangular(world: GameWorld, state: GameState): { w: number; h: number } {
  const t = world.topology;
  for (let y = 0; y < t.height; y++) for (let x = 0; x < t.width; x++) {
    const id = t.idAt([x, y]);
    if (!id || !state.board.cells[id]?.exists) throw new EngineError("fen.board", "FEN needs a full rectangular board without holes");
  }
  return { w: t.width, h: t.height };
}

/**
 * Replaces the position with a FEN. Intended for SessionOptions.setup (runs before the game
 * starts). Returns the player to move.
 */
export function applyFen(world: GameWorld, state: GameState, w: StateWriter, fen: string): { firstPlayer: string } {
  const map = fenMapping(world);
  const fields = fen.trim().split(/\s+/);
  if (fields.length < 2) throw new EngineError("fen.syntax", "FEN needs at least placement and side to move");
  const [placement, side, castling = "-", ep = "-", half = "0", full = "1"] = fields;
  const { w: W, h: H } = rectangular(world, state);
  // Remove all pieces.
  for (const id of Object.keys(state.pieces)) {
    const p = state.pieces[id]!;
    if (p.cell) w.delete(state.occupancy, p.cell);
    w.delete(state.pieces, id);
  }
  const rows = placement!.split("/");
  if (rows.length !== H) throw new EngineError("fen.syntax", `FEN has ${rows.length} ranks; the board has ${H}`);
  const kings: Record<string, string> = {};
  rows.forEach((row, i) => {
    const y = H - 1 - i;
    let x = 0;
    for (let j = 0; j < row.length; j++) {
      const ch = row[j]!;
      if (/\d/.test(ch)) {
        let num = ch;
        while (/\d/.test(row[j + 1] ?? "")) num += row[++j];
        x += Number(num);
        continue;
      }
      const type = map.pieces[ch.toUpperCase()];
      if (!type) throw new EngineError("fen.syntax", `Unknown FEN piece letter "${ch}"`);
      const owner = ch === ch.toUpperCase() ? map.players[0] : map.players[1];
      const cell = world.topology.idAt([x, y]);
      if (!cell || x >= W) throw new EngineError("fen.syntax", `Rank ${H - i} is too long`);
      const id = createPiece(w, { type, owner, cell });
      const tags = world.pieceType(type).tags;
      const pawnStart = state.players[owner]?.regions.pawnStart;
      const startSet = pawnStart ? world.regionSet(pawnStart) : undefined;
      // Pawns off their start rank and every piece by default count as moved; castling pieces are fixed below.
      const moved = tags.includes("pawn") ? !(startSet?.has(cell) ?? false) : true;
      w.set(state.pieces[id]!, "moveCount", moved ? 1 : 0);
      if (map.royalTag && tags.includes(map.royalTag)) kings[owner] = id;
      x++;
    }
    if (x !== W) throw new EngineError("fen.syntax", `Rank ${H - i} has ${x} files; expected ${W}`);
  });
  // Castling rights → unmoved king and partners.
  if (castling !== "-") {
    for (const ch of castling!) {
      const owner = ch === ch.toUpperCase() ? map.players[0] : map.players[1];
      const kingId = kings[owner];
      if (!kingId) throw new EngineError("fen.castling", `Castling right "${ch}" but ${owner} has no royal piece`);
      const king = state.pieces[kingId]!;
      const [kx, ky] = world.topology.coordOf(king.cell!)!;
      const partners = Object.values(state.pieces).filter((p) => p.owner === owner && p.cell && world.pieceType(p.type).tags.includes(map.castlingPartnerTag ?? "castling_partner") && world.topology.coordOf(p.cell)![1] === ky);
      let partner;
      const up = ch.toUpperCase();
      if (up === "K") partner = partners.filter((p) => world.topology.coordOf(p.cell!)![0] > kx).sort((a, b) => world.topology.coordOf(b.cell!)![0] - world.topology.coordOf(a.cell!)![0])[0];
      else if (up === "Q") partner = partners.filter((p) => world.topology.coordOf(p.cell!)![0] < kx).sort((a, b) => world.topology.coordOf(a.cell!)![0] - world.topology.coordOf(b.cell!)![0])[0];
      else partner = partners.find((p) => world.topology.coordOf(p.cell!)![0] === fileIndex(up.toLowerCase()));
      if (!partner) throw new EngineError("fen.castling", `No castling partner for right "${ch}"`);
      w.set(king, "moveCount", 0);
      w.set(partner, "moveCount", 0);
    }
  }
  const first = map.sideToMove[side!];
  if (!first) throw new EngineError("fen.syntax", `Unknown side to move "${side}"`);
  // En passant target: the pawn that just double-stepped stands one step further in its direction.
  if (ep !== "-" && map.enPassantVariable) {
    const target = ep!;
    if (!world.topology.has(target)) throw new EngineError("fen.ep", `Unknown en passant square "${ep}"`);
    const mover = map.players.find((p) => p !== first)!;
    const f = state.players[mover]!.forward;
    const [tx, ty] = world.topology.coordOf(target)!;
    const pawnCell = world.topology.idAt([tx + f[0], ty + f[1]]);
    const pawn = pawnCell ? state.occupancy[pawnCell] : undefined;
    if (pawn) w.set(state.vars.game, map.enPassantVariable, { cell: makeRef("cell", target), piece: makeRef("piece", pawn), ply: state.control.ply - 1 } as unknown as JsonValue);
  }
  if (map.halfmoveVariable) w.set(state.vars.game, map.halfmoveVariable, Number(half));
  const fm = Number(full);
  w.set(state.control, "moveNumber", fm);
  w.set(state.control, "turnNumber", 2 * (fm - 1) + (first === map.players[0] ? 1 : 2));
  return { firstPlayer: first };
}

export function exportFen(world: GameWorld, state: GameState): string {
  const map = fenMapping(world);
  const { w: W, h: H } = rectangular(world, state);
  const letter: Record<string, string> = {};
  for (const [l, t] of Object.entries(map.pieces)) letter[t] = l;
  const rows: string[] = [];
  for (let y = H - 1; y >= 0; y--) {
    let row = "";
    let empty = 0;
    for (let x = 0; x < W; x++) {
      const occ = state.occupancy[world.topology.idAt([x, y])!];
      if (!occ) {
        empty++;
        continue;
      }
      if (empty) row += String(empty);
      empty = 0;
      const p = state.pieces[occ]!;
      const l = letter[p.type];
      if (!l) throw new EngineError("fen.piece", `Piece type "${p.type}" has no FEN letter`);
      row += p.owner === map.players[0] ? l.toUpperCase() : l.toLowerCase();
    }
    if (empty) row += String(empty);
    rows.push(row);
  }
  const side = Object.entries(map.sideToMove).find(([, p]) => p === state.control.currentPlayer)?.[0] ?? "-";
  let castling = "";
  for (const owner of map.players) {
    const upper = owner === map.players[0];
    const king = Object.values(state.pieces).find((p) => p.owner === owner && p.location === "board" && map.royalTag && world.pieceType(p.type).tags.includes(map.royalTag));
    if (!king || king.moveCount > 0) continue;
    const [kx, ky] = world.topology.coordOf(king.cell!)!;
    const partners = Object.values(state.pieces).filter((p) => p.owner === owner && p.location === "board" && world.pieceType(p.type).tags.includes(map.castlingPartnerTag ?? "castling_partner") && world.topology.coordOf(p.cell!)![1] === ky);
    const east = partners.filter((p) => world.topology.coordOf(p.cell!)![0] > kx).sort((a, b) => world.topology.coordOf(b.cell!)![0] - world.topology.coordOf(a.cell!)![0]);
    const west = partners.filter((p) => world.topology.coordOf(p.cell!)![0] < kx).sort((a, b) => world.topology.coordOf(a.cell!)![0] - world.topology.coordOf(b.cell!)![0]);
    const sideLetter = (list: typeof partners, std: string) => {
      const unmoved = list.find((p) => p.moveCount === 0);
      if (!unmoved) return "";
      const l = unmoved === list[0] ? std : fileLabel(world.topology.coordOf(unmoved.cell!)![0]);
      return upper ? l.toUpperCase() : l.toLowerCase();
    };
    castling += sideLetter(east, "K") + sideLetter(west, "Q");
  }
  let ep = "-";
  if (map.enPassantVariable) {
    const v = state.vars.game[map.enPassantVariable] as JsonObject | null | undefined;
    if (v && Number(v.ply) === state.control.ply - 1) ep = String((v.cell as { id: string }).id);
  }
  const half = map.halfmoveVariable ? Number(state.vars.game[map.halfmoveVariable] ?? 0) : 0;
  return `${rows.join("/")} ${side} ${castling || "-"} ${ep} ${half} ${state.control.moveNumber}`;
}

/** A placed piece of a starting board (editor conversions). */
export interface FenPlacement {
  type: string;
  owner: string;
  cell: string;
}

/**
 * Pieces of a FEN placement field on a width × height board (cells named by `cellAt(x, y)`,
 * y = 0 is the first rank). Pure: used by the editor without a running game.
 */
export function placementFromFen(fen: string, map: Pick<FenMapping, "pieces" | "players">, width: number, height: number, cellAt: (x: number, y: number) => string | undefined): FenPlacement[] {
  const rows = (fen.trim().split(/\s+/)[0] ?? "").split("/");
  if (rows.length !== height) throw new EngineError("fen.syntax", `FEN has ${rows.length} ranks; the board has ${height}`);
  const out: FenPlacement[] = [];
  rows.forEach((row, i) => {
    const y = height - 1 - i;
    let x = 0;
    for (let j = 0; j < row.length; j++) {
      const ch = row[j]!;
      if (/\d/.test(ch)) {
        let num = ch;
        while (/\d/.test(row[j + 1] ?? "")) num += row[++j];
        x += Number(num);
        continue;
      }
      const type = map.pieces[ch.toUpperCase()];
      if (!type) throw new EngineError("fen.syntax", `Unknown FEN piece letter "${ch}"`);
      const cell = x < width ? cellAt(x, y) : undefined;
      if (!cell) throw new EngineError("fen.syntax", `Rank ${height - i} is too long`);
      out.push({ type, owner: ch === ch.toUpperCase() ? map.players[0] : map.players[1], cell });
      x++;
    }
    if (x !== width) throw new EngineError("fen.syntax", `Rank ${height - i} has ${x} squares; the board has ${width}`);
  });
  return out;
}

/** FEN placement field of a piece list, or null when a piece has no FEN letter. */
export function fenFromPlacement(pieces: FenPlacement[], map: Pick<FenMapping, "pieces" | "players">, width: number, height: number, cellAt: (x: number, y: number) => string | undefined): string | null {
  const letter = new Map(Object.entries(map.pieces).map(([l, t]) => [t, l]));
  const at = new Map(pieces.map((p) => [p.cell, p]));
  const rows: string[] = [];
  for (let y = height - 1; y >= 0; y--) {
    let row = "";
    let empty = 0;
    for (let x = 0; x < width; x++) {
      const p = at.get(cellAt(x, y) ?? "");
      if (!p) {
        empty++;
        continue;
      }
      const l = letter.get(p.type);
      const side = map.players.indexOf(p.owner);
      if (!l || side < 0) return null;
      if (empty) row += String(empty);
      empty = 0;
      row += side === 0 ? l.toUpperCase() : l.toLowerCase();
    }
    if (empty) row += String(empty);
    rows.push(row);
  }
  return rows.join("/");
}
