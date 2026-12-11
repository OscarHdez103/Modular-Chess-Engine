/**
 * Opening books (definition kind opening_book): weighted, seeded book moves for bots and
 * recognition of book moves for move-quality classification ("Book").
 */
import type { JsonObject } from "../core/json.js";
import { Rng, createRngState } from "../core/rng.js";
import type { GameSession } from "../session/session.js";

export interface OpeningConfig {
  books: JsonObject[];
  plies: number;
  tolerance: number;
}

/** A profile's opening settings (default: variety on, books for the gamemode on). */
export function openingConfig(profile: JsonObject): OpeningConfig | null {
  const o = profile.openings as false | { books?: string[]; useBooks?: boolean; plies?: number; tolerance?: number } | undefined;
  if (o === false) return null;
  return { books: o?.useBooks === false ? [] : ((o?.books as unknown as JsonObject[]) ?? []), plies: o?.plies ?? 8, tolerance: o?.tolerance ?? 25 };
}

/**
 * A weighted, seeded book move for the current position, or null. `books` may hold resolved
 * definitions or ids; with none given, every opening book in the game's rule snapshot that lists
 * this gamemode is used. Lines are matched on the SAN history from the start.
 */
export function bookMove(s: GameSession, books: (JsonObject | string)[], seed: string): string | null {
  const defs = s.world.snapshot.definitions;
  const gm = String(s.world.gamemode?.id ?? "");
  // Resolved books were chosen for this game by the caller; ids and snapshot books must list the gamemode.
  // Without a choice: the gamemode's default book (first of its openingBooks), else every book listing it.
  const preferred = ((s.world.gamemode?.openingBooks as string[] | undefined) ?? []).map((id) => defs[id]).find(Boolean) as JsonObject | undefined;
  const list = books.length
    ? books.map((b) => (typeof b === "string" ? defs[b] : b)).filter((b): b is JsonObject => !!b)
    : preferred
      ? [preferred]
      : Object.entries(defs)
          .filter(([id]) => id.includes(":opening_book/"))
          .map(([, d]) => d)
          .filter((b): b is JsonObject => !!b && ((b.gamemodes as string[] | undefined) ?? []).includes(gm));
  if (!list.length) return null;
  const history = s.state.history.actions.map((a) => String((a.data as { san?: string }).san ?? "").replace(/[+#]$/, ""));
  const weights = new Map<string, number>();
  for (const b of list) {
    for (const line of (b.lines ?? []) as { moves: string; weight?: number }[]) {
      const moves = line.moves.trim().split(/\s+/);
      if (moves.length <= history.length || history.some((m, i) => m !== moves[i])) continue;
      const next = moves[history.length]!;
      weights.set(next, (weights.get(next) ?? 0) + (line.weight ?? 1));
    }
  }
  if (!weights.size) return null;
  const player = s.actingPlayers()[0];
  const legal = player ? s.legalActions(player) : [];
  const options = [...weights].map(([san, w]) => ({ a: legal.find((x) => s.sanOf(x).replace(/[+#]$/, "") === san), w })).filter((o) => o.a && o.w > 0);
  if (!options.length) return null;
  const rng = new Rng(createRngState(seed));
  let x = rng.float() * options.reduce((n, o) => n + o.w, 0);
  for (const o of options) if ((x -= o.w) <= 0) return o.a!.key;
  return options[options.length - 1]!.a!.key;
}

/** SAN without check marks (book lines are written either way). */
const bare = (san: string) => san.replace(/[+#!?]+$/, "");

/** SAN history of a session (all actions so far). */
export function sanHistory(s: GameSession): string[] {
  return s.state.history.actions.map((a) => bare(String((a.data as { san?: string }).san ?? "")));
}

/**
 * Book plies of a game: the number of leading actions that follow some line of the given books
 * (0 = out of book from the first move). Used to mark "Book" moves.
 */
export function bookPlies(history: string[], books: JsonObject[]): { plies: number; name: string | null } {
  let best = 0;
  let name: string | null = null;
  for (const b of books) {
    for (const line of (b.lines ?? []) as { moves: string; name?: string }[]) {
      const moves = line.moves.trim().split(/\s+/).map(bare);
      let k = 0;
      while (k < moves.length && k < history.length && moves[k] === history[k]) k++;
      if (k > best) {
        best = k;
        name = line.name ?? String(b.name ?? "");
      }
    }
  }
  return { plies: best, name };
}
