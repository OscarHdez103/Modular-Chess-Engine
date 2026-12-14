/**
 * Ruleset entry primitives (spec §20). Each entry has a `key` (override identity) and a `type`.
 */
import { TAG_MATCH_SCHEMA } from "../core/tags.js";
import { VariableDeclaration } from "../content/schema/variable-decl.js";
import type { ContentExtensions, PrimitiveSchema } from "../content/extensions.js";

const selector = {
  type: "object",
  additionalProperties: false,
  description: "Pieces matching all given filters.",
  properties: {
    types: { type: "array", items: { type: "string", "x-ref": { kind: "piece" } } },
    tags: TAG_MATCH_SCHEMA,
    players: { type: "array", items: { type: "string" } },
  },
};
const cond = (description: string, context = "condition") => ({ "x-condition": true, "x-context": context, description });
const actions = (description: string) => ({ type: "array", items: { type: "object", required: ["type"], "x-primitive": "action" }, "x-context": "action", description });

function entry(type: string, description: string, props: Record<string, unknown>, required: string[] = []): PrimitiveSchema {
  return {
    type,
    description,
    status: "implemented",
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["key", "type", ...required],
      properties: { key: { type: "string", pattern: "^[A-Za-z0-9_.:-]+$", description: "Identity for overriding/disabling." }, type: { const: type }, description: { type: "string" }, comment: { type: "string" }, ...props },
    },
  };
}

export const RULE_ENTRIES: PrimitiveSchema[] = [
  entry("disable", "Removes an earlier entry with the same key.", {}),
  entry("addMovement", "Adds movement rules to matching pieces (castling, en passant, …).", { pieces: selector, movementRules: { type: "array", items: { type: "object", required: ["type"], "x-primitive": "movement", "x-context": "movement" } } }, ["pieces", "movementRules"]),
  entry("modifyMovement", "Patches matching movement rules of matching pieces (e.g. disable captures, change castling restrictions).", {
    pieces: selector,
    rules: { type: "array", items: { type: "string" }, description: "Rule ids to patch (default all)." },
    ruleTags: { type: "array", items: { type: "string" } },
    set: { type: "object", "x-patch-of": "movement", description: "Properties merged into each matched rule (objects such as capture are merged one level deep, so { capture: { outcome: \"reserve\" } } keeps each rule's capture target)." },
    unset: { type: "array", items: { type: "string" } },
  }, ["pieces"]),
  entry("transformation", "Transforms a piece after it moves when a condition holds (promotion). Choices are expanded into separate legal actions.", {
    pieces: selector,
    when: cond("Bindings: $piece, $owner, $origin, $destination (after the move), $captured, $tags.", "transformation"),
    options: { type: "array", items: { type: "string", "x-ref": { kind: "piece" } } },
    optionTags: { ...TAG_MATCH_SCHEMA, description: "Also offer every piece type of the game whose tags match (after `options`, strongest first)." },
    optionsFrom: { "x-expression": "list<pieceType>", "x-context": "condition" },
    mode: { enum: ["mandatory", "optional", "automatic", "random"], default: "mandatory" },
    preserveState: { type: "boolean", default: false },
    tag: { type: "string", default: "promotion" },
  }, ["pieces"]),
  entry("royalPieces", "Which pieces are royal (overrides the piece definitions' royal flag; e.g. Horde).", { pieces: selector }, ["pieces"]),
  entry("royalSafety", "Legality requirement on the mover's royal pieces after an action.", {
    mode: { enum: ["all", "one", "atLeastOne", "ignore", "custom"], description: "all: no royal may be attacked; one: the first (primary) royal; atLeastOne: some royal safe; ignore: no requirement; custom: only `condition`." },
    condition: cond("Additional legality condition evaluated after the action ($player = mover)."),
  }, ["mode"]),
  entry("actionFilter", "Filters the legal actions: onlyIfAny (mandatory captures), restrictTo, forbid.", {
    mode: { enum: ["onlyIfAny", "restrictTo", "forbid"] },
    match: cond("Bindings: $action (kind, piece, from, to, tags, captures), $piece, $destination, $player."),
  }, ["mode", "match"]),
  entry("endCondition", "Ends the game (or eliminates a player) when a condition holds at a checkpoint.", {
    checkpoint: { enum: ["afterAction"], default: "afterAction" },
    priority: { type: "integer", default: 0, description: "Higher is evaluated first (checkmate before move-count draws)." },
    condition: cond("Bindings: $player (the player to act — the one checkmated or stalemated), $lastPlayer (who made the last move), $opponents (the other active players).", "endCondition"),
    outcome: {
      type: "object",
      additionalProperties: false,
      required: ["result"],
      properties: { result: { enum: ["win", "loss", "draw", "eliminate"] }, players: { "x-expression": "player|list<player>", "x-context": "endCondition", description: "Winners (win) / losers (loss, eliminate): a player or a list, e.g. $player, $lastPlayer or $opponents. Default: the others (win) / $player." } },
    },
    reason: { type: "string" },
  }, ["condition", "outcome", "reason"]),
  entry("drawClaim", "A draw that the player to move may claim (also with an intended move).", { condition: cond("Bindings: $player (claimant).", "endCondition"), reason: { type: "string" } }, ["condition", "reason"]),
  entry("positionKey", "Extra components of the repetition key (castling rights, en passant availability, …).", {
    components: { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "value"], properties: { name: { type: "string" }, value: { "x-expression": "any", "x-context": "condition" } } } },
  }, ["components"]),
  entry("drop", "Lets reserve pieces be placed on empty cells of a region.", { pieces: selector, region: { type: "string", default: "all" }, when: cond("Bindings: $piece, $destination, $player."), tags: { type: "array", items: { type: "string" } } }, ["pieces"]),
  entry("pass", "Allows passing.", { when: cond("Bindings: $player.") }),
  entry("triggers", "Activates triggers as part of the ruleset.", { triggers: { type: "array", items: { type: "string", "x-ref": { kind: "trigger" } } } }, ["triggers"]),
  entry("amend", "Changes other rule entries without replacing them: adds a condition they need to apply and/or sets properties. Targets entries by key and/or every entry of whole rulesets.", {
    rules: { type: "array", items: { type: "string" }, description: "Keys of the rule entries to amend." },
    rulesets: { type: "array", items: { type: "string", "x-ref": { kind: "ruleset" } }, description: "Amend every entry defined in these rulesets." },
    triggers: { type: "array", items: { type: "string", "x-ref": { kind: "trigger" } }, description: "Triggers that also need `when` to hold before they fire (checked with the trigger's own bindings)." },
    when: cond("The amended entries only apply while this holds. Bindings: $player (the player to act)."),
    set: { type: "object", "x-patch-of": "rule", description: "Properties merged into each amended entry (its key and type stay)." },
  }),
  entry("visibility", "Fog of war: each player sees only some cells; other players' pieces elsewhere are hidden from them (in their view, online and in saves of their view). What a player sees comes only from their own pieces, so it never reveals more than they may know.", {
    sight: { "x-expression": "string", "x-literals": ["moves", "distance"], "x-literal-choice": true, "x-context": "condition", default: "moves", description: 'What a piece sees: "moves" — the cells it could move to or capture on (a rook sees along open lines up to the first piece, a pawn its pushes and both capture cells), respecting the piece\'s own movement rules, the board and obstructions; "distance" — every cell within `distance` of it. Or computed, e.g. "$params.fogSight".' },
    distance: { "x-expression": "integer", "x-context": "condition", default: 2, description: "For sight \"distance\": how far (in king steps) a piece sees." },
    overlay: { "x-expression": "boolean", "x-context": "condition", default: true, description: "Draw fog over the cells a player cannot see (otherwise only the pieces there are hidden)." },
    color: { type: "string", "x-color": true, description: "Fog colour (default a grey-blue)." },
    opacity: { type: "number", minimum: 0.2, maximum: 1, description: "Fog opacity (default 0.82)." },
    texture: { type: "string", "x-ref": { kind: "asset" }, description: "A picture drawn as the fog (default generated clouds)." },
    players: { type: "array", items: { type: "string" }, description: "Players who play in the fog (default all)." },
  }),
  entry("variables", "Declares variables used by the ruleset.", { variables: { type: "array", items: VariableDeclaration as unknown as Record<string, unknown> } }, ["variables"]),
];

export function registerRuleEntries(ext: ContentExtensions): void {
  for (const e of RULE_ENTRIES) ext.registerPrimitive("rule", e);
}

export { actions };
