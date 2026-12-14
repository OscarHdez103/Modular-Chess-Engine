/**
 * JSON schemas of the movement primitives and the expression contexts they use. Registered into
 * ContentExtensions so the loader validates rules and type-checks their expressions.
 */
import { TAG_MATCH_SCHEMA } from "../core/tags.js";
import type { ContentExtensions, PrimitiveSchema } from "../content/extensions.js";
import { T } from "../expressions/types.js";
import { expandSymmetry, type Symmetry } from "../board/orientation.js";

/**
 * How a move or ability is chosen on the board (secondary clicks, clicking the piece itself). The
 * resulting action is an ordinary legal action: engines and online games see no difference.
 */
export const INTERACTION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  description: "How players choose this on the board: an ordinary click (primary, default), a right-click / long-press on the target (secondary — e.g. shooting instead of capturing by moving), or a right-click / long-press on the piece itself (self). Touch screens also get a button.",
  required: ["input"],
  properties: {
    input: { enum: ["primary", "secondary", "self"], default: "secondary", description: "primary: ordinary click or drag; secondary: right-click or long-press on the target; self: right-click or long-press on the piece itself." },
    label: { type: "string", description: "Short name shown in hints and choices (e.g. \"Shoot\")." },
    hint: { type: "string", description: "Hint shown while the piece is selected (default: how to use it)." },
    icon: { type: "string", description: "Emoji or short symbol for hints and target markers." },
  },
  examples: [{ input: "secondary", label: "Shoot", icon: "🎯" }],
};

const vec = { type: "array", items: { type: "integer" }, minItems: 2, maxItems: 2 };
const relation = { enum: ["friendly", "enemy", "neutral"] };

const common: Record<string, unknown> = {
  id: { type: "string", pattern: "^[A-Za-z_][A-Za-z0-9_]*$", description: "Rule name, unique within the piece (effects add/remove rules by name)." },
  description: { type: "string" },
  frame: { enum: ["absolute", "relative"], default: "relative", description: '"relative": vectors are [right, forward] in the owner\'s orientation. "absolute": [dx, dy] on the board.' },
  symmetry: { enum: ["none", "mirror", "rotate4", "rotate8"], default: "none", description: "Expand vectors: mirror = left/right, rotate4 = 4 rotations, rotate8 = rotations of the vector and its mirror." },
  destination: {
    type: "object",
    additionalProperties: false,
    description: "Which destination occupants are allowed. Occupied destinations are captured according to `capture`.",
    properties: {
      empty: { type: "boolean", default: true },
      enemy: { type: "boolean", default: true },
      friendly: { type: "boolean", default: false },
      neutral: { type: "boolean", default: false },
    },
  },
  capture: {
    description: 'What is captured: "destination" (default), "none", "path", or { target: "offset", offset: [r, f] } (e.g. en passant).',
    anyOf: [
      { enum: ["destination", "none", "path"] },
      {
        type: "object",
        additionalProperties: false,
        required: ["target"],
        properties: {
          target: { enum: ["destination", "none", "path", "offset"] },
          offset: vec,
          frame: { enum: ["absolute", "relative"] },
          relations: { type: "array", items: relation, default: ["enemy"] },
          outcome: { enum: ["remove", "reserve", "convert"], default: "remove", description: "What happens to captured pieces: removed, put into the capturer's reserve, or converted to the capturer's side (staying on their cell unless the mover lands there)." },
          reserveAs: {
            description: 'Which type a piece put into a reserve by this capture takes. "current" (default): unchanged — a promoted queen stays a queen. "original": the type it had before its first transformation — a promoted pawn returns as a pawn (Crazyhouse). Or a computed piece type ($capturedPiece, $capturingPiece and $player are bound; null keeps the current type), e.g. "$capturedPiece.previousType" undoes only the last transformation, and "standard:piece/pawn" turns every captured piece into a pawn.',
            "x-expression": "pieceType|string|null",
            "x-literals": ["current", "original"],
            "x-literal-choice": true,
            "x-context": "capture",
            default: "current",
          },
          required: { type: "boolean", default: false, description: "Only generate the move if something is captured." },
        },
      },
    ],
  },
  threatens: { type: "boolean", default: true, description: "Whether this rule attacks the cells it reaches (pawn pushes do not)." },
  relocate: { type: "boolean", default: true, description: "false: the piece captures without moving (e.g. a sniper)." },
  notation: { type: "string", description: 'Notation override for moves of this rule (e.g. "O-O"); {piece}, {from} and {to} are filled in (e.g. "{piece}*{to}").' },
  interaction: INTERACTION_SCHEMA,
  animation: {
    type: "object",
    additionalProperties: false,
    description: "How moves of this rule are animated, overriding the piece's appearance.animations.move (e.g. a knight that slides for steps but jumps for leaps). Fields left out come from the piece.",
    properties: {
      style: { enum: ["slide", "jump", "fade", "none"], description: "slide: glides; jump: arcs over the board; fade: disappears and reappears; none: instant." },
      durationMs: { type: "integer", minimum: 0, maximum: 3000 },
      speed: { type: "number", minimum: 0.1, maximum: 10, description: "Relative to the animation speed setting (2 = twice as fast). Ignored with durationMs." },
      easing: { enum: ["ease", "linear", "ease-in", "ease-out", "ease-in-out", "bounce"] },
    },
  },
  when: { "x-condition": true, "x-context": "movement", description: "Per-candidate condition. Bindings: $piece, $owner, $origin, $destination, $path, $steps, $vector (this move's direction as an absolute [dx, dy], after symmetry and the player's orientation), $occupant, $rule, $state. To look at squares relative to the direction of movement, rotate a vector written like the rule's own with rotateAs, e.g. a xiangqi-style block for a leap written [1, 2]: cellEmpty(offset($origin, rotateAs([0, 1], from: [1, 2], to: $vector))) — never null when every vector of the rule is a rotation/mirror of `from`." },
  enabledWhen: { "x-condition": true, "x-context": "pieceStatic", description: "Condition evaluated once per piece before generating (bindings: $piece, $owner, $origin, $state)." },
  tags: { type: "array", items: { type: "string" }, description: 'Labels on generated moves, e.g. "pawn_move", "double_step" (read by rules such as the fifty-move rule).' },
  consumesTurn: { type: "boolean", default: true },
  mandatory: { type: "boolean", default: false, description: "Interpreted by rulesets (e.g. mandatory capture)." },
  choices: {
    type: "array",
    description: "Choices the player makes with a move of this rule (e.g. which way to push, how far to jump, which bonus to take). Each combination is a separate legal move; the chosen values are $choice.<key> in onExecute. Players are asked when a destination has several.",
    items: {
      type: "object",
      additionalProperties: false,
      required: ["key"],
      properties: {
        key: { type: "string", pattern: "^[A-Za-z_][A-Za-z0-9_]*$", description: "Name of the choice ($choice.<key>)." },
        prompt: { type: "string", description: "Question shown to the player." },
        options: {
          type: "array",
          minItems: 1,
          items: { type: "object", additionalProperties: false, required: ["value"], properties: { value: { anyOf: [{ type: "string" }, { type: "number" }, { type: "boolean" }] }, label: { type: "string" } } },
          description: "The possible answers.",
        },
        optionsFrom: { "x-expression": "list<any>", "x-context": "moveChoice", description: "Computes the answers (a list: cells, pieces, piece types, numbers, text). Bindings: $piece, $owner, $origin, $destination, $captured, $state." },
      },
    },
  },
  onExecute: { type: "array", items: { "x-primitive": "action", type: "object", required: ["type"] }, "x-context": "move", description: "Actions executed when a move of this rule is committed or simulated (bindings: $piece, $owner, $player, $origin, $destination, $path, $captured, $action, $choice — the rule's chosen values by key —, $state)." },
};

const distance = {
  minSteps: { "x-expression": "integer", "x-context": "pieceStatic", default: 1, description: "Minimum distance (steps along the vector)." },
  maxSteps: { "x-expression": "integer", "x-literals": ["unlimited"], "x-context": "pieceStatic", default: 1, description: 'Maximum distance, or "unlimited" (until blocked or the edge).' },
};

const pathOptions = {
  type: "object",
  additionalProperties: false,
  properties: {
    jumpMissingCells: { type: "boolean", default: false, description: "Continue across holes (nonexistent cells) instead of stopping." },
    passThrough: {
      type: "object",
      additionalProperties: false,
      description: "Pieces the movement may pass through (continue beyond): by owner, how many, and which ones. Restrictions combine (all must hold).",
      properties: {
        friendly: { type: "boolean", description: "Own pieces may be passed (default: false; true when only `pieces` is given)." },
        enemy: { type: "boolean", description: "Opponents' pieces may be passed (default as above)." },
        neutral: { type: "boolean", description: "Unowned pieces may be passed (default as above)." },
        min: { "x-expression": "integer", "x-context": "pieceStatic", description: "Pieces that must have been passed before a square counts as a destination (e.g. 1 for a piece that only moves by hopping over others). Integer or expression." },
        max: { "x-expression": "integer", "x-context": "pieceStatic", description: "Most pieces the movement may pass (e.g. 1, or $piece.vars.level). Integer or expression." },
        pieces: {
          type: "object",
          additionalProperties: false,
          description: "Only matching pieces can be passed.",
          properties: {
            types: { type: "array", items: { type: "string", "x-ref": { kind: "piece" } }, description: "Piece types that can be passed." },
            tags: { ...TAG_MATCH_SCHEMA, description: "The passed piece must match these tags." },
            notTags: { type: "array", items: { type: "string" }, description: "Pieces with any of these tags cannot be passed." },
            condition: { "x-condition": true, "x-context": "passThrough", description: "Condition on the passed piece. Bindings: $passed (the piece), $count (pieces passed so far), $piece, $owner, $origin, $state." },
          },
        },
      },
    },
    screens: {
      type: "object",
      additionalProperties: false,
      required: ["count"],
      description: "Exactly `count` intervening pieces must be jumped before a destination is valid (e.g. a xiangqi cannon capture).",
      properties: { count: { type: "integer", minimum: 1 }, relations: { type: "array", items: relation } },
    },
  },
};

function schema(type: string, extra: Record<string, unknown>, required: string[]): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: ["type", ...required],
    properties: { type: { const: type }, ...common, ...extra },
  };
}

export const MOVEMENT_PRIMITIVES: PrimitiveSchema[] = [
  {
    type: "leap",
    description: "Jumps directly by each vector (ignores intervening cells): single steps, knight jumps, fixed displacements.",
    schema: schema("leap", { vectors: { type: "array", items: vec, minItems: 1 } }, ["vectors"]),
    status: "implemented",
  },
  {
    type: "ray",
    description: "Repeats each vector step by step between minSteps and maxSteps: sliders, limited-range movers, hoppers (screens), pass-through movers.",
    schema: schema("ray", { vectors: { type: "array", items: vec, minItems: 1 }, ...distance, path: pathOptions }, ["vectors"]),
    status: "implemented",
  },
  {
    type: "path",
    description: "Follows a fixed sequence of step vectors; every intermediate cell must exist and be passable (e.g. a blockable xiangqi horse).",
    schema: schema("path", { steps: { type: "array", items: vec, minItems: 1, description: "Step vectors in order." }, path: pathOptions }, ["steps"]),
    status: "implemented",
  },
  {
    type: "teleport",
    description: "Moves to any cell from a region or an expression (teleportation, drops onto arbitrary valid squares).",
    schema: schema(
      "teleport",
      {
        region: { type: "string", description: "Region name or owner role (e.g. \"all\", \"promotion\")." },
        targets: { "x-expression": "list<cell>", "x-context": "pieceStatic", description: "Expression producing candidate cells." },
      },
      [],
    ),
    status: "implemented",
  },
];

MOVEMENT_PRIMITIVES.push(
  {
    type: "coordinated",
    description: "Moves the piece and a partner together (castling, including Chess960 placements).",
    schema: schema(
      "coordinated",
      {
        direction: { ...vec, description: "Search direction for the partner (frame applies)." },
        partner: { type: "object", additionalProperties: false, properties: { tags: TAG_MATCH_SCHEMA, types: { type: "array", items: { type: "string", "x-ref": { kind: "piece" } } } } },
        moverTo: { type: "object", additionalProperties: false, properties: { file: { anyOf: [{ type: "string" }, { type: "integer", minimum: 1 }] }, offset: vec } },
        partnerTo: { type: "object", additionalProperties: false, properties: { file: { anyOf: [{ type: "string" }, { type: "integer", minimum: 1 }] }, offset: vec } },
        requireUnmoved: { type: "boolean", default: true },
        requireEmpty: { type: "boolean", default: true },
        requireUnthreatened: { type: "boolean", default: true, description: "Origin, crossed cells and destination of the mover must not be attacked." },
      },
      ["direction", "moverTo", "partnerTo"],
    ),
    status: "implemented",
  },
  {
    type: "multiStage",
    description: "Chains inline movement rules: each stage starts where the previous one ended.",
    schema: schema("multiStage", { stages: { type: "array", minItems: 1, items: { type: "object", "x-primitive": "movement", required: ["type"] } } }, ["stages"]),
    status: "implemented",
  },
);

export function registerMovement(ext: ContentExtensions): void {
  for (const p of MOVEMENT_PRIMITIVES) ext.registerPrimitive("movement", p);
  ext.registerContext({
    name: "movement",
    description: "a movement rule condition",
    purity: "pure",
    bindings: {
      piece: T.piece,
      owner: T.nullable(T.player),
      origin: T.cell,
      destination: T.cell,
      path: T.list(T.cell),
      steps: T.integer,
      vector: T.coordinate,
      occupant: T.nullable(T.piece),
      rule: T.object,
      state: T.state,
      captured: T.list(T.piece),
      params: T.object,
    },
    facts: movementFacts,
  });
  ext.registerContext({
    name: "move",
    description: "the actions of a move (onExecute)",
    purity: "effectful",
    bindings: { piece: T.piece, owner: T.nullable(T.player), player: T.player, actingPlayer: T.player, origin: T.cell, destination: T.cell, path: T.list(T.cell), captured: T.list(T.piece), action: T.object, choice: T.nullable(T.object), state: T.state, params: T.object },
  });
  ext.registerContext({
    name: "passThrough",
    description: "a piece a movement passes through",
    purity: "pure",
    bindings: { piece: T.piece, owner: T.nullable(T.player), origin: T.cell, passed: T.piece, count: T.integer, state: T.state, params: T.object },
  });
  ext.registerContext({
    name: "moveChoice",
    description: "the answers of a move's choice",
    purity: "pure",
    bindings: { piece: T.piece, owner: T.nullable(T.player), player: T.nullable(T.player), origin: T.cell, destination: T.cell, captured: T.list(T.piece), state: T.state, params: T.object },
  });
  ext.registerContext({
    name: "capture",
    description: "a piece being put into a reserve by a capture (reserveAs)",
    purity: "pure",
    bindings: { capturedPiece: T.piece, capturingPiece: T.nullable(T.piece), player: T.nullable(T.player), state: T.state, params: T.object },
  });
  ext.registerContext({
    name: "pieceStatic",
    description: "a per-piece movement parameter",
    purity: "pure",
    bindings: { piece: T.piece, owner: T.nullable(T.player), origin: T.cell, state: T.state, params: T.object },
  });
}

/** The movement rule enclosing a JSON pointer (the nearest object on the path with `vectors`). */
function movementFacts(definition: unknown, pointer: string): Record<string, unknown> | undefined {
  let node: unknown = definition;
  let rule: Record<string, unknown> | null = null;
  for (const raw of pointer.split("/").slice(1)) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (!node || typeof node !== "object") break;
    node = (node as Record<string, unknown>)[key];
    if (node && typeof node === "object" && !Array.isArray(node) && Array.isArray((node as { vectors?: unknown }).vectors)) rule = node as Record<string, unknown>;
  }
  if (!rule) return undefined;
  const vs = (rule.vectors as unknown[]).filter((v): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every((x) => Number.isInteger(x)));
  if (vs.length !== (rule.vectors as unknown[]).length) return undefined;
  return { movementVectors: expandSymmetry(vs, (rule.symmetry as Symmetry) ?? "none") };
}
