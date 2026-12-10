/**
 * PGN export/import (spec §24, §40 "move notation"). Generic: moves are written with the
 * gamemode's notation definition (SAN for standard chess) and read back by matching against the
 * notation of every legal action, so any variant whose notation is unambiguous round-trips.
 *
 * Variants are identified by a "Variant" tag holding the gamemode id; a non-default start is
 * recorded with the standard SetUp/FEN tags.
 */
import type { GameSession, MoveInput } from "../session/session.js";

export interface PgnGame {
  headers: Record<string, string>;
  /** Main-line moves in notation (comments, variations and NAGs removed). */
  moves: string[];
  /** Result token from the movetext ("1-0", "0-1", "1/2-1/2", "*"). */
  result: string;
  /** Main-line comments by position index (0 = before the first move, n = after the n-th move). */
  comments?: Record<number, string>;
}

const SEVEN_TAG_ROSTER = ["Event", "Site", "Date", "Round", "White", "Black", "Result"];

/** PGN result token for the session's result (two-player games; "*" while running or for other outcomes). */
export function resultToken(session: GameSession): string {
  const r = session.state.result;
  if (!r) return "*";
  if (r.status === "drawn") return "1/2-1/2";
  const order = session.state.playerOrder;
  if (r.status === "won" && order.length === 2 && r.winners.length === 1) return r.winners[0] === order[0] ? "1-0" : "0-1";
  return "*";
}

function escapeTag(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** Writes the game as PGN. `headers` override or extend the generated tags. */
export function exportPgn(session: GameSession, headers: Record<string, string> = {}, comments?: ReadonlyMap<number, string>): string {
  const s = session.state;
  const result = resultToken(session);
  const names = s.playerOrder.map((p) => String(session.world.snapshot.definitions[s.players[p]!.definition]?.name ?? p));
  const tags: Record<string, string> = {
    Event: "Casual game",
    Site: "Modular Chess",
    Date: new Date(session.now()).toISOString().slice(0, 10).replace(/-/g, "."),
    Round: "-",
    White: names[0] ?? "?",
    Black: names[1] ?? "?",
    Result: result,
  };
  const gm = session.world.gamemode;
  if (gm && gm.id !== "standard:gamemode/classic") tags.Variant = String(gm.id);
  const initial = s.history.initialFen ?? null;
  const standardStart = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  if (initial && initial !== standardStart) {
    tags.SetUp = "1";
    tags.FEN = initial;
  }
  if (s.result) tags.Termination = s.result.reason;
  Object.assign(tags, headers);
  const ordered = [...SEVEN_TAG_ROSTER, ...Object.keys(tags).filter((k) => !SEVEN_TAG_ROSTER.includes(k))];
  const lines = ordered.filter((k) => tags[k] !== undefined).map((k) => `[${k} "${escapeTag(tags[k]!)}"]`);

  // Move numbers: from the initial FEN's full-move number and side to move.
  let moveNo = 1;
  let blackFirst = false;
  if (initial) {
    const parts = initial.split(/\s+/);
    moveNo = Number(parts[5] ?? 1) || 1;
    blackFirst = parts[1] === "b";
  }
  const tokens: string[] = [];
  const twoPlayer = s.playerOrder.length === 2;
  let index = blackFirst ? 1 : 0;
  if (comments?.get(0)) tokens.push(`{${pgnComment(comments.get(0)!)}}`);
  s.history.actions.forEach((rec, i) => {
    const san = String((rec.data as { san?: string }).san ?? "");
    if (!san) return;
    if (twoPlayer) {
      if (index % 2 === 0) tokens.push(`${moveNo}.`);
      else if (tokens.length === 0) tokens.push(`${moveNo}...`);
      tokens.push(san);
      if (index % 2 === 1) moveNo++;
      index++;
    } else tokens.push(san);
    const c = comments?.get(i + 1);
    if (c) tokens.push(`{${pgnComment(c)}}`);
  });
  tokens.push(result);
  // Wrap movetext at 80 columns.
  const text: string[] = [];
  let line = "";
  for (const t of tokens) {
    if (line.length + t.length + 1 > 80) {
      text.push(line);
      line = t;
    } else line = line ? `${line} ${t}` : t;
  }
  if (line) text.push(line);
  return `${lines.join("\n")}\n\n${text.join("\n")}\n`;
}

/** Parses one PGN game (the first in the text). Throws on malformed tag pairs. */
export function parsePgn(text: string): PgnGame {
  const headers: Record<string, string> = {};
  let rest = text.replace(/^\uFEFF/, "");
  const tagRe = /^\s*\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/;
  const lines = rest.split(/\r?\n/);
  let i = 0;
  for (; i < lines.length; i++) {
    const l = lines[i]!;
    if (l.trim() === "") {
      if (Object.keys(headers).length) {
        i++;
        break;
      }
      continue;
    }
    if (l.trim().startsWith("%")) continue; // escape lines
    const m = tagRe.exec(l);
    if (!m) break;
    headers[m[1]!] = m[2]!.replace(/\\(["\\])/g, "$1");
  }
  rest = lines.slice(i).join("\n");
  // Main-line comments are kept (by position); variations (nested), NAGs and line comments are removed.
  rest = rest.replace(/;[^\n]*/g, " ");
  let depth = 0;
  const moves: string[] = [];
  const comments: Record<number, string> = {};
  let result = headers.Result ?? "*";
  let tok = "";
  const flush = () => {
    let t = tok;
    tok = "";
    if (!t || /^\$\d+$/.test(t)) return;
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t)) {
      result = t;
      return;
    }
    t = t.replace(/^\d+\.(\.\.)?/, "");
    if (t) moves.push(t);
  };
  for (let k = 0; k < rest.length; k++) {
    const ch = rest[k]!;
    if (ch === "{") {
      const end = rest.indexOf("}", k + 1);
      const text = rest.slice(k + 1, end < 0 ? rest.length : end).replace(/\s+/g, " ").trim();
      if (depth === 0) {
        flush();
        if (text) comments[moves.length] = comments[moves.length] ? `${comments[moves.length]} ${text}` : text.slice(0, 2000);
      }
      k = end < 0 ? rest.length : end;
    } else if (ch === "(") {
      flush();
      depth++;
    } else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      if (/\s/.test(ch)) flush();
      else tok += ch;
    }
  }
  flush();
  if (Object.keys(comments).length) return { headers, moves, result, comments };
  return { headers, moves, result };
}

export interface PgnImportResult {
  session: GameSession;
  game: PgnGame;
  /** Index of the first move that could not be played, with the reason. */
  error?: { index: number; move: string; message: string };
}

/**
 * Replays a parsed PGN game in a session created by `create(gamemodeId, fen)`. Moves are matched
 * through the session's notation, promotions included (e8=Q).
 */
export function replayPgn(game: PgnGame, create: (gamemodeId: string, fen: string | null) => GameSession): PgnImportResult {
  const gamemode = game.headers.Variant && game.headers.Variant.includes(":") ? game.headers.Variant : "standard:gamemode/classic";
  const fen = game.headers.SetUp === "1" || game.headers.FEN ? (game.headers.FEN ?? null) : null;
  const session = create(gamemode, fen);
  for (let i = 0; i < game.moves.length; i++) {
    const mv = game.moves[i]!;
    const r = session.submit(mv as MoveInput);
    if (!r.ok) return { session, game, error: { index: i, move: mv, message: r.error ?? "illegal move" } };
    if (session.pendingChoice) return { session, game, error: { index: i, move: mv, message: "the move needs a choice that the notation did not give" } };
  }
  return { session, game };
}

/** PGN comment text: braces are not allowed inside a comment. */
function pgnComment(t: string): string {
  return t.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
}
