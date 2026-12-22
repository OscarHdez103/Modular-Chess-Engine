/**
 * JSON Schemas for every definition kind. Phase 1 kinds are fully specified; kinds interpreted in
 * later phases accept and preserve their content (metadata validated, body marked x-phase) so
 * authors can already organise them, and the loader reports that they are not yet executable.
 */
import { TAG_MATCH_SCHEMA } from "../../core/tags.js";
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

export /** Piece colours: SVG art uses currentColor (fill), var(--outline) and var(--detail). */
const PieceColors = (description: string) =>
  Type.Object(
    {
      fill: Type.Optional(Type.String({ description: "Body colour (currentColor in SVG assets)." })),
      outline: Type.Optional(Type.String({ description: "Border colour (var(--outline))." })),
      detail: Type.Optional(Type.String({ description: "Inner lines and details (var(--detail)); default: contrasting with the fill." })),
      style: Type.Optional(
        Type.Union(
          [
            Type.Literal("auto", { title: "Automatic (from the fill's brightness)", description: "Light fills (brightness above 50 %) use the white-piece drawing, darker fills the black-piece drawing." }),
            Type.Literal("light", { title: "White-piece drawing", description: "Always draw the built-in pieces like the white set (dark inner lines on the fill), whatever the colour." }),
            Type.Literal("dark", { title: "Black-piece drawing", description: "Always draw the built-in pieces like the black set (light inner lines on the fill), whatever the colour." }),
          ],
          { default: "auto", description: "Which built-in piece drawing is recoloured: the white set's or the black set's. Fill, outline and detail colour it in either case." },
        ),
      ),
    },
    { additionalProperties: false, description },
  );

const variableSchema = definitionSchema(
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
            gamemodeCategory: Type.Optional(Type.String({ description: "Default New-game category of this pack's gamemodes (each gamemode's own category wins)." })),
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
    materialValue: Type.Number({ description: "Material value used by evaluation and displays.", default: 0 }),
    engine: Type.Optional(
      Type.Object(
        {
          betza: Type.Optional(Type.String({ description: "Betza notation for Fairy-Stockfish (e.g. \"mRcpR\"). Used when the movement rules cannot be translated automatically." })),
          exact: Type.Optional(Type.Boolean({ default: false, description: "true: the Betza is exactly this piece's movement (full compatibility); false: an approximation (partial compatibility)." })),
        },
        { additionalProperties: false, description: "Hints for external engines." },
      ),
    ),
    royal: Type.Optional(Type.Boolean({ description: "Royal pieces are protected by royal-safety rules (spec §20).", default: false })),
    appearance: Type.Optional(
      Type.Object(
        {
          asset: Type.Optional(DefinitionRef("asset", { description: "One picture drawn for every player (shown as it is; an SVG drawn with currentColor takes each player's colour). For a recolourable shape like the built-in pieces, use a piece shape (glyph) instead.", "x-editor": { pinned: true } })),
          assetsByColor: Type.Optional(Type.Record(Type.String(), DefinitionRef("asset"), { description: "Sprite per player (key: player id such as \"white\", or player colour), overriding asset." })),
          glyph: Type.Optional(
            Type.Union([...["king", "queen", "rook", "bishop", "knight", "pawn"].map((g) => Type.Literal(g)), Type.String({ "x-ref": { kind: "glyph" } })], {
              "x-glyph": true,
              "x-editor": { pinned: true },
              description: "Draw the piece with a recolourable shape: a built-in one (king, queen, rook, bishop, knight, pawn) or a piece shape definition (pack:glyph/…), in each player's piece colours.",
            }),
          ),
          colors: Type.Optional(Type.Record(Type.String(), PieceColors("Colours for one player (key: player id, or \"default\")."), { description: "Fill, outline and detail colours per player, overriding the player's and the theme's." })),
          tint: Type.Optional(Type.String({ description: "CSS colour used to tint/recolour the sprite." })),
          overlays: Type.Optional(Type.Array(DefinitionRef("asset"))),
          indicators: Type.Optional(
            Type.Array(
              Type.Object(
                {
                  text: Type.Optional(Expr("any", { "x-context": "pieceAppearance", description: "Text or number shown, recomputed as the game goes, e.g. \"$piece.vars.checksLeft\" (bindings: $piece, $owner, $player = the owner, $state, $params).", examples: ["$piece.vars.checksLeft", "⚡"] })),
                  asset: Type.Optional(DefinitionRef("asset", { description: "An image or SVG asset shown instead of (or behind) the text." })),
                  when: Type.Optional(Type.Unsafe<unknown>({ "x-condition": true, "x-context": "pieceAppearance", description: "Shown only while true (bindings: $piece, $owner, $player, $state)." })),
                  position: Type.Optional(Type.Union(["center", "top", "bottom", "topLeft", "topRight", "bottomLeft", "bottomRight"].map((x) => Type.Literal(x)), { default: "topRight", description: "Where on the piece." })),
                  size: Type.Optional(Type.Number({ minimum: 0.1, maximum: 1, default: 0.38, description: "Size relative to the cell." })),
                  shape: Type.Optional(Type.Union([Type.Literal("circle"), Type.Literal("square"), Type.Literal("none")], { default: "circle", description: "Background shape behind the text." })),
                  background: Type.Optional(Type.String({ default: "#d63b3b", description: "Background colour (CSS)." })),
                  color: Type.Optional(Type.String({ default: "#ffffff", description: "Text colour (CSS)." })),
                  visibleTo: Type.Optional(Type.Union([Type.Literal("all"), Type.Literal("owner")], { default: "all", description: "Who sees it." })),
                  preview: Type.Optional(Type.String({ description: "Text shown in editor previews (no game running), e.g. \"3\"." })),
                },
                { additionalProperties: false },
              ),
              {
                description: "Things drawn on the piece that follow the game: numbers or text from variables (a 3-Check counter on the king), images shown while a condition holds. Recomputed after every action.",
                examples: [[{ text: "$piece.vars.checksLeft", position: "topRight", preview: "3" }]],
              },
            ),
          ),
          scale: Type.Optional(Type.Number({ minimum: 0.1, maximum: 3, default: 1, description: "Rendering size relative to the cell." })),
          sounds: Type.Optional(Type.Record(Type.String(), DefinitionRef("asset"), { description: 'Event → sound asset, e.g. { "move": … }.' })),
          animations: Type.Optional(
            Type.Object(
              {
                move: Type.Optional(
                  Type.Object(
                    {
                      style: Type.Optional(Type.Union([Type.Literal("slide"), Type.Literal("jump"), Type.Literal("fade"), Type.Literal("none")], { default: "slide", description: "slide: glides to the square; jump: arcs over the board (e.g. a knight); fade: disappears and reappears; none: instant." })),
                      durationMs: Type.Optional(Type.Integer({ minimum: 0, maximum: 3000, description: "Duration (default: the animation speed setting)." })),
                      speed: Type.Optional(Type.Number({ minimum: 0.1, maximum: 10, description: "Relative to the animation speed setting (2 = twice as fast). Ignored with durationMs." })),
                      easing: Type.Optional(Type.Union(["ease", "linear", "ease-in", "ease-out", "ease-in-out", "bounce"].map((x) => Type.Literal(x)), { default: "ease" })),
                    },
                    { additionalProperties: false },
                  ),
                ),
                appear: Type.Optional(Type.Object({ style: Type.Optional(Type.Union([Type.Literal("fade"), Type.Literal("grow"), Type.Literal("none")], { default: "none", description: "When the piece is placed, created or dropped." })), durationMs: Type.Optional(Type.Integer({ minimum: 0, maximum: 3000 })) }, { additionalProperties: false })),
                disappear: Type.Optional(Type.Object({ style: Type.Optional(Type.Union([Type.Literal("fade"), Type.Literal("shrink"), Type.Literal("none")], { default: "none", description: "When the piece is captured or removed." })), durationMs: Type.Optional(Type.Integer({ minimum: 0, maximum: 3000 })) }, { additionalProperties: false })),
              },
              { additionalProperties: false, description: "How this piece is animated on the board. The animation speed setting stays the master switch (0 turns every animation off)." },
            ),
          ),
        },
        { additionalProperties: false },
      ),
    ),
    variables: Type.Optional(
      Type.Array(VariableDeclaration, {
        description:
          "Variables declared with this piece. Without a scope (or scope \"piece\") every piece of this type gets its own copy, e.g. health or level, read as $piece.vars.<key>. Another scope (player, game, team…) declares that variable for the whole game, like a variable file. Starting boards may give placed pieces other initial values.",
      }),
    ),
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
            occupancy: Type.Optional(Type.Object({ types: Type.Optional(Type.Array(DefinitionRef("piece"))), tags: Type.Optional(Type.Unsafe<unknown>(TAG_MATCH_SCHEMA)), players: Type.Optional(Type.Array(Type.String())) }, { additionalProperties: false, description: "Only matching pieces may enter or pass this cell." })),
            vars: Type.Optional(Type.Record(Type.String(), Type.Unsafe<unknown>({}))),
            effects: Type.Optional(Type.Array(DefinitionRef("effect"), { description: "Effects on this cell from the start of the game." })),
          },
          { additionalProperties: false },
        ),
        { description: "Per-cell properties." },
      ),
    ),
    cellVariables: Type.Optional(Type.Array(VariableDeclaration, { description: "Variables every cell has (scope cell)." })),
    regions: Type.Optional(Type.Record(Type.String({ pattern: "^[A-Za-z_][A-Za-z0-9_]*$" }), Primitive("region"), { description: "Named regions. rank_N, file_X, all, corners, light, dark are automatic." })),
    cellAppearances: Type.Optional(Type.Array(DefinitionRef("cell_appearance"), { description: "How this board's special cells look (e.g. by terrain or cell tags)." })),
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
    pieceColors: Type.Optional(PieceColors("Default piece colours of this player (fill, outline, detail); themes may still restyle white/black.")),
    pieceColor: Type.Optional(Type.String({ description: "Piece-set colour key (defaults to color)." })),
    avatar: Type.Optional(DefinitionRef("asset", { description: "Avatar image shown on the player bar." })),
    team: Type.Optional(Type.String({ description: "Team ID; players without a team are independent." })),
    orientation: Type.Union(
      [
        Type.Union([Type.Literal("north"), Type.Literal("south"), Type.Literal("east"), Type.Literal("west")]),
        Type.Object({ forward: Vector, right: Vector }, { additionalProperties: false }),
      ],
      { description: 'Movement orientation: a compass preset ("north" = forward is +y) or explicit vectors.' },
    ),
    regions: Type.Optional(Type.Record(Type.String(), Type.String(), { description: 'Role → board region name, e.g. { "promotion": "rank_8", "pawnStart": "rank_2" }.' })),
    controller: Type.Optional(
      Type.Union(
        [
          Type.Literal("any", { title: "Human or bot (chosen at setup)", description: "Default: a person plays this seat; the game setup may give it to a bot instead." }),
          Type.Literal("human", { title: "Human only", description: "Always a person: the game setup offers no bots for this seat." }),
          Type.Literal("bot", { title: "Bot by default", description: "The game setup starts with a bot on this seat (which bot, or a person instead, can still be chosen there)." }),
          Type.Literal("automation", { title: "Nobody — the rules act", description: "No one plays this seat (e.g. a neutral side): it only acts through the rules (triggers, automatic phases). The setup shows it as automatic." }),
          Type.Literal("remote", { title: "Remote player (online)", description: "Reserved for online play (Phase 7); locally it is played like 'Human only'." }),
        ],
        {
          default: "any",
          description: "Who plays this seat by default. It sets what the game setup offers for the seat; the choice made at setup (human or a bot profile) overrides it for that game, and the setController action can change it during play.",
        },
      ),
    ),
    variables: Type.Optional(Type.Array(VariableDeclaration, { description: "Player variables (scope player)." })),
    abilities: Type.Optional(Type.Array(DefinitionRef("ability"), { description: "Abilities the player starts with." })),
    display: Type.Optional(
      Type.Object(
        {
          hidden: Type.Optional(Type.Boolean({ default: false, description: "Not shown as someone playing: no player bar, not listed in the new-game seats (it keeps its definition's controller; use controller \"automation\" for a seat only the rules move), not named in results. It still plays by the rules." })),
          showName: Type.Optional(Type.Boolean({ default: true, description: "Show this player's name (player bar, results, messages show its colour swatch / \"a player\" instead)." })),
          showCapturedPieces: Type.Optional(Type.Boolean({ default: true, description: "List the pieces this player captured (and its material lead) in its player bar." })),
          piecesCountAsCaptured: Type.Optional(Type.Boolean({ default: true, description: "This player's pieces appear among the pieces other players took, and count in material comparisons. Off: taking them shows nothing." })),
        },
        { additionalProperties: false, description: "How the player appears in the game interface (presentation only: rules, turns and engines are unchanged)." },
      ),
    ),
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
    pieces: Type.Optional(Type.Array(
      Type.Object(
        {
          type: DefinitionRef("piece"),
          owner: Type.String({ description: "Player ID." }),
          cell: CellRef,
          color: Type.Optional(Type.String({ description: "Override the display colour." })),
          vars: Type.Optional(Type.Record(Type.String(), Type.Unsafe<unknown>({}), { description: "Initial piece variable overrides." })),
          effects: Type.Optional(Type.Array(DefinitionRef("effect"), { description: "Effects on this piece from the start of the game." })),
        },
        { additionalProperties: false },
      ),
      { default: [], description: "Placed pieces. May be left out when `fen` describes the position." },
    )),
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
    fen: Type.Optional(Type.String({ description: "The position as FEN (pieces, side to move, castling, en passant, move counters), read with the gamemode's notation. Used when the piece list is empty; with both, the piece list is used and the editor keeps the FEN in sync (a mismatch is shown)." })),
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
    required: Type.Optional(Type.Boolean({ description: "The pack cannot be disabled (the core rules every other pack builds on). Only meaningful for built-in packs.", default: false })),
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
  engine: RK.engineSchema,
  bot_profile: RK.botProfileSchema,
  notation: RK.notationSchema,
  theme: RK.themeSchema,
  asset: RK.assetSchema,
  glyph: RK.glyphSchema,
  visual: RK.visualSchema,
  cell_appearance: RK.cellAppearanceSchema,
  tag_group: RK.tagGroupSchema,
  opening_book: RK.openingBookSchema,
  review_concept: RK.reviewConceptSchema,
  gamemode_extension: RK.gamemodeExtensionSchema,
};

/** Kinds whose content the engine already interprets. */
export const IMPLEMENTED_KINDS: readonly DefinitionKind[] = [
  "piece", "board", "starting_board", "player", "variable", "expression",
  "gamemode", "condition", "trigger", "action", "control", "clock", "ruleset", "effect", "ability", "notation", "theme", "asset", "glyph", "visual", "cell_appearance", "engine", "bot_profile", "tag_group", "opening_book", "review_concept", "gamemode_extension",
];

export { Coordinate };
