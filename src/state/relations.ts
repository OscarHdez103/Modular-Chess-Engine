/**
 * Player relationships (spec §10). Opponents are NOT "the other colour": relationships are derived
 * from teams and can be overridden (and changed during a game) per ordered pair of players.
 */
import type { GameState, PlayerId, Relationship } from "./types.js";

/** How a mover treats an occupant, as used by movement and capture rules. */
export type OccupantRelation = "friendly" | "enemy" | "neutral";

export function relationship(state: GameState, a: PlayerId | null, b: PlayerId | null): Relationship {
  if (a === null || b === null) return "neutral";
  if (a === b) return "friendly";
  const o = state.relationships[`${a}>${b}`];
  if (o) return o;
  const ta = state.players[a]?.team ?? null;
  const tb = state.players[b]?.team ?? null;
  if (ta !== null && ta === tb) return "allied";
  return "hostile";
}

export function occupantRelation(state: GameState, mover: PlayerId | null, occupantOwner: PlayerId | null): OccupantRelation {
  switch (relationship(state, mover, occupantOwner)) {
    case "friendly":
    case "allied":
    case "temporarilyAllied":
      return "friendly";
    case "hostile":
    case "independent":
      return "enemy";
    default:
      return "neutral";
  }
}
