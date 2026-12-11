/**
 * Game options: settings that change how a game is played and therefore belong to the game, not
 * to one player's preferences (spec §29 "game settings"). They are stored in the game state, so
 * they are saved with the game, sent to every participant of an online game and cannot drift
 * between players.
 */
import type { GameOptions } from "../state/types.js";

export type { GameOptions };

export const DEFAULT_GAME_OPTIONS: GameOptions = { premoves: true, premoveCostMs: 500, takebacks: true, assistance: null };

/** Bounded, complete options from anything (old saves, network input, settings). */
export function normalizeGameOptions(x: unknown): GameOptions {
  const o = (x && typeof x === "object" ? x : {}) as Partial<GameOptions>;
  const a = o.assistance && typeof o.assistance === "object" ? o.assistance : null;
  const cost = Number(o.premoveCostMs);
  return {
    premoves: o.premoves !== false,
    premoveCostMs: Number.isFinite(cost) ? Math.max(0, Math.min(10_000, Math.round(cost))) : DEFAULT_GAME_OPTIONS.premoveCostMs,
    takebacks: o.takebacks !== false,
    assistance: a ? { evaluation: a.evaluation === true, moveQuality: a.moveQuality === true, suggestions: a.suggestions === true } : null,
    ...(o.spectatorAids === false ? { spectatorAids: false } : {}),
  };
}

/** Options of a game (defaults for games saved before options existed: no premove cost). */
export function gameOptionsOf(state: { options?: GameOptions }): GameOptions {
  return state.options ? normalizeGameOptions(state.options) : { ...DEFAULT_GAME_OPTIONS, premoveCostMs: 0 };
}

/** Training aids allowed during play: the game's choice, else the gamemode's. */
export function effectiveAssistance(state: { options?: GameOptions }, gamemode: { assistance?: unknown } | null | undefined): { evaluation: boolean; moveQuality: boolean; suggestions: boolean } {
  const chosen = state.options?.assistance;
  if (chosen) return { ...chosen };
  const g = (gamemode?.assistance ?? {}) as { evaluation?: boolean; moveQuality?: boolean; suggestions?: boolean };
  return { evaluation: g.evaluation === true, moveQuality: g.moveQuality === true, suggestions: g.suggestions === true };
}
