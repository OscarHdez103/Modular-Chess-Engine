/**
 * Game actions: what players (or controllers) submit and what the rules engine lists as legal.
 * Plain JSON so they can be sent over the network, stored in history and replays.
 */
import type { MoveCandidate } from "../movement/types.js";

export type GameActionKind = "move" | "drop" | "ability" | "pass";

export interface GameAction {
  kind: GameActionKind;
  /** Canonical identifier, unique among the legal actions of a position. */
  key: string;
  player: string;
  piece?: string;
  from?: string;
  to?: string;
  /** Choices already made (e.g. { "promotion": "standard:piece/queen" }). */
  choices?: Record<string, string>;
  /** Choices made with the move's own rule (movement rule "choices"), by key; values as text. */
  ruleChoices?: Record<string, string>;
  /** Move details (moves only). */
  candidate?: MoveCandidate;
  ability?: string;
  source?: string | null;
  targets?: Record<string, unknown>;
  tags: string[];
  captures: string[];
  /** False for actions that do not count towards the actions allowed per turn. */
  consumesTurn?: boolean;
}

/** Summary exposed to expressions ($action, legalActions operator). */
export function actionSummary(a: GameAction): Record<string, unknown> {
  return {
    kind: a.kind,
    key: a.key,
    player: { ref: "player", id: a.player },
    piece: a.piece ? { ref: "piece", id: a.piece } : null,
    from: a.from ? { ref: "cell", id: a.from } : null,
    to: a.to ? { ref: "cell", id: a.to } : null,
    tags: a.tags,
    captures: a.captures.map((id) => ({ ref: "piece", id })),
    ability: a.ability ?? null,
    choices: a.choices ?? {},
  };
}

/** Short coordinate notation used by UIs and tests: "e2e4", "e7e8=standard:piece/queen". */
export function shortKey(a: GameAction): string {
  if (a.kind === "move") return `${a.from}${a.to}${a.choices ? Object.values(a.choices).map((c) => `=${c}`).join("") : ""}`;
  if (a.kind === "drop") return `${a.piece}@${a.to}`;
  if (a.kind === "ability") return `ability:${a.ability}`;
  return a.kind;
}
