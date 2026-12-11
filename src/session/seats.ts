/**
 * Who may play each player of a game ("seats"). One place decides it for local games, lobbies,
 * side swapping, random assignment and bot autofill: players whose definition says nobody plays
 * them ("automation"), and hidden players, never need — or get — a person or a bot.
 */
import type { JsonObject } from "../core/json.js";

export interface SeatRule {
  player: string;
  name: string;
  color: string;
  team: string | null;
  /** The player definition's controller: any, human, remote, bot or automation (nobody). */
  controller: string;
  hidden: boolean;
  /** A person may play it. */
  human: boolean;
  /** A bot may play it. */
  bot: boolean;
  /** Someone must be assigned before the game can start (in a lobby). */
  required: boolean;
}

/** Eligibility from a controller value and visibility. */
export function seatRule(player: string, d: { name?: string; color?: string; team?: string | null; controller?: string; hidden?: boolean }): SeatRule {
  const controller = String(d.controller ?? "any");
  const hidden = !!d.hidden;
  const nobody = controller === "automation";
  const playable = !nobody && !hidden;
  return {
    player,
    name: String(d.name ?? player),
    color: String(d.color ?? "#888"),
    team: d.team ?? null,
    controller,
    hidden,
    human: playable,
    bot: playable && controller !== "human" && controller !== "remote",
    required: playable,
  };
}

/** Seat rules of a starting board (or gamemode) from content definitions. */
export function seatRulesFromContent(get: (id: string) => JsonObject | undefined, gamemode: string, startingBoard?: string): SeatRule[] {
  const gm = get(gamemode);
  const sb = startingBoard ? get(startingBoard) : undefined;
  const ids = ((sb?.players as string[] | undefined) ?? (gm?.players as string[] | undefined) ?? []) as string[];
  return ids.map((pid) => {
    const p = get(pid) as { playerId?: string; name?: string; color?: string; controller?: string; team?: string; display?: { hidden?: boolean } } | undefined;
    return seatRule(String(p?.playerId ?? pid), { name: p?.name, color: p?.color, controller: p?.controller, hidden: p?.display?.hidden, team: p?.team ?? null });
  });
}

/** Seat rules of a running or probe session's state (players may have been changed by rules). */
export function seatRulesFromState(
  state: { playerOrder: string[]; players: Record<string, { name: string; pieceColor?: string; color?: string; team: string | null; controller: string; definition: string }> },
  def: (id: string) => JsonObject | null | undefined,
): SeatRule[] {
  return state.playerOrder.map((p) => {
    const pl = state.players[p]!;
    const d = def(pl.definition) as { display?: { hidden?: boolean } } | null | undefined;
    return seatRule(p, { name: pl.name, color: String(pl.pieceColor ?? pl.color ?? "#888"), team: pl.team, controller: pl.controller, hidden: d?.display?.hidden });
  });
}

/** Deterministic shuffle with a 32-bit seed (callers pass crypto randomness; tests pass fixed seeds). */
export function shuffled<T>(items: T[], seed: number): T[] {
  const a = [...items];
  let s = seed >>> 0 || 1;
  for (let i = a.length - 1; i > 0; i--) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    const j = (s >>> 0) % (i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** A random 32-bit seed from the platform's secure random source. */
export function randomSeed(): number {
  const b = new Uint32Array(1);
  globalThis.crypto.getRandomValues(b);
  return b[0]!;
}
