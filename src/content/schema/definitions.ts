/**
 * JSON Schemas for every definition kind. Phase 1 kinds are fully specified; kinds interpreted in
 * later phases accept and preserve their content (metadata validated, body marked x-phase) so
 * authors can already organise them, and the loader reports that they are not yet executable.
 */
import { Type, type TObject } from "@sinclair/typebox";
import type { DefinitionKind } from "../../core/ids.js";
import {
  CellRef,
  CompositionRef,
  Coordinate,
  DefinitionRef,
  Expr,
  NamespacePattern,
  Pending,
  Primitive,
  Tags,
  Vector,
  definitionSchema,
} from "./common.js";

// ───────────────────────────── variables ─────────────────────────────

import { VARIABLE_SCOPES, VariableDeclaration } from "./variable-decl.js";
export { VARIABLE_SCOPES, VariableDeclaration };

export const variableSchema = definitionSchema(
  "variable",
  "Variable",
  "A reusable variable declaration that can be included by gamemodes, pieces or players.",
  { variable: VariableDeclaration },
);

// ───────────────────────────── expressions ─────────────────────────────

export const expressionSchema = definitionSchema(
  "expression",
  "Reusable expression",
  "A named, parameterised expression callable with { \"op\": \"call\" }.",
  {
    parameters: Type.Optional(
      Type.Array(
        Type.Object(
          {
            name: Type.String({ pattern: "^[A-Za-z_][A-Za-z0-9_]*$" }),
            type: Type.String({ default: "any" }),
            required: Type.Optional(Type.Boolean({ default: true })),
            default: Type.Optional(Type.Unsafe<unknown>({})),
            description: Type.Optional(Type.String()),
          },
          { additionalProperties: false },
        ),
        { default: [] },
      ),
    ),
    returns: Type.String({ description: "Result type.", default: "any" }),
    purity: Type.Optional(Type.Union([Type.Literal("pure"), Type.Literal("effectful")], { default: "pure", description: "Effectful expressions may use randomness but can only be called from effectful contexts." })),
    body: Type.Unsafe<unknown>({ description: "The expression. Parameters are available as $name and $params.name.", "x-expression-body": true }),
  },
  [
    {
      schemaVersion: 1,
      id: "examples:expression/double",
      name: "Double",
      parameters: [{ name: "value", type: "number" }],
      returns: "number",
      body: { op: "multiply", args: ["$value", 2] },
    },
  ],
);

// ───────────────────────────── pieces ─────────────────────────────

export const pieceSchema = definitionSchema(
  "piece",
  "Piece",
  "A piece type: identity, appearance, values, per-instance variables and movement rules.",
  {
    symbol: Type.String({ minLength: 1, maxLength: 3, description: "Notation symbol, e.g. \"R\". Empty notation (pawns) is handled by the notation definition." }),
    abbreviation: Type.Optional(Type.String({ maxLength: 8, description: "Short label used where space is limited." })),
    materialValue: Type.Number({ description: "Material value used by evaluation and displays.", default: 0 }),
    royal: Type.Optional(Type.Boolean({ description: "Royal pieces are protected by royal-safety rules (spec §20).", default: false })),
    appearance: Type.Optional(
      Type.Object(
        {
          asset: Type.Optional(DefinitionRef("asset", { description: "Default sprite." })),
          assetsByColor: Type.Optional(Type.Record(Type.String(), DefinitionRef("asset"), { description: "Sprite per player colour (overrides asset)." })),
          colorSource: Type.Optional(Type.Union([Type.Literal("owner"), Type.Literal("fixed"), Type.Literal("none")], { default: "owner", description: "How the piece is coloured: by its owner, a fixed colour, or not at all." })),
          fixedColor: Type.Optional(Type.String()),
          tint: Type.Optional(Type.String({ description: "CSS colour used to tint/recolour the sprite." })),
          overlays: Type.Optional(Type.Array(DefinitionRef("asset"))),
          badges: Type.Optional(Type.Array(Type.Object({ asset: DefinitionRef("asset"), when: Type.Optional(Expr("boolean", { "x-context": "pieceStatic" })) }, { additionalProperties: false }))),
          scale: Type.Optional(Type.Number({ minimum: 0.1, maximum: 3, default: 1, description: "Rendering size relative to the cell." })),
          sounds: Type.Optional(Type.Record(Type.String(), DefinitionRef("asset"), { description: 'Event → sound asset, e.g. { "move": … }.' })),
          animations: Type.Optional(Pending(3, "Animation overrides")),
        },
        { additionalProperties: false },
      ),
    ),
    variables: Type.Optional(Type.Array(VariableDeclaration, { description: "Per-instance variables (scope piece), e.g. health, level." })),
    typeVariables: Type.Optional(Type.Array(VariableDeclaration, { description: "Variables shared by all pieces of this type (scope pieceType)." })),
    movementRules: Type.Array(Primitive("movement", { "x-context": "movement" }), { description: "Movement and capture rules.", default: [] }),
    abilities: Type.Optional(Type.Array(DefinitionRef("ability"), { description: "Abilities every piece of this type has." })),
  },
  [
    {
      schemaVersion: 1,
      id: "standard:piece/rook",
      name: "Rook",
      symbol: "R",
      materialValue: 5,
      tags: ["standard", "major_piece"],
      movementRules: [
        { id: "slide", type: "ray", vectors: [[1, 0]], symmetry: "rotate4", maxSteps: "unlimited", destination: { empty: true, enemy: true }, capture: "destination" },
      ],
    },
  ],
);

// ───────────────────────────── boards ─────────────────────────────

export const boardSchema = definitionSchema(
  "board",
  "Board",
  "The playable space: topology, shape, cell properties, links and regions. Independent of pieces.",
  {
    topology: Type.Literal("grid", { description: 'Coordinate system. Only "grid" (square cells) is implemented; others are reserved.' }),
    dimensions: Type.Object(
      { width: Type.Integer({ minimum: 1, maximum: 128 }), height: Type.Integer({ minimum: 1, maximum: 128 }) },
      { additionalProperties: false, description: "Bounding box of the initial shape." },
    ),
    maxBounds: Type.Optional(
      Type.Object(
        { minX: Type.Integer(), minY: Type.Integer(), maxX: Type.Integer(), maxY: Type.Integer() },
        { additionalProperties: false, description: "Area where cells may be added during the game (expanding boards). Defaults to the dimensions." },
      ),
    ),
    shape: Type.Optional(
      Type.Object(
        {
          excludedCells: Type.Optional(Type.Array(CellRef, { description: "Holes: coordinates inside the box that do not exist." })),
          includedCells: Type.Optional(Type.Array(CellRef, { description: "If given, ONLY these cells exist." })),
          mask: Type.Optional(Type.Array(Type.String(), { description: 'Rows from the TOP rank down: "#" (or any char but "." and " ") = cell, "." or " " = no cell.' })),
          inactiveCells: Type.Optional(Type.Array(CellRef, { description: "Potential cells that start non-existent but may be added later (inside maxBounds)." })),
        },
        { additionalProperties: false },
      ),
    ),
    coordinateSystem: Type.Optional(
      Type.Object(
        {
          type: Type.Union([Type.Literal("algebraic"), Type.Literal("numeric")], { default: "algebraic", description: 'Cell naming: "a1" style or "x,y".' }),
          fileLabels: Type.Optional(Type.Array(Type.String())),
          rankLabels: Type.Optional(Type.Array(Type.String())),
        },
        { additionalProperties: false },
      ),
    ),
    wrap: Type.Optional(Type.Object({ x: Type.Optional(Type.Boolean({ default: false })), y: Type.Optional(Type.Boolean({ default: false })) }, { additionalProperties: false, description: "Wrapping edges (cylinder/torus)." })),
    links: Type.Optional(
      Type.Array(
        Type.Object(
          {
            from: CellRef,
            to: CellRef,
            vector: Vector,
            bidirectional: Type.Optional(Type.Boolean({ default: true, description: "Also link `to` → `from` with the opposite vector." })),
          },
          { additionalProperties: false },
        ),
        { description: "Custom adjacency: stepping from `from` by `vector` arrives at `to` (overrides geometry)." },
      ),
    ),
    cellColors: Type.Optional(
      Type.Union([Type.Literal("checkered"), Type.Literal("none")], { default: "checkered", description: 'Default cell colouring ("light"/"dark").' }),
    ),
    cells: Type.Optional(
      Type.Array(
        Type.Object(
          {
            at: CellRef,
            id: Type.Optional(Type.String({ description: "Custom cell ID." })),
            color: Type.Optional(Type.String()),
            tags: Type.Optional(Tags),
            terrain: Type.Optional(Type.String()),
            blocked: Type.Optional(Type.Boolean()),
            owner: Type.Optional(Type.String({ description: "Owning player ID." })),
            visibility: Type.Optional(Pending(6, "Per-cell visibility")),
            portal: Type.Optional(Type.Union([CellRef, Type.Null()], { description: "Portal destination, readable as $cell.portal (a trigger on piece.moved teleports; see examples:trigger/portal)." })),
            occupancy: Type.Optional(Type.Object({ types: Type.Optional(Type.Array(DefinitionRef("piece"))), tags: Type.Optional(Type.Array(Type.String())), players: Type.Optional(Type.Array(Type.String())) }, { additionalProperties: false, description: "Only matching pieces may enter or pass this cell." })),
            vars: Type.Optional(Type.Record(Type.String(), Type.Unsafe<unknown>({}))),
            effects: Type.Optional(Type.Array(DefinitionRef("effect"), { "x-phase": 2 })),
          },
          { additionalProperties: false },
        ),
        { description: "Per-cell properties." },
      ),
    ),
    cellVariables: Type.Optional(Type.Array(VariableDeclaration, { description: "Variables every cell has (scope cell)." })),
    regions: Type.Optional(Type.Record(Type.String({ pattern: "^[A-Za-z_][A-Za-z0-9_]*$" }), Primitive("region"), { description: "Named regions. rank_N, file_X, all, corners, light, dark are automatic." })),
  },
  [
    {
      schemaVersion: 1,
      id: "examples:board/with_holes",
      name: "Board With Holes",
      topology: "grid",
      dimensions: { width: 8, height: 8 },
      shape: { excludedCells: [[3, 3], [4, 3], [3, 4], [4, 4]] },
    },
  ],
);

// ───────────────────────────── players ─────────────────────────────

export const playerSchema = definitionSchema(
  "player",
  "Player configuration",
  "A seat in a game: colour, team, orientation, region roles, controller and starting variables.",
  {
    playerId: Type.String({ pattern: "^[a-z][a-z0-9_]*$", description: 'In-game player ID, e.g. "white".' }),
    color: Type.String({ description: 'Colour name or CSS colour, e.g. "white", "#d33".' }),
    pieceColor: Type.Optional(Type.String({ description: "Piece-set colour key (defaults to color)." })),
    team: Type.Optional(Type.String({ description: "Team ID; players without a team are independent." })),
    orientation: Type.Union(
      [
        Type.Union([Type.Literal("north"), Type.Literal("south"), Type.Literal("east"), Type.Literal("west")]),
        Type.Object({ forward: Vector, right: Vector }, { additionalProperties: false }),
      ],
      { description: 'Movement orientation: a compass preset ("north" = forward is +y) or explicit vectors.' },
    ),
    regions: Type.Optional(Type.Record(Type.String(), Type.String(), { description: 'Role → board region name, e.g. { "promotion": "rank_8", "pawnStart": "rank_2" }.' })),
    controller: Type.Optional(Type.Union(["human", "bot", "remote", "automation", "any"].map((x) => Type.Literal(x)), { default: "any" })),
    variables: Type.Optional(Type.Array(VariableDeclaration, { description: "Player variables (scope player)." })),
    abilities: Type.Optional(Type.Array(DefinitionRef("ability"), { description: "Abilities the player starts with." })),
  },
  [{ schemaVersion: 1, id: "standard:player/white", name: "White", playerId: "white", color: "white", orientation: "north", regions: { promotion: "rank_8" } }],
);

// ───────────────────────────── starting boards ─────────────────────────────

export const startingBoardSchema = definitionSchema(
  "starting_board",
  "Starting board",
  "Initial game state for a board: players, pieces, initial variables.",
  {
    board: DefinitionRef("board"),
    players: Type.Array(DefinitionRef("player"), { minItems: 1, description: "Player configurations, in default turn order." }),
    pieces: Type.Array(
      Type.Object(
        {
          type: DefinitionRef("piece"),
          owner: Type.String({ description: "Player ID." }),
          cell: CellRef,
          color: Type.Optional(Type.String({ description: "Override the display colour." })),
          vars: Type.Optional(Type.Record(Type.String(), Type.Unsafe<unknown>({}), { description: "Initial piece variable overrides." })),
          effects: Type.Optional(Type.Array(DefinitionRef("effect"), { "x-phase": 2 })),
        },
        { additionalProperties: false },
      ),
      { default: [] },
    ),
    variables: Type.Optional(
      Type.Object(
        {
          game: Type.Optional(Type.Record(Type.String(), Type.Unsafe<unknown>({}))),
          players: Type.Optional(Type.Record(Type.String(), Type.Record(Type.String(), Type.Unsafe<unknown>({})))),
          cells: Type.Optional(Type.Record(Type.String(), Type.Record(Type.String(), Type.Unsafe<unknown>({})))),
        },
        { additionalProperties: false, description: "Initial values for declared variables." },
      ),
    ),
    gameVariables: Type.Optional(Type.Array(VariableDeclaration, { description: "Game-scope variables this position declares." })),
    variableDefinitions: Type.Optional(Type.Array(DefinitionRef("variable"), { description: "Reusable variable definitions (any scope) used by this position." })),
    reserves: Type.Optional(Type.Array(Type.Object({ type: DefinitionRef("piece"), player: Type.String(), count: Type.Optional(Type.Integer({ minimum: 1, default: 1 })) }, { additionalProperties: false }), { description: "Pieces starting in players' reserves (drops, setup phases)." })),
    generator: Type.Optional(Type.Array(Primitive("placement", { "x-context": "initialization" }), { description: "Generated placements, applied in order after fixed pieces (random, mirrored, shuffled with constraints, weighted)." })),
    initialEffects: Type.Optional(Type.Array(Type.Object({ effect: DefinitionRef("effect"), targetKind: Type.Union(["piece", "cell", "player", "team", "game"].map((x) => Type.Literal(x))), target: Type.Optional(Type.Unsafe<unknown>({ description: "Piece index (0-based in pieces), cell, player or team id." })) }, { additionalProperties: false }))),
    clocks: Type.Optional(Type.Record(Type.String(), Type.Number({ minimum: 0 }), { description: "Initial remaining seconds per player (overrides the clock definition)." })),
    control: Type.Optional(Type.Object({ currentPlayer: Type.Optional(Type.String()), phase: Type.Optional(Type.String()), moveNumber: Type.Optional(Type.Integer({ minimum: 1 })) }, { additionalProperties: false, description: "Initial control state." })),
    fen: Type.Optional(Type.String({ description: "Informational FEN of the position, when representable." })),
  },
  [
    {
      schemaVersion: 1,
      id: "examples:starting_board/mini",
      name: "Mini",
      board: "examples:board/mini",
      players: ["standard:player/white", "standard:player/black"],
      pieces: [
        { type: "standard:piece/king", owner: "white", cell: [0, 0] },
        { type: "standard:piece/king", owner: "black", cell: [4, 4] },
      ],
    },
  ],
);

// ───────────────────────────── kinds of later phases ─────────────────────────────

function pendingKind(kind: DefinitionKind, title: string, phase: number): TObject {
  return Type.Object(
    {
      schemaVersion: Type.Integer({ minimum: 1 }),
      id: Type.String(),
      name: Type.String({ minLength: 1 }),
      description: Type.Optional(Type.String()),
      author: Type.Optional(Type.String()),
      tags: Type.Optional(Tags),
      extends: Type.Optional(Type.Union([DefinitionRef(kind), Type.Null()])),
    },
    {
      $id: `https://modular-chess.local/schemas/${kind}.schema.json`,
      title,
      description: `${title}. Body accepted and preserved; interpreted from phase ${phase}.`,
      additionalProperties: true,
      "x-kind": kind,
      "x-phase": phase,
    },
  );
}

// ───────────────────────────── pack manifest ─────────────────────────────

export const manifestSchema = Type.Object(
  {
    schemaVersion: Type.Integer({ minimum: 1 }),
    id: Type.String({ pattern: NamespacePattern, description: "Pack ID = namespace of every definition in the pack." }),
    name: Type.String({ minLength: 1 }),
    description: Type.Optional(Type.String()),
    author: Type.Optional(Type.String()),
    version: Type.String({ description: "Semantic version of the pack, e.g. 1.2.0." }),
    engineVersion: Type.String({ description: 'Required engine version range, e.g. ">=0.1.0 <1.0.0".', default: "*" }),
    dependencies: Type.Optional(Type.Record(Type.String({ pattern: NamespacePattern }), Type.String(), { description: "Pack ID → version range. References into other packs require a declared dependency." })),
    optionalDependencies: Type.Optional(Type.Record(Type.String({ pattern: NamespacePattern }), Type.String())),
    include: Type.Optional(Type.Array(Type.String(), { description: "Folders (relative) to scan. Default: the whole pack." })),
    preview: Type.Optional(Type.String({ description: "Relative path to a preview image." })),
    license: Type.Optional(Type.String()),
    changelog: Type.Optional(Type.Array(Type.Object({ version: Type.String(), date: Type.Optional(Type.String()), changes: Type.Array(Type.String()) }, { additionalProperties: false }))),
  },
  { $id: "https://modular-chess.local/schemas/manifest.schema.json", title: "Content pack manifest", additionalProperties: false },
);

import * as RK from "./rules-kinds.js";

export const DEFINITION_SCHEMAS: Record<DefinitionKind, TObject> = {
  piece: pieceSchema,
  board: boardSchema,
  starting_board: startingBoardSchema,
  player: playerSchema,
  variable: variableSchema,
  expression: expressionSchema,
  gamemode: RK.gamemodeSchema,
  condition: RK.conditionDefSchema,
  trigger: RK.triggerSchema,
  action: RK.actionDefSchema,
  control: RK.controlSchema,
  clock: RK.clockSchema,
  ruleset: RK.rulesetSchema,
  effect: RK.effectSchema,
  ability: RK.abilitySchema,
  engine: pendingKind("engine", "Engine provider configuration", 4),
  bot_profile: pendingKind("bot_profile", "Bot profile", 4),
  notation: RK.notationSchema,
  theme: pendingKind("theme", "Theme", 3),
  asset: pendingKind("asset", "Asset", 3),
};

/** Kinds whose content the engine already interprets. */
export const IMPLEMENTED_KINDS: readonly DefinitionKind[] = [
  "piece", "board", "starting_board", "player", "variable", "expression",
  "gamemode", "condition", "trigger", "action", "control", "clock", "ruleset", "effect", "ability", "notation",
];

export { Coordinate };
