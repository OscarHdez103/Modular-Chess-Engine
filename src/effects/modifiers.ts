/**
 * Effect modifier types with their options, registered as the "modifier" primitive category so
 * validation and the editor know every option (the effect's `modifiers` list).
 */
import type { ContentExtensions, PrimitiveSchema } from "../content/extensions.js";
import { TAG_MATCH_SCHEMA } from "../core/tags.js";

const pieces = {
  type: "object",
  additionalProperties: false,
  description: "Only pieces matching all given filters (for effects on players, teams or the game; ignored on a piece's own effect).",
  properties: {
    types: { type: "array", items: { type: "string", "x-ref": { kind: "piece" } }, description: "Piece types." },
    tags: { ...TAG_MATCH_SCHEMA, description: "Piece tags." },
    players: { type: "array", items: { type: "string" }, description: "Owners (player ids)." },
  },
};
const num = (description: string, extra: Record<string, unknown> = {}) => ({ type: "number", description, ...extra });
const int = (description: string, extra: Record<string, unknown> = {}) => ({ type: "integer", description, ...extra });

const M = (type: string, category: string, description: string, props: Record<string, unknown> = {}, required: string[] = [], example?: Record<string, unknown>): PrimitiveSchema => ({
  type,
  category,
  description,
  schema: { type: "object", required: ["type", ...required], additionalProperties: false, properties: { type: { const: type }, ...props, pieces, comment: { type: "string" } } },
  ...(example ? { example: { type, ...example } } : {}),
});

export const MODIFIER_PRIMITIVES: PrimitiveSchema[] = [
  M("preventMovement", "movement", "The piece cannot move (it can still be captured)."),
  M("preventCapture", "movement", "The piece moves but cannot capture."),
  M("immuneToCapture", "movement", "The piece cannot be captured."),
  M("movementRange", "movement", "Changes how far sliding moves reach.", { delta: int("Cells added to (or, negative, removed from) every sliding move's range.", { default: -1, examples: [-1, 2] }), max: int("Caps sliding range at this many cells.", { minimum: 1, examples: [2] }) }, [], { max: 2 }),
  M("addMovementRules", "movement", "Adds movement rules while active.", { movementRules: { type: "array", items: { type: "object", required: ["type"], properties: { type: { type: "string" } }, "x-primitive": "movement", "x-context": "movement" }, description: "Rules added to the piece's own.", default: [] } }, ["movementRules"], { movementRules: [{ type: "leap", vectors: [[1, 2]], symmetry: "rotate8" }] }),
  M("removeMovementRules", "movement", "Removes movement rules (by rule id or rule tag) while active.", { ids: { type: "array", items: { type: "string" }, description: "Movement rule ids.", examples: [["double_step"]] }, tags: { type: "array", items: { type: "string" }, description: "Movement rule tags.", examples: [["capture"]] } }, [], { ids: ["double_step"] }),
  M(
    "materialValue",
    "value",
    "Changes the piece's material value (engines, bots, analysis, material display). Applied in order: set, then multiplier, then delta; never below 0.",
    { set: num("Replaces the value (0 = worth nothing; no AI gains anything by taking it).", { minimum: 0, examples: [0, 12] }), multiplier: num("Multiplies the value.", { minimum: 0, examples: [2, 0.5] }), delta: num("Adds to the value (negative subtracts).", { examples: [3, -1] }) },
    [],
    { set: 0 },
  ),
  M(
    "appearance",
    "appearance",
    "Changes how the piece looks while active (on top of its own appearance and overlays).",
    {
      tint: { type: "string", description: "Fill colour.", examples: ["#7fd3ff"] },
      opacity: num("0 (invisible) to 1.", { minimum: 0, maximum: 1, examples: [0.5] }),
      overlay: { type: "string", description: "Drawn over the middle of the piece: an emoji or short text, or an image asset id (e.g. my_pack:asset/ice).", examples: ["❄️", "my_pack:asset/ice"] },
      badge: { type: "string", description: "Small corner badge text (a few characters).", examples: ["2", "⏳"] },
    },
    [],
    { overlay: "❄️" },
  ),
  M("visibility", "appearance", "Hides the piece from other players' view (it still plays by the rules; engines still see it).", { hiddenFrom: { enum: ["opponents", "everyone"], default: "opponents", description: "Who does not see it on the board (test mode always shows it, faded)." } }, [], { hiddenFrom: "opponents" }),
  M("grantAbility", "abilities", "Gives an ability while active.", { ability: { type: "string", "x-ref": { kind: "ability" }, description: "The ability." } }, ["ability"]),
  M("preventAbilities", "abilities", "No abilities can be used while active."),
  M("extraActions", "turn", "More (or fewer) actions per turn for the affected player.", { delta: int("Actions added per turn.", { default: 1, examples: [1, -1] }) }, [], { delta: 1 }),
  M("ownership", "control", "Temporary control: the piece belongs to another player while active (the original owner is restored when it ends).", { player: { "x-expression": "player", "x-context": "condition", description: "The new owner.", examples: ["$player"] } }, ["player"], { player: "$player" }),
  M("blockCell", "board", "The target cell is blocked while active (nothing may enter or pass)."),
];

export function registerModifierPrimitives(ext: ContentExtensions): void {
  for (const p of MODIFIER_PRIMITIVES) ext.registerPrimitive("modifier", { ...p, status: "implemented" });
}
