/**
 * Board interactions declared by content (movement rules' and abilities' `interaction`). They only
 * decide which input picks which legal action; the action itself is an ordinary legal action.
 */
import type { MoveInteraction } from "../movement/types.js";
import type { GameAction } from "../rules/types.js";
import type { GameWorld } from "../state/world.js";

export interface InteractionHint {
  input: "secondary" | "self";
  label: string;
  icon?: string;
  hint?: string;
  /** For actions on the piece itself: the action (hint buttons play it). */
  action?: GameAction;
}

/** The interaction of an action (null: an ordinary click / the ability bar). */
export function interactionOf(world: GameWorld, a: GameAction): MoveInteraction | null {
  if (a.kind === "ability") {
    const i = (world.snapshot.definitions[a.ability ?? ""] as { interaction?: { input?: string } } | undefined)?.interaction;
    return i && i.input && i.input !== "button" ? (i as MoveInteraction) : null;
  }
  return a.candidate?.interaction ?? null;
}

/** Text explaining how to use an interaction (shown beside the board). */
export function hintText(h: InteractionHint, touch: boolean): string {
  if (h.hint) return h.hint;
  if (h.input === "self") return `${h.label}: ${touch ? "long-press the piece" : "right-click the piece"} (or use this button)`;
  return `${h.label}: ${touch ? "long-press" : "right-click"} a marked target (or press this button, then tap the target)`;
}
