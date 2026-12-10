/**
 * Importing games from text: the extended game format (JSON), PGN, or a FEN position. Imports are
 * untrusted: the JSON is validated by parseSavedGame and replayed on load; PGN/FEN go through the
 * gamemode's own notation and move validation.
 */
import type { Runtime } from "../runtime/bootstrap.js";
import type { GameSession } from "../session/session.js";
import type { GameState } from "../state/types.js";
import { parsePgn, replayPgn } from "./pgn.js";
import { newSaveId, parseSavedGame, serializeGame, type SavedGame } from "./save.js";

export const IMPORT_MAX_TEXT = 32 * 1024 * 1024;

export type ImportKind = "game" | "pgn" | "fen";

export function detectImportKind(text: string): ImportKind {
  const t = text.trimStart();
  if (t.startsWith("{")) return "game";
  if (/^[^\n[]*\/[^\n]*\s[wb]\b/.test(t.trim()) && !t.trim().includes("\n")) return "fen";
  return "pgn";
}

/**
 * Turns imported text into a saved game (kind "imported"). Returns the problem as an Error message
 * for PGN moves that cannot be played (the game is kept up to that move).
 */
export function importGameText(runtime: Runtime, text: string, name?: string): { game: SavedGame; warning?: string } {
  if (text.length > IMPORT_MAX_TEXT) throw new Error("The file is too large to import");
  const kind = detectImportKind(text);
  if (kind === "game") {
    const g = parseSavedGame(text);
    return { game: { ...g, meta: { ...g.meta, id: newSaveId(), kind: "imported", name: name ?? g.meta.name, updatedAt: Date.now() } } };
  }
  let initial: GameState | null = null;
  const create = (gm: string, fen: string | null): GameSession => {
    const s = fen ? runtime.createSessionFromFen(gm, fen) : runtime.createSession(gm);
    initial = structuredClone(s.state);
    return s;
  };
  if (kind === "fen") {
    const session = create("standard:gamemode/classic", text.trim());
    return { game: serializeGame(session, initial!, { kind: "imported", name: name ?? "FEN position", fen: text.trim() }) };
  }
  const pgn = parsePgn(text);
  const r = replayPgn(pgn, create);
  const h = pgn.headers;
  const title = name ?? ([h.White, h.Black].every((x) => x && x !== "?") ? `${h.White} – ${h.Black}${h.Event && h.Event !== "?" ? ` (${h.Event})` : ""}` : (h.Event ?? "Imported game"));
  const annotations = new Map(Object.entries(pgn.comments ?? {}).filter(([i]) => Number(i) <= r.session.state.history.actions.length).map(([i, c]) => [Number(i), c] as const));
  const game = serializeGame(r.session, initial!, { kind: "imported", name: title, fen: h.FEN ?? null, annotations });
  return { game, warning: r.error ? `Move ${r.error.index + 1} (${r.error.move}) could not be played: ${r.error.message}. The game was imported up to that move.` : undefined };
}
