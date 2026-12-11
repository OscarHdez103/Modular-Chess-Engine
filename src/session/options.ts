/**
 * Game options: settings that change how a game is played and therefore belong to the game, not
 * to one player's preferences (spec §29 "game settings"). They are stored in the game state, so
 * they are saved with the game, sent to every participant of an online game and cannot drift
 * between players.
 */
import type { GameOptions } from "../state/types.js";

export type { GameOptions };

export const ALL_AIDS = { evaluation: true, moveQuality: true, suggestions: true } as const;

export const DEFAULT_GAME_OPTIONS: GameOptions = { premoves: true, premoveCostMs: 500, takebacks: true, assistance: null, spectatorAids: { ...ALL_AIDS } };

const aidsOf = (a: { evaluation?: unknown; moveQuality?: unknown; suggestions?: unknown }) => ({ evaluation: a.evaluation === true, moveQuality: a.moveQuality === true, suggestions: a.suggestions === true });

/** Bounded, complete options from anything (old saves, network input, settings). */
export function normalizeGameOptions(x: unknown): GameOptions {
  const o = (x && typeof x === "object" ? x : {}) as Partial<GameOptions>;
  const a = o.assistance && typeof o.assistance === "object" ? o.assistance : null;
  const sp = o.spectatorAids as unknown;
  const cost = Number(o.premoveCostMs);
  return {
    premoves: o.premoves !== false,
    premoveCostMs: Number.isFinite(cost) ? Math.max(0, Math.min(10_000, Math.round(cost))) : DEFAULT_GAME_OPTIONS.premoveCostMs,
    takebacks: o.takebacks !== false,
    assistance: a ? aidsOf(a) : null,
    // Older versions stored a yes/no switch: false meant none beyond the players' aids.
    spectatorAids: sp === null || sp === false ? null : sp && typeof sp === "object" ? aidsOf(sp) : { ...ALL_AIDS },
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
