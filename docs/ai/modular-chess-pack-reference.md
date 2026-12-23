# Modular Chess — content pack authoring reference

> Generated from Modular Chess 0.1.0 (definition schema version 1, knowledge format 1, fingerprint `b0ce80343772a966`). It is produced from the application's own schemas, registries and loaded packs: do not edit it by hand — download it again from the app (Content packs → AI pack authoring) after updates. Use only what is listed here; the validator rejects anything else.

> **Required before delivering a pack:** run the validator — `node mc-validate.mjs <pack> --strict` — fix everything it reports and run it again until it prints VALID with no warnings (section 12).

## 1. Workflow

1. Decide which definitions you need (usually a gamemode that extends standard:gamemode/classic, plus new pieces, rulesets, triggers, effects…). Reuse built-in definitions by id or with extends wherever possible.
2. Write the manifest and the definition files. Use only kinds, fields, primitive types, condition types, operators, bindings and events listed in this reference: anything else is rejected.
3. Validate — this step is required, never skip it: run `node mc-validate.mjs <pack folder | pack.zip | pack.json> --strict`, read every reported line (each has the file and the JSON pointer), fix every error and warning, and run it again; repeat until it prints VALID with no warnings. If you cannot run programs, ask the user to run it and send you the output. Never deliver a pack you have not seen validate.
4. Import into Modular Chess: Content packs → Import pack (a .zip, an .mcpack archive or the JSON bundle), then play it or open it in the editor. The validator and the app give the same verdict.

- Instead of a folder you can give the validator a single JSON bundle: { "files": { "manifest.json": { … }, "pieces/dragon.json": { … }, … } } (file path → file content as JSON). The app imports the same bundle.

## 2. Packs, ids and inheritance

- A content pack is a folder with a manifest.json (fields below) and definition files (*.json). Each definition goes in its kind's folder (the Folder column of section 3, e.g. abilities/, pieces/, gamemodes/), optionally in subfolders inside it (pieces/fairy/dragon.json). Misspelt or wrong folders (e.g. "abilitys/") are reported as warnings: fix them.
- Every definition has "schemaVersion": 1, an "id" of the form "<pack id>:<kind>/<path>" (lower case letters, digits, _ / -), a "name", and optionally "description", "tags", "author", "extends", "comment". A pack may only define ids in its own namespace.
- Referencing another pack's definitions (e.g. "standard:piece/rook") requires that pack in the manifest's "dependencies" (e.g. { "standard": "^1.0.0" }).
- Inheritance: "extends": "<id of the same kind>" copies that definition; your properties override it. Objects merge recursively, lists replace, and { "$delete": true } removes an inherited property.
- If id is omitted it is generated from the file path: pieces/dragon.json in pack mypack becomes mypack:piece/dragon. Give explicit ids anyway.
- Built-in packs (standard, examples, challenges) are read-only: extend or reference them, never edit them.

### manifest.json

- `schemaVersion` *integer (1–…)* **required**
- `id` *string* **required** — Pack ID = namespace of every definition in the pack.
- `name` *string* **required**
- `description` *string*
- `author` *string*
- `version` *string* **required** — Semantic version of the pack, e.g. 1.2.0.
- `engineVersion` *string* **required** — Required engine version range, e.g. ">=0.1.0 <1.0.0". Default: `"*"`.
- `dependencies` *object* — Pack ID → version range. References into other packs require a declared dependency.
- `optionalDependencies` *object*
- `include` *list of string* — Folders (relative) to scan. Default: the whole pack.
- `preview` *string* — Relative path to a preview image.
- `license` *string*
- `required` *boolean* — The pack cannot be disabled (the core rules every other pack builds on). Only meaningful for built-in packs. Default: `false`.
- `changelog` *list of object*
- `changelog[]` *object*
  - `changelog[].version` *string* **required**
  - `changelog[].date` *string*
  - `changelog[].changes` *list of string* **required**

Example:

```json
{"schemaVersion":1,"id":"mypack","name":"My pack","version":"1.0.0","engineVersion":">=0.1.0 <1.0.0","dependencies":{"standard":"^1.0.0"}}
```

## 3. Definition kinds

| Kind | Folder | What it is |
|---|---|---|
| `piece` | `pieces/` | A piece type: identity, appearance, values, per-instance variables and movement rules. |
| `board` | `boards/` | The playable space: topology, shape, cell properties, links and regions. Independent of pieces. |
| `starting_board` | `starting_boards/` | Initial game state for a board: players, pieces, initial variables. |
| `gamemode` | `gamemodes/` | Combines boards, players, rulesets, control, clocks, triggers, effects, abilities and parameters into a playable game. |
| `condition` | `conditions/` | A reusable, parameterised condition (returns a boolean). |
| `trigger` | `triggers/` | Runs actions when an event happens (or at a checkpoint) and its conditions hold. |
| `action` | `actions/` | A reusable, parameterised action sequence (run with { "type": "call" }). |
| `control` | `control/` | How the game progresses: turn order, first player, actions per turn, phases and transitions. |
| `clock` | `clocks/` | A time control. |
| `variable` | `variables/` | A reusable variable declaration that can be included by gamemodes, pieces or players. |
| `expression` | `expressions/` | A named, parameterised expression callable with { "op": "call" }. |
| `ruleset` | `rulesets/` | A reusable collection of keyed rule entries (movement additions/modifiers, promotion, royal safety, filters, end conditions, draw claims, repetition keys, drops, triggers, variables). |
| `player` | `players/` | A seat in a game: colour, team, orientation, region roles, controller and starting variables. |
| `effect` | `effects/` | A temporary or permanent status modifier. |
| `ability` | `abilities/` | A special action available to players or pieces. |
| `engine` | `engines/` | An analysis/search provider (spec §26): the built-in generic engine or an external UCI engine such as Stockfish or Fairy-Stockfish, with the rules it is authoritative for. |
| `bot_profile` | `bot_profiles/` | How a bot uses an engine (spec §27): strength (approximate Elo), limits, move selection, dynamic strength and personality. |
| `notation` | `notation/` | Move notation and FEN mapping. |
| `theme` | `themes/` | Board and interface colours (spec §29); the play screen lists every valid theme. |
| `asset` | `assets/` | An image or sound used by pieces, effects and themes. Inline SVG/data or a file inside the pack. |
| `glyph` | `glyphs/` | A recolourable piece drawing, like the built-in king or pawn: one drawing for light colours and one for dark colours, with colour slots {B} (body, the player's fill), {L} (outline) and {D} (inner detail lines). Pieces use it through appearance.glyph and take each player's piece colours and light/dark choice. Create one from a white and a black picture (or one picture) in the editor. |
| `visual` | `visuals/` | A reusable visual (particles, highlight, projectile, image, floating text, pop-up, coin flip, ripple). Shown with the showVisual action (from triggers, actions, movement rules' onExecute, abilities) or by effects (`visual`). Visuals show what happened; they never change the game. |
| `cell_appearance` | `cell_appearances/` | How cells look while they match: terrain (swamps, ice), cell tags, effects on the cell, temporarily inaccessible cells (crumbled), or any condition. List it in a gamemode's, ruleset's or board's cellAppearances, or as an effect's cellAppearance. It follows the game state (replays, previews and online games show the same), fades in and out, and can weaken with an intensity (e.g. a crumbled cell restoring). It never changes the rules. |
| `tag_group` | `tag_groups/` | A reusable tag selector that names a derived tag: every piece type whose tags satisfy `match` also carries `tag` in games that include the group (through a ruleset's or gamemode's tagGroups). Example: castling_partner = any of [rook]. |
| `opening_book` | `opening_books/` | Weighted opening lines in the gamemode's notation (SAN). Bots follow a line while the game matches it, choosing among continuations by weight with the game's seeded randomness. |
| `review_concept` | `review_concepts/` | An explanation the game review gives for moves of a gamemode — for custom mechanics, abilities and pieces the built-in concepts do not know. A gamemode lists its concepts under review.concepts (a gamemode extension can add them too). |
| `gamemode_extension` | `gamemode_extensions/` | Extends existing gamemodes from another pack without changing them: adds compatible options (clocks, starting boards, bots, opening books, review concepts), or rules the player can switch on when starting a game. Games keep the extended rules they started with. |

Every definition also has the metadata fields: `schemaVersion`, `id`, `name`, `description`, `author`, `tags`, `extends`, `comment` (`id` and `name` required).

### 3.1 `piece` — Piece

A piece type: identity, appearance, values, per-instance variables and movement rules.

Folder: `pieces/`. Id: `<pack>:piece/<name>`.

- `symbol` *string* **required** — Notation symbol, e.g. "R". Empty notation (pawns) is handled by the notation definition.
- `materialValue` *number* **required** — Material value used by evaluation and displays. Default: `0`.
- `engine` *object* — Hints for external engines.
  - `engine.betza` *string* — Betza notation for Fairy-Stockfish (e.g. "mRcpR"). Used when the movement rules cannot be translated automatically.
  - `engine.exact` *boolean* — true: the Betza is exactly this piece's movement (full compatibility); false: an approximation (partial compatibility). Default: `false`.
- `royal` *boolean* — Royal pieces are protected by royal-safety rules (spec §20). Default: `false`.
- `appearance` *object*
  - `appearance.asset` *asset id* — One picture drawn for every player (shown as it is; an SVG drawn with currentColor takes each player's colour). For a recolourable shape like the built-in pieces, use a piece shape (glyph) instead.
  - `appearance.assetsByColor` *object* — Sprite per player (key: player id such as "white", or player colour), overriding asset.
  - `appearance.glyph` *"king" | "queen" | "rook" | "bishop" | "knight" | "pawn" | glyph id* — Draw the piece with a recolourable shape: a built-in one (king, queen, rook, bishop, knight, pawn) or a piece shape definition (pack:glyph/…), in each player's piece colours.
  - `appearance.colors` *object* — Fill, outline and detail colours per player, overriding the player's and the theme's.
  - `appearance.tint` *string* — CSS colour used to tint/recolour the sprite.
  - `appearance.overlays` *list of asset id*
  - `appearance.indicators` *list of object* — Things drawn on the piece that follow the game: numbers or text from variables (a 3-Check counter on the king), images shown while a condition holds. Recomputed after every action. E.g. `[{"text":"$piece.vars.checksLeft","position":"topRight","preview":"3"}]`.
  - `appearance.indicators[]` *object*
    - `appearance.indicators[].text` *expression of any* — Text or number shown, recomputed as the game goes, e.g. "$piece.vars.checksLeft" (bindings: $piece, $owner, $player = the owner, $state, $params). Bindings: context `pieceAppearance`. E.g. `"$piece.vars.checksLeft"`.
    - `appearance.indicators[].asset` *asset id* — An image or SVG asset shown instead of (or behind) the text.
    - `appearance.indicators[].when` *condition* — Shown only while true (bindings: $piece, $owner, $player, $state). Bindings: context `pieceAppearance`.
    - `appearance.indicators[].position` *"center" | "top" | "bottom" | "topLeft" | "topRight" | "bottomLeft" | "bottomRight"* — Where on the piece. Default: `"topRight"`.
    - `appearance.indicators[].size` *number (0.1–1)* — Size relative to the cell. Default: `0.38`.
    - `appearance.indicators[].shape` *"circle" | "square" | "none"* — Background shape behind the text. Default: `"circle"`.
    - `appearance.indicators[].background` *string* — Background colour (CSS). Default: `"#d63b3b"`.
    - `appearance.indicators[].color` *string* — Text colour (CSS). Default: `"#ffffff"`.
    - `appearance.indicators[].visibleTo` *"all" | "owner"* — Who sees it. Default: `"all"`.
    - `appearance.indicators[].preview` *string* — Text shown in editor previews (no game running), e.g. "3".
  - `appearance.scale` *number (0.1–3)* — Rendering size relative to the cell. Default: `1`.
  - `appearance.sounds` *object* — Event → sound asset, e.g. { "move": … }.
  - `appearance.animations` *object* — How this piece is animated on the board. The animation speed setting stays the master switch (0 turns every animation off).
    - `appearance.animations.move` *object*
      - `appearance.animations.move.style` *"slide" | "jump" | "fade" | "none"* — slide: glides to the square; jump: arcs over the board (e.g. a knight); fade: disappears and reappears; none: instant. Default: `"slide"`.
      - `appearance.animations.move.durationMs` *integer (0–3000)* — Duration (default: the animation speed setting).
      - `appearance.animations.move.speed` *number (0.1–10)* — Relative to the animation speed setting (2 = twice as fast). Ignored with durationMs.
      - `appearance.animations.move.easing` *"ease" | "linear" | "ease-in" | "ease-out" | "ease-in-out" | "bounce"* Default: `"ease"`.
    - `appearance.animations.appear` *object*
      - `appearance.animations.appear.style` *"fade" | "grow" | "none"* — When the piece is placed, created or dropped. Default: `"none"`.
      - `appearance.animations.appear.durationMs` *integer (0–3000)*
    - `appearance.animations.disappear` *object*
      - `appearance.animations.disappear.style` *"fade" | "shrink" | "none"* — When the piece is captured or removed. Default: `"none"`.
      - `appearance.animations.disappear.durationMs` *integer (0–3000)*
- `variables` *list of object* — Variables declared with this piece. Without a scope (or scope "piece") every piece of this type gets its own copy, e.g. health or level, read as $piece.vars.<key>. Another scope (player, game, team…) declares that variable for the whole game, like a variable file. Starting boards may give placed pieces other initial values.
- `variables[]` *object*
  - `variables[].key` *string* **required** — Variable name, unique within its scope.
  - `variables[].scope` *"game" | "player" | "team" | "piece" | "pieceType" | "cell" | "turn" | "event" | "trigger" | "engine" | "temporary"* — Scope (implied when declared inline on a piece/player/cell).
  - `variables[].type` *string* **required** — Value type: "integer", "number", "boolean", "string", "cell", "piece", "player", "list<…>", "any". Default: `"integer"`.
  - `variables[].default` *expression of any* — Initial value. May be an expression evaluated at initialisation. Bindings: context `initialization`.
  - `variables[].min` *number* — Minimum for numeric variables.
  - `variables[].max` *number* — Maximum for numeric variables.
  - `variables[].bounds` *"clamp" | "error"* — What happens when a write leaves [min, max]. Default: `"clamp"`.
  - `variables[].readOnly` *boolean* — Content actions may not modify it. Default: `false`.
  - `variables[].visibility` *"all" | "owner" | "team" | "none"* — Who may see the value (enforced in player views). Default: `"all"`.
  - `variables[].resetOn` *string* — Event type that resets it to its default, e.g. "turn.started".
  - `variables[].derived` *expression of any* — If set, the variable is computed from this pure expression and cannot be written. Bindings: context `derivedVariable`.
  - `variables[].label` *string* — Label shown in the UI.
  - `variables[].description` *string*
  - `variables[].display` *object*
    - `variables[].display.location` *string* — Where the UI shows it: "playerBar", "piece", "sidebar", "hidden". Default: `"hidden"`.
    - `variables[].display.format` *string* — Display format, e.g. "{value} Elo".
    - `variables[].display.icon` *string*
- `typeVariables` *list of object* — Variables shared by all pieces of this type (scope pieceType).
- `typeVariables[]` *object*
  - `typeVariables[].key` *string* **required** — Variable name, unique within its scope.
  - `typeVariables[].scope` *"game" | "player" | "team" | "piece" | "pieceType" | "cell" | "turn" | "event" | "trigger" | "engine" | "temporary"* — Scope (implied when declared inline on a piece/player/cell).
  - `typeVariables[].type` *string* **required** — Value type: "integer", "number", "boolean", "string", "cell", "piece", "player", "list<…>", "any". Default: `"integer"`.
  - `typeVariables[].default` *expression of any* — Initial value. May be an expression evaluated at initialisation. Bindings: context `initialization`.
  - `typeVariables[].min` *number* — Minimum for numeric variables.
  - `typeVariables[].max` *number* — Maximum for numeric variables.
  - `typeVariables[].bounds` *"clamp" | "error"* — What happens when a write leaves [min, max]. Default: `"clamp"`.
  - `typeVariables[].readOnly` *boolean* — Content actions may not modify it. Default: `false`.
  - `typeVariables[].visibility` *"all" | "owner" | "team" | "none"* — Who may see the value (enforced in player views). Default: `"all"`.
  - `typeVariables[].resetOn` *string* — Event type that resets it to its default, e.g. "turn.started".
  - `typeVariables[].derived` *expression of any* — If set, the variable is computed from this pure expression and cannot be written. Bindings: context `derivedVariable`.
  - `typeVariables[].label` *string* — Label shown in the UI.
  - `typeVariables[].description` *string*
  - `typeVariables[].display` *object*
    - `typeVariables[].display.location` *string* — Where the UI shows it: "playerBar", "piece", "sidebar", "hidden". Default: `"hidden"`.
    - `typeVariables[].display.format` *string* — Display format, e.g. "{value} Elo".
    - `typeVariables[].display.icon` *string*
- `movementRules` *list of movement primitive* **required** — Movement and capture rules. Default: `[]`.
- `movementRules[]` *movement primitive* Bindings: context `movement`. See movement primitives.
- `abilities` *list of ability id* — Abilities every piece of this type has.

Examples (full JSON in section 11): `standard:piece/knight`, `standard:piece/pawn`.

### 3.2 `board` — Board

The playable space: topology, shape, cell properties, links and regions. Independent of pieces.

Folder: `boards/`. Id: `<pack>:board/<name>`.

- `topology` *"grid"* **required** — Coordinate system. Only "grid" (square cells) is implemented; others are reserved.
- `dimensions` *object* **required** — Bounding box of the initial shape.
  - `dimensions.width` *integer (1–128)* **required**
  - `dimensions.height` *integer (1–128)* **required**
- `maxBounds` *object* — Area where cells may be added during the game (expanding boards). Defaults to the dimensions.
  - `maxBounds.minX` *integer* **required**
  - `maxBounds.minY` *integer* **required**
  - `maxBounds.maxX` *integer* **required**
  - `maxBounds.maxY` *integer* **required**
- `shape` *object*
  - `shape.excludedCells` *list of string | [integer, integer]* — Holes: coordinates inside the box that do not exist.
  - `shape.excludedCells[]` *string | [integer, integer]* — A cell, by ID or by [x, y] coordinate.
  - `shape.includedCells` *list of string | [integer, integer]* — If given, ONLY these cells exist.
  - `shape.includedCells[]` *string | [integer, integer]* — A cell, by ID or by [x, y] coordinate.
  - `shape.mask` *list of string* — Rows from the TOP rank down: "#" (or any char but "." and " ") = cell, "." or " " = no cell.
  - `shape.inactiveCells` *list of string | [integer, integer]* — Potential cells that start non-existent but may be added later (inside maxBounds).
  - `shape.inactiveCells[]` *string | [integer, integer]* — A cell, by ID or by [x, y] coordinate.
- `coordinateSystem` *object*
  - `coordinateSystem.type` *"algebraic" | "numeric"* **required** — Cell naming: "a1" style or "x,y". Default: `"algebraic"`.
  - `coordinateSystem.fileLabels` *list of string*
  - `coordinateSystem.rankLabels` *list of string*
- `wrap` *object* — Wrapping edges (cylinder/torus).
  - `wrap.x` *boolean* Default: `false`.
  - `wrap.y` *boolean* Default: `false`.
- `links` *list of object* — Custom adjacency: stepping from `from` by `vector` arrives at `to` (overrides geometry).
- `links[]` *object*
  - `links[].from` *string | [integer, integer]* **required** — A cell, by ID or by [x, y] coordinate.
  - `links[].to` *string | [integer, integer]* **required** — A cell, by ID or by [x, y] coordinate.
  - `links[].vector` *[integer, integer]* **required** — [dx, dy] displacement (or [right, forward] in a relative frame).
  - `links[].bidirectional` *boolean* — Also link `to` → `from` with the opposite vector. Default: `true`.
- `cellColors` *"checkered" | "none"* — Default cell colouring ("light"/"dark"). Default: `"checkered"`.
- `cells` *list of object* — Per-cell properties.
- `cells[]` *object*
  - `cells[].at` *string | [integer, integer]* **required** — A cell, by ID or by [x, y] coordinate.
  - `cells[].id` *string* — Custom cell ID.
  - `cells[].color` *string*
  - `cells[].tags` *list of string* — Free-form tags used for filtering and by conditions. Default: `[]`.
  - `cells[].terrain` *string*
  - `cells[].blocked` *boolean*
  - `cells[].owner` *string* — Owning player ID.
  - `cells[].visibility` *any* — Per-cell visibility (interpreted from phase 6)
  - `cells[].portal` *string | [integer, integer] | null* — Portal destination, readable as $cell.portal (a trigger on piece.moved teleports; see examples:trigger/portal).
  - `cells[].occupancy` *object* — Only matching pieces may enter or pass this cell.
    - `cells[].occupancy.types` *list of piece id*
    - `cells[].occupancy.tags` *list of string | object* — Tags to match. A list matches any of them; an object combines "all" (AND), "any" (OR) and "none" (NOT). A trailing * matches a prefix ("role:*").
      - `cells[].occupancy.tags.all` *list of string*
      - `cells[].occupancy.tags.any` *list of string*
      - `cells[].occupancy.tags.none` *list of string*
    - `cells[].occupancy.players` *list of string*
  - `cells[].vars` *object*
  - `cells[].effects` *list of effect id* — Effects on this cell from the start of the game.
- `cellVariables` *list of object* — Variables every cell has (scope cell).
- `cellVariables[]` *object*
  - `cellVariables[].key` *string* **required** — Variable name, unique within its scope.
  - `cellVariables[].scope` *"game" | "player" | "team" | "piece" | "pieceType" | "cell" | "turn" | "event" | "trigger" | "engine" | "temporary"* — Scope (implied when declared inline on a piece/player/cell).
  - `cellVariables[].type` *string* **required** — Value type: "integer", "number", "boolean", "string", "cell", "piece", "player", "list<…>", "any". Default: `"integer"`.
  - `cellVariables[].default` *expression of any* — Initial value. May be an expression evaluated at initialisation. Bindings: context `initialization`.
  - `cellVariables[].min` *number* — Minimum for numeric variables.
  - `cellVariables[].max` *number* — Maximum for numeric variables.
  - `cellVariables[].bounds` *"clamp" | "error"* — What happens when a write leaves [min, max]. Default: `"clamp"`.
  - `cellVariables[].readOnly` *boolean* — Content actions may not modify it. Default: `false`.
  - `cellVariables[].visibility` *"all" | "owner" | "team" | "none"* — Who may see the value (enforced in player views). Default: `"all"`.
  - `cellVariables[].resetOn` *string* — Event type that resets it to its default, e.g. "turn.started".
  - `cellVariables[].derived` *expression of any* — If set, the variable is computed from this pure expression and cannot be written. Bindings: context `derivedVariable`.
  - `cellVariables[].label` *string* — Label shown in the UI.
  - `cellVariables[].description` *string*
  - `cellVariables[].display` *object*
    - `cellVariables[].display.location` *string* — Where the UI shows it: "playerBar", "piece", "sidebar", "hidden". Default: `"hidden"`.
    - `cellVariables[].display.format` *string* — Display format, e.g. "{value} Elo".
    - `cellVariables[].display.icon` *string*
- `regions` *object* — Named regions. rank_N, file_X, all, corners, light, dark are automatic.
- `cellAppearances` *list of cell_appearance id* — How this board's special cells look (e.g. by terrain or cell tags).

Examples (full JSON in section 11): `challenges:board/swamps`, `examples:board/cylinder`.

### 3.3 `starting_board` — Starting board

Initial game state for a board: players, pieces, initial variables.

Folder: `starting_boards/`. Id: `<pack>:starting_board/<name>`.

- `board` *board id* **required**
- `players` *list of player id* **required** — Player configurations, in default turn order.
- `pieces` *list of object* — Placed pieces. May be left out when `fen` describes the position. Default: `[]`.
- `pieces[]` *object*
  - `pieces[].type` *piece id* **required**
  - `pieces[].owner` *string* **required** — Player ID.
  - `pieces[].cell` *string | [integer, integer]* **required** — A cell, by ID or by [x, y] coordinate.
  - `pieces[].color` *string* — Override the display colour.
  - `pieces[].vars` *object* — Initial piece variable overrides.
  - `pieces[].effects` *list of effect id* — Effects on this piece from the start of the game.
- `variables` *object* — Initial values for declared variables.
  - `variables.game` *object*
  - `variables.players` *object*
  - `variables.cells` *object*
- `gameVariables` *list of object* — Game-scope variables this position declares.
- `gameVariables[]` *object*
  - `gameVariables[].key` *string* **required** — Variable name, unique within its scope.
  - `gameVariables[].scope` *"game" | "player" | "team" | "piece" | "pieceType" | "cell" | "turn" | "event" | "trigger" | "engine" | "temporary"* — Scope (implied when declared inline on a piece/player/cell).
  - `gameVariables[].type` *string* **required** — Value type: "integer", "number", "boolean", "string", "cell", "piece", "player", "list<…>", "any". Default: `"integer"`.
  - `gameVariables[].default` *expression of any* — Initial value. May be an expression evaluated at initialisation. Bindings: context `initialization`.
  - `gameVariables[].min` *number* — Minimum for numeric variables.
  - `gameVariables[].max` *number* — Maximum for numeric variables.
  - `gameVariables[].bounds` *"clamp" | "error"* — What happens when a write leaves [min, max]. Default: `"clamp"`.
  - `gameVariables[].readOnly` *boolean* — Content actions may not modify it. Default: `false`.
  - `gameVariables[].visibility` *"all" | "owner" | "team" | "none"* — Who may see the value (enforced in player views). Default: `"all"`.
  - `gameVariables[].resetOn` *string* — Event type that resets it to its default, e.g. "turn.started".
  - `gameVariables[].derived` *expression of any* — If set, the variable is computed from this pure expression and cannot be written. Bindings: context `derivedVariable`.
  - `gameVariables[].label` *string* — Label shown in the UI.
  - `gameVariables[].description` *string*
  - `gameVariables[].display` *object*
    - `gameVariables[].display.location` *string* — Where the UI shows it: "playerBar", "piece", "sidebar", "hidden". Default: `"hidden"`.
    - `gameVariables[].display.format` *string* — Display format, e.g. "{value} Elo".
    - `gameVariables[].display.icon` *string*
- `variableDefinitions` *list of variable id* — Reusable variable definitions (any scope) used by this position.
- `reserves` *list of object* — Pieces starting in players' reserves (drops, setup phases).
- `reserves[]` *object*
  - `reserves[].type` *piece id* **required**
  - `reserves[].player` *string* **required**
  - `reserves[].count` *integer (1–…)* Default: `1`.
- `generator` *list of placement primitive* — Generated placements, applied in order after fixed pieces (random, mirrored, shuffled with constraints, weighted).
- `generator[]` *placement primitive* Bindings: context `initialization`. See placement primitives.
- `initialEffects` *list of object*
- `initialEffects[]` *object*
  - `initialEffects[].effect` *effect id* **required**
  - `initialEffects[].targetKind` *"piece" | "cell" | "player" | "team" | "game"* **required**
  - `initialEffects[].target` *any* — Piece index (0-based in pieces), cell, player or team id.
- `clocks` *object* — Initial remaining seconds per player (overrides the clock definition).
- `control` *object* — Initial control state.
  - `control.currentPlayer` *string*
  - `control.phase` *string*
  - `control.moveNumber` *integer (1–…)*
- `fen` *string* — The position as FEN (pieces, side to move, castling, en passant, move counters), read with the gamemode's notation. Used when the piece list is empty; with both, the piece list is used and the editor keeps the FEN in sync (a mismatch is shown).

Examples (full JSON in section 11): `challenges:starting_board/swamps`, `challenges:starting_board/cylinder`.

### 3.4 `gamemode` — Gamemode

Combines boards, players, rulesets, control, clocks, triggers, effects, abilities and parameters into a playable game.

Folder: `gamemodes/`. Id: `<pack>:gamemode/<name>`.

- `icon` *string* — Icon on the gamemode card (default: a generated icon and mini-board): an emoji (e.g. "🐉"), the id of an image asset (e.g. "mypack:asset/dragon") or the id of a piece (drawn with that piece's appearance, e.g. "standard:piece/knight"). Without it a generated icon is used.
- `preview` *string*
- `version` *string* Default: `"1.0.0"`.
- `players` *list of player id* **required** — Player configurations (must match the starting boards' players).
- `minPlayers` *integer (1–…)*
- `maxPlayers` *integer (1–…)*
- `startingBoards` *list of starting_board id* **required** — Compatible starting boards; the first is the default.
- `rulesets` *list of ruleset id* **required** — Rulesets in order; later rule entries with the same key replace earlier ones.
- `cellAppearances` *list of cell_appearance id* — How cells look in this gamemode (terrain, crumbled cells, effects on cells…), besides those of its rulesets and board. Default: `[]`.
- `control` *control id* **required**
- `clocks` *list of clock id* — Compatible clocks. Default: `[]`.
- `defaultClock` *clock id | null*
- `triggers` *list of trigger id* — Active triggers (in addition to ruleset triggers). Default: `[]`.
- `variables` *list of variable id* — Reusable variable definitions used by this gamemode. Default: `[]`.
- `gameVariables` *list of object* — Inline variable declarations (any scope).
- `gameVariables[]` *object*
  - `gameVariables[].key` *string* **required** — Variable name, unique within its scope.
  - `gameVariables[].scope` *"game" | "player" | "team" | "piece" | "pieceType" | "cell" | "turn" | "event" | "trigger" | "engine" | "temporary"* — Scope (implied when declared inline on a piece/player/cell).
  - `gameVariables[].type` *string* **required** — Value type: "integer", "number", "boolean", "string", "cell", "piece", "player", "list<…>", "any". Default: `"integer"`.
  - `gameVariables[].default` *expression of any* — Initial value. May be an expression evaluated at initialisation. Bindings: context `initialization`.
  - `gameVariables[].min` *number* — Minimum for numeric variables.
  - `gameVariables[].max` *number* — Maximum for numeric variables.
  - `gameVariables[].bounds` *"clamp" | "error"* — What happens when a write leaves [min, max]. Default: `"clamp"`.
  - `gameVariables[].readOnly` *boolean* — Content actions may not modify it. Default: `false`.
  - `gameVariables[].visibility` *"all" | "owner" | "team" | "none"* — Who may see the value (enforced in player views). Default: `"all"`.
  - `gameVariables[].resetOn` *string* — Event type that resets it to its default, e.g. "turn.started".
  - `gameVariables[].derived` *expression of any* — If set, the variable is computed from this pure expression and cannot be written. Bindings: context `derivedVariable`.
  - `gameVariables[].label` *string* — Label shown in the UI.
  - `gameVariables[].description` *string*
  - `gameVariables[].display` *object*
    - `gameVariables[].display.location` *string* — Where the UI shows it: "playerBar", "piece", "sidebar", "hidden". Default: `"hidden"`.
    - `gameVariables[].display.format` *string* — Display format, e.g. "{value} Elo".
    - `gameVariables[].display.icon` *string*
- `effects` *list of effect id* — Effects available in this gamemode. Default: `[]`.
- `abilities` *list of ability id* — Abilities available in this gamemode. Default: `[]`.
- `abilityGrants` *list of object* — Abilities every (or listed) player starts with; with `pieces`, every matching piece (e.g. by tag) has the ability instead.
- `abilityGrants[]` *object*
  - `abilityGrants[].ability` *ability id* **required**
  - `abilityGrants[].players` *list of string*
  - `abilityGrants[].pieces` *object* — Pieces matching all given filters.
    - `abilityGrants[].pieces.types` *list of piece id*
    - `abilityGrants[].pieces.tags` *list of string | object* — Tags to match. A list matches any of them; an object combines "all" (AND), "any" (OR) and "none" (NOT). A trailing * matches a prefix ("role:*").
      - `abilityGrants[].pieces.tags.all` *list of string*
      - `abilityGrants[].pieces.tags.any` *list of string*
      - `abilityGrants[].pieces.tags.none` *list of string*
    - `abilityGrants[].pieces.players` *list of string*
- `notation` *notation id | null*
- `parameters` *list of object* — Settings the play screen offers (read as $params.<key>).
- `parameters[]` *object*
  - `parameters[].key` *string* **required** — Available to content as $params.<key>.
  - `parameters[].label` *string* **required**
  - `parameters[].description` *string*
  - `parameters[].type` *"integer" | "number" | "boolean" | "string" | "choice" | "pieceType"* **required** — Control shown on the play screen.
  - `parameters[].default` *any* **required** — Default value.
  - `parameters[].min` *number*
  - `parameters[].max` *number*
  - `parameters[].step` *number*
  - `parameters[].options` *list of object* — The allowed values: the play screen shows a selection list (whatever the type).
  - `parameters[].options[]` *object*
    - `parameters[].options[].value` *any* **required**
    - `parameters[].options[].label` *string* **required**
    - `parameters[].options[].description` *string* — Shown under the control when this option is selected.
  - `parameters[].showWhen` *object* — Only offer this parameter when another parameter has certain values (e.g. a distance only for distance-based sight).
    - `parameters[].showWhen.param` *string* **required** — Key of another parameter.
    - `parameters[].showWhen.values` *list of any* **required** — This parameter is offered only while that one has one of these values.
- `customEvents` *list of object*
- `customEvents[]` *object*
  - `customEvents[].type` *string* **required**
  - `customEvents[].description` *string*
  - `customEvents[].payload` *object*
- `drawOffers` *boolean* Default: `true`.
- `noLegalActions` *object* — What happens when the player(s) to act have no legal action and no ruleset end condition decided the game. Default: draw.
  - `noLegalActions.result` *"draw" | "loss" | "pass" | "none"* Default: `"draw"`.
  - `noLegalActions.reason` *string*
- `premoves` *object*
  - `premoves.enabled` *boolean* **required** Default: `true`.
  - `premoves.multiple` *boolean* Default: `false`.
- `display` *object* — Which custom values the play screen shows.
  - `display.variables` *list of object*
  - `display.variables[]` *object*
    - `display.variables[].scope` *"game" | "player" | "piece" | "engine"* **required**
    - `display.variables[].key` *string* **required**
    - `display.variables[].label` *string* **required**
    - `display.variables[].format` *string* — e.g. "{value} Elo".
    - `display.variables[].icon` *string* — Icon next to the value: an emoji (e.g. "🐉"), the id of an image asset (e.g. "mypack:asset/dragon") or the id of a piece (drawn with that piece's appearance, e.g. "standard:piece/knight"). Without it a generated icon is used.
    - `display.variables[].location` *"playerBar" | "sidebar" | "piece" | "header"* Default: `"sidebar"`.
  - `display.showReserves` *boolean*
  - `display.showPhase` *boolean*
  - `display.turnActions` *object* — The actions of the current turn (allowed, used, left — $state.actionsAllowed / actionsLeft), shown beside the status; updated after every action. Any gamemode with several actions per turn gets it automatically.
    - `display.turnActions.show` *"auto" | "always" | "never"* Default: `"auto"`.
    - `display.turnActions.label` *string* Default: `"Moves this turn"`.
- `playModes` *list of string* — "local", "engine", "engineVsEngine", "online".
- `engineRequirements` *object*
  - `engineRequirements.variant` *string* — UCI variant name if an external engine supports it (e.g. "chess").
  - `engineRequirements.standardChessCompatible` *boolean*
- `botProfiles` *list of bot_profile id* — Suggested bots. Default: `[]`.
- `tagGroups` *list of tag_group id* — Tag groups (derived tags) active in this gamemode. Default: `[]`.
- `openingBooks` *list of opening_book id* — Opening books bots use in this gamemode (unless a bot profile names its own). Default: `[]`.
- `review` *object* — Game review explanations: which built-in concepts apply and which custom ones to add.
  - `review.disable` *list of string* — Built-in review concepts that do not apply here (ids such as "castling", "opposition", "isolated-pawn"; see the engines guide).
  - `review.concepts` *list of review_concept id* — Explanations for this gamemode's own mechanics. Default: `[]`.
- `engineEvaluation` *object* — How the built-in engine judges positions in this gamemode (defaults for every bot; a bot profile's own evaluation overrides each value). E.g. a higher contempt where repetitions come easily.
  - `engineEvaluation.material` *number* — Weight of material (piece materialValue × 100 centipawns).
  - `engineEvaluation.centrality` *number* — Centipawns per step towards the board centre.
  - `engineEvaluation.mobility` *number* — Centipawns ×100 per extra pseudo-legal action (costly).
  - `engineEvaluation.threats` *number*
  - `engineEvaluation.safety` *number*
  - `engineEvaluation.quiescence` *integer (0–12)* — Capture-search depth beyond the nominal depth.
  - `engineEvaluation.contempt` *number (-500–500)* — How much the engine dislikes draws, in centipawns (default 20): it avoids repetitions and other draws unless it is behind by more than this. 0 = indifferent; negative = it prefers draws.
  - `engineEvaluation.algorithm` *"alphabeta" | "mcts"* — alphabeta (default; paranoid search for more than two players) or mcts (Monte Carlo Tree Search; samples random rule outcomes).
  - `engineEvaluation.playoutPlies` *integer (0–200)* — MCTS playout length before the heuristic evaluation.
  - `engineEvaluation.tagWeights` *list of object* — Material multipliers for pieces whose tags match (e.g. value pieces tagged mypack:valuable twice as much).
  - `engineEvaluation.tagWeights[]` *object*
    - `engineEvaluation.tagWeights[].tags` *list of string | object* **required** — Tags to match. A list matches any of them; an object combines "all" (AND), "any" (OR) and "none" (NOT). A trailing * matches a prefix ("role:*").
      - `engineEvaluation.tagWeights[].tags.all` *list of string*
      - `engineEvaluation.tagWeights[].tags.any` *list of string*
      - `engineEvaluation.tagWeights[].tags.none` *list of string*
    - `engineEvaluation.tagWeights[].multiplier` *number* **required**
  - `engineEvaluation.objective` *expression of number* — Extra score (centipawns) for $player, the player to move. Bindings: context `endCondition`.
- `assistance` *object* — Engine assistance permitted during live games (external help: off unless allowed). Analysis mode (after the game) always permits both; the player's display settings still apply. Engine requests made by the rules themselves are unaffected.
  - `assistance.evaluation` *boolean* — Show the engine evaluation bar during live games. Default: `false`.
  - `assistance.moveQuality` *boolean* — Show move-quality marks (?!, ?, ??) during live games. Default: `false`.
  - `assistance.suggestions` *boolean* — Show the engine's best moves (arrows) during live games. Default: `false`.
- `engineCompatibility` *object*
  - `engineCompatibility.allowPartial` *boolean* — Engines may analyse/play an approximation of this gamemode when they cannot express every rule (moves are always validated; evaluations are marked approximate). Default: `true`.
  - `engineCompatibility.pieceApproximations` *object* — Piece type → Betza notation used by Fairy-Stockfish in partial mode (e.g. { "examples:piece/ghost_rook": "R" }).
- `analysisEngine` *engine id* — Engine for evaluations, move quality and rule engine requests (default: the strongest compatible bundled engine).
- `recommended` *object*
- `pieceValues` *list of object* — Piece values for this gamemode, used everywhere material counts: the built-in engine and bots, analysis and move explanations, material displays and the materialValue fields of expressions. Entries apply in order; effects (materialValue modifiers) apply on top. UCI engines (Stockfish) keep their own values. E.g. `[{"pieces":{"types":["standard:piece/queen"]},"value":12},{"pieces":{"tags":{"any":["pawn"]}},"value":0}]`.
- `pieceValues[]` *object*
  - `pieceValues[].pieces` *object* — Which pieces (types, tags, owners); all pieces when omitted.
    - `pieceValues[].pieces.types` *list of piece id*
    - `pieceValues[].pieces.tags` *list of string | object* — Tags to match. A list matches any of them; an object combines "all" (AND), "any" (OR) and "none" (NOT). A trailing * matches a prefix ("role:*").
      - `pieceValues[].pieces.tags.all` *list of string*
      - `pieceValues[].pieces.tags.any` *list of string*
      - `pieceValues[].pieces.tags.none` *list of string*
    - `pieceValues[].pieces.players` *list of string*
  - `pieceValues[].value` *number (0–…)* — Material value these pieces get in this gamemode (replaces the piece's materialValue; 0 = worth nothing, so no AI gains anything by taking it).
  - `pieceValues[].multiplier` *number (0–…)* — Multiplies the value (after value, if both are given).
- `category` *string* — Where the New game screen lists this gamemode (e.g. "Classic variants", "Fairy pieces", "Multiplayer"). Without it: the pack's gamemodeCategory, else the pack's name. E.g. `"Classic variants"`.
- `visibility` *any* — Hidden-information rules (interpreted from phase 6).

Examples (full JSON in section 11): `standard:gamemode/classic`, `examples:gamemode/king_capture`.

### 3.5 `condition` — Condition

A reusable, parameterised condition (returns a boolean).

Folder: `conditions/`. Id: `<pack>:condition/<name>`.

- `parameters` *list of object*
- `parameters[]` *object*
  - `parameters[].name` *string* **required**
  - `parameters[].type` *string* **required** Default: `"any"`.
  - `parameters[].required` *boolean*
  - `parameters[].default` *any*
  - `parameters[].description` *string*
- `condition` *condition* **required** — The condition. Parameters are available as $name (checked with the parameters in scope).

Examples (full JSON in section 11): `examples:condition/first_move`, `examples:condition/gave_check`.

### 3.6 `trigger` — Trigger

Runs actions when an event happens (or at a checkpoint) and its conditions hold.

Folder: `triggers/`. Id: `<pack>:trigger/<name>`.

- `event` *string* — Event type, e.g. "piece.captured", "turn.started", "move.after", or a custom event.
- `checkpoint` *"gameStart" | "gameEnd" | "turnStart" | "turnEnd" | "roundStart" | "roundEnd" | "afterAction" | "beforeAction"*
- `timing` *"before" | "after"*
- `conditions` *condition* — Conditions (a list means all). Bindings: context `condition`.
- `actions` *list of action primitive* **required** — Actions to run. Bindings: context `action`.
- `actions[]` *action primitive* See action primitives.
- `priority` *integer* — Higher runs first. Default: `0`.
- `players` *list of string* — Only for events whose acting player is listed (scope).
- `activationLimit` *integer (1–…)*
- `cooldownPlies` *integer (1–…)*
- `every` *integer (1–…)* — Fire on every N-th matching event.
- `enabled` *boolean* Default: `true`.
- `recursive` *boolean* Default: `false`.
- `once` *boolean* Default: `false`.
- `includeSimulated` *boolean* — Also react during legality simulations and searches. Default: `false`.

Examples (full JSON in section 11): `challenges:trigger/swamp`, `challenges:trigger/crumbling_cell`.

### 3.7 `action` — Action

A reusable, parameterised action sequence (run with { "type": "call" }).

Folder: `actions/`. Id: `<pack>:action/<name>`.

- `parameters` *list of object*
- `parameters[]` *object*
  - `parameters[].name` *string* **required**
  - `parameters[].default` *any*
  - `parameters[].description` *string*
- `actions` *list of action primitive* **required** — Actions. Bindings: context `action`.
- `actions[]` *action primitive* See action primitives.

Examples (full JSON in section 11): `examples:action/explode`, `examples:action/skip_next_turn`.

### 3.8 `control` — Control

How the game progresses: turn order, first player, actions per turn, phases and transitions.

Folder: `control/`. Id: `<pack>:control/<name>`.

- `initialPlayer` *expression of player|string* — First player (may be random). Bindings: context `initialization`.
- `turnOrder` *expression of list<player>|list<string>* — Turn order (default: starting-board order; may be shuffled). Bindings: context `initialization`.
- `orderMode` *"fixed" | "reverse" | "randomEachRound"*
- `actionsPerTurn` *expression of integer* — Actions per turn (evaluated at each turn start). Bindings: context `condition`.
- `skipEliminated` *boolean* Default: `true`.
- `sharedTeamTurns` *boolean* Default: `false`.
- `initialPhase` *string*
- `phases` *list of object*
- `phases[]` *object*
  - `phases[].id` *string* **required**
  - `phases[].permits` *list of "move" | "drop" | "ability" | "pass"*
  - `phases[].permits[]` *"move" | "drop" | "ability" | "pass"*
  - `phases[].actionsPerTurn` *expression of integer* Bindings: context `condition`.
  - `phases[].simultaneous` *boolean*
  - `phases[].conflict` *"firstWins" | "cancelConflicting" | "random"*
  - `phases[].entryActions` *list of action primitive* — Run when the phase starts. Bindings: context `action`.
  - `phases[].entryActions[]` *action primitive* See action primitives.
  - `phases[].exitActions` *list of action primitive* — Run when the phase ends. Bindings: context `action`.
  - `phases[].exitActions[]` *action primitive* See action primitives.
  - `phases[].automatic` *list of action primitive* — Automatic phase: run on entry, then transition. Bindings: context `action`.
  - `phases[].automatic[]` *action primitive* See action primitives.
  - `phases[].transitions` *list of object*
  - `phases[].transitions[]` *object*
    - `phases[].transitions[].to` *string* **required**
    - `phases[].transitions[].when` *condition* — Condition. Bindings: context `condition`.
    - `phases[].transitions[].at` *"afterAction" | "turnStart" | "turnEnd" | "roundEnd" | "auto"*

Examples (full JSON in section 11): `challenges:control/coin_toss`, `challenges:control/four_player`.

### 3.9 `clock` — Clock

A time control.

Folder: `clocks/`. Id: `<pack>:clock/<name>`.

- `type` *"none" | "countdown" | "fischer" | "delay" | "bronstein" | "hourglass"* **required**
- `initialSeconds` *number (0–…)*
- `initialSecondsByPlayer` *object* — Asymmetric starting times.
- `incrementSeconds` *number (0–…)*
- `delaySeconds` *number (0–…)*
- `incrementOn` *"turnCompleted" | "never"*
- `startOn` *"gameStart" | "firstAction"* — When clocks begin to run: at game start, or only once the first action has been committed. Default: `"gameStart"`.
- `firstActionChargeSeconds` *number (0–…)* — With startOn firstAction: time charged to the player who made the first action. Default: `0`.
- `moveLimitSeconds` *number (0–…)* — Per-move time limit.
- `stages` *list of object*
- `stages[]` *object*
  - `stages[].afterMoves` *integer (1–…)* **required**
  - `stages[].addSeconds` *number*
  - `stages[].incrementSeconds` *number*
- `shared` *"player" | "team"* Default: `"player"`.
- `pauseDuring` *object*
  - `pauseDuring.choices` *boolean*
  - `pauseDuring.animations` *boolean*
  - `pauseDuring.engine` *boolean*
  - `pauseDuring.disconnection` *boolean*
- `displayPrecision` *"auto" | "seconds" | "tenths" | "hundredths"*

Examples (full JSON in section 11): `standard:clock/unlimited`, `examples:clock/blitz_4_2`.

### 3.10 `variable` — Variable

A reusable variable declaration that can be included by gamemodes, pieces or players.

Folder: `variables/`. Id: `<pack>:variable/<name>`.

- `variable` *object* **required**
  - `variable.key` *string* **required** — Variable name, unique within its scope.
  - `variable.scope` *"game" | "player" | "team" | "piece" | "pieceType" | "cell" | "turn" | "event" | "trigger" | "engine" | "temporary"* — Scope (implied when declared inline on a piece/player/cell).
  - `variable.type` *string* **required** — Value type: "integer", "number", "boolean", "string", "cell", "piece", "player", "list<…>", "any". Default: `"integer"`.
  - `variable.default` *expression of any* — Initial value. May be an expression evaluated at initialisation. Bindings: context `initialization`.
  - `variable.min` *number* — Minimum for numeric variables.
  - `variable.max` *number* — Maximum for numeric variables.
  - `variable.bounds` *"clamp" | "error"* — What happens when a write leaves [min, max]. Default: `"clamp"`.
  - `variable.readOnly` *boolean* — Content actions may not modify it. Default: `false`.
  - `variable.visibility` *"all" | "owner" | "team" | "none"* — Who may see the value (enforced in player views). Default: `"all"`.
  - `variable.resetOn` *string* — Event type that resets it to its default, e.g. "turn.started".
  - `variable.derived` *expression of any* — If set, the variable is computed from this pure expression and cannot be written. Bindings: context `derivedVariable`.
  - `variable.label` *string* — Label shown in the UI.
  - `variable.description` *string*
  - `variable.display` *object*
    - `variable.display.location` *string* — Where the UI shows it: "playerBar", "piece", "sidebar", "hidden". Default: `"hidden"`.
    - `variable.display.format` *string* — Display format, e.g. "{value} Elo".
    - `variable.display.icon` *string*

Examples (full JSON in section 11): `examples:variable/captures`.

### 3.11 `expression` — Reusable expression

A named, parameterised expression callable with { "op": "call" }.

Folder: `expressions/`. Id: `<pack>:expression/<name>`.

- `parameters` *list of object* Default: `[]`.
- `parameters[]` *object*
  - `parameters[].name` *string* **required**
  - `parameters[].type` *string* **required** Default: `"any"`.
  - `parameters[].gamemodeCategory` *string* — Default New-game category of this pack's gamemodes (each gamemode's own category wins).
  - `parameters[].required` *boolean* Default: `true`.
  - `parameters[].default` *any*
  - `parameters[].description` *string*
- `returns` *string* **required** — Result type. Default: `"any"`.
- `purity` *"pure" | "effectful"* — Effectful expressions may use randomness but can only be called from effectful contexts. Default: `"pure"`.
- `body` *any* **required** — The expression. Parameters are available as $name and $params.name.

Examples (full JSON in section 11): `examples:expression/dice_roll`, `examples:expression/range_with_level`.

### 3.12 `ruleset` — Ruleset

A reusable collection of keyed rule entries (movement additions/modifiers, promotion, royal safety, filters, end conditions, draw claims, repetition keys, drops, triggers, variables).

Folder: `rulesets/`. Id: `<pack>:ruleset/<name>`.

- `includes` *list of ruleset id* — Rulesets merged before this one.
- `rules` *list of rule primitive* **required** — Rule entries. Same key = replace; type "disable" = remove.
- `rules[]` *rule primitive* See rule primitives.
- `tagGroups` *list of tag_group id* — Tag groups (derived tags) this ruleset relies on. Default: `[]`.
- `cellAppearances` *list of cell_appearance id* — How cells look in games using this ruleset (terrain, crumbled cells…). Default: `[]`.

Examples (full JSON in section 11): `standard:ruleset/victory`, `challenges:ruleset/crumbling_board`.

### 3.13 `player` — Player configuration

A seat in a game: colour, team, orientation, region roles, controller and starting variables.

Folder: `players/`. Id: `<pack>:player/<name>`.

- `playerId` *string* **required** — In-game player ID, e.g. "white".
- `color` *string* **required** — Colour name or CSS colour, e.g. "white", "#d33".
- `pieceColors` *object* — Default piece colours of this player (fill, outline, detail); themes may still restyle white/black.
  - `pieceColors.fill` *string* — Body colour (currentColor in SVG assets).
  - `pieceColors.outline` *string* — Border colour (var(--outline)).
  - `pieceColors.detail` *string* — Inner lines and details (var(--detail)); default: contrasting with the fill.
  - `pieceColors.style` *"auto" | "light" | "dark"* — Which built-in piece drawing is recoloured: the white set's or the black set's. Fill, outline and detail colour it in either case. Default: `"auto"`.
- `pieceColor` *string* — Piece-set colour key (defaults to color).
- `avatar` *asset id* — Avatar image shown on the player bar.
- `team` *string* — Team ID; players without a team are independent.
- `orientation` *"north" | "south" | "east" | "west" | object* **required** — Movement orientation: a compass preset ("north" = forward is +y) or explicit vectors.
  - `orientation.forward` *[integer, integer]* **required** — [dx, dy] displacement (or [right, forward] in a relative frame).
  - `orientation.right` *[integer, integer]* **required** — [dx, dy] displacement (or [right, forward] in a relative frame).
- `regions` *object* — Role → board region name, e.g. { "promotion": "rank_8", "pawnStart": "rank_2" }.
- `controller` *"any" | "human" | "bot" | "automation" | "remote"* — Who plays this seat by default. It sets what the game setup offers for the seat; the choice made at setup (human or a bot profile) overrides it for that game, and the setController action can change it during play. Default: `"any"`.
- `variables` *list of object* — Player variables (scope player).
- `variables[]` *object*
  - `variables[].key` *string* **required** — Variable name, unique within its scope.
  - `variables[].scope` *"game" | "player" | "team" | "piece" | "pieceType" | "cell" | "turn" | "event" | "trigger" | "engine" | "temporary"* — Scope (implied when declared inline on a piece/player/cell).
  - `variables[].type` *string* **required** — Value type: "integer", "number", "boolean", "string", "cell", "piece", "player", "list<…>", "any". Default: `"integer"`.
  - `variables[].default` *expression of any* — Initial value. May be an expression evaluated at initialisation. Bindings: context `initialization`.
  - `variables[].min` *number* — Minimum for numeric variables.
  - `variables[].max` *number* — Maximum for numeric variables.
  - `variables[].bounds` *"clamp" | "error"* — What happens when a write leaves [min, max]. Default: `"clamp"`.
  - `variables[].readOnly` *boolean* — Content actions may not modify it. Default: `false`.
  - `variables[].visibility` *"all" | "owner" | "team" | "none"* — Who may see the value (enforced in player views). Default: `"all"`.
  - `variables[].resetOn` *string* — Event type that resets it to its default, e.g. "turn.started".
  - `variables[].derived` *expression of any* — If set, the variable is computed from this pure expression and cannot be written. Bindings: context `derivedVariable`.
  - `variables[].label` *string* — Label shown in the UI.
  - `variables[].description` *string*
  - `variables[].display` *object*
    - `variables[].display.location` *string* — Where the UI shows it: "playerBar", "piece", "sidebar", "hidden". Default: `"hidden"`.
    - `variables[].display.format` *string* — Display format, e.g. "{value} Elo".
    - `variables[].display.icon` *string*
- `abilities` *list of ability id* — Abilities the player starts with.
- `display` *object* — How the player appears in the game interface (presentation only: rules, turns and engines are unchanged).
  - `display.hidden` *boolean* — Not shown as someone playing: no player bar, not listed in the new-game seats (it keeps its definition's controller; use controller "automation" for a seat only the rules move), not named in results. It still plays by the rules. Default: `false`.
  - `display.showName` *boolean* — Show this player's name (player bar, results, messages show its colour swatch / "a player" instead). Default: `true`.
  - `display.showCapturedPieces` *boolean* — List the pieces this player captured (and its material lead) in its player bar. Default: `true`.
  - `display.piecesCountAsCaptured` *boolean* — This player's pieces appear among the pieces other players took, and count in material comparisons. Off: taking them shows nothing. Default: `true`.

Examples (full JSON in section 11): `standard:player/white`, `standard:player/black`.

### 3.14 `effect` — Effect

A temporary or permanent status modifier.

Folder: `effects/`. Id: `<pack>:effect/<name>`.

- `target` *"piece" | "cell" | "player" | "team" | "game" | "any"* **required**
- `duration` *object*
  - `duration.unit` *"permanent" | "turns" | "ownerTurns" | "rounds" | "plies" | "activations" | "ms" | "counter"* **required**
  - `duration.amount` *expression of integer* Bindings: context `condition`.
- `stacking` *"refresh" | "stack" | "ignore" | "replace"*
- `visual` *visual id | object* — Shown on the target when the effect is applied (a visual definition or one written here).
  - `visual.style` *"burst" | "highlight" | "projectile" | "image" | "text" | "popup" | "flip" | "ripple"* — Kind of visual. Default: `"highlight"`.
  - `visual.title` *string* — Title (pop-ups and coin flips).
  - `visual.text` *string* — Text (pop-ups and floating text). The showVisual action can compute it (e.g. with format).
  - `visual.color` *string* — Main colour (any CSS colour).
  - `visual.colors` *list of string* — Several colours (particles pick among them).
  - `visual.asset` *asset id* — Picture: an image, an SVG or an animated GIF (images, projectiles, pop-ups, particles).
  - `visual.size` *number (0.05–8)* — Size in cells. Default: `1`.
  - `visual.durationMs` *integer (50–60000)* — How long it shows. Pop-ups and coin flips stay at least long enough to read their text (players can lengthen that in the settings); particles, projectiles and other effects use exactly this. Default: `900`.
  - `visual.untilDismissed` *boolean* — Pop-ups and coin flips stay until the player closes them (other visuals ignore it). Play is never blocked. Default: `false`.
  - `visual.delayMs` *integer (0–10000)* — Wait before it starts (e.g. after the move animation). Default: `0`.
  - `visual.count` *integer (1–120)* — Number of particles (burst). Default: `18`.
  - `visual.spread` *number (0.1–6)* — How far particles fly, in cells (burst, ripple). Default: `1.2`.
  - `visual.shape` *"circle" | "square" | "star" | "spark"* — Particle shape (burst). Default: `"circle"`.
  - `visual.animation` *"pulse" | "appear" | "fade" | "spin" | "bounce" | "none"* — How a highlight or an image moves.
  - `visual.arc` *number (0–4)* — Height of a projectile's arc, in cells (0 = straight). Default: `0.3`.
  - `visual.position` *"center" | "top" | "bottom"* — Where a pop-up or coin flip appears over the board. Default: `"center"`.
  - `visual.faces` *list of object* — Faces of a coin flip (two or more).
  - `visual.faces[]` *object*
    - `visual.faces[].value` *any* **required** — The result this face stands for (e.g. a player id); matched against `result`. E.g. `"white"`.
    - `visual.faces[].label` *string* — Text on the face.
    - `visual.faces[].color` *string* — Face colour.
    - `visual.faces[].textColor` *string* — Text colour.
    - `visual.faces[].asset` *asset id* — Picture on the face.
  - `visual.sound` *string* — Sound to play with it (a sound-set key such as capture, notify, check, or an asset).
- `cellAppearance` *cell_appearance id* — How a cell looks while this effect is on it.
- `maxStacks` *integer (1–…)*
- `priority` *integer*
- `conditions` *condition* — Active only while true. Bindings: context `condition`.
- `removeWhen` *condition* — Removed when true (checked after actions and at turn ends). Bindings: context `condition`.
- `expireOn` *list of string* — Event types that remove the effect from their target.
- `onApply` *list of action primitive* — Run when applied. Bindings: context `action`.
- `onApply[]` *action primitive* See action primitives.
- `onExpire` *list of action primitive* — Run when it ends. Bindings: context `action`.
- `onExpire[]` *action primitive* See action primitives.
- `modifiers` *list of modifier primitive* — What the effect changes while active (each type has its own options). Default: `[]`.
- `modifiers[]` *modifier primitive* See modifier primitives.
- `icon` *string* — Icon on buttons and badges: an emoji (e.g. "🐉"), the id of an image asset (e.g. "mypack:asset/dragon") or the id of a piece (drawn with that piece's appearance, e.g. "standard:piece/knight"). Without it a generated icon is used.
- `visibility` *"all" | "owner" | "none"*

Examples (full JSON in section 11): `challenges:effect/stuck`, `examples:effect/shielded`.

### 3.15 `ability` — Ability

A special action available to players or pieces.

Folder: `abilities/`. Id: `<pack>:ability/<name>`.

- `interaction` *object* — Using the ability on the board itself (for abilities of pieces), besides the ability bar.
  - `interaction.input` *"button" | "secondary" | "self" | "primary"* **required** — button: the ability bar (default); self: right-click / long-press the piece that has it (abilities without targets); secondary: select the piece, then right-click / long-press the target; primary: select the piece, then click the target. Default: `"button"`.
  - `interaction.label` *string* — Short name in hints and choices.
  - `interaction.hint` *string* — Hint shown while the piece is selected.
  - `interaction.icon` *string* — Emoji or symbol for hints and markers.
- `visual` *visual id | object* — Shown on the piece (or the first target) when the ability is used.
  - `visual.style` *"burst" | "highlight" | "projectile" | "image" | "text" | "popup" | "flip" | "ripple"* — Kind of visual. Default: `"highlight"`.
  - `visual.title` *string* — Title (pop-ups and coin flips).
  - `visual.text` *string* — Text (pop-ups and floating text). The showVisual action can compute it (e.g. with format).
  - `visual.color` *string* — Main colour (any CSS colour).
  - `visual.colors` *list of string* — Several colours (particles pick among them).
  - `visual.asset` *asset id* — Picture: an image, an SVG or an animated GIF (images, projectiles, pop-ups, particles).
  - `visual.size` *number (0.05–8)* — Size in cells. Default: `1`.
  - `visual.durationMs` *integer (50–60000)* — How long it shows. Pop-ups and coin flips stay at least long enough to read their text (players can lengthen that in the settings); particles, projectiles and other effects use exactly this. Default: `900`.
  - `visual.untilDismissed` *boolean* — Pop-ups and coin flips stay until the player closes them (other visuals ignore it). Play is never blocked. Default: `false`.
  - `visual.delayMs` *integer (0–10000)* — Wait before it starts (e.g. after the move animation). Default: `0`.
  - `visual.count` *integer (1–120)* — Number of particles (burst). Default: `18`.
  - `visual.spread` *number (0.1–6)* — How far particles fly, in cells (burst, ripple). Default: `1.2`.
  - `visual.shape` *"circle" | "square" | "star" | "spark"* — Particle shape (burst). Default: `"circle"`.
  - `visual.animation` *"pulse" | "appear" | "fade" | "spin" | "bounce" | "none"* — How a highlight or an image moves.
  - `visual.arc` *number (0–4)* — Height of a projectile's arc, in cells (0 = straight). Default: `0.3`.
  - `visual.position` *"center" | "top" | "bottom"* — Where a pop-up or coin flip appears over the board. Default: `"center"`.
  - `visual.faces` *list of object* — Faces of a coin flip (two or more).
  - `visual.faces[]` *object*
    - `visual.faces[].value` *any* **required** — The result this face stands for (e.g. a player id); matched against `result`. E.g. `"white"`.
    - `visual.faces[].label` *string* — Text on the face.
    - `visual.faces[].color` *string* — Face colour.
    - `visual.faces[].textColor` *string* — Text colour.
    - `visual.faces[].asset` *asset id* — Picture on the face.
  - `visual.sound` *string* — Sound to play with it (a sound-set key such as capture, notify, check, or an asset).
- `icon` *string* — Icon on buttons and badges: an emoji (e.g. "🐉"), the id of an image asset (e.g. "mypack:asset/dragon") or the id of a piece (drawn with that piece's appearance, e.g. "standard:piece/knight"). Without it a generated icon is used.
- `activation` *condition* — Available only when true (bindings $player, $source). Bindings: context `condition`.
- `targets` *list of object*
- `targets[]` *object*
  - `targets[].name` *string* **required**
  - `targets[].kind` *"piece" | "cell" | "player" | "direction" | "option"* **required**
  - `targets[].from` *expression of list<any>* **required** Bindings: context `condition`.
  - `targets[].filter` *condition* — Bindings: $candidate and earlier targets. Bindings: context `condition`.
- `cost` *list of object*
- `cost[]` *object*
  - `cost[].scope` *"player" | "piece"* **required**
  - `cost[].key` *string* **required**
  - `cost[].amount` *expression of number* **required** Bindings: context `condition`.
- `cooldownTurns` *integer (1–…)*
- `maxUses` *integer (1–…)*
- `phases` *list of string*
- `consumesTurn` *boolean* — false: usable alongside normal movement. Default: `true`.
- `actions` *list of action primitive* **required** — Actions run on activation (targets bound by name). Bindings: context `action`.
- `actions[]` *action primitive* See action primitives.

Examples (full JSON in section 11): `challenges:ability/open_horse`, `examples:ability/freeze`.

### 3.16 `engine` — Engine provider

An analysis/search provider (spec §26): the built-in generic engine or an external UCI engine such as Stockfish or Fairy-Stockfish, with the rules it is authoritative for.

Folder: `engines/`. Id: `<pack>:engine/<name>`.

- `provider` *"generic" | "uci"* **required** — generic: the application's own search over its legal actions; uci: an external engine speaking UCI.
- `icon` *string* — Icon shown with the engine: an emoji (e.g. "🐉"), the id of an image asset (e.g. "mypack:asset/dragon") or the id of a piece (drawn with that piece's appearance, e.g. "standard:piece/knight"). Without it a generated icon is used.
- `uci` *object*
  - `uci.binary` *string* **required** — Engine build to load: "stockfish-lite" or "fairy-stockfish".
  - `uci.chess960Option` *boolean* — Send UCI_Chess960 for gamemodes listed in chess960Gamemodes.
  - `uci.chess960Gamemodes` *list of string*
  - `uci.variants` *"fairy"* — fairy: translate compatible gamemodes into a Fairy-Stockfish variant configuration (variants.ini).
  - `uci.eloOptions` *object* — Engine-supported Elo limiting (e.g. UCI_LimitStrength/UCI_Elo 1320–3190).
    - `uci.eloOptions.limit` *string* **required**
    - `uci.eloOptions.elo` *string* **required**
    - `uci.eloOptions.min` *integer* **required**
    - `uci.eloOptions.max` *integer* **required**
  - `uci.options` *object* — Extra UCI options set once (e.g. Threads, Hash).
- `strength` *object* — How requested Elo maps onto the engine (spec §27 R27.40–R27.41).
  - `strength.offered` *object* — Elo values offered to players. Outside the engine's native range (eloOptions) strength is estimated by the policy below and labelled as such.
    - `strength.offered.min` *integer (0–…)* **required**
    - `strength.offered.max` *integer (…–4000)* **required**
  - `strength.below` *object*
    - `strength.below.strategy` *"weightedEval" | "best"*
    - `strength.below.temperature` *[number, number]* — weightedEval temperature (pawns) at the native minimum and at offered.min.
    - `strength.below.maxMistakeRate` *number (0–1)* — Random-move probability at offered.min (0 at the native minimum).
    - `strength.below.exponent` *number (0.1–…)* — Curve shape: weakening grows as (distance below the native minimum / offered range)^exponent. Default: `2`.
  - `strength.above` *object*
    - `strength.above.timeMs` *[integer, integer]* — Full-strength move time at the native maximum and at offered.max.
  - `strength.model` *list of object* — Engines without native Elo limiting: settings at anchor Elo values, interpolated in between. Players choose an approximate Elo between the first and last anchor; the last is full strength.
  - `strength.model[]` *object*
    - `strength.model[].elo` *integer (0–4000)* **required**
    - `strength.model[].depth` *integer (1–…)* — Search depth (plies).
    - `strength.model[].timeMs` *integer (10–…)* — Time per move.
    - `strength.model[].quiescence` *integer (0–…)* — Capture search at the horizon (0: hanging pieces are not seen).
    - `strength.model[].mistakeRate` *number (0–1)* — Chance of a deliberate mistake per move.
    - `strength.model[].mistakeTemperature` *number (0.05–…)* — How costly mistakes are (pawns): higher picks worse moves more often.
  - `strength.calibrated` *object* — Elo values backed by benchmark measurements (labelled calibrated; others are labelled estimated).
    - `strength.calibrated.min` *integer* **required**
    - `strength.calibrated.max` *integer* **required**
  - `strength.approximateDownTo` *integer (0–…)* — Legacy: same as offered.min.
  - `strength.maxMistakeRate` *number (0–1)* — Legacy: same as below.maxMistakeRate.
- `capabilities` *object* **required**
  - `capabilities.evaluate` *boolean* **required** Default: `true`.
  - `capabilities.multiPV` *integer (1–…)* **required** — Most ranked moves returned per search. Default: `1`.
  - `capabilities.limits` *list of "depth" | "timeMs" | "nodes"* **required**
  - `capabilities.limits[]` *"depth" | "timeMs" | "nodes"*
  - `capabilities.nonMovementActions` *boolean* **required** — Can choose drops, abilities, passes. Default: `false`.
- `compatibility` *object* **required**
  - `compatibility.anyGamemode` *boolean* — Works for every gamemode (generic engines).
  - `compatibility.gamemodes` *list of gamemode id* — Gamemodes whose rules the engine implements exactly.
  - `compatibility.boards` *list of board id* — Boards it understands.
  - `compatibility.pieceTypes` *list of piece id* — The only piece types it understands.
  - `compatibility.requiresFen` *boolean* — Positions must be expressible as FEN.
  - `compatibility.rulesets` *list of ruleset id* — The gamemode must use exactly these rulesets (the rules the engine implements).
  - `compatibility.translator` *"fairy"* — Compatibility is decided by translating the gamemode (fairy: Fairy-Stockfish variants.ini); untranslatable rules are reported.
- `defaultLimits` *object*
  - `defaultLimits.depth` *integer (1–64)* — Search depth in plies.
  - `defaultLimits.timeMs` *integer (10–600000)* — Time per move in milliseconds.
  - `defaultLimits.nodes` *integer (1–…)* — Node budget.
- `heuristics` *object*
  - `heuristics.material` *number* — Weight of material (piece materialValue × 100 centipawns).
  - `heuristics.centrality` *number* — Centipawns per step towards the board centre.
  - `heuristics.mobility` *number* — Centipawns ×100 per extra pseudo-legal action (costly).
  - `heuristics.threats` *number*
  - `heuristics.safety` *number*
  - `heuristics.quiescence` *integer (0–12)* — Capture-search depth beyond the nominal depth.
  - `heuristics.contempt` *number (-500–500)* — How much the engine dislikes draws, in centipawns (default 20): it avoids repetitions and other draws unless it is behind by more than this. 0 = indifferent; negative = it prefers draws.
  - `heuristics.algorithm` *"alphabeta" | "mcts"* — alphabeta (default; paranoid search for more than two players) or mcts (Monte Carlo Tree Search; samples random rule outcomes).
  - `heuristics.playoutPlies` *integer (0–200)* — MCTS playout length before the heuristic evaluation.
  - `heuristics.tagWeights` *list of object* — Material multipliers for pieces whose tags match (e.g. value pieces tagged mypack:valuable twice as much).
  - `heuristics.tagWeights[]` *object*
    - `heuristics.tagWeights[].tags` *list of string | object* **required** — Tags to match. A list matches any of them; an object combines "all" (AND), "any" (OR) and "none" (NOT). A trailing * matches a prefix ("role:*").
      - `heuristics.tagWeights[].tags.all` *list of string*
      - `heuristics.tagWeights[].tags.any` *list of string*
      - `heuristics.tagWeights[].tags.none` *list of string*
    - `heuristics.tagWeights[].multiplier` *number* **required**
  - `heuristics.objective` *expression of number* — Extra score (centipawns) for $player, the player to move. Bindings: context `endCondition`.

Examples (full JSON in section 11): `standard:engine/fairy_stockfish`, `standard:engine/stockfish`.

### 3.17 `bot_profile` — Bot profile

How a bot uses an engine (spec §27): strength (approximate Elo), limits, move selection, dynamic strength and personality.

Folder: `bot_profiles/`. Id: `<pack>:bot_profile/<name>`.

- `engine` *engine id* **required**
- `icon` *string* — Icon shown in the player list and player bar: an emoji (e.g. "🐉"), the id of an image asset (e.g. "mypack:asset/dragon") or the id of a piece (drawn with that piece's appearance, e.g. "standard:piece/knight"). Without it a generated icon is used.
- `avatar` *asset id*
- `category` *"engine" | "challenge" | "casual"* — Grouping in the setup screen.
- `adjustable` *boolean* — The play setup may change the strength. Default: `true`.
- `targetElo` *integer* — Initial target Elo. An approximate, requested strength, never a measured rating.
- `maxStrength` *boolean* — Start at full strength.
- `limits` *object*
  - `limits.depth` *integer (1–64)* — Search depth in plies.
  - `limits.timeMs` *integer (10–600000)* — Time per move in milliseconds.
  - `limits.nodes` *integer (1–…)* — Node budget.
- `selection` *object*
  - `selection.strategy` *"best" | "nthBest" | "random" | "randomTopN" | "randomWorstN" | "weightedRank" | "weightedEval" | "weighted" | "targetEval" | "matchQuality" | "captureHighest" | "preference" | "condition"* **required** — best · nthBest (n) · random · randomTopN (n) · randomWorstN (n) · weightedRank (temperature) · weightedEval (temperature, pawns) · targetEval (target cp; 0 = equalizer) · matchQuality (imitate the opponent's last move quality) · captureHighest · preference (expression) · condition (filter). Default: `"best"`.
  - `selection.n` *integer (1–…)* — nthBest: which rank (2 = second best); randomTopN/randomWorstN: how many.
  - `selection.temperature` *number (0.01–…)*
  - `selection.target` *number* — targetEval: centipawns from the bot's view (0 = equal).
  - `selection.preference` *expression of number* — preference: score per candidate ($action, $piece, $destination, $player); added × preferenceWeight. Bindings: context `condition`.
  - `selection.preferenceWeight` *number* — Centipawns per preference unit (default 100).
  - `selection.condition` *condition* — condition: only actions satisfying it ($action, $piece, $destination, $player); otherwise the best action. Bindings: context `condition`.
  - `selection.mistake` *"random" | "worst" | "secondBest"* — What a deliberate mistake (randomness) plays.
- `randomness` *number (0–1)* — Chance of a deliberate mistake on any move.
- `evaluation` *object*
  - `evaluation.material` *number* — Weight of material (piece materialValue × 100 centipawns).
  - `evaluation.centrality` *number* — Centipawns per step towards the board centre.
  - `evaluation.mobility` *number* — Centipawns ×100 per extra pseudo-legal action (costly).
  - `evaluation.threats` *number*
  - `evaluation.safety` *number*
  - `evaluation.quiescence` *integer (0–12)* — Capture-search depth beyond the nominal depth.
  - `evaluation.contempt` *number (-500–500)* — How much the engine dislikes draws, in centipawns (default 20): it avoids repetitions and other draws unless it is behind by more than this. 0 = indifferent; negative = it prefers draws.
  - `evaluation.algorithm` *"alphabeta" | "mcts"* — alphabeta (default; paranoid search for more than two players) or mcts (Monte Carlo Tree Search; samples random rule outcomes).
  - `evaluation.playoutPlies` *integer (0–200)* — MCTS playout length before the heuristic evaluation.
  - `evaluation.tagWeights` *list of object* — Material multipliers for pieces whose tags match (e.g. value pieces tagged mypack:valuable twice as much).
  - `evaluation.tagWeights[]` *object*
    - `evaluation.tagWeights[].tags` *list of string | object* **required** — Tags to match. A list matches any of them; an object combines "all" (AND), "any" (OR) and "none" (NOT). A trailing * matches a prefix ("role:*").
      - `evaluation.tagWeights[].tags.all` *list of string*
      - `evaluation.tagWeights[].tags.any` *list of string*
      - `evaluation.tagWeights[].tags.none` *list of string*
    - `evaluation.tagWeights[].multiplier` *number* **required**
  - `evaluation.objective` *expression of number* — Extra score (centipawns) for $player, the player to move. Bindings: context `endCondition`.
- `dynamic` *object* — Dynamic strength (R27.17/R27.38). Rules can also change the player's engine variables with setEngineSettings.
  - `dynamic.targetElo` *expression of any* — Elo (or "max") recomputed before every move. Bindings: $player (the bot), $opponent, $evaluation (cp, bot's view), $state. Bindings: context `bot`.
  - `dynamic.randomness` *expression of number* Bindings: context `bot`.
  - `dynamic.depth` *expression of number* Bindings: context `bot`.
  - `dynamic.timeMs` *expression of number* Bindings: context `bot`.
  - `dynamic.nodes` *expression of number* Bindings: context `bot`.
- `candidateGroups` *list of object* — Piece-specific search settings: actions of matching pieces are searched with these limits.
- `candidateGroups[]` *object*
  - `candidateGroups[].pieces` *object* **required** — Pieces matching all given filters.
    - `candidateGroups[].pieces.types` *list of piece id*
    - `candidateGroups[].pieces.tags` *list of string | object* — Tags to match. A list matches any of them; an object combines "all" (AND), "any" (OR) and "none" (NOT). A trailing * matches a prefix ("role:*").
      - `candidateGroups[].pieces.tags.all` *list of string*
      - `candidateGroups[].pieces.tags.any` *list of string*
      - `candidateGroups[].pieces.tags.none` *list of string*
    - `candidateGroups[].pieces.players` *list of string*
  - `candidateGroups[].limits` *object*
    - `candidateGroups[].limits.depth` *integer (1–64)* — Search depth in plies.
    - `candidateGroups[].limits.timeMs` *integer (10–600000)* — Time per move in milliseconds.
    - `candidateGroups[].limits.nodes` *integer (1–…)* — Node budget.
- `openings` *false | object* — Opening variety (default on). false: always play the engine's own first choice.
  - `openings.books` *list of opening_book id* — Books to use (default: every book listing the gamemode).
  - `openings.useBooks` *boolean* Default: `true`.
  - `openings.plies` *integer (0–40)* — Variety window: during the first plies, without a book move, choose randomly among moves within `tolerance` of the best. Default: `8`.
  - `openings.tolerance` *integer (0–300)* — Centipawns. Default: `25`.
- `personality` *object*
  - `personality.thinkDelayMs` *integer (0–…)* — Minimum time before the bot moves.
- `compatibleGamemodes` *list of gamemode id*
- `information` *"full" | "player"* — Whether the bot sees the full game state or only its player's view (hidden information, phase 6). Default: `"full"`.

Examples (full JSON in section 11): `examples:bot_profile/repeatable`, `examples:bot_profile/second_best`.

### 3.18 `notation` — Notation

Move notation and FEN mapping.

Folder: `notation/`. Id: `<pack>:notation/<name>`.

- `pieceSymbols` *object*
- `omitSymbolTags` *list of string*
- `captureMark` *string*
- `promotionPrefix` *string*
- `checkMark` *string*
- `mateMark` *string*
- `dropMark` *string*
- `fen` *object*
  - `fen.pieces` *object* **required** — Letter → piece type; uppercase = first player, lowercase = second player.
  - `fen.players` *[string, string]* **required**
  - `fen.sideToMove` *object* **required** — FEN side letter → player, e.g. { "w": "white" }.
  - `fen.castlingPartnerTag` *string*
  - `fen.royalTag` *string*
  - `fen.enPassantVariable` *string*
  - `fen.halfmoveVariable` *string*

Examples (full JSON in section 11): `standard:notation/san`.

### 3.19 `theme` — Theme

Board and interface colours (spec §29); the play screen lists every valid theme.

Folder: `themes/`. Id: `<pack>:theme/<name>`.

- `board` *object* **required**
  - `board.light` *string* **required** — Light square colour.
  - `board.dark` *string* **required** — Dark square colour.
  - `board.coordinates` *string* — Coordinate label colour (defaults to the opposite square colour).
  - `board.lastMove` *string* — Highlight for the last move's cells.
  - `board.selected` *string* — Selected piece cell.
  - `board.check` *string* — Royal piece in check.
  - `board.legalDot` *string* — Legal destination marker.
  - `board.capture` *string* — Capture ring.
  - `board.premove` *string* — Premove highlight.
  - `board.arrow` *string* — Default arrow colour.
  - `board.markers` *list of string* — Right-click highlight colours (plain, shift, ctrl, alt).
  - `board.hole` *string* — Colour of nonexistent cells (default: transparent).
  - `board.texture` *asset id* — Image drawn over the board squares.
  - `board.textureOpacity` *number (0–1)* Default: `0.35`.
  - `board.terrain` *object* — Cell terrain name → image drawn on such cells.
  - `board.blocked` *string* — Colour of blocked cells.
- `ui` *object*
  - `ui.backgroundImage` *asset id* — Window background image.
  - `ui.font` *string* — CSS font-family for the interface.
  - `ui.background` *string* — Window background.
  - `ui.panel` *string* — Panels.
  - `ui.panelAlt` *string* — Secondary panels.
  - `ui.text` *string* — Main text.
  - `ui.muted` *string* — Secondary text.
  - `ui.accent` *string* — Primary buttons.
  - `ui.danger` *string* — Destructive actions.
- `sounds` *object* — Sound cue (move, capture, check, castle, promote, start, end, lowTime, illegal, ability, notify, premove) → sound asset id.
- `music` *asset id* — Sound looped as background music (music volume setting).
- `pieceStyle` *object*
  - `pieceStyle.light` *string* — Fill of first-player pieces.
  - `pieceStyle.dark` *string* — Fill of second-player pieces.
  - `pieceStyle.outline` *string* — Outline colour.

Examples (full JSON in section 11): `standard:theme/brown`, `standard:theme/green`.

### 3.20 `asset` — Asset

An image or sound used by pieces, effects and themes. Inline SVG/data or a file inside the pack.

Folder: `assets/`. Id: `<pack>:asset/<name>`.

- `type` *"svg" | "image" | "sound"* **required**
- `data` *string* — Inline SVG markup (type svg) or a data: URL.
- `file` *string* — Pack-relative file path (desktop app).
- `viewBox` *string* — viewBox for inline SVG fragments, default "0 0 100 100".
- `recolor` *boolean* — Replace currentColor with the owner's colour. Default: `true`.

Examples (full JSON in section 11): `examples:asset/snowflake`, `examples:asset/horse_white`.

### 3.21 `glyph` — Piece shape

A recolourable piece drawing, like the built-in king or pawn: one drawing for light colours and one for dark colours, with colour slots {B} (body, the player's fill), {L} (outline) and {D} (inner detail lines). Pieces use it through appearance.glyph and take each player's piece colours and light/dark choice. Create one from a white and a black picture (or one picture) in the editor.

Folder: `glyphs/`. Id: `<pack>:glyph/<name>`.

- `viewBox` *string* — Coordinate box of the drawings (the built-in shapes use "0 0 45 45"). Default: `"0 0 45 45"`.
- `light` *string* **required** — SVG markup used for light piece colours (e.g. White), with {B}, {L} and {D} where the colours go.
- `dark` *string* — SVG markup for dark piece colours (e.g. Black); absent: the light drawing with its outline lines drawn in the detail colour.
- `palette` *object* — The drawing's own colours for the default white and black (a piece set's look). Colours set by a player, a piece or an effect always win.
  - `palette.white` *object* — Colours replacing the default white (a near-white piece colour from the theme).
    - `palette.white.fill` *string* — Body.
    - `palette.white.outline` *string* — Outline.
    - `palette.white.detail` *string* — Inner lines.
  - `palette.black` *object* — Colours replacing the default black (a near-black piece colour from the theme).
    - `palette.black.fill` *string* — Body.
    - `palette.black.outline` *string* — Outline.
    - `palette.black.detail` *string* — Inner lines.
  - `palette.outline` *string* — Outline for other colours (players' own colours).
- `source` *object* — The pictures the drawings were traced from, to trace them again.
  - `source.light` *asset id* — Picture the light drawing was made from.
  - `source.dark` *asset id* — Picture the dark drawing was made from.
  - `source.detail` *number (0–1)* — Detail level used when tracing (0 = smoothest, 1 = most detail).
  - `source.threshold` *number (0–1)* — Brightness splitting body from lines (0–1; absent = automatic).

Examples (full JSON in section 11): `standard:glyph/pawn`, `standard:glyph/rook`.

### 3.22 `visual` — Visual

A reusable visual (particles, highlight, projectile, image, floating text, pop-up, coin flip, ripple). Shown with the showVisual action (from triggers, actions, movement rules' onExecute, abilities) or by effects (`visual`). Visuals show what happened; they never change the game.

Folder: `visuals/`. Id: `<pack>:visual/<name>`.

- `style` *"burst" | "highlight" | "projectile" | "image" | "text" | "popup" | "flip" | "ripple"* — Kind of visual. Default: `"highlight"`.
- `title` *string* — Title (pop-ups and coin flips).
- `text` *string* — Text (pop-ups and floating text). The showVisual action can compute it (e.g. with format).
- `color` *string* — Main colour (any CSS colour).
- `colors` *list of string* — Several colours (particles pick among them).
- `asset` *asset id* — Picture: an image, an SVG or an animated GIF (images, projectiles, pop-ups, particles).
- `size` *number (0.05–8)* — Size in cells. Default: `1`.
- `durationMs` *integer (50–60000)* — How long it shows. Pop-ups and coin flips stay at least long enough to read their text (players can lengthen that in the settings); particles, projectiles and other effects use exactly this. Default: `900`.
- `untilDismissed` *boolean* — Pop-ups and coin flips stay until the player closes them (other visuals ignore it). Play is never blocked. Default: `false`.
- `delayMs` *integer (0–10000)* — Wait before it starts (e.g. after the move animation). Default: `0`.
- `count` *integer (1–120)* — Number of particles (burst). Default: `18`.
- `spread` *number (0.1–6)* — How far particles fly, in cells (burst, ripple). Default: `1.2`.
- `shape` *"circle" | "square" | "star" | "spark"* — Particle shape (burst). Default: `"circle"`.
- `animation` *"pulse" | "appear" | "fade" | "spin" | "bounce" | "none"* — How a highlight or an image moves.
- `arc` *number (0–4)* — Height of a projectile's arc, in cells (0 = straight). Default: `0.3`.
- `position` *"center" | "top" | "bottom"* — Where a pop-up or coin flip appears over the board. Default: `"center"`.
- `faces` *list of object* — Faces of a coin flip (two or more).
- `faces[]` *object*
  - `faces[].value` *any* **required** — The result this face stands for (e.g. a player id); matched against `result`. E.g. `"white"`.
  - `faces[].label` *string* — Text on the face.
  - `faces[].color` *string* — Face colour.
  - `faces[].textColor` *string* — Text colour.
  - `faces[].asset` *asset id* — Picture on the face.
- `sound` *string* — Sound to play with it (a sound-set key such as capture, notify, check, or an asset).

Examples (full JSON in section 11): `examples:visual/explosion`, `challenges:visual/shot`.

### 3.23 `cell_appearance` — Cell appearance

How cells look while they match: terrain (swamps, ice), cell tags, effects on the cell, temporarily inaccessible cells (crumbled), or any condition. List it in a gamemode's, ruleset's or board's cellAppearances, or as an effect's cellAppearance. It follows the game state (replays, previews and online games show the same), fades in and out, and can weaken with an intensity (e.g. a crumbled cell restoring). It never changes the rules.

Folder: `cell_appearances/`. Id: `<pack>:cell_appearance/<name>`.

- `match` *object* — Which cells it applies to (all given filters must hold). Without match and when, it applies to no cell unless an effect on the cell names it.
  - `match.terrain` *string | list of string* — Cells with this terrain (or one of these).
  - `match.tags` *list of string | object* — Cells whose tags match.
    - `match.tags.all` *list of string*
    - `match.tags.any` *list of string*
    - `match.tags.none` *list of string*
  - `match.effects` *list of effect id* — Cells with one of these effects active.
  - `match.inaccessible` *boolean* — Cells that are temporarily inaccessible (setCellInaccessible), or (false) the others.
  - `match.blocked` *boolean* — Blocked cells (or, false, unblocked ones).
  - `match.cells` *list of string* — These cells (by id).
- `when` *condition* — Applies only while true (bindings: $cell, $state, $params, $viewer = the player looking or null). Bindings: context `cellAppearance`.
- `intensity` *expression of number* — 0–1, recomputed after every action: lower is fainter (and, for rubble, fewer stones), e.g. "$cell.inaccessibleFraction" for a crumbled cell restoring. Default: `1`. Bindings: context `cellAppearance`. E.g. `"$cell.inaccessibleFraction"`.
- `label` *expression of string* — Shown when pointing at the cell and read by screen readers (may be computed, e.g. with format). Bindings: context `cellAppearance`. E.g. `"Swamp: a piece that stops here is stuck for a turn"`.
- `layer` *"base" | "overlay"* — Whether it replaces the square or is drawn over it. Default: `"overlay"`.
- `color` *string* — Fill colour (any CSS colour).
- `opacity` *number (0–1)* — Opacity of the fill and pattern (multiplied by the intensity). Default: `0.85`.
- `pattern` *"none" | "cracks" | "rubble" | "water" | "reeds" | "mud" | "dots" | "stripes" | "hatch" | "grid" | "ice" | "lava" | "glow"* — A drawn texture: cracks, rubble (fewer stones as the intensity falls), water, reeds, mud, dots, stripes, hatch, grid, ice, lava, glow. Default: `"none"`.
- `patternColor` *string* — Colour of the pattern (default: a darker shade of the fill).
- `asset` *asset id* — An image, SVG or animated GIF drawn on the cell.
- `assetOpacity` *number (0–1)* Default: `1`.
- `border` *object* — An outline inside the cell.
  - `border.color` *string* **required**
  - `border.width` *number (0–0.5)* — In cells. Default: `0.06`.
  - `border.dashed` *boolean*
- `icon` *string* — A small symbol or emoji in the cell's corner (e.g. ⛔).
- `animation` *"none" | "pulse" | "shimmer" | "flow"* — A gentle looping animation (none when players reduce motion). Default: `"none"`.
- `transition` *object* — How it fades in, out and between intensities (instant when players turn animations off).
  - `transition.appearMs` *integer (0–10000)* Default: `500`.
  - `transition.disappearMs` *integer (0–10000)* — Fade-out when the cell stops matching (e.g. restored). Default: `900`.
  - `transition.changeMs` *integer (0–10000)* — Smoothing when the intensity changes. Default: `600`.
- `priority` *integer* — Higher is drawn on top (and wins for base layers). Default: `0`.

Examples (full JSON in section 11): `challenges:cell_appearance/crumbled`, `challenges:cell_appearance/portal`.

### 3.24 `tag_group` — Tag group

A reusable tag selector that names a derived tag: every piece type whose tags satisfy `match` also carries `tag` in games that include the group (through a ruleset's or gamemode's tagGroups). Example: castling_partner = any of [rook].

Folder: `tag_groups/`. Id: `<pack>:tag_group/<name>`.

- `tag` *string* **required** — The derived tag, e.g. "castling_partner" or "mypack:flyer".
- `match` *list of string | object* **required** — Tags to match. A list matches any of them; an object combines "all" (AND), "any" (OR) and "none" (NOT). A trailing * matches a prefix ("role:*").
  - `match.all` *list of string*
  - `match.any` *list of string*
  - `match.none` *list of string*

Examples (full JSON in section 11): `standard:tag_group/castling_partner`, `challenges:tag_group/custom_minors`.

### 3.25 `opening_book` — Opening book

Weighted opening lines in the gamemode's notation (SAN). Bots follow a line while the game matches it, choosing among continuations by weight with the game's seeded randomness.

Folder: `opening_books/`. Id: `<pack>:opening_book/<name>`.

- `gamemodes` *list of gamemode id* **required** — Gamemodes the lines are valid for.
- `lines` *list of object* **required**
- `lines[]` *object*
  - `lines[].moves` *string* **required** — Space-separated SAN moves from the start, e.g. "e4 e5 Nf3 Nc6 Bb5".
  - `lines[].weight` *number (0–…)* — Relative frequency. Default: `1`.
  - `lines[].name` *string* — Opening and variation, e.g. "Ruy Lopez, Closed" (the explorer names branches by the common part).
  - `lines[].eco` *string* — Classification code, e.g. "C84".
  - `lines[].ideas` *string* — Typical plans of this line (shown in the opening explorer).

Examples (full JSON in section 11): `examples:opening_book/cannons_horses`.

### 3.26 `review_concept` — Review concept

An explanation the game review gives for moves of a gamemode — for custom mechanics, abilities and pieces the built-in concepts do not know. A gamemode lists its concepts under review.concepts (a gamemode extension can add them too).

Folder: `review_concepts/`. Id: `<pack>:review_concept/<name>`.

- `category` *"result" | "tactic" | "material" | "strategy" | "endgame" | "opening" | "rules"* Default: `"rules"`.
- `when` *object* **required** — When the explanation applies (all given criteria must hold; at least one is required).
  - `when.actionTags` *list of string* — Every tag must be on the action (e.g. "promotion", "castling", a custom action tag).
  - `when.abilities` *list of ability id* — The move uses one of these abilities.
  - `when.pieceTypes` *list of piece id* — The moving piece is one of these types.
  - `when.pieceTags` *list of string* — The moving piece has every one of these tags.
  - `when.captures` *boolean* — true: only captures; false: only non-captures.
  - `when.check` *boolean* — true: only checking moves.
- `text` *string* **required** — One sentence. {piece}, {san}, {from}, {to} and {ability} are replaced.
- `weight` *integer (0–100)* — Importance against the other findings (the summary shows the highest). Default: `40`.

Examples (full JSON in section 11): `examples:review_concept/hill_king`, `examples:review_concept/freeze`.

### 3.27 `gamemode_extension` — Gamemode extension

Extends existing gamemodes from another pack without changing them: adds compatible options (clocks, starting boards, bots, opening books, review concepts), or rules the player can switch on when starting a game. Games keep the extended rules they started with.

Folder: `gamemode_extensions/`. Id: `<pack>:gamemode_extension/<name>`.

- `mode` *"addition" | "option" | "override"* **required** Default: `"addition"`.
- `enabledByDefault` *boolean* — Optional extensions / rule changes: switched on by default at setup. Default: `false`.
- `adds` *object* — What the extension adds to each gamemode it extends.
  - `adds.clocks` *list of clock id* — Time controls added to the gamemode's list. Default: `[]`.
  - `adds.startingBoards` *list of starting_board id* — Starting boards added to the gamemode's list (same players). Default: `[]`.
  - `adds.botProfiles` *list of bot_profile id* — Bots suggested for the gamemode. Default: `[]`.
  - `adds.openingBooks` *list of opening_book id* — Opening books for bots and the review. Default: `[]`.
  - `adds.reviewConcepts` *list of review_concept id* — Review explanations for the gamemode's moves. Default: `[]`.
  - `adds.rulesets` *list of ruleset id* — Rulesets appended after the gamemode's own (option / override only). Default: `[]`.
  - `adds.triggers` *list of trigger id* — Triggers added (option / override only). Default: `[]`.
  - `adds.effects` *list of effect id* — Effects added (option / override only). Default: `[]`.
  - `adds.abilities` *list of ability id* — Abilities added (option / override only). Default: `[]`.
  - `adds.cellAppearances` *list of cell_appearance id* — Cell appearances added. Default: `[]`.
  - `adds.parameters` *list of object* — Settings added to the setup screen (option / override only).
  - `adds.parameters[]` *object*
    - `adds.parameters[].key` *string* **required** — Available to content as $params.<key>.
    - `adds.parameters[].label` *string* **required**
    - `adds.parameters[].description` *string*
    - `adds.parameters[].type` *"integer" | "number" | "boolean" | "string" | "choice" | "pieceType"* **required** — Control shown on the play screen.
    - `adds.parameters[].default` *any* **required** — Default value.
    - `adds.parameters[].min` *number*
    - `adds.parameters[].max` *number*
    - `adds.parameters[].step` *number*
    - `adds.parameters[].options` *list of object* — The allowed values: the play screen shows a selection list (whatever the type).
    - `adds.parameters[].options[]` *object*
      - `adds.parameters[].options[].value` *any* **required**
      - `adds.parameters[].options[].label` *string* **required**
      - `adds.parameters[].options[].description` *string* — Shown under the control when this option is selected.
    - `adds.parameters[].showWhen` *object* — Only offer this parameter when another parameter has certain values (e.g. a distance only for distance-based sight).
      - `adds.parameters[].showWhen.param` *string* **required** — Key of another parameter.
      - `adds.parameters[].showWhen.values` *list of any* **required** — This parameter is offered only while that one has one of these values.
- `defaultClock` *clock id* — Becomes the gamemode's default time control while this extension applies (optional).
- `requires` *list of gamemode_extension id* — Other extensions this one needs (switched on together). Default: `[]`.
- `conflicts` *list of gamemode_extension id* — Extensions that cannot be used together with this one. Default: `[]`.

Examples (full JSON in section 11): `examples:gamemode_extension/standard_clocks`, `examples:gamemode_extension/standard_hill`.

## 4. Primitives

Primitives are objects with a "type" chosen from these lists, used where a field says "<category> primitive".

### movement primitives (6)

Types: `coordinated`, `leap`, `multiStage`, `path`, `ray`, `teleport`.

#### `coordinated`

Moves the piece and a partner together (castling, including Chess960 placements).

- `id` *string* — Rule name, unique within the piece (effects add/remove rules by name).
- `description` *string*
- `frame` *"absolute" | "relative"* — "relative": vectors are [right, forward] in the owner's orientation. "absolute": [dx, dy] on the board. Default: `"relative"`.
- `symmetry` *"none" | "mirror" | "rotate4" | "rotate8"* — Expand vectors: mirror = left/right, rotate4 = 4 rotations, rotate8 = rotations of the vector and its mirror. Default: `"none"`.
- `destination` *object* — Which destination occupants are allowed. Occupied destinations are captured according to `capture`.
  - `destination.empty` *boolean* Default: `true`.
  - `destination.enemy` *boolean* Default: `true`.
  - `destination.friendly` *boolean* Default: `false`.
  - `destination.neutral` *boolean* Default: `false`.
- `capture` *"destination" | "none" | "path" | object* — What is captured: "destination" (default), "none", "path", or { target: "offset", offset: [r, f] } (e.g. en passant).
  - `capture.target` *"destination" | "none" | "path" | "offset"* **required**
  - `capture.offset` *list of integer*
  - `capture.frame` *"absolute" | "relative"*
  - `capture.relations` *list of "friendly" | "enemy" | "neutral"* Default: `["enemy"]`.
  - `capture.outcome` *"remove" | "reserve" | "convert"* — What happens to captured pieces: removed, put into the capturer's reserve, or converted to the capturer's side (staying on their cell unless the mover lands there). Default: `"remove"`.
  - `capture.reserveAs` *expression of pieceType|string|null* — Which type a piece put into a reserve by this capture takes. "current" (default): unchanged — a promoted queen stays a queen. "original": the type it had before its first transformation — a promoted pawn returns as a pawn (Crazyhouse). Or a computed piece type ($capturedPiece, $capturingPiece and $player are bound; null keeps the current type), e.g. "$capturedPiece.previousType" undoes only the last transformation, and "standard:piece/pawn" turns every captured piece into a pawn. Also accepts: "current", "original". Default: `"current"`. Bindings: context `capture`.
  - `capture.required` *boolean* — Only generate the move if something is captured. Default: `false`.
- `threatens` *boolean* — Whether this rule attacks the cells it reaches (pawn pushes do not). Default: `true`.
- `relocate` *boolean* — false: the piece captures without moving (e.g. a sniper). Default: `true`.
- `notation` *string* — Notation override for moves of this rule (e.g. "O-O"); {piece}, {from} and {to} are filled in (e.g. "{piece}*{to}").
- `interaction` *object* — How players choose this on the board: an ordinary click (primary, default), a right-click / long-press on the target (secondary — e.g. shooting instead of capturing by moving), or a right-click / long-press on the piece itself (self). Touch screens also get a button. E.g. `{"input":"secondary","label":"Shoot","icon":"🎯"}`.
  - `interaction.input` *"primary" | "secondary" | "self"* **required** — primary: ordinary click or drag; secondary: right-click or long-press on the target; self: right-click or long-press on the piece itself. Default: `"secondary"`.
  - `interaction.label` *string* — Short name shown in hints and choices (e.g. "Shoot").
  - `interaction.hint` *string* — Hint shown while the piece is selected (default: how to use it).
  - `interaction.icon` *string* — Emoji or short symbol for hints and target markers.
- `animation` *object* — How moves of this rule are animated, overriding the piece's appearance.animations.move (e.g. a knight that slides for steps but jumps for leaps). Fields left out come from the piece.
  - `animation.style` *"slide" | "jump" | "fade" | "none"* — slide: glides; jump: arcs over the board; fade: disappears and reappears; none: instant.
  - `animation.durationMs` *integer (0–3000)*
  - `animation.speed` *number (0.1–10)* — Relative to the animation speed setting (2 = twice as fast). Ignored with durationMs.
  - `animation.easing` *"ease" | "linear" | "ease-in" | "ease-out" | "ease-in-out" | "bounce"*
- `when` *condition* — Per-candidate condition. Bindings: $piece, $owner, $origin, $destination, $path, $steps, $vector (this move's direction as an absolute [dx, dy], after symmetry and the player's orientation), $occupant, $rule, $state. To look at squares relative to the direction of movement, rotate a vector written like the rule's own with rotateAs, e.g. a xiangqi-style block for a leap written [1, 2]: cellEmpty(offset($origin, rotateAs([0, 1], from: [1, 2], to: $vector))) — never null when every vector of the rule is a rotation/mirror of `from`. Bindings: context `movement`.
- `enabledWhen` *condition* — Condition evaluated once per piece before generating (bindings: $piece, $owner, $origin, $state). Bindings: context `pieceStatic`.
- `tags` *list of string* — Labels on generated moves, e.g. "pawn_move", "double_step" (read by rules such as the fifty-move rule).
- `consumesTurn` *boolean* Default: `true`.
- `mandatory` *boolean* — Interpreted by rulesets (e.g. mandatory capture). Default: `false`.
- `choices` *list of object* — Choices the player makes with a move of this rule (e.g. which way to push, how far to jump, which bonus to take). Each combination is a separate legal move; the chosen values are $choice.<key> in onExecute. Players are asked when a destination has several.
- `choices[]` *object*
  - `choices[].key` *string* **required** — Name of the choice ($choice.<key>).
  - `choices[].prompt` *string* — Question shown to the player.
  - `choices[].options` *list of object* — The possible answers.
  - `choices[].options[]` *object*
    - `choices[].options[].value` *string | number | boolean* **required**
    - `choices[].options[].label` *string*
  - `choices[].optionsFrom` *expression of list<any>* — Computes the answers (a list: cells, pieces, piece types, numbers, text). Bindings: $piece, $owner, $origin, $destination, $captured, $state. Bindings: context `moveChoice`.
- `onExecute` *list of action primitive* — Actions executed when a move of this rule is committed or simulated (bindings: $piece, $owner, $player, $origin, $destination, $path, $captured, $action, $choice — the rule's chosen values by key —, $state). Bindings: context `move`.
- `direction` *list of integer* **required** — Search direction for the partner (frame applies).
- `partner` *object*
  - `partner.tags` *list of string | object* — Tags to match. A list matches any of them; an object combines "all" (AND), "any" (OR) and "none" (NOT). A trailing * matches a prefix ("role:*").
    - `partner.tags.all` *list of string*
    - `partner.tags.any` *list of string*
    - `partner.tags.none` *list of string*
  - `partner.types` *list of piece id*
- `moverTo` *object* **required**
  - `moverTo.file` *string | integer (1–…)*
  - `moverTo.offset` *list of integer*
- `partnerTo` *object* **required**
  - `partnerTo.file` *string | integer (1–…)*
  - `partnerTo.offset` *list of integer*
- `requireUnmoved` *boolean* Default: `true`.
- `requireEmpty` *boolean* Default: `true`.
- `requireUnthreatened` *boolean* — Origin, crossed cells and destination of the mover must not be attacked. Default: `true`.

#### `leap`

Jumps directly by each vector (ignores intervening cells): single steps, knight jumps, fixed displacements.

- `id` *string* — Rule name, unique within the piece (effects add/remove rules by name).
- `description` *string*
- `frame` *"absolute" | "relative"* — "relative": vectors are [right, forward] in the owner's orientation. "absolute": [dx, dy] on the board. Default: `"relative"`.
- `symmetry` *"none" | "mirror" | "rotate4" | "rotate8"* — Expand vectors: mirror = left/right, rotate4 = 4 rotations, rotate8 = rotations of the vector and its mirror. Default: `"none"`.
- `destination` *object* — Which destination occupants are allowed. Occupied destinations are captured according to `capture`.
  - `destination.empty` *boolean* Default: `true`.
  - `destination.enemy` *boolean* Default: `true`.
  - `destination.friendly` *boolean* Default: `false`.
  - `destination.neutral` *boolean* Default: `false`.
- `capture` *"destination" | "none" | "path" | object* — What is captured: "destination" (default), "none", "path", or { target: "offset", offset: [r, f] } (e.g. en passant).
  - `capture.target` *"destination" | "none" | "path" | "offset"* **required**
  - `capture.offset` *list of integer*
  - `capture.frame` *"absolute" | "relative"*
  - `capture.relations` *list of "friendly" | "enemy" | "neutral"* Default: `["enemy"]`.
  - `capture.outcome` *"remove" | "reserve" | "convert"* — What happens to captured pieces: removed, put into the capturer's reserve, or converted to the capturer's side (staying on their cell unless the mover lands there). Default: `"remove"`.
  - `capture.reserveAs` *expression of pieceType|string|null* — Which type a piece put into a reserve by this capture takes. "current" (default): unchanged — a promoted queen stays a queen. "original": the type it had before its first transformation — a promoted pawn returns as a pawn (Crazyhouse). Or a computed piece type ($capturedPiece, $capturingPiece and $player are bound; null keeps the current type), e.g. "$capturedPiece.previousType" undoes only the last transformation, and "standard:piece/pawn" turns every captured piece into a pawn. Also accepts: "current", "original". Default: `"current"`. Bindings: context `capture`.
  - `capture.required` *boolean* — Only generate the move if something is captured. Default: `false`.
- `threatens` *boolean* — Whether this rule attacks the cells it reaches (pawn pushes do not). Default: `true`.
- `relocate` *boolean* — false: the piece captures without moving (e.g. a sniper). Default: `true`.
- `notation` *string* — Notation override for moves of this rule (e.g. "O-O"); {piece}, {from} and {to} are filled in (e.g. "{piece}*{to}").
- `interaction` *object* — How players choose this on the board: an ordinary click (primary, default), a right-click / long-press on the target (secondary — e.g. shooting instead of capturing by moving), or a right-click / long-press on the piece itself (self). Touch screens also get a button. E.g. `{"input":"secondary","label":"Shoot","icon":"🎯"}`.
  - `interaction.input` *"primary" | "secondary" | "self"* **required** — primary: ordinary click or drag; secondary: right-click or long-press on the target; self: right-click or long-press on the piece itself. Default: `"secondary"`.
  - `interaction.label` *string* — Short name shown in hints and choices (e.g. "Shoot").
  - `interaction.hint` *string* — Hint shown while the piece is selected (default: how to use it).
  - `interaction.icon` *string* — Emoji or short symbol for hints and target markers.
- `animation` *object* — How moves of this rule are animated, overriding the piece's appearance.animations.move (e.g. a knight that slides for steps but jumps for leaps). Fields left out come from the piece.
  - `animation.style` *"slide" | "jump" | "fade" | "none"* — slide: glides; jump: arcs over the board; fade: disappears and reappears; none: instant.
  - `animation.durationMs` *integer (0–3000)*
  - `animation.speed` *number (0.1–10)* — Relative to the animation speed setting (2 = twice as fast). Ignored with durationMs.
  - `animation.easing` *"ease" | "linear" | "ease-in" | "ease-out" | "ease-in-out" | "bounce"*
- `when` *condition* — Per-candidate condition. Bindings: $piece, $owner, $origin, $destination, $path, $steps, $vector (this move's direction as an absolute [dx, dy], after symmetry and the player's orientation), $occupant, $rule, $state. To look at squares relative to the direction of movement, rotate a vector written like the rule's own with rotateAs, e.g. a xiangqi-style block for a leap written [1, 2]: cellEmpty(offset($origin, rotateAs([0, 1], from: [1, 2], to: $vector))) — never null when every vector of the rule is a rotation/mirror of `from`. Bindings: context `movement`.
- `enabledWhen` *condition* — Condition evaluated once per piece before generating (bindings: $piece, $owner, $origin, $state). Bindings: context `pieceStatic`.
- `tags` *list of string* — Labels on generated moves, e.g. "pawn_move", "double_step" (read by rules such as the fifty-move rule).
- `consumesTurn` *boolean* Default: `true`.
- `mandatory` *boolean* — Interpreted by rulesets (e.g. mandatory capture). Default: `false`.
- `choices` *list of object* — Choices the player makes with a move of this rule (e.g. which way to push, how far to jump, which bonus to take). Each combination is a separate legal move; the chosen values are $choice.<key> in onExecute. Players are asked when a destination has several.
- `choices[]` *object*
  - `choices[].key` *string* **required** — Name of the choice ($choice.<key>).
  - `choices[].prompt` *string* — Question shown to the player.
  - `choices[].options` *list of object* — The possible answers.
  - `choices[].options[]` *object*
    - `choices[].options[].value` *string | number | boolean* **required**
    - `choices[].options[].label` *string*
  - `choices[].optionsFrom` *expression of list<any>* — Computes the answers (a list: cells, pieces, piece types, numbers, text). Bindings: $piece, $owner, $origin, $destination, $captured, $state. Bindings: context `moveChoice`.
- `onExecute` *list of action primitive* — Actions executed when a move of this rule is committed or simulated (bindings: $piece, $owner, $player, $origin, $destination, $path, $captured, $action, $choice — the rule's chosen values by key —, $state). Bindings: context `move`.
- `vectors` *list of list of integer* **required**

#### `multiStage`

Chains inline movement rules: each stage starts where the previous one ended.

- `id` *string* — Rule name, unique within the piece (effects add/remove rules by name).
- `description` *string*
- `frame` *"absolute" | "relative"* — "relative": vectors are [right, forward] in the owner's orientation. "absolute": [dx, dy] on the board. Default: `"relative"`.
- `symmetry` *"none" | "mirror" | "rotate4" | "rotate8"* — Expand vectors: mirror = left/right, rotate4 = 4 rotations, rotate8 = rotations of the vector and its mirror. Default: `"none"`.
- `destination` *object* — Which destination occupants are allowed. Occupied destinations are captured according to `capture`.
  - `destination.empty` *boolean* Default: `true`.
  - `destination.enemy` *boolean* Default: `true`.
  - `destination.friendly` *boolean* Default: `false`.
  - `destination.neutral` *boolean* Default: `false`.
- `capture` *"destination" | "none" | "path" | object* — What is captured: "destination" (default), "none", "path", or { target: "offset", offset: [r, f] } (e.g. en passant).
  - `capture.target` *"destination" | "none" | "path" | "offset"* **required**
  - `capture.offset` *list of integer*
  - `capture.frame` *"absolute" | "relative"*
  - `capture.relations` *list of "friendly" | "enemy" | "neutral"* Default: `["enemy"]`.
  - `capture.outcome` *"remove" | "reserve" | "convert"* — What happens to captured pieces: removed, put into the capturer's reserve, or converted to the capturer's side (staying on their cell unless the mover lands there). Default: `"remove"`.
  - `capture.reserveAs` *expression of pieceType|string|null* — Which type a piece put into a reserve by this capture takes. "current" (default): unchanged — a promoted queen stays a queen. "original": the type it had before its first transformation — a promoted pawn returns as a pawn (Crazyhouse). Or a computed piece type ($capturedPiece, $capturingPiece and $player are bound; null keeps the current type), e.g. "$capturedPiece.previousType" undoes only the last transformation, and "standard:piece/pawn" turns every captured piece into a pawn. Also accepts: "current", "original". Default: `"current"`. Bindings: context `capture`.
  - `capture.required` *boolean* — Only generate the move if something is captured. Default: `false`.
- `threatens` *boolean* — Whether this rule attacks the cells it reaches (pawn pushes do not). Default: `true`.
- `relocate` *boolean* — false: the piece captures without moving (e.g. a sniper). Default: `true`.
- `notation` *string* — Notation override for moves of this rule (e.g. "O-O"); {piece}, {from} and {to} are filled in (e.g. "{piece}*{to}").
- `interaction` *object* — How players choose this on the board: an ordinary click (primary, default), a right-click / long-press on the target (secondary — e.g. shooting instead of capturing by moving), or a right-click / long-press on the piece itself (self). Touch screens also get a button. E.g. `{"input":"secondary","label":"Shoot","icon":"🎯"}`.
  - `interaction.input` *"primary" | "secondary" | "self"* **required** — primary: ordinary click or drag; secondary: right-click or long-press on the target; self: right-click or long-press on the piece itself. Default: `"secondary"`.
  - `interaction.label` *string* — Short name shown in hints and choices (e.g. "Shoot").
  - `interaction.hint` *string* — Hint shown while the piece is selected (default: how to use it).
  - `interaction.icon` *string* — Emoji or short symbol for hints and target markers.
- `animation` *object* — How moves of this rule are animated, overriding the piece's appearance.animations.move (e.g. a knight that slides for steps but jumps for leaps). Fields left out come from the piece.
  - `animation.style` *"slide" | "jump" | "fade" | "none"* — slide: glides; jump: arcs over the board; fade: disappears and reappears; none: instant.
  - `animation.durationMs` *integer (0–3000)*
  - `animation.speed` *number (0.1–10)* — Relative to the animation speed setting (2 = twice as fast). Ignored with durationMs.
  - `animation.easing` *"ease" | "linear" | "ease-in" | "ease-out" | "ease-in-out" | "bounce"*
- `when` *condition* — Per-candidate condition. Bindings: $piece, $owner, $origin, $destination, $path, $steps, $vector (this move's direction as an absolute [dx, dy], after symmetry and the player's orientation), $occupant, $rule, $state. To look at squares relative to the direction of movement, rotate a vector written like the rule's own with rotateAs, e.g. a xiangqi-style block for a leap written [1, 2]: cellEmpty(offset($origin, rotateAs([0, 1], from: [1, 2], to: $vector))) — never null when every vector of the rule is a rotation/mirror of `from`. Bindings: context `movement`.
- `enabledWhen` *condition* — Condition evaluated once per piece before generating (bindings: $piece, $owner, $origin, $state). Bindings: context `pieceStatic`.
- `tags` *list of string* — Labels on generated moves, e.g. "pawn_move", "double_step" (read by rules such as the fifty-move rule).
- `consumesTurn` *boolean* Default: `true`.
- `mandatory` *boolean* — Interpreted by rulesets (e.g. mandatory capture). Default: `false`.
- `choices` *list of object* — Choices the player makes with a move of this rule (e.g. which way to push, how far to jump, which bonus to take). Each combination is a separate legal move; the chosen values are $choice.<key> in onExecute. Players are asked when a destination has several.
- `choices[]` *object*
  - `choices[].key` *string* **required** — Name of the choice ($choice.<key>).
  - `choices[].prompt` *string* — Question shown to the player.
  - `choices[].options` *list of object* — The possible answers.
  - `choices[].options[]` *object*
    - `choices[].options[].value` *string | number | boolean* **required**
    - `choices[].options[].label` *string*
  - `choices[].optionsFrom` *expression of list<any>* — Computes the answers (a list: cells, pieces, piece types, numbers, text). Bindings: $piece, $owner, $origin, $destination, $captured, $state. Bindings: context `moveChoice`.
- `onExecute` *list of action primitive* — Actions executed when a move of this rule is committed or simulated (bindings: $piece, $owner, $player, $origin, $destination, $path, $captured, $action, $choice — the rule's chosen values by key —, $state). Bindings: context `move`.
- `stages` *list of movement primitive* **required**

#### `path`

Follows a fixed sequence of step vectors; every intermediate cell must exist and be passable (e.g. a blockable xiangqi horse).

- `id` *string* — Rule name, unique within the piece (effects add/remove rules by name).
- `description` *string*
- `frame` *"absolute" | "relative"* — "relative": vectors are [right, forward] in the owner's orientation. "absolute": [dx, dy] on the board. Default: `"relative"`.
- `symmetry` *"none" | "mirror" | "rotate4" | "rotate8"* — Expand vectors: mirror = left/right, rotate4 = 4 rotations, rotate8 = rotations of the vector and its mirror. Default: `"none"`.
- `destination` *object* — Which destination occupants are allowed. Occupied destinations are captured according to `capture`.
  - `destination.empty` *boolean* Default: `true`.
  - `destination.enemy` *boolean* Default: `true`.
  - `destination.friendly` *boolean* Default: `false`.
  - `destination.neutral` *boolean* Default: `false`.
- `capture` *"destination" | "none" | "path" | object* — What is captured: "destination" (default), "none", "path", or { target: "offset", offset: [r, f] } (e.g. en passant).
  - `capture.target` *"destination" | "none" | "path" | "offset"* **required**
  - `capture.offset` *list of integer*
  - `capture.frame` *"absolute" | "relative"*
  - `capture.relations` *list of "friendly" | "enemy" | "neutral"* Default: `["enemy"]`.
  - `capture.outcome` *"remove" | "reserve" | "convert"* — What happens to captured pieces: removed, put into the capturer's reserve, or converted to the capturer's side (staying on their cell unless the mover lands there). Default: `"remove"`.
  - `capture.reserveAs` *expression of pieceType|string|null* — Which type a piece put into a reserve by this capture takes. "current" (default): unchanged — a promoted queen stays a queen. "original": the type it had before its first transformation — a promoted pawn returns as a pawn (Crazyhouse). Or a computed piece type ($capturedPiece, $capturingPiece and $player are bound; null keeps the current type), e.g. "$capturedPiece.previousType" undoes only the last transformation, and "standard:piece/pawn" turns every captured piece into a pawn. Also accepts: "current", "original". Default: `"current"`. Bindings: context `capture`.
  - `capture.required` *boolean* — Only generate the move if something is captured. Default: `false`.
- `threatens` *boolean* — Whether this rule attacks the cells it reaches (pawn pushes do not). Default: `true`.
- `relocate` *boolean* — false: the piece captures without moving (e.g. a sniper). Default: `true`.
- `notation` *string* — Notation override for moves of this rule (e.g. "O-O"); {piece}, {from} and {to} are filled in (e.g. "{piece}*{to}").
- `interaction` *object* — How players choose this on the board: an ordinary click (primary, default), a right-click / long-press on the target (secondary — e.g. shooting instead of capturing by moving), or a right-click / long-press on the piece itself (self). Touch screens also get a button. E.g. `{"input":"secondary","label":"Shoot","icon":"🎯"}`.
  - `interaction.input` *"primary" | "secondary" | "self"* **required** — primary: ordinary click or drag; secondary: right-click or long-press on the target; self: right-click or long-press on the piece itself. Default: `"secondary"`.
  - `interaction.label` *string* — Short name shown in hints and choices (e.g. "Shoot").
  - `interaction.hint` *string* — Hint shown while the piece is selected (default: how to use it).
  - `interaction.icon` *string* — Emoji or short symbol for hints and target markers.
- `animation` *object* — How moves of this rule are animated, overriding the piece's appearance.animations.move (e.g. a knight that slides for steps but jumps for leaps). Fields left out come from the piece.
  - `animation.style` *"slide" | "jump" | "fade" | "none"* — slide: glides; jump: arcs over the board; fade: disappears and reappears; none: instant.
  - `animation.durationMs` *integer (0–3000)*
  - `animation.speed` *number (0.1–10)* — Relative to the animation speed setting (2 = twice as fast). Ignored with durationMs.
  - `animation.easing` *"ease" | "linear" | "ease-in" | "ease-out" | "ease-in-out" | "bounce"*
- `when` *condition* — Per-candidate condition. Bindings: $piece, $owner, $origin, $destination, $path, $steps, $vector (this move's direction as an absolute [dx, dy], after symmetry and the player's orientation), $occupant, $rule, $state. To look at squares relative to the direction of movement, rotate a vector written like the rule's own with rotateAs, e.g. a xiangqi-style block for a leap written [1, 2]: cellEmpty(offset($origin, rotateAs([0, 1], from: [1, 2], to: $vector))) — never null when every vector of the rule is a rotation/mirror of `from`. Bindings: context `movement`.
- `enabledWhen` *condition* — Condition evaluated once per piece before generating (bindings: $piece, $owner, $origin, $state). Bindings: context `pieceStatic`.
- `tags` *list of string* — Labels on generated moves, e.g. "pawn_move", "double_step" (read by rules such as the fifty-move rule).
- `consumesTurn` *boolean* Default: `true`.
- `mandatory` *boolean* — Interpreted by rulesets (e.g. mandatory capture). Default: `false`.
- `choices` *list of object* — Choices the player makes with a move of this rule (e.g. which way to push, how far to jump, which bonus to take). Each combination is a separate legal move; the chosen values are $choice.<key> in onExecute. Players are asked when a destination has several.
- `choices[]` *object*
  - `choices[].key` *string* **required** — Name of the choice ($choice.<key>).
  - `choices[].prompt` *string* — Question shown to the player.
  - `choices[].options` *list of object* — The possible answers.
  - `choices[].options[]` *object*
    - `choices[].options[].value` *string | number | boolean* **required**
    - `choices[].options[].label` *string*
  - `choices[].optionsFrom` *expression of list<any>* — Computes the answers (a list: cells, pieces, piece types, numbers, text). Bindings: $piece, $owner, $origin, $destination, $captured, $state. Bindings: context `moveChoice`.
- `onExecute` *list of action primitive* — Actions executed when a move of this rule is committed or simulated (bindings: $piece, $owner, $player, $origin, $destination, $path, $captured, $action, $choice — the rule's chosen values by key —, $state). Bindings: context `move`.
- `steps` *list of list of integer* **required** — Step vectors in order.
- `path` *object*
  - `path.jumpMissingCells` *boolean* — Continue across holes (nonexistent cells) instead of stopping. Default: `false`.
  - `path.passThrough` *object* — Pieces the movement may pass through (continue beyond): by owner, how many, and which ones. Restrictions combine (all must hold).
    - `path.passThrough.friendly` *boolean* — Own pieces may be passed (default: false; true when only `pieces` is given).
    - `path.passThrough.enemy` *boolean* — Opponents' pieces may be passed (default as above).
    - `path.passThrough.neutral` *boolean* — Unowned pieces may be passed (default as above).
    - `path.passThrough.min` *expression of integer* — Pieces that must have been passed before a square counts as a destination (e.g. 1 for a piece that only moves by hopping over others). Integer or expression. Bindings: context `pieceStatic`.
    - `path.passThrough.max` *expression of integer* — Most pieces the movement may pass (e.g. 1, or $piece.vars.level). Integer or expression. Bindings: context `pieceStatic`.
    - `path.passThrough.pieces` *object* — Only matching pieces can be passed.
      - `path.passThrough.pieces.types` *list of piece id* — Piece types that can be passed.
      - `path.passThrough.pieces.tags` *list of string | object* — The passed piece must match these tags.
        - `path.passThrough.pieces.tags.all` *list of string*
        - `path.passThrough.pieces.tags.any` *list of string*
        - `path.passThrough.pieces.tags.none` *list of string*
      - `path.passThrough.pieces.notTags` *list of string* — Pieces with any of these tags cannot be passed.
      - `path.passThrough.pieces.condition` *condition* — Condition on the passed piece. Bindings: $passed (the piece), $count (pieces passed so far), $piece, $owner, $origin, $state. Bindings: context `passThrough`.
  - `path.screens` *object* — Exactly `count` intervening pieces must be jumped before a destination is valid (e.g. a xiangqi cannon capture).
    - `path.screens.count` *integer (1–…)* **required**
    - `path.screens.relations` *list of "friendly" | "enemy" | "neutral"*

#### `ray`

Repeats each vector step by step between minSteps and maxSteps: sliders, limited-range movers, hoppers (screens), pass-through movers.

- `id` *string* — Rule name, unique within the piece (effects add/remove rules by name).
- `description` *string*
- `frame` *"absolute" | "relative"* — "relative": vectors are [right, forward] in the owner's orientation. "absolute": [dx, dy] on the board. Default: `"relative"`.
- `symmetry` *"none" | "mirror" | "rotate4" | "rotate8"* — Expand vectors: mirror = left/right, rotate4 = 4 rotations, rotate8 = rotations of the vector and its mirror. Default: `"none"`.
- `destination` *object* — Which destination occupants are allowed. Occupied destinations are captured according to `capture`.
  - `destination.empty` *boolean* Default: `true`.
  - `destination.enemy` *boolean* Default: `true`.
  - `destination.friendly` *boolean* Default: `false`.
  - `destination.neutral` *boolean* Default: `false`.
- `capture` *"destination" | "none" | "path" | object* — What is captured: "destination" (default), "none", "path", or { target: "offset", offset: [r, f] } (e.g. en passant).
  - `capture.target` *"destination" | "none" | "path" | "offset"* **required**
  - `capture.offset` *list of integer*
  - `capture.frame` *"absolute" | "relative"*
  - `capture.relations` *list of "friendly" | "enemy" | "neutral"* Default: `["enemy"]`.
  - `capture.outcome` *"remove" | "reserve" | "convert"* — What happens to captured pieces: removed, put into the capturer's reserve, or converted to the capturer's side (staying on their cell unless the mover lands there). Default: `"remove"`.
  - `capture.reserveAs` *expression of pieceType|string|null* — Which type a piece put into a reserve by this capture takes. "current" (default): unchanged — a promoted queen stays a queen. "original": the type it had before its first transformation — a promoted pawn returns as a pawn (Crazyhouse). Or a computed piece type ($capturedPiece, $capturingPiece and $player are bound; null keeps the current type), e.g. "$capturedPiece.previousType" undoes only the last transformation, and "standard:piece/pawn" turns every captured piece into a pawn. Also accepts: "current", "original". Default: `"current"`. Bindings: context `capture`.
  - `capture.required` *boolean* — Only generate the move if something is captured. Default: `false`.
- `threatens` *boolean* — Whether this rule attacks the cells it reaches (pawn pushes do not). Default: `true`.
- `relocate` *boolean* — false: the piece captures without moving (e.g. a sniper). Default: `true`.
- `notation` *string* — Notation override for moves of this rule (e.g. "O-O"); {piece}, {from} and {to} are filled in (e.g. "{piece}*{to}").
- `interaction` *object* — How players choose this on the board: an ordinary click (primary, default), a right-click / long-press on the target (secondary — e.g. shooting instead of capturing by moving), or a right-click / long-press on the piece itself (self). Touch screens also get a button. E.g. `{"input":"secondary","label":"Shoot","icon":"🎯"}`.
  - `interaction.input` *"primary" | "secondary" | "self"* **required** — primary: ordinary click or drag; secondary: right-click or long-press on the target; self: right-click or long-press on the piece itself. Default: `"secondary"`.
  - `interaction.label` *string* — Short name shown in hints and choices (e.g. "Shoot").
  - `interaction.hint` *string* — Hint shown while the piece is selected (default: how to use it).
  - `interaction.icon` *string* — Emoji or short symbol for hints and target markers.
- `animation` *object* — How moves of this rule are animated, overriding the piece's appearance.animations.move (e.g. a knight that slides for steps but jumps for leaps). Fields left out come from the piece.
  - `animation.style` *"slide" | "jump" | "fade" | "none"* — slide: glides; jump: arcs over the board; fade: disappears and reappears; none: instant.
  - `animation.durationMs` *integer (0–3000)*
  - `animation.speed` *number (0.1–10)* — Relative to the animation speed setting (2 = twice as fast). Ignored with durationMs.
  - `animation.easing` *"ease" | "linear" | "ease-in" | "ease-out" | "ease-in-out" | "bounce"*
- `when` *condition* — Per-candidate condition. Bindings: $piece, $owner, $origin, $destination, $path, $steps, $vector (this move's direction as an absolute [dx, dy], after symmetry and the player's orientation), $occupant, $rule, $state. To look at squares relative to the direction of movement, rotate a vector written like the rule's own with rotateAs, e.g. a xiangqi-style block for a leap written [1, 2]: cellEmpty(offset($origin, rotateAs([0, 1], from: [1, 2], to: $vector))) — never null when every vector of the rule is a rotation/mirror of `from`. Bindings: context `movement`.
- `enabledWhen` *condition* — Condition evaluated once per piece before generating (bindings: $piece, $owner, $origin, $state). Bindings: context `pieceStatic`.
- `tags` *list of string* — Labels on generated moves, e.g. "pawn_move", "double_step" (read by rules such as the fifty-move rule).
- `consumesTurn` *boolean* Default: `true`.
- `mandatory` *boolean* — Interpreted by rulesets (e.g. mandatory capture). Default: `false`.
- `choices` *list of object* — Choices the player makes with a move of this rule (e.g. which way to push, how far to jump, which bonus to take). Each combination is a separate legal move; the chosen values are $choice.<key> in onExecute. Players are asked when a destination has several.
- `choices[]` *object*
  - `choices[].key` *string* **required** — Name of the choice ($choice.<key>).
  - `choices[].prompt` *string* — Question shown to the player.
  - `choices[].options` *list of object* — The possible answers.
  - `choices[].options[]` *object*
    - `choices[].options[].value` *string | number | boolean* **required**
    - `choices[].options[].label` *string*
  - `choices[].optionsFrom` *expression of list<any>* — Computes the answers (a list: cells, pieces, piece types, numbers, text). Bindings: $piece, $owner, $origin, $destination, $captured, $state. Bindings: context `moveChoice`.
- `onExecute` *list of action primitive* — Actions executed when a move of this rule is committed or simulated (bindings: $piece, $owner, $player, $origin, $destination, $path, $captured, $action, $choice — the rule's chosen values by key —, $state). Bindings: context `move`.
- `vectors` *list of list of integer* **required**
- `minSteps` *expression of integer* — Minimum distance (steps along the vector). Default: `1`. Bindings: context `pieceStatic`.
- `maxSteps` *expression of integer* — Maximum distance, or "unlimited" (until blocked or the edge). Also accepts: "unlimited". Default: `1`. Bindings: context `pieceStatic`.
- `path` *object*
  - `path.jumpMissingCells` *boolean* — Continue across holes (nonexistent cells) instead of stopping. Default: `false`.
  - `path.passThrough` *object* — Pieces the movement may pass through (continue beyond): by owner, how many, and which ones. Restrictions combine (all must hold).
    - `path.passThrough.friendly` *boolean* — Own pieces may be passed (default: false; true when only `pieces` is given).
    - `path.passThrough.enemy` *boolean* — Opponents' pieces may be passed (default as above).
    - `path.passThrough.neutral` *boolean* — Unowned pieces may be passed (default as above).
    - `path.passThrough.min` *expression of integer* — Pieces that must have been passed before a square counts as a destination (e.g. 1 for a piece that only moves by hopping over others). Integer or expression. Bindings: context `pieceStatic`.
    - `path.passThrough.max` *expression of integer* — Most pieces the movement may pass (e.g. 1, or $piece.vars.level). Integer or expression. Bindings: context `pieceStatic`.
    - `path.passThrough.pieces` *object* — Only matching pieces can be passed.
      - `path.passThrough.pieces.types` *list of piece id* — Piece types that can be passed.
      - `path.passThrough.pieces.tags` *list of string | object* — The passed piece must match these tags.
        - `path.passThrough.pieces.tags.all` *list of string*
        - `path.passThrough.pieces.tags.any` *list of string*
        - `path.passThrough.pieces.tags.none` *list of string*
      - `path.passThrough.pieces.notTags` *list of string* — Pieces with any of these tags cannot be passed.
      - `path.passThrough.pieces.condition` *condition* — Condition on the passed piece. Bindings: $passed (the piece), $count (pieces passed so far), $piece, $owner, $origin, $state. Bindings: context `passThrough`.
  - `path.screens` *object* — Exactly `count` intervening pieces must be jumped before a destination is valid (e.g. a xiangqi cannon capture).
    - `path.screens.count` *integer (1–…)* **required**
    - `path.screens.relations` *list of "friendly" | "enemy" | "neutral"*

#### `teleport`

Moves to any cell from a region or an expression (teleportation, drops onto arbitrary valid squares).

- `id` *string* — Rule name, unique within the piece (effects add/remove rules by name).
- `description` *string*
- `frame` *"absolute" | "relative"* — "relative": vectors are [right, forward] in the owner's orientation. "absolute": [dx, dy] on the board. Default: `"relative"`.
- `symmetry` *"none" | "mirror" | "rotate4" | "rotate8"* — Expand vectors: mirror = left/right, rotate4 = 4 rotations, rotate8 = rotations of the vector and its mirror. Default: `"none"`.
- `destination` *object* — Which destination occupants are allowed. Occupied destinations are captured according to `capture`.
  - `destination.empty` *boolean* Default: `true`.
  - `destination.enemy` *boolean* Default: `true`.
  - `destination.friendly` *boolean* Default: `false`.
  - `destination.neutral` *boolean* Default: `false`.
- `capture` *"destination" | "none" | "path" | object* — What is captured: "destination" (default), "none", "path", or { target: "offset", offset: [r, f] } (e.g. en passant).
  - `capture.target` *"destination" | "none" | "path" | "offset"* **required**
  - `capture.offset` *list of integer*
  - `capture.frame` *"absolute" | "relative"*
  - `capture.relations` *list of "friendly" | "enemy" | "neutral"* Default: `["enemy"]`.
  - `capture.outcome` *"remove" | "reserve" | "convert"* — What happens to captured pieces: removed, put into the capturer's reserve, or converted to the capturer's side (staying on their cell unless the mover lands there). Default: `"remove"`.
  - `capture.reserveAs` *expression of pieceType|string|null* — Which type a piece put into a reserve by this capture takes. "current" (default): unchanged — a promoted queen stays a queen. "original": the type it had before its first transformation — a promoted pawn returns as a pawn (Crazyhouse). Or a computed piece type ($capturedPiece, $capturingPiece and $player are bound; null keeps the current type), e.g. "$capturedPiece.previousType" undoes only the last transformation, and "standard:piece/pawn" turns every captured piece into a pawn. Also accepts: "current", "original". Default: `"current"`. Bindings: context `capture`.
  - `capture.required` *boolean* — Only generate the move if something is captured. Default: `false`.
- `threatens` *boolean* — Whether this rule attacks the cells it reaches (pawn pushes do not). Default: `true`.
- `relocate` *boolean* — false: the piece captures without moving (e.g. a sniper). Default: `true`.
- `notation` *string* — Notation override for moves of this rule (e.g. "O-O"); {piece}, {from} and {to} are filled in (e.g. "{piece}*{to}").
- `interaction` *object* — How players choose this on the board: an ordinary click (primary, default), a right-click / long-press on the target (secondary — e.g. shooting instead of capturing by moving), or a right-click / long-press on the piece itself (self). Touch screens also get a button. E.g. `{"input":"secondary","label":"Shoot","icon":"🎯"}`.
  - `interaction.input` *"primary" | "secondary" | "self"* **required** — primary: ordinary click or drag; secondary: right-click or long-press on the target; self: right-click or long-press on the piece itself. Default: `"secondary"`.
  - `interaction.label` *string* — Short name shown in hints and choices (e.g. "Shoot").
  - `interaction.hint` *string* — Hint shown while the piece is selected (default: how to use it).
  - `interaction.icon` *string* — Emoji or short symbol for hints and target markers.
- `animation` *object* — How moves of this rule are animated, overriding the piece's appearance.animations.move (e.g. a knight that slides for steps but jumps for leaps). Fields left out come from the piece.
  - `animation.style` *"slide" | "jump" | "fade" | "none"* — slide: glides; jump: arcs over the board; fade: disappears and reappears; none: instant.
  - `animation.durationMs` *integer (0–3000)*
  - `animation.speed` *number (0.1–10)* — Relative to the animation speed setting (2 = twice as fast). Ignored with durationMs.
  - `animation.easing` *"ease" | "linear" | "ease-in" | "ease-out" | "ease-in-out" | "bounce"*
- `when` *condition* — Per-candidate condition. Bindings: $piece, $owner, $origin, $destination, $path, $steps, $vector (this move's direction as an absolute [dx, dy], after symmetry and the player's orientation), $occupant, $rule, $state. To look at squares relative to the direction of movement, rotate a vector written like the rule's own with rotateAs, e.g. a xiangqi-style block for a leap written [1, 2]: cellEmpty(offset($origin, rotateAs([0, 1], from: [1, 2], to: $vector))) — never null when every vector of the rule is a rotation/mirror of `from`. Bindings: context `movement`.
- `enabledWhen` *condition* — Condition evaluated once per piece before generating (bindings: $piece, $owner, $origin, $state). Bindings: context `pieceStatic`.
- `tags` *list of string* — Labels on generated moves, e.g. "pawn_move", "double_step" (read by rules such as the fifty-move rule).
- `consumesTurn` *boolean* Default: `true`.
- `mandatory` *boolean* — Interpreted by rulesets (e.g. mandatory capture). Default: `false`.
- `choices` *list of object* — Choices the player makes with a move of this rule (e.g. which way to push, how far to jump, which bonus to take). Each combination is a separate legal move; the chosen values are $choice.<key> in onExecute. Players are asked when a destination has several.
- `choices[]` *object*
  - `choices[].key` *string* **required** — Name of the choice ($choice.<key>).
  - `choices[].prompt` *string* — Question shown to the player.
  - `choices[].options` *list of object* — The possible answers.
  - `choices[].options[]` *object*
    - `choices[].options[].value` *string | number | boolean* **required**
    - `choices[].options[].label` *string*
  - `choices[].optionsFrom` *expression of list<any>* — Computes the answers (a list: cells, pieces, piece types, numbers, text). Bindings: $piece, $owner, $origin, $destination, $captured, $state. Bindings: context `moveChoice`.
- `onExecute` *list of action primitive* — Actions executed when a move of this rule is committed or simulated (bindings: $piece, $owner, $player, $origin, $destination, $path, $captured, $action, $choice — the rule's chosen values by key —, $state). Bindings: context `move`.
- `region` *string* — Region name or owner role (e.g. "all", "promotion").
- `targets` *expression of list<cell>* — Expression producing candidate cells. Bindings: context `pieceStatic`.

### rule primitives (16)

Types: `actionFilter`, `addMovement`, `amend`, `disable`, `drawClaim`, `drop`, `endCondition`, `modifyMovement`, `pass`, `positionKey`, `royalPieces`, `royalSafety`, `transformation`, `triggers`, `variables`, `visibility`.

#### `actionFilter`

Filters the legal actions: onlyIfAny (mandatory captures), restrictTo, forbid.

- `key` *string* **required** — Identity for overriding/disabling.
- `description` *string*
- `mode` *"onlyIfAny" | "restrictTo" | "forbid"* **required**
- `match` *condition* **required** — Bindings: $action (kind, piece, from, to, tags, captures), $piece, $destination, $player. Bindings: context `condition`.

#### `addMovement`

Adds movement rules to matching pieces (castling, en passant, …).

- `key` *string* **required** — Identity for overriding/disabling.
- `description` *string*
- `pieces` *object* **required** — Pieces matching all given filters.
  - `pieces.types` *list of piece id*
  - `pieces.tags` *list of string | object* — Tags to match. A list matches any of them; an object combines "all" (AND), "any" (OR) and "none" (NOT). A trailing * matches a prefix ("role:*").
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string*
- `movementRules` *list of movement primitive* **required**

#### `amend`

Changes other rule entries without replacing them: adds a condition they need to apply and/or sets properties. Targets entries by key and/or every entry of whole rulesets.

- `key` *string* **required** — Identity for overriding/disabling.
- `description` *string*
- `rules` *list of string* — Keys of the rule entries to amend.
- `rulesets` *list of ruleset id* — Amend every entry defined in these rulesets.
- `triggers` *list of trigger id* — Triggers that also need `when` to hold before they fire (checked with the trigger's own bindings).
- `when` *condition* — The amended entries only apply while this holds. Bindings: $player (the player to act). Bindings: context `condition`.
- `set` *object* — Properties merged into each amended entry (its key and type stay).

#### `disable`

Removes an earlier entry with the same key.

- `key` *string* **required** — Identity for overriding/disabling.
- `description` *string*

#### `drawClaim`

A draw that the player to move may claim (also with an intended move).

- `key` *string* **required** — Identity for overriding/disabling.
- `description` *string*
- `condition` *condition* **required** — Bindings: $player (claimant). Bindings: context `endCondition`.
- `reason` *string* **required**

#### `drop`

Lets reserve pieces be placed on empty cells of a region.

- `key` *string* **required** — Identity for overriding/disabling.
- `description` *string*
- `pieces` *object* **required** — Pieces matching all given filters.
  - `pieces.types` *list of piece id*
  - `pieces.tags` *list of string | object* — Tags to match. A list matches any of them; an object combines "all" (AND), "any" (OR) and "none" (NOT). A trailing * matches a prefix ("role:*").
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string*
- `region` *string* Default: `"all"`.
- `when` *condition* — Bindings: $piece, $destination, $player. Bindings: context `condition`.
- `tags` *list of string*

#### `endCondition`

Ends the game (or eliminates a player) when a condition holds at a checkpoint.

- `key` *string* **required** — Identity for overriding/disabling.
- `description` *string*
- `checkpoint` *"afterAction"* Values: "afterAction". Default: `"afterAction"`.
- `priority` *integer* — Higher is evaluated first (checkmate before move-count draws). Default: `0`.
- `condition` *condition* **required** — Bindings: $player (the player to act — the one checkmated or stalemated), $lastPlayer (who made the last move), $opponents (the other active players). Bindings: context `endCondition`.
- `outcome` *object* **required**
  - `outcome.result` *"win" | "loss" | "draw" | "eliminate"* **required**
  - `outcome.players` *expression of player|list<player>* — Winners (win) / losers (loss, eliminate): a player or a list, e.g. $player, $lastPlayer or $opponents. Default: the others (win) / $player. Bindings: context `endCondition`.
- `reason` *string* **required**

#### `modifyMovement`

Patches matching movement rules of matching pieces (e.g. disable captures, change castling restrictions).

- `key` *string* **required** — Identity for overriding/disabling.
- `description` *string*
- `pieces` *object* **required** — Pieces matching all given filters.
  - `pieces.types` *list of piece id*
  - `pieces.tags` *list of string | object* — Tags to match. A list matches any of them; an object combines "all" (AND), "any" (OR) and "none" (NOT). A trailing * matches a prefix ("role:*").
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string*
- `rules` *list of string* — Rule ids to patch (default all).
- `ruleTags` *list of string*
- `set` *object* — Properties merged into each matched rule (objects such as capture are merged one level deep, so { capture: { outcome: "reserve" } } keeps each rule's capture target).
- `unset` *list of string*

#### `pass`

Allows passing.

- `key` *string* **required** — Identity for overriding/disabling.
- `description` *string*
- `when` *condition* — Bindings: $player. Bindings: context `condition`.

#### `positionKey`

Extra components of the repetition key (castling rights, en passant availability, …).

- `key` *string* **required** — Identity for overriding/disabling.
- `description` *string*
- `components` *list of object* **required**
- `components[]` *object*
  - `components[].name` *string* **required**
  - `components[].value` *expression of any* **required** Bindings: context `condition`.

#### `royalPieces`

Which pieces are royal (overrides the piece definitions' royal flag; e.g. Horde).

- `key` *string* **required** — Identity for overriding/disabling.
- `description` *string*
- `pieces` *object* **required** — Pieces matching all given filters.
  - `pieces.types` *list of piece id*
  - `pieces.tags` *list of string | object* — Tags to match. A list matches any of them; an object combines "all" (AND), "any" (OR) and "none" (NOT). A trailing * matches a prefix ("role:*").
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string*

#### `royalSafety`

Legality requirement on the mover's royal pieces after an action.

- `key` *string* **required** — Identity for overriding/disabling.
- `description` *string*
- `mode` *"all" | "one" | "atLeastOne" | "ignore" | "custom"* **required** — all: no royal may be attacked; one: the first (primary) royal; atLeastOne: some royal safe; ignore: no requirement; custom: only `condition`.
- `condition` *condition* — Additional legality condition evaluated after the action ($player = mover). Bindings: context `condition`.

#### `transformation`

Transforms a piece after it moves when a condition holds (promotion). Choices are expanded into separate legal actions.

- `key` *string* **required** — Identity for overriding/disabling.
- `description` *string*
- `pieces` *object* **required** — Pieces matching all given filters.
  - `pieces.types` *list of piece id*
  - `pieces.tags` *list of string | object* — Tags to match. A list matches any of them; an object combines "all" (AND), "any" (OR) and "none" (NOT). A trailing * matches a prefix ("role:*").
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string*
- `when` *condition* — Bindings: $piece, $owner, $origin, $destination (after the move), $captured, $tags. Bindings: context `transformation`.
- `options` *list of piece id*
- `optionTags` *list of string | object* — Also offer every piece type of the game whose tags match (after `options`, strongest first).
  - `optionTags.all` *list of string*
  - `optionTags.any` *list of string*
  - `optionTags.none` *list of string*
- `optionsFrom` *expression of list<pieceType>* Bindings: context `condition`.
- `mode` *"mandatory" | "optional" | "automatic" | "random"* Default: `"mandatory"`.
- `preserveState` *boolean* Default: `false`.
- `tag` *string* Default: `"promotion"`.

#### `triggers`

Activates triggers as part of the ruleset.

- `key` *string* **required** — Identity for overriding/disabling.
- `description` *string*
- `triggers` *list of trigger id* **required**

#### `variables`

Declares variables used by the ruleset.

- `key` *string* **required** — Identity for overriding/disabling.
- `description` *string*
- `variables` *list of object* **required**
- `variables[]` *object*
  - `variables[].key` *string* **required** — Variable name, unique within its scope.
  - `variables[].scope` *"game" | "player" | "team" | "piece" | "pieceType" | "cell" | "turn" | "event" | "trigger" | "engine" | "temporary"* — Scope (implied when declared inline on a piece/player/cell).
  - `variables[].type` *string* **required** — Value type: "integer", "number", "boolean", "string", "cell", "piece", "player", "list<…>", "any". Default: `"integer"`.
  - `variables[].default` *expression of any* — Initial value. May be an expression evaluated at initialisation. Bindings: context `initialization`.
  - `variables[].min` *number* — Minimum for numeric variables.
  - `variables[].max` *number* — Maximum for numeric variables.
  - `variables[].bounds` *"clamp" | "error"* — What happens when a write leaves [min, max]. Default: `"clamp"`.
  - `variables[].readOnly` *boolean* — Content actions may not modify it. Default: `false`.
  - `variables[].visibility` *"all" | "owner" | "team" | "none"* — Who may see the value (enforced in player views). Default: `"all"`.
  - `variables[].resetOn` *string* — Event type that resets it to its default, e.g. "turn.started".
  - `variables[].derived` *expression of any* — If set, the variable is computed from this pure expression and cannot be written. Bindings: context `derivedVariable`.
  - `variables[].label` *string* — Label shown in the UI.
  - `variables[].description` *string*
  - `variables[].display` *object*
    - `variables[].display.location` *string* — Where the UI shows it: "playerBar", "piece", "sidebar", "hidden". Default: `"hidden"`.
    - `variables[].display.format` *string* — Display format, e.g. "{value} Elo".
    - `variables[].display.icon` *string*

#### `visibility`

Fog of war: each player sees only some cells; other players' pieces elsewhere are hidden from them (in their view, online and in saves of their view). What a player sees comes only from their own pieces, so it never reveals more than they may know.

- `key` *string* **required** — Identity for overriding/disabling.
- `description` *string*
- `sight` *expression of string* — What a piece sees: "moves" — the cells it could move to or capture on (a rook sees along open lines up to the first piece, a pawn its pushes and both capture cells), respecting the piece's own movement rules, the board and obstructions; "distance" — every cell within `distance` of it. Or computed, e.g. "$params.fogSight". Also accepts: "moves", "distance". Default: `"moves"`. Bindings: context `condition`.
- `distance` *expression of integer* — For sight "distance": how far (in king steps) a piece sees. Default: `2`. Bindings: context `condition`.
- `overlay` *expression of boolean* — Draw fog over the cells a player cannot see (otherwise only the pieces there are hidden). Default: `true`. Bindings: context `condition`.
- `color` *string* — Fog colour (default a grey-blue).
- `opacity` *number (0.2–1)* — Fog opacity (default 0.82).
- `texture` *asset id* — A picture drawn as the fog (default generated clouds).
- `players` *list of string* — Players who play in the fog (default all).

### action primitives (77)

Types: `addCell`, `addLink`, `addTime`, `applyEffect`, `awardPoints`, `blockCell`, `call`, `capturePiece`, `changeOwner`, `createPiece`, `declareDraw`, `declareLoser`, `declareWinner`, `dropFromReserve`, `duplicatePiece`, `editRegion`, `eliminatePlayer`, `emitEvent`, `endGame`, `endTurn`, `fail`, `forEach`, `grantAbility`, `grantExtraTurn`, `highlightCell`, `if`, `let`, `modifyVariable`, `movePiece`, `notify`, `pauseClock`, `playAnimation`, `playSound`, `randomBranch`, `removeCell`, `removeEffect`, `removeLink`, `removePiece`, `removePoints`, `removeTime`, `repeat`, `requestBotMove`, `requestChoice`, `requestEvaluation`, `requestRankedMoves`, `restorePlayer`, `resumeClock`, `returnCaptured`, `revokeAbility`, `sequence`, `setCellInaccessible`, `setCellOwner`, `setClockSettings`, `setController`, `setCurrentPlayer`, `setEngineSettings`, `setPhase`, `setPieceProperty`, `setPlayerColor`, `setPlayerOrientation`, `setRelationship`, `setRuleEnabled`, `setTerrain`, `setTime`, `setTriggerEnabled`, `setTurnOrder`, `showEffectIndicator`, `showMessage`, `showVisual`, `skipTurn`, `startClock`, `stopClock`, `swapPieces`, `teleportPiece`, `toReserve`, `transformPiece`, `unblockCell`.

Every action also accepts `onFailure` ("abort" rolls back the whole chain, "skip" undoes only this action) and `comment`.

#### `addCell` (board)

Makes a potential cell (inside maxBounds) exist.

- `cell` *expression of cell* **required** — Cell.

#### `addLink` (board)

Creates a portal/adjacency: stepping from `from` by `vector` arrives at `to`.

- `from` *expression of cell* **required** — From.
- `to` *expression of cell* **required** — To.
- `vector` *expression of coordinate* **required** — Step vector.
- `bidirectional` *boolean* Default: `true`.

#### `addTime` (clock)

Adds time to a player's clock.

- `player` *expression of player* — Player.
- `seconds` *expression of number* **required** — Seconds.

#### `applyEffect` (piece)

Applies an effect to a piece, cell, player, team or the game.

- `effect` *effect id* **required**
- `targetKind` *"piece" | "cell" | "player" | "team" | "game"* Default: `"piece"`.
- `target` *expression of any* — Target (default $piece).
- `duration` *expression of integer|null* — Override duration.
- `stacks` *expression of integer* — Stacks to add.

#### `awardPoints` (player)

Adds points to a player variable (default "score").

- `player` *expression of player* — Player.
- `amount` *expression of number* **required** — Points.
- `key` *string* Default: `"score"`.

#### `blockCell` (board)

Blocks a cell (nothing may enter or pass).

- `cell` *expression of cell* **required** — Cell.

#### `call` (logic)

Runs a reusable action definition with arguments.

- `action` *action id* **required**
- `args` *map of expression of any*

#### `capturePiece` (piece)

Captures a piece: removed, put into the capturer's reserve, or converted.

- `piece` *expression of piece* **required** — Victim.
- `by` *expression of piece|null* — Capturing piece.
- `player` *expression of player|null* — Capturing player (default: owner of `by`, else $player).
- `outcome` *"remove" | "reserve" | "convert"* Default: `"remove"`.
- `reserveAs` *expression of pieceType|string|null* — Type the piece takes in the reserve: "current" (unchanged), "original" (its type before any promotion/transformation) or a computed piece type ($capturedPiece, $capturingPiece, $player; null = unchanged). Also accepts: "current", "original". Default: `"current"`.

#### `changeOwner` (piece)

Gives a piece to another player.

- `piece` *expression of piece* — Piece.
- `owner` *expression of player* **required** — New owner.

#### `createPiece` (piece)

Creates a piece on a cell (or in a reserve when no cell is given). The new piece is bound as `as` (default $created).

- `pieceType` *piece id*
- `pieceTypeFrom` *expression of pieceType|string* — Dynamic piece type (e.g. a random choice).
- `owner` *expression of player|null* — Owner (default $player).
- `cell` *expression of cell|null* — Cell.
- `ifOccupied` *"fail" | "replace" | "skip" | "nearestEmpty" | "randomEmpty"* — What to do if the target cell is occupied or missing. Default: `"fail"`.
- `as` *string* Default: `"created"`.

#### `declareDraw` (control)

Ends the game as a draw.

- `reason` *string* **required**

#### `declareLoser` (control)

Declares losers; with two players the other wins, otherwise the losers are eliminated.

- `players` *expression of player|list<player>* **required** — Loser(s).
- `reason` *string* **required**

#### `declareWinner` (control)

Declares the winners (others lose) and ends the game.

- `players` *expression of player|list<player>* **required** — Winner(s).
- `reason` *string* **required**

#### `dropFromReserve` (piece)

Places a reserve piece (or the first reserve piece of a type) on an empty cell.

- `piece` *expression of piece|null* — Reserve piece.
- `pieceType` *piece id*
- `player` *expression of player* — Reserve owner (default $player).
- `cell` *expression of cell* **required** — Cell.

#### `duplicatePiece` (piece)

Creates a copy of a piece (same type, owner and variables) on a cell.

- `piece` *expression of piece* — Original.
- `cell` *expression of cell* **required** — Where the copy goes.
- `ifOccupied` *"fail" | "replace" | "skip" | "nearestEmpty" | "randomEmpty"* — What to do if the target cell is occupied or missing. Default: `"nearestEmpty"`.
- `as` *string* Default: `"created"`.

#### `editRegion` (board)

Adds cells to or removes cells from a named region for the rest of the game.

- `region` *string* **required**
- `add` *expression of list<cell>* — Cells to add.
- `remove` *expression of list<cell>* — Cells to remove.

#### `eliminatePlayer` (player)

Eliminates a player (the game continues if the rules allow).

- `player` *expression of player* — Player.
- `reason` *string* Default: `"eliminated"`.

#### `emitEvent` (interaction)

Emits a custom event declared by the gamemode.

- `event` *string* **required**
- `payload` *map of expression of any*

#### `endGame` (control)

Ends the game without a winner (aborted).

- `reason` *string* **required**

#### `endTurn` (control)

Ends the current turn.

#### `fail` (logic)

Fails deliberately (aborts the chain unless onFailure is skip).

- `message` *string*

#### `forEach` (logic)

Runs actions for every element of a collection (bounded by the loop limit).

- `list` *expression of list<any>* **required** — Collection.
- `as` *string* Default: `"item"`.
- `actions` *list of action primitive* **required** — Actions.

#### `grantAbility` (player)

Gives an ability to a player.

- `player` *expression of player* — Player.
- `ability` *ability id* **required**

#### `grantExtraTurn` (control)

The player takes additional turn(s) after the current one.

- `player` *expression of player* — Player.
- `turns` *expression of integer* — Turns. Default: `1`.

#### `highlightCell` (interaction)

Highlights a cell.

- `text` *expression of string* — Text.
- `sound` *string*
- `animation` *string*
- `cell` *expression of cell|null* — Cell.
- `target` *expression of any* — Target.
- `color` *string*
- `players` *expression of any* — Recipients (default all).
- `durationMs` *integer*

#### `if` (logic)

Runs `then` if the condition holds, otherwise `else`.

- `condition` *condition* **required** — Condition.
- `then` *list of action primitive* **required** — Actions.
- `else` *list of action primitive* — Actions.

#### `let` (logic)

Stores temporary values (evaluated once, in order) for the following actions of the same list.

- `bindings` *map of expression of any* **required**

#### `modifyVariable` (logic)

Changes a variable of any scope: set, add, subtract, multiply, divide, min, max, clamp, reset, toggle, append, remove.

- `scope` *"game" | "player" | "team" | "piece" | "pieceType" | "cell" | "turn" | "trigger" | "engine"* **required**
- `key` *string* **required**
- `target` *expression of any* — Owner of the variable (piece/player/cell/…); defaults from context.
- `operation` *"set" | "add" | "subtract" | "multiply" | "divide" | "min" | "max" | "clamp" | "reset" | "toggle" | "append" | "remove"* Default: `"set"`.
- `value` *expression of any* — Operand.

#### `movePiece` (piece)

Moves a board piece to an empty cell (counts as a move of that piece).

- `piece` *expression of piece* — Piece (default $piece).
- `to` *expression of cell* **required** — Destination.
- `ifOccupied` *"fail" | "replace" | "skip" | "nearestEmpty" | "randomEmpty"* — What to do if the target cell is occupied or missing. Default: `"fail"`.

#### `notify` (interaction)

Shows a notification.

- `text` *expression of string* — Text.
- `sound` *string*
- `animation` *string*
- `cell` *expression of cell|null* — Cell.
- `target` *expression of any* — Target.
- `color` *string*
- `players` *expression of any* — Recipients (default all).
- `title` *expression of string* — A title shown above the text.
- `importance` *"info" | "important"* — Important messages are highlighted and shown longer. Default: `"important"`.
- `durationMs` *expression of integer* — How long it stays, in milliseconds (may be computed). Default: long enough to read, scaled by the player's settings. E.g. `8000`.
- `untilDismissed` *expression of boolean* — It stays until the player closes it (may be computed). Play is never blocked.

#### `pauseClock` (clock)

Pauses all clocks.

#### `playAnimation` (interaction)

Plays an animation (optionally on a cell).

- `text` *expression of string* — Text.
- `sound` *string*
- `animation` *string*
- `cell` *expression of cell|null* — Cell.
- `target` *expression of any* — Target.
- `color` *string*
- `players` *expression of any* — Recipients (default all).
- `durationMs` *integer*

#### `playSound` (interaction)

Plays a sound (asset or sound-set key).

- `text` *expression of string* — Text.
- `sound` *string*
- `animation` *string*
- `cell` *expression of cell|null* — Cell.
- `target` *expression of any* — Target.
- `color` *string*
- `players` *expression of any* — Recipients (default all).
- `durationMs` *integer*

#### `randomBranch` (logic)

Runs one branch chosen at random by weight (weights may be expressions).

- `branches` *list of object* **required**
- `branches[]` *object*
  - `branches[].weight` *expression of number* Default: `1`.
  - `branches[].actions` *list of action primitive* **required** — Actions.

#### `removeCell` (board)

Removes a cell; an occupant is removed first if ifOccupied is "removePiece".

- `cell` *expression of cell* **required** — Cell.
- `ifOccupied` *"fail" | "removePiece" | "skip"* Default: `"fail"`.

#### `removeEffect` (piece)

Removes an effect from its target.

- `effect` *effect id* **required**
- `targetKind` *"piece" | "cell" | "player" | "team" | "game"* Default: `"piece"`.
- `target` *expression of any* — Target.

#### `removeLink` (board)

Removes adjacency from a cell in a direction (also cancels static links).

- `from` *expression of cell* **required** — From.
- `vector` *expression of coordinate* **required** — Step vector.

#### `removePiece` (piece)

Removes a piece from the game (not a capture).

- `piece` *expression of piece* — Piece.

#### `removePoints` (player)

Subtracts points from a player variable (default "score").

- `player` *expression of player* — Player.
- `amount` *expression of number* **required** — Points.
- `key` *string* Default: `"score"`.

#### `removeTime` (clock)

Removes time (penalty).

- `player` *expression of player* — Player.
- `seconds` *expression of number* **required** — Seconds.

#### `repeat` (logic)

Repeats actions N times (bounded by the loop limit).

- `times` *expression of integer* **required** — Count.
- `actions` *list of action primitive* **required** — Actions.

#### `requestBotMove` (engine)

Asks the engine to play a move for a player.

- `player` *expression of player|null* — Player (default $player).
- `count` *expression of integer* — Number of ranked moves.
- `storeIn` *object*
  - `storeIn.scope` *"game" | "player" | "team" | "piece" | "pieceType" | "cell" | "turn" | "trigger" | "engine"* **required**
  - `storeIn.key` *string* **required**
  - `storeIn.target` *expression of any*

#### `requestChoice` (interaction)

Asks a player to choose; `then` runs after the answer with it bound as `storeAs`. Turn advancement waits for the answer.

- `player` *expression of player* — Who chooses (default $player).
- `kind` *"option" | "piece" | "cell" | "direction"* Default: `"option"`.
- `prompt` *string*
- `options` *expression of list<any>* **required** — Options (values; for piece/cell kinds: the selectable pieces/cells).
- `labels` *expression of list<string>* — Labels for options.
- `storeAs` *string* Default: `"choice"`.
- `then` *list of action primitive* **required** — Actions run after the choice.

#### `requestEvaluation` (engine)

Requests an engine evaluation of the position; the result is stored in a variable when it arrives (engine.analysis_completed).

- `player` *expression of player|null* — Player (default $player).
- `count` *expression of integer* — Number of ranked moves.
- `storeIn` *object*
  - `storeIn.scope` *"game" | "player" | "team" | "piece" | "pieceType" | "cell" | "turn" | "trigger" | "engine"* **required**
  - `storeIn.key` *string* **required**
  - `storeIn.target` *expression of any*

#### `requestRankedMoves` (engine)

Requests ranked moves; stored when they arrive.

- `player` *expression of player|null* — Player (default $player).
- `count` *expression of integer* — Number of ranked moves.
- `storeIn` *object*
  - `storeIn.scope` *"game" | "player" | "team" | "piece" | "pieceType" | "cell" | "turn" | "trigger" | "engine"* **required**
  - `storeIn.key` *string* **required**
  - `storeIn.target` *expression of any*

#### `restorePlayer` (player)

Restores an eliminated player.

- `player` *expression of player* — Player.

#### `resumeClock` (clock)

Resumes paused clocks.

#### `returnCaptured` (piece)

Returns a captured piece (default: the most recently captured piece of `owner`) to a cell.

- `piece` *expression of piece|null* — Captured piece.
- `owner` *expression of player* — Original owner (default $player).
- `cell` *expression of cell* **required** — Cell.
- `ifOccupied` *"fail" | "replace" | "skip" | "nearestEmpty" | "randomEmpty"* — What to do if the target cell is occupied or missing. Default: `"fail"`.

#### `revokeAbility` (player)

Removes an ability from a player.

- `player` *expression of player* — Player.
- `ability` *ability id* **required**

#### `sequence` (logic)

Runs actions in order.

- `actions` *list of action primitive* **required** — Actions.

#### `setCellInaccessible` (board)

Makes a cell temporarily inaccessible for a number of plies.

- `cell` *expression of cell* **required** — Cell.
- `plies` *expression of integer* **required** — Duration in plies.

#### `setCellOwner` (board)

Changes a cell's owner.

- `cell` *expression of cell* **required** — Cell.
- `owner` *expression of player|null* **required** — Owner.

#### `setClockSettings` (clock)

Changes increment and/or delay (for one player or all).

- `player` *expression of player|null* — Player (null = all).
- `incrementSeconds` *expression of number* — Increment.
- `delaySeconds` *expression of number* — Delay.

#### `setController` (player)

Changes who controls a player (human, bot, remote, automation).

- `player` *expression of player* — Player.
- `controller` *"human" | "bot" | "remote" | "automation" | "any"* **required**

#### `setCurrentPlayer` (control)

Makes a player act now (starts their turn).

- `player` *expression of player* **required** — Player.

#### `setEngineSettings` (engine)

Changes engine-scope variables of a player (target Elo, depth, node/time limits). The bot profile reads them.

- `player` *expression of player* — Player.
- `settings` *map of expression of any* **required** — Variable key → value, e.g. { "targetElo": 1500, "depth": 8 }.

#### `setPhase` (control)

Switches the control phase.

- `phase` *string* **required**

#### `setPieceProperty` (piece)

Changes a piece's display colour override.

- `piece` *expression of piece* — Piece.
- `color` *expression of string|null* — Colour override (null = owner's colour).

#### `setPlayerColor` (player)

Changes a player's colour.

- `player` *expression of player* — Player.
- `color` *expression of string* **required** — Colour.

#### `setPlayerOrientation` (player)

Changes the directions a player's relative movement uses (forward and right vectors), e.g. rotating a player's pawns.

- `player` *expression of player* — Player.
- `forward` *expression of coordinate* **required** — Forward vector, e.g. [0, 1].
- `right` *expression of coordinate* **required** — Right vector, e.g. [1, 0].

#### `setRelationship` (player)

Sets how `from` treats `to` (friendly, hostile, neutral, allied, temporarilyAllied, independent).

- `from` *expression of player* **required** — Player.
- `to` *expression of player* **required** — Other player.
- `relationship` *"friendly" | "hostile" | "neutral" | "allied" | "temporarilyAllied" | "independent"* **required**
- `mutual` *boolean* Default: `true`.

#### `setRuleEnabled` (control)

Enables or disables a ruleset rule by key.

- `rule` *string* **required**
- `enabled` *boolean* **required**

#### `setTerrain` (board)

Changes a cell's terrain.

- `cell` *expression of cell* **required** — Cell.
- `terrain` *expression of string|null* **required** — Terrain.

#### `setTime` (clock)

Sets a player's remaining time.

- `player` *expression of player* — Player.
- `seconds` *expression of number* **required** — Seconds.

#### `setTriggerEnabled` (control)

Enables or disables a trigger.

- `trigger` *string* **required**
- `enabled` *boolean* **required**

#### `setTurnOrder` (control)

Replaces the turn order.

- `players` *expression of list<player>* **required** — Players in order.

#### `showEffectIndicator` (interaction)

Shows an effect indicator on a target.

- `text` *expression of string* — Text.
- `sound` *string*
- `animation` *string*
- `cell` *expression of cell|null* — Cell.
- `target` *expression of any* — Target.
- `color` *string*
- `players` *expression of any* — Recipients (default all).
- `durationMs` *integer*

#### `showMessage` (interaction)

Shows a message to players.

- `text` *expression of string* — Text.
- `sound` *string*
- `animation` *string*
- `cell` *expression of cell|null* — Cell.
- `target` *expression of any* — Target.
- `color` *string*
- `players` *expression of any* — Recipients (default all).
- `title` *expression of string* — A title shown above the text.
- `importance` *"info" | "important"* — Important messages are highlighted and shown longer. Default: `"info"`.
- `durationMs` *expression of integer* — How long it stays, in milliseconds (may be computed). Default: long enough to read, scaled by the player's settings. E.g. `8000`.
- `untilDismissed` *expression of boolean* — It stays until the player closes it (may be computed). Play is never blocked.

#### `showVisual` (interaction)

Shows a visual (particles, highlight, projectile, image, floating text, pop-up, coin flip, ripple) for something that happened. It never changes the game, does not run while moves are simulated or searched by engines, and players who may not see the targets (hidden information) do not get it.

- `visual` *visual id* — A visual definition to use (the fields below override it).
- `style` *"burst" | "highlight" | "projectile" | "image" | "text" | "popup" | "flip" | "ripple"* — Kind of visual. Default: `"highlight"`.
- `color` *string* — Main colour (any CSS colour).
- `colors` *list of string* — Several colours (particles pick among them).
- `asset` *asset id* — Picture: an image, an SVG or an animated GIF (images, projectiles, pop-ups, particles).
- `size` *number (0.05–8)* — Size in cells. Default: `1`.
- `durationMs` *expression of integer* — How long it shows, in milliseconds (may be computed). Pop-ups and coin flips stay at least long enough to read. E.g. `1500`.
- `untilDismissed` *expression of boolean* — Pop-ups and coin flips stay until the player closes them (may be computed).
- `delayMs` *integer (0–10000)* — Wait before it starts (e.g. after the move animation). Default: `0`.
- `count` *integer (1–120)* — Number of particles (burst). Default: `18`.
- `spread` *number (0.1–6)* — How far particles fly, in cells (burst, ripple). Default: `1.2`.
- `shape` *"circle" | "square" | "star" | "spark"* — Particle shape (burst). Default: `"circle"`.
- `animation` *"pulse" | "appear" | "fade" | "spin" | "bounce" | "none"* — How a highlight or an image moves.
- `arc` *number (0–4)* — Height of a projectile's arc, in cells (0 = straight). Default: `0.3`.
- `position` *"center" | "top" | "bottom"* — Where a pop-up or coin flip appears over the board. Default: `"center"`.
- `faces` *list of object* — Faces of a coin flip (two or more).
- `faces[]` *object*
  - `faces[].value` *any* **required** — The result this face stands for (e.g. a player id); matched against `result`. E.g. `"white"`.
  - `faces[].label` *string* — Text on the face.
  - `faces[].color` *string* — Face colour.
  - `faces[].textColor` *string* — Text colour.
  - `faces[].asset` *asset id* — Picture on the face.
- `sound` *string* — Sound to play with it (a sound-set key such as capture, notify, check, or an asset).
- `at` *expression of any* — Targets: a piece, a cell, or a list of them (pieces are shown where they stand).
- `from` *expression of any* — Start of a projectile (a piece or a cell).
- `to` *expression of any* — End of a projectile (a piece or a cell).
- `text` *expression of string* — Text (may be computed, e.g. with format).
- `title` *expression of string* — Title (pop-ups, coin flips).
- `result` *expression of any* — The face a coin flip lands on (matched against the faces' values).
- `players` *expression of any* — Who sees it: a player or a list of players (default everyone allowed to see the targets).

#### `skipTurn` (control)

The player skips their next turn(s).

- `player` *expression of player* — Player.
- `turns` *expression of integer* — Turns. Default: `1`.

#### `startClock` (clock)

Starts a player's clock.

- `player` *expression of player* — Player.

#### `stopClock` (clock)

Stops a player's clock.

- `player` *expression of player* — Player.

#### `swapPieces` (piece)

Two board pieces exchange cells.

- `a` *expression of piece* **required** — First piece.
- `b` *expression of piece* **required** — Second piece.

#### `teleportPiece` (piece)

Moves a piece to any cell (does not count as a move unless countsAsMove).

- `piece` *expression of piece* — Piece.
- `to` *expression of cell* **required** — Destination.
- `ifOccupied` *"fail" | "replace" | "skip" | "nearestEmpty" | "randomEmpty"* — What to do if the target cell is occupied or missing. Default: `"fail"`.
- `countsAsMove` *boolean* Default: `false`.

#### `toReserve` (piece)

Puts a piece into a player's reserve (taking it off the board).

- `piece` *expression of piece* — Piece.
- `player` *expression of player* — Reserve owner (default the piece's owner).
- `changeOwner` *boolean* Default: `true`.
- `reserveAs` *expression of pieceType|string|null* — Type the piece takes in the reserve: "current" (unchanged), "original" (its type before any promotion/transformation) or a computed piece type ($capturedPiece, $capturingPiece, $player; null = unchanged). Also accepts: "current", "original". Default: `"current"`.

#### `transformPiece` (piece)

Changes a piece's type (promotion, evolution). preserveState keeps variables/effects.

- `piece` *expression of piece* — Piece.
- `to` *expression of pieceType|string* **required** — New type (expression; may be random).
- `preserveState` *boolean* Default: `true`.

#### `unblockCell` (board)

Unblocks a cell.

- `cell` *expression of cell* **required** — Cell.

### modifier primitives (14)

Types: `addMovementRules`, `appearance`, `blockCell`, `extraActions`, `grantAbility`, `immuneToCapture`, `materialValue`, `movementRange`, `ownership`, `preventAbilities`, `preventCapture`, `preventMovement`, `removeMovementRules`, `visibility`.

#### `addMovementRules` (movement)

Adds movement rules while active.

- `movementRules` *list of movement primitive* **required** — Rules added to the piece's own. Default: `[]`.
- `movementRules[]` *movement primitive* Bindings: context `movement`. See movement primitives.
- `pieces` *object* — Only pieces matching all given filters (for effects on players, teams or the game; ignored on a piece's own effect).
  - `pieces.types` *list of piece id* — Piece types.
  - `pieces.tags` *list of string | object* — Piece tags.
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string* — Owners (player ids).

Example: `{"type":"addMovementRules","movementRules":[{"type":"leap","vectors":[[1,2]],"symmetry":"rotate8"}]}`

#### `appearance` (appearance)

Changes how the piece looks while active (on top of its own appearance and overlays).

- `tint` *string* — Fill colour. E.g. `"#7fd3ff"`.
- `opacity` *number (0–1)* — 0 (invisible) to 1. E.g. `0.5`.
- `overlay` *string* — Drawn over the middle of the piece: an emoji or short text, or an image asset id (e.g. my_pack:asset/ice). E.g. `"❄️"`.
- `badge` *string* — Small corner badge text (a few characters). E.g. `"2"`.
- `pieces` *object* — Only pieces matching all given filters (for effects on players, teams or the game; ignored on a piece's own effect).
  - `pieces.types` *list of piece id* — Piece types.
  - `pieces.tags` *list of string | object* — Piece tags.
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string* — Owners (player ids).

Example: `{"type":"appearance","overlay":"❄️"}`

#### `blockCell` (board)

The target cell is blocked while active (nothing may enter or pass).

- `pieces` *object* — Only pieces matching all given filters (for effects on players, teams or the game; ignored on a piece's own effect).
  - `pieces.types` *list of piece id* — Piece types.
  - `pieces.tags` *list of string | object* — Piece tags.
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string* — Owners (player ids).

#### `extraActions` (turn)

More (or fewer) actions per turn for the affected player.

- `delta` *integer* — Actions added per turn. Default: `1`. E.g. `1`.
- `pieces` *object* — Only pieces matching all given filters (for effects on players, teams or the game; ignored on a piece's own effect).
  - `pieces.types` *list of piece id* — Piece types.
  - `pieces.tags` *list of string | object* — Piece tags.
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string* — Owners (player ids).

Example: `{"type":"extraActions","delta":1}`

#### `grantAbility` (abilities)

Gives an ability while active.

- `ability` *ability id* **required** — The ability.
- `pieces` *object* — Only pieces matching all given filters (for effects on players, teams or the game; ignored on a piece's own effect).
  - `pieces.types` *list of piece id* — Piece types.
  - `pieces.tags` *list of string | object* — Piece tags.
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string* — Owners (player ids).

#### `immuneToCapture` (movement)

The piece cannot be captured.

- `pieces` *object* — Only pieces matching all given filters (for effects on players, teams or the game; ignored on a piece's own effect).
  - `pieces.types` *list of piece id* — Piece types.
  - `pieces.tags` *list of string | object* — Piece tags.
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string* — Owners (player ids).

#### `materialValue` (value)

Changes the piece's material value (engines, bots, analysis, material display). Applied in order: set, then multiplier, then delta; never below 0.

- `set` *number (0–…)* — Replaces the value (0 = worth nothing; no AI gains anything by taking it). E.g. `0`.
- `multiplier` *number (0–…)* — Multiplies the value. E.g. `2`.
- `delta` *number* — Adds to the value (negative subtracts). E.g. `3`.
- `pieces` *object* — Only pieces matching all given filters (for effects on players, teams or the game; ignored on a piece's own effect).
  - `pieces.types` *list of piece id* — Piece types.
  - `pieces.tags` *list of string | object* — Piece tags.
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string* — Owners (player ids).

Example: `{"type":"materialValue","set":0}`

#### `movementRange` (movement)

Changes how far sliding moves reach.

- `delta` *integer* — Cells added to (or, negative, removed from) every sliding move's range. Default: `-1`. E.g. `-1`.
- `max` *integer (1–…)* — Caps sliding range at this many cells. E.g. `2`.
- `pieces` *object* — Only pieces matching all given filters (for effects on players, teams or the game; ignored on a piece's own effect).
  - `pieces.types` *list of piece id* — Piece types.
  - `pieces.tags` *list of string | object* — Piece tags.
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string* — Owners (player ids).

Example: `{"type":"movementRange","max":2}`

#### `ownership` (control)

Temporary control: the piece belongs to another player while active (the original owner is restored when it ends).

- `player` *expression of player* **required** — The new owner. Bindings: context `condition`. E.g. `"$player"`.
- `pieces` *object* — Only pieces matching all given filters (for effects on players, teams or the game; ignored on a piece's own effect).
  - `pieces.types` *list of piece id* — Piece types.
  - `pieces.tags` *list of string | object* — Piece tags.
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string* — Owners (player ids).

Example: `{"type":"ownership","player":"$player"}`

#### `preventAbilities` (abilities)

No abilities can be used while active.

- `pieces` *object* — Only pieces matching all given filters (for effects on players, teams or the game; ignored on a piece's own effect).
  - `pieces.types` *list of piece id* — Piece types.
  - `pieces.tags` *list of string | object* — Piece tags.
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string* — Owners (player ids).

#### `preventCapture` (movement)

The piece moves but cannot capture.

- `pieces` *object* — Only pieces matching all given filters (for effects on players, teams or the game; ignored on a piece's own effect).
  - `pieces.types` *list of piece id* — Piece types.
  - `pieces.tags` *list of string | object* — Piece tags.
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string* — Owners (player ids).

#### `preventMovement` (movement)

The piece cannot move (it can still be captured).

- `pieces` *object* — Only pieces matching all given filters (for effects on players, teams or the game; ignored on a piece's own effect).
  - `pieces.types` *list of piece id* — Piece types.
  - `pieces.tags` *list of string | object* — Piece tags.
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string* — Owners (player ids).

#### `removeMovementRules` (movement)

Removes movement rules (by rule id or rule tag) while active.

- `ids` *list of string* — Movement rule ids. E.g. `["double_step"]`.
- `tags` *list of string* — Movement rule tags. E.g. `["capture"]`.
- `pieces` *object* — Only pieces matching all given filters (for effects on players, teams or the game; ignored on a piece's own effect).
  - `pieces.types` *list of piece id* — Piece types.
  - `pieces.tags` *list of string | object* — Piece tags.
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string* — Owners (player ids).

Example: `{"type":"removeMovementRules","ids":["double_step"]}`

#### `visibility` (appearance)

Hides the piece from other players' view (it still plays by the rules; engines still see it).

- `hiddenFrom` *"opponents" | "everyone"* — Who does not see it on the board (test mode always shows it, faded). Default: `"opponents"`.
- `pieces` *object* — Only pieces matching all given filters (for effects on players, teams or the game; ignored on a piece's own effect).
  - `pieces.types` *list of piece id* — Piece types.
  - `pieces.tags` *list of string | object* — Piece tags.
    - `pieces.tags.all` *list of string*
    - `pieces.tags.any` *list of string*
    - `pieces.tags.none` *list of string*
  - `pieces.players` *list of string* — Owners (player ids).

Example: `{"type":"visibility","hiddenFrom":"opponents"}`

### region primitives (8)

Types: `cells`, `diagonal`, `difference`, `file`, `intersection`, `rank`, `rect`, `union`.

#### `cells`

An explicit list of cells.

- `cells` *list of string | list of integer* **required**
- `cells[]` *string | list of integer*

#### `diagonal`

The diagonal through a cell: "main" (↗) or "anti" (↖).

- `through` *string | list of integer* **required**
- `direction` *"main" | "anti"* Default: `"main"`.

#### `difference`

Cells of `base` that are not in any of `subtract`.

- `base` *string | object* **required**
- `subtract` *list of string | object* **required**
- `subtract[]` *string | object*

#### `file`

All cells of a file (column), by letter ("e") or 1-based number.

- `file` *string | integer (1–…)* **required**

#### `intersection`

Cells in all of the listed regions.

- `regions` *list of string | object* **required**
- `regions[]` *string | object*

#### `rank`

All cells of a rank (row). Ranks are numbered from 1 at y = 0.

- `rank` *integer (1–…)* **required**

#### `rect`

All cells in the rectangle spanned by two corner cells (inclusive).

- `from` *string | list of integer* **required**
- `to` *string | list of integer* **required**

#### `union`

Cells in any of the listed regions.

- `regions` *list of string | object* **required**
- `regions[]` *string | object*

### placement primitives (3)

Types: `mirror`, `random`, `shuffle`.

#### `mirror`

Copies the pieces placed so far for one player to another player.

- `from` *string* **required**
- `to` *string* **required**
- `transform` *"flipRank" | "flipFile" | "rotate180"* Default: `"flipRank"`.

#### `random`

Places pieces on random empty cells.

- `owner` *string* **required**
- `pieceType` *piece id*
- `weighted` *list of object*
- `weighted[]` *object*
  - `weighted[].pieceType` *piece id* **required**
  - `weighted[].weight` *number (0–…)* **required**
- `count` *expression of integer* Default: `1`.
- `region` *string* — Region or owner role.
- `cells` *expression of list<cell>|list<string>*
- `mirror` *object*
  - `mirror.owner` *string* **required**
  - `mirror.transform` *"flipRank" | "flipFile" | "rotate180"* Default: `"flipRank"`.

#### `shuffle`

Assigns piece types to cells in random order until the constraint holds.

- `owner` *string* **required**
- `pieces` *list of piece id* **required**
- `cells` *list of string | list of integer* **required**
- `cells[]` *string | list of integer*
- `constraint` *expression of boolean* — Bindings: $assignment (cell id → piece type id), $cells (list<cell>), $order (piece type per cell, in cell order). Bindings: context `generator`.
- `maxAttempts` *integer (1–100000)* Default: `10000`.
- `mirror` *object*
  - `mirror.owner` *string* **required**
  - `mirror.transform` *"flipRank" | "flipFile" | "rotate180"* Default: `"flipRank"`.

## 5. Conditions

- A condition is a boolean expression, or a condition object { "type": "<condition type>", … } from the Conditions list (e.g. { "type": "pieceType", "pieceType": "standard:piece/pawn" }), or a list of them (all must hold), or { "type": "expression", "value": <boolean expression> }.

Types: `all`, `any`, `anyPiece`, `cellContains`, `cellEmpty`, `cellExists`, `cellInRegion`, `cellOccupied`, `cellsAdjacent`, `cellThreatened`, `check`, `checkmate`, `clockExpired`, `compare`, `countPieces`, `currentPlayer`, `currentTeam`, `deadPosition`, `distance`, `everyPiece`, `exactly`, `expression`, `gamePhase`, `lastCapture`, `legalActionCount`, `lineOfSight`, `movementPathClear`, `moveNumber`, `movesSinceCapture`, `movesSinceReset`, `noLegalActions`, `none`, `not`, `pathClear`, `pathContains`, `pieceAt`, `pieceColor`, `pieceCount`, `pieceExists`, `pieceHasCaptured`, `pieceHasEffect`, `pieceHasLegalMove`, `pieceHasMoved`, `pieceHasTag`, `pieceInRegion`, `pieceOwner`, `pieceProtected`, `pieceThreatened`, `pieceType`, `pieceVariable`, `playerEliminated`, `plyNumber`, `positionRepetition`, `previousMove`, `ref`, `scoreThreshold`, `stalemate`, `turnNumber`.

#### `all` (logic)

All conditions are true.

- `conditions` *list of condition* **required** — Conditions.

#### `any` (logic)

At least one condition is true.

- `conditions` *list of condition* **required** — Conditions.

#### `anyPiece` (logic)

Some selected piece satisfies the condition (bound as $item or `as`).

- `pieces` *expression of list<piece>* — Pieces (default: all pieces on the board).
- `as` *string* Default: `"item"`.
- `condition` *condition* **required**

#### `cellContains` (board)

The cell contains a particular piece or a piece of a type.

- `cell` *expression of cell|null* **required** — Cell.
- `piece` *expression of piece|null* — Piece.
- `pieceType` *piece id*

#### `cellEmpty` (board)

The cell exists and is empty.

- `cell` *expression of cell|null* **required** — Cell.

#### `cellExists` (board)

The cell exists.

- `cell` *expression of cell|null* **required** — Cell.

#### `cellInRegion` (board)

The cell is in a region (role names via `player`).

- `cell` *expression of cell|null* **required** — Cell.
- `region` *expression of string* **required** — Region.
- `player` *expression of player|null* — Player for roles.

#### `cellOccupied` (board)

The cell is occupied (optionally by a given player's piece).

- `cell` *expression of cell|null* **required** — Cell.
- `by` *expression of player|null* — Owner filter.

#### `cellsAdjacent` (board)

Two cells touch.

- `a` *expression of cell* **required** — Cell.
- `b` *expression of cell* **required** — Cell.
- `diagonal` *boolean* Default: `true`.

#### `cellThreatened` (board)

The cell is attacked (by `by`, or by enemies of `perspective`).

- `cell` *expression of cell|null* **required** — Cell.
- `by` *expression of any* — Attackers.
- `perspective` *expression of player|null* — Perspective player.

#### `check` (game)

The player's royal piece is attacked.

- `player` *expression of player|null* — Player (default $player).

#### `checkmate` (game)

The player is in check and has no legal action.

- `player` *expression of player|null* — Player (default $player).

#### `clockExpired` (game)

The player's clock reached zero.

- `player` *expression of player|null* — Player (default $player).

#### `compare` (logic)

Compares two expressions.

- `left` *expression of any* **required** — Left.
- `operator` *"equal" | "notEqual" | "greater" | "greaterOrEqual" | "less" | "lessOrEqual"* — Comparison operator. Default: `"equal"`.
- `right` *expression of any* **required** — Right.

Example: `{"type":"compare","left":"$piece.moveCount","operator":"equal","right":0}`

#### `countPieces` (logic)

Compares the number of matching pieces on the board.

- `owner` *expression of player|null* — Owner.
- `pieceType` *piece id*
- `tag` *expression of string|null* — Tag.
- `region` *expression of string|null* — Region (role names via owner).
- `operator` *"equal" | "notEqual" | "greater" | "greaterOrEqual" | "less" | "lessOrEqual"* — Comparison operator. Default: `"equal"`.
- `value` *expression of any* **required** — Value to compare with.

#### `currentPlayer` (game)

The player to act is `player`.

- `player` *expression of player|null* — Player (default $player).

#### `currentTeam` (game)

The player to act belongs to the team.

- `team` *expression of string* **required** — Team id.

#### `deadPosition` (game)

The position is dead according to a content-defined reusable condition (e.g. standard insufficient material). Detection is only as complete as that definition.

- `definition` *condition id* **required**
- `args` *object*

#### `distance` (board)

Compares the distance between two cells.

- `from` *expression of cell* **required** — From.
- `to` *expression of cell* **required** — To.
- `metric` *"chebyshev" | "manhattan" | "euclidean" | "file" | "rank"* Default: `"chebyshev"`.
- `operator` *"equal" | "notEqual" | "greater" | "greaterOrEqual" | "less" | "lessOrEqual"* — Comparison operator. Default: `"equal"`.
- `value` *expression of any* **required** — Value to compare with.

#### `everyPiece` (logic)

Every selected piece satisfies the condition.

- `pieces` *expression of list<piece>* — Pieces (default: all pieces on the board).
- `as` *string* Default: `"item"`.
- `condition` *condition* **required**

#### `exactly` (logic)

Exactly N of the listed conditions are true (e.g. exactly 1 of 2: one or the other, not both).

- `count` *expression of integer* **required** — How many of the conditions must be true (exactly). Default: `1`. E.g. `1`.
- `conditions` *list of condition* **required** — Conditions. Default: `[true,false]`. E.g. `[{"type":"check","player":"$player"},{"type":"pieceHasMoved","piece":"$piece"}]`.

#### `expression` (logic)

A boolean expression.

- `value` *expression of boolean* **required** — Boolean expression.

#### `gamePhase` (game)

The control phase is one of the given phases.

- `phases` *list of string* **required**

#### `lastCapture` (game)

A capture has happened (optionally by `player`).

- `player` *expression of player|null* — Capturing player.

#### `legalActionCount` (game)

Compares the number of legal actions of a player.

- `player` *expression of player|null* — Player (default $player).
- `operator` *"equal" | "notEqual" | "greater" | "greaterOrEqual" | "less" | "lessOrEqual"* — Comparison operator. Default: `"equal"`.
- `value` *expression of any* **required** — Value to compare with.

#### `lineOfSight` (board)

Two cells are aligned with nothing between them.

- `from` *expression of cell* **required** — From.
- `to` *expression of cell* **required** — To.

#### `movementPathClear` (board)

Alias of pathClear for the movement's $path.

#### `moveNumber` (game)

Compares the full-move number.

- `operator` *"equal" | "notEqual" | "greater" | "greaterOrEqual" | "less" | "lessOrEqual"* — Comparison operator. Default: `"equal"`.
- `value` *expression of any* **required** — Value to compare with.

#### `movesSinceCapture` (game)

Compares the number of actions since the last capture.

- `operator` *"equal" | "notEqual" | "greater" | "greaterOrEqual" | "less" | "lessOrEqual"* — Comparison operator. Default: `"greaterOrEqual"`.
- `value` *expression of integer* **required** — Plies.

#### `movesSinceReset` (game)

Compares the number of actions since one carrying any reset tag (e.g. capture, pawn_move).

- `tags` *list of string* **required**
- `operator` *"equal" | "notEqual" | "greater" | "greaterOrEqual" | "less" | "lessOrEqual"* — Comparison operator. Default: `"greaterOrEqual"`.
- `value` *expression of integer* **required** — Plies.

#### `noLegalActions` (game)

The player has no legal action.

- `player` *expression of player|null* — Player (default $player).

#### `none` (logic)

No condition is true.

- `conditions` *list of condition* **required** — Conditions.

#### `not` (logic)

Negation.

- `condition` *condition* **required**

#### `pathClear` (board)

Every cell of the path is empty (default: the movement's $path).

- `cells` *expression of list<cell>* — Cells.

#### `pathContains` (board)

Compares the number of pieces on the path cells matching owner/type.

- `cells` *expression of list<cell>* — Cells (default $path).
- `owner` *expression of player|null* — Owner.
- `pieceType` *piece id*
- `operator` *"equal" | "notEqual" | "greater" | "greaterOrEqual" | "less" | "lessOrEqual"* — Comparison operator. Default: `"greaterOrEqual"`.
- `value` *expression of integer* — Count. Default: `1`.

#### `pieceAt` (piece)

The piece is on the cell.

- `piece` *expression of piece|null* — Piece (default $piece).
- `cell` *expression of cell|null* **required** — Cell.

#### `pieceColor` (piece)

The piece has the display colour.

- `piece` *expression of piece|null* — Piece (default $piece).
- `color` *expression of string* **required** — Colour.

#### `pieceCount` (board)

Compares the number of pieces on the board matching the filters.

- `owner` *expression of player|null* — Owner.
- `pieceType` *piece id*
- `tag` *expression of string|null* — Tag.
- `region` *expression of string|null* — Region.
- `operator` *"equal" | "notEqual" | "greater" | "greaterOrEqual" | "less" | "lessOrEqual"* — Comparison operator. Default: `"equal"`.
- `value` *expression of any* **required** — Value to compare with.

#### `pieceExists` (piece)

The piece exists on the board.

- `piece` *expression of piece|null* — Piece (default $piece).

#### `pieceHasCaptured` (piece)

The piece has captured at least once.

- `piece` *expression of piece|null* — Piece (default $piece).

#### `pieceHasEffect` (piece)

The piece carries the effect.

- `piece` *expression of piece|null* — Piece (default $piece).
- `effect` *effect id* **required**

#### `pieceHasLegalMove` (piece)

The piece has at least one legal action (for its owner).

- `piece` *expression of piece|null* — Piece (default $piece).

#### `pieceHasMoved` (piece)

The piece has moved at least once.

- `piece` *expression of piece|null* — Piece (default $piece).

#### `pieceHasTag` (piece)

The piece type matches the tags: a list with mode any (default) or all, or a {all, any, none} match. A trailing * matches a namespace prefix.

- `piece` *expression of piece|null* — Piece (default $piece).
- `tags` *list of string | object* **required** — Tags to match. A list matches any of them; an object combines "all" (AND), "any" (OR) and "none" (NOT). A trailing * matches a prefix ("role:*").
  - `tags.all` *list of string*
  - `tags.any` *list of string*
  - `tags.none` *list of string*
- `mode` *"any" | "all"* Default: `"any"`.

#### `pieceInRegion` (piece)

The piece is inside a region (role names resolved via the owner).

- `piece` *expression of piece|null* — Piece (default $piece).
- `region` *expression of string* **required** — Region name or role.

Example: `{"type":"pieceInRegion","piece":"$movingPiece","region":"pawnStart"}`

#### `pieceOwner` (piece)

The piece belongs to the player.

- `piece` *expression of piece|null* — Piece (default $piece).
- `player` *expression of player|null* — Player (default $player).

#### `pieceProtected` (piece)

A friendly piece defends the piece.

- `piece` *expression of piece|null* — Piece (default $piece).

#### `pieceThreatened` (piece)

An enemy attacks the piece.

- `piece` *expression of piece|null* — Piece (default $piece).

#### `pieceType` (piece)

The piece is of one of the types.

- `piece` *expression of piece|null* — Piece (default $piece).
- `types` *list of piece id* **required**

#### `pieceVariable` (piece)

Compares a piece variable.

- `piece` *expression of piece|null* — Piece (default $piece).
- `key` *string* **required**
- `operator` *"equal" | "notEqual" | "greater" | "greaterOrEqual" | "less" | "lessOrEqual"* — Comparison operator. Default: `"equal"`.
- `value` *expression of any* **required** — Value to compare with.

#### `playerEliminated` (game)

The player is no longer active.

- `player` *expression of player|null* — Player (default $player).

#### `plyNumber` (game)

Compares the number of committed actions.

- `operator` *"equal" | "notEqual" | "greater" | "greaterOrEqual" | "less" | "lessOrEqual"* — Comparison operator. Default: `"equal"`.
- `value` *expression of any* **required** — Value to compare with.

#### `positionRepetition` (game)

Compares how often the current position has occurred.

- `operator` *"equal" | "notEqual" | "greater" | "greaterOrEqual" | "less" | "lessOrEqual"* — Comparison operator. Default: `"greaterOrEqual"`.
- `value` *expression of integer* **required** — Count.

#### `previousMove` (game)

The last committed action matches the filters (player, piece type, tag, destination).

- `player` *expression of player|null* — Player.
- `pieceType` *piece id*
- `tag` *string*
- `to` *expression of cell|null* — Destination.

#### `ref` (logic)

A reusable condition definition (with arguments).

- `condition` *condition id* **required**
- `args` *map of expression of any*

#### `scoreThreshold` (game)

Compares a player variable (default key "score") with a threshold.

- `player` *expression of player|null* — Player (default $player).
- `key` *string* Default: `"score"`.
- `operator` *"equal" | "notEqual" | "greater" | "greaterOrEqual" | "less" | "lessOrEqual"* — Comparison operator. Default: `"greaterOrEqual"`.
- `value` *expression of any* **required** — Threshold.

#### `stalemate` (game)

The player is not in check and has no legal action.

- `player` *expression of player|null* — Player (default $player).

#### `turnNumber` (game)

Compares the turn number.

- `operator` *"equal" | "notEqual" | "greater" | "greaterOrEqual" | "less" | "lessOrEqual"* — Comparison operator. Default: `"equal"`.
- `value` *expression of any* **required** — Value to compare with.

## 6. Expressions

- Wherever a field accepts an expression (marked "expression of <type>"), write a literal, a reference "$name.field.field" (e.g. "$piece.owner", "$state.ply"; "$$x" is the literal string "$x"), an operation { "op": "<operator>", …parameters }, or a list/object whose values are expressions.
- Which $names exist depends on the expression's context (see Contexts). Fields of objects ($piece.x, $cell.x, …) are listed under Facts. Expressions are type-checked when the pack loads.
- Random operators are only allowed in effectful contexts (triggers, actions, initial values), never in movement rules or conditions.

85 operators in 10 categories: board, collection, compare, literal, logic, math, meta, random, state, text. Parameters marked *list* take a list of expressions; *body* is evaluated per element (with the element bound to the name given in `as`); *literal* is a plain JSON value.

### board operators

- **`adjacent`** → *boolean* — True if two cells touch (orthogonally, or also diagonally when `diagonal` is true).
  - `a` *cell* **required** — First cell.
  - `b` *cell* **required** — Second cell.
  - `diagonal` *literal* *boolean* — Count diagonal contact. Default: `true`.
- **`attackers`** → *list<piece>* — Pieces attacking the cell.
  - `cell` *cell* **required** — Cell.
  - `by` *player|null|list<player>* — Attacking player(s). Default: every player hostile to `perspective`.
  - `perspective` *player|null* — Player whose enemies attack (default: the player to act).
- **`cell`** → *cell|null* — Cell at a coordinate or with an ID; null if it does not exist.
  - `at` *coordinate* — [x, y] coordinate.
  - `id` *string* — Cell ID (e.g. "e4").
- **`cellsBetween`** → *list<cell>|null* — Cells strictly between two aligned cells (rank, file or diagonal); null if not aligned.
  - `from` *cell* **required** — First cell.
  - `to` *cell* **required** — Second cell.
- **`cellsWithin`** → *list<cell>* — Existing cells within a distance of a cell (excluding the cell itself unless includeSelf).
  - `cell` *cell* **required** — Centre.
  - `distance` *integer* **required** — Radius.
  - `metric` *literal* *"chebyshev" | "manhattan"* — Metric. Default: `"chebyshev"`.
  - `includeSelf` *literal* *boolean* — Include the centre. Default: `false`.
- **`coordinate`** → *coordinate* — [x, y] of a cell.
  - `cell` *cell* **required** — Cell.
- **`distance`** → *integer* — Distance between two cells/coordinates (geometric, ignoring wrapping).
  - `from` *cell|coordinate* **required** — First cell or coordinate.
  - `to` *cell|coordinate* **required** — Second cell or coordinate.
  - `metric` *literal* *"chebyshev" | "manhattan" | "euclidean" | "file" | "rank"* — Metric (chebyshev = king steps). Default: `"chebyshev"`.
- **`inRegion`** → *boolean* — True if the cell belongs to the region (role names resolved via `player`).
  - `cell` *cell|null* **required** — Cell.
  - `region` *string* **required** — Region name or player role.
  - `player` *player|null* — Player for role-name resolution.
- **`lineOfSight`** → *boolean* — True if two cells are aligned and every cell between them exists and is empty.
  - `from` *cell* **required** — First cell.
  - `to` *cell* **required** — Second cell.
- **`neighbors`** → *list<cell>* — Existing cells adjacent to a cell (orthogonal, plus diagonal when `diagonal` is true), following wrapping and links.
  - `cell` *cell* **required** — Cell.
  - `diagonal` *literal* *boolean* — Include diagonals. Default: `true`.
- **`offset`** → *cell|null* — Cell reached from `cell` by an absolute vector (respecting wrapping and links); null if none.
  - `cell` *cell* **required** — Origin cell.
  - `vector` *coordinate* **required** — [dx, dy].
- **`pathClear`** → *boolean* — True if every cell of the list exists and is empty (e.g. a movement's $path).
  - `cells` *list<cell>* **required** — Cells.
- **`regionCells`** → *list<cell>* — Cells of a named board region. With `player`, role names (e.g. "promotion") are resolved through the player's region mapping.
  - `region` *string* **required** — Region name or player role.
  - `player` *player|null* — Player for role-name resolution.
- **`relativeVector`** → *coordinate* — Converts a [right, forward] vector in a player's orientation to an absolute [dx, dy].
  - `player` *player* **required** — Player whose orientation is used.
  - `vector` *coordinate* **required** — [right, forward].
- **`rotateAs`** → *coordinate|null* — Rotates (or mirrors) `vector` exactly the way `from` is rotated (or mirrored) to give `to`. In a symmetric movement rule $vector is the move being made, so with `from` = the vector as written in the rule and `to` = $vector, this turns a vector you write once — e.g. [0, 1], "one step ahead" — to point the same way as each move. Xiangqi horse: the leg cell is offset($origin, rotateAs([0, 1], from: [1, 2], to: $vector)) for a leap written as [1, 2]. The result is null only if `to` is not a rotation or mirror image of `from`; inside a movement rule where every vector is one of those images, it is never null (no warning).
  - `vector` *coordinate* **required** — The vector to turn, written the same way as `from` (e.g. [0, 1] = one step in the rule's own direction).
  - `from` *coordinate* **required** — A vector as written in the rule (e.g. [1, 2]).
  - `to` *coordinate* **required** — The same vector after the rule's symmetry turned it — usually $vector, the move being made.
  - Example: `{"op":"rotateAs","vector":[0,1],"from":[1,2],"to":[-2,1]}`
- **`threatened`** → *boolean* — True if the cell is attacked (threat rules, pseudo-legal) by the given players or by the enemies of `perspective`.
  - `cell` *cell* **required** — Cell.
  - `by` *player|null|list<player>* — Attacking player(s). Default: every player hostile to `perspective`.
  - `perspective` *player|null* — Player whose enemies attack (default: the player to act).

### collection operators

- **`all`** → *boolean* — True if every element satisfies `where` (true for an empty list).
  - `list` *list<any>* **required** — The collection.
  - `as` *literal* *string* — Name bound to each element (default "item"; "$index" is also bound). Default: `"item"`.
  - `where` *body* *boolean* **required** — Predicate.
- **`any`** → *boolean* — True if some element satisfies `where`.
  - `list` *list<any>* **required** — The collection.
  - `as` *literal* *string* — Name bound to each element (default "item"; "$index" is also bound). Default: `"item"`.
  - `where` *body* *boolean* **required** — Predicate.
- **`at`** → *any* — Element at a zero-based index (negative counts from the end) or null.
  - `list` *list<any>* **required** — Collection.
  - `index` *integer* **required** — Index.
- **`concat`** → *list<any>* — Concatenates lists (keeps duplicates).
  - `lists` *list* *list<any>* **required** — Lists.
- **`contains`** → *boolean* — True if the list contains the value.
  - `list` *list<any>* **required** — Collection.
  - `value` *any* **required** — Value to look for.
- **`count`** → *integer* — Number of elements (optionally only those matching `where`).
  - `list` *list<any>* **required** — The collection.
  - `as` *literal* *string* — Name bound to each element (default "item"; "$index" is also bound). Default: `"item"`.
  - `where` *body* *boolean* — Optional predicate.
- **`difference`** → *list<any>* — Elements of the first list not present in any other list.
  - `lists` *list* *list<any>* **required** — Lists.
- **`filter`** → *any* — Elements for which `where` is true.
  - `list` *list<any>* **required** — The collection.
  - `as` *literal* *string* — Name bound to each element (default "item"; "$index" is also bound). Default: `"item"`.
  - `where` *body* *boolean* **required** — Predicate.
  - Example: `{"op":"filter","list":"$owner.pieces","as":"p","where":{"op":"eq","args":["$p.type","standard:piece/pawn"]}}`
- **`first`** → *any* — First element or null.
  - `list` *list<any>* **required** — Collection.
- **`get`** → *any* — Reads a field of an object or reference by (dynamic) name.
  - `object` *any* **required** — Object or reference.
  - `key` *string* **required** — Field name.
- **`indexOf`** → *integer* — Index of the value in the list, or -1.
  - `list` *list<any>* **required** — Collection.
  - `value` *any* **required** — Value.
- **`intersection`** → *list<any>* — Elements present in every list.
  - `lists` *list* *list<any>* **required** — Lists.
- **`last`** → *any* — Last element or null.
  - `list` *list<any>* **required** — Collection.
- **`map`** → *list<any>* — Transforms each element with `value`.
  - `list` *list<any>* **required** — The collection.
  - `as` *literal* *string* — Name bound to each element (default "item"; "$index" is also bound). Default: `"item"`.
  - `value` *body* *any* **required** — Transformation.
- **`range`** → *list<integer>* — Integers from `from` (inclusive) to `to` (exclusive) by `step`.
  - `from` *integer* — Start. Default: `0`.
  - `to` *integer* **required** — End (exclusive).
  - `step` *integer* — Step (non-zero). Default: `1`.
- **`select`** → *any* — First element satisfying `where`, or null.
  - `list` *list<any>* **required** — The collection.
  - `as` *literal* *string* — Name bound to each element (default "item"; "$index" is also bound). Default: `"item"`.
  - `where` *body* *boolean* **required** — Predicate.
- **`slice`** → *any* — Sub-list from `start` (inclusive) to `end` (exclusive).
  - `list` *list<any>* **required** — Collection.
  - `start` *integer* — Start index. Default: `0`.
  - `end` *integer* — End index (default: length).
- **`sort`** → *any* — Stable sort by `by` (default: the element itself).
  - `list` *list<any>* **required** — The collection.
  - `as` *literal* *string* — Name bound to each element (default "item"; "$index" is also bound). Default: `"item"`.
  - `by` *body* *any* — Sort key.
  - `order` *literal* *"ascending" | "descending"* — Order. Default: `"ascending"`.
- **`sum`** → *any* — Sum of a list of numbers.
  - `list` *list<number>* **required** — Numbers.
- **`union`** → *list<any>* — Elements in any list (no duplicates).
  - `lists` *list* *list<any>* **required** — Lists.
- **`unique`** → *any* — Removes duplicates, keeping first occurrences (set semantics).
  - `list` *list<any>* **required** — Collection.

### compare operators

- **`compare`** → *boolean* — Compares `left` and `right` with a named operator (the form used by the visual condition builder).
  - `left` *any* **required** — Left operand.
  - `operator` *literal* *"equal" | "notEqual" | "greater" | "greaterOrEqual" | "less" | "lessOrEqual"* **required** — Comparison.
  - `right` *any* **required** — Right operand.
  - Example: `{"op":"compare","left":"$piece.moveCount","operator":"equal","right":0}`
- **`eq`** → *boolean* — Equal (references equal a string with their id).
  - `args` *list* *any* **required** — [left, right]
- **`gt`** → *boolean* — Greater than.
  - `args` *list* *number* **required** — [left, right]
- **`gte`** → *boolean* — Greater than or equal.
  - `args` *list* *number* **required** — [left, right]
- **`lt`** → *boolean* — Less than.
  - `args` *list* *number* **required** — [left, right]
- **`lte`** → *boolean* — Less than or equal.
  - `args` *list* *number* **required** — [left, right]
- **`neq`** → *boolean* — Not equal.
  - `args` *list* *any* **required** — [left, right]

### literal operators

- **`literal`** → *any* — Returns its value verbatim without evaluating it (use for objects containing an "op" key or strings starting with $).
  - `value` *literal* *any* **required** — Any JSON value.
  - Example: `{"op":"literal","value":{"op":"not-an-operator"}}`

### logic operators

- **`and`** → *boolean* — True if every argument is true (short-circuits).
  - `args` *list* *boolean* **required** — Booleans.
- **`coalesce`** → *any* — First argument that is not null.
  - `args` *list* *any* **required** — Candidates.
- **`if`** → *any* — Conditional: `then` if `condition` is true, else `else`.
  - `condition` *boolean* **required** — Boolean.
  - `then` *any* **required** — Value when true.
  - `else` *any* — Value when false (default null).
  - Example: `{"op":"if","condition":{"op":"eq","args":["$piece.moveCount",0]},"then":2,"else":1}`
- **`not`** → *boolean* — Negation.
  - `value` *boolean* **required** — Boolean.
- **`notNull`** → *any* — The value, when you know it cannot be null here (e.g. the cell of a piece that is on the board): its type loses the null, so no "may be null" warning. If it is null after all, the expression stops with an error (the action is undone and the message says where). Use coalesce instead when null is possible and has a sensible fallback.
  - `value` *any* **required** — A value that may be null in general.
  - `message` *literal* *string* — Error message if it is null.
  - Example: `{"op":"notNull","value":"$piece.cell"}`
- **`or`** → *boolean* — True if any argument is true (short-circuits).
  - `args` *list* *boolean* **required** — Booleans.
- **`xor`** → *boolean* — True if an odd number of arguments are true.
  - `args` *list* *boolean* **required** — Booleans.

### math operators

- **`abs`** → *any* — Absolute value.
  - `value` *number* **required** — Number.
- **`add`** → *integer* — Sum of all arguments.
  - `args` *list* *number* **required** — Numbers to add.
  - Example: `{"op":"add","args":[1,{"op":"variable","scope":"piece","key":"level"}]}`
- **`clamp`** → *any* — Restricts `value` to [min, max].
  - `value` *number* **required** — Value to clamp.
  - `min` *number* **required** — Lower bound.
  - `max` *number* **required** — Upper bound.
  - Example: `{"op":"clamp","value":{"op":"subtract","args":[3000,50]},"min":0,"max":3000}`
- **`divide`** → *number* — args[0] / args[1]. Division by zero is an error. Use `round` for integer division.
  - `args` *list* *number* **required** — [dividend, divisor]
- **`max`** → *integer* — Largest argument.
  - `args` *list* *number* **required** — Numbers (or one list expression).
- **`min`** → *integer* — Smallest argument.
  - `args` *list* *number* **required** — Numbers (or one list expression).
- **`mod`** → *integer* — Mathematical modulo: result has the sign of the divisor (e.g. -1 mod 8 = 7).
  - `args` *list* *number* **required** — [dividend, divisor]
- **`multiply`** → *integer* — Product of all arguments.
  - `args` *list* *number* **required** — Factors.
- **`round`** → *integer* — Rounds to an integer.
  - `value` *number* **required** — Number.
  - `mode` *literal* *"nearest" | "floor" | "ceil" | "trunc"* — Rounding mode. Default: `"nearest"`.
- **`subtract`** → *integer* — First argument minus all following arguments.
  - `args` *list* *number* **required** — Minuend followed by subtrahends.

### meta operators

- **`call`** → *any* — Calls a reusable, parameterised expression definition.
  - `expression` *literal* *string* **required** — ID of an expression or condition definition.
  - `args` *literal* *object* — Argument expressions by parameter name.
  - Example: `{"op":"call","expression":"examples:expression/pieces_left","args":{"player":"$player"}}`
- **`let`** → *any* — Binds named intermediate values (temporary scope) and evaluates `in` with them. Bindings are evaluated in order and may refer to earlier ones.
  - `bindings` *literal* *object* **required** — Name → expression.
  - `in` *literal* *expression of any* **required** — Expression using the bindings as $name.
  - Example: `{"op":"let","bindings":{"d":2},"in":{"op":"multiply","args":["$d",3]}}`
- **`once`** → *any* (stateful) — Evaluates `value` the first time it is reached for the given scope/target and remembers the result (stored in the game state). Makes 'once per game / per player / per piece / per turn' evaluation explicit.
  - `key` *literal* *string* **required** — Memo key, unique within the scope.
  - `scope` *literal* *"game" | "player" | "piece" | "turn"* — Memo scope. Default: `"game"`.
  - `target` *any* — Player or piece the value belongs to (player/piece scopes).
  - `value` *literal* *expression of any* **required** — Expression evaluated once.
  - Example: `{"op":"once","key":"bonus","value":{"op":"randomInt","min":1,"max":6}}`

### random operators

- **`chance`** → *boolean* (random) — True with the given probability (0–1).
  - `probability` *number* **required** — Probability between 0 and 1.
  - Example: `{"op":"chance","probability":0.05}`
- **`choice`** → *any* (random) — Uniformly selects one element of `values`.
  - `values` *list* *any* **required** — Candidates (or one list expression).
  - Example: `{"op":"choice","values":["white","black"]}`
- **`randomBool`** → *boolean* (random) — Fair coin flip.
- **`randomFloat`** → *number* (random) — Uniform random decimal in [min, max).
  - `min` *number* — Minimum. Default: `0`.
  - `max` *number* — Maximum. Default: `1`.
- **`randomInt`** → *integer* (random) — Uniform random integer in [min, max].
  - `min` *integer* **required** — Minimum (inclusive).
  - `max` *integer* **required** — Maximum (inclusive).
- **`sample`** → *any* (random) — Selects `count` distinct elements at random.
  - `list` *list<any>* **required** — Collection.
  - `count` *integer* **required** — Number of unique items.
- **`shuffle`** → *any* (random) — Returns the list in random order.
  - `list` *list<any>* **required** — Collection.
- **`weightedChoice`** → *any* (random) — Selects a value with probability proportional to its weight.
  - `choices` *literal* *list of object* **required** — [{ value, weight }] (both may be expressions).
  - Example: `{"op":"weightedChoice","choices":[{"value":"white","weight":50},{"value":"black","weight":50}]}`

### state operators

- **`clockRemaining`** → *number|null* — Remaining clock time of a player in milliseconds (null without a clock).
  - `player` *player* **required** — Player.
- **`inCheck`** → *boolean* — True if a royal piece of the player is attacked (the game's check definition).
  - `player` *player* **required** — Player.
- **`legalActions`** → *list<object>* — Summaries of the legal actions of a player (default: player to act): { kind, piece, from, to, tags, captures, key }.
  - `player` *player|null* — Player.
- **`matchTags`** → *boolean* — True if a tag list satisfies a tag match (a list = any; {all, any, none}; trailing * = prefix).
  - `tags` *list<string>* **required** — Tags to test, e.g. $piece.tags.
  - `match` *literal* *list of string | object* **required** — Tag match.
- **`pieces`** → *list<piece>* — Pieces on the board matching all given filters, in allocation order.
  - `owner` *player|null* — Owner filter.
  - `type` *pieceType|null* — Piece-type filter.
  - `tag` *string|null* — Tag filter (one tag; a trailing * matches a prefix).
  - `tags` *literal* *list of string | object* — Tag match: a list (any) or {all, any, none}.
  - `region` *string|null* — Region filter (owner-relative role names allowed when owner is given).
  - Example: `{"op":"pieces","owner":"$player"}`
- **`pieceType`** → *pieceType* — Reference to a piece type definition.
  - `id` *literal* *string* **required** — Piece definition ID.
- **`player`** → *player* — Reference to a player by ID.
  - `id` *string* **required** — Player ID.
- **`pliesSince`** → *integer* — Committed actions since the last one carrying any of the tags (all actions if none ever did).
  - `tags` *list<string>* **required** — Action tags, e.g. ["capture", "pawn_move"].
- **`positionCount`** → *integer* — How many times the current position has occurred (including now).
- **`variable`** → *any* — Reads a variable from a scope (game, player, team, piece, pieceType, cell, turn, event, trigger, engine).
  - `scope` *literal* *"game" | "player" | "team" | "piece" | "pieceType" | "cell" | "turn" | "event" | "trigger" | "engine"* **required** — Variable scope.
  - `key` *literal* *string* **required** — Variable key.
  - `target` *any* — Owner of the variable for player/team/piece/pieceType/cell/engine scopes. Defaults from context ($piece, $player, …).
  - Example: `{"op":"variable","scope":"piece","key":"level"}`

### text operators

- **`describe`** → *string* — A value as text for people (a piece reads "White Queen", a cell "a4", a piece type "Knight", a player "White").
  - `value` *any* **required** — Any value.
  - Example: `{"op":"describe","value":"$piece"}`
- **`format`** → *string* — Builds a text from a template: each {name} is replaced by the value of `values.name`, described for people (a piece reads "White Queen", a cell "a4", a piece type "Knight", a player "White", a list "a, b"). Use {name.field} for a field of a value.
  - `text` *literal* *string* **required** — Template, e.g. "{piece} ({cell}) became a {type}".
  - `values` *literal* *map of expression of any* — Name → expression for each {name} in the template.
  - Example: `{"op":"format","text":"{piece} ({cell}) transformed into a {type}","values":{"piece":"$piece","cell":"$piece.cell","type":"standard:piece/knight"}}`

## 7. Contexts and bindings

Each expression field belongs to a context, which decides the `$names` available (and whether random/effectful operators are allowed). Trigger expressions also get the event's payload fields (section 9) as `$<field>`, plus `$event`.

| Context | Purity | Bindings | Used for |
|---|---|---|---|
| `action` | effectful | `$state`: state, `$params`: object, `$player`: player|null, `$owner`: player|null, `$actingPlayer`: player|null, `$affectedPlayer`: player|null, `$lastPlayer`: player|null, `$piece`: piece|null, `$movingPiece`: piece|null, `$capturedPiece`: piece|null, `$capturingPiece`: piece|null, `$source`: piece|null, `$created`: piece|null, `$cell`: cell|null, `$origin`: cell|null, `$destination`: cell|null, `$from`: cell|null, `$to`: cell|null, `$path`: list<cell>, `$captured`: list<piece>, `$tags`: list<string>, `$action`: object, `$event`: object, `$move`: object, `$effect`: any, `$target`: any, `$targets`: object, `$candidate`: any, `$choice`: any, `$item`: any, `$index`: integer, `$trigger`: any, `$result`: any, `$analysis`: any, `$assignment`: object, `$order`: list<string>, `$cells`: list<cell> | an action (evaluated when it runs) |
| `bot` | pure | `$state`: state, `$params`: object, `$player`: player, `$owner`: player|null, `$actingPlayer`: player|null, `$affectedPlayer`: player|null, `$lastPlayer`: player|null, `$piece`: piece|null, `$movingPiece`: piece|null, `$capturedPiece`: piece|null, `$capturingPiece`: piece|null, `$source`: piece|null, `$created`: piece|null, `$cell`: cell|null, `$origin`: cell|null, `$destination`: cell|null, `$from`: cell|null, `$to`: cell|null, `$path`: list<cell>, `$captured`: list<piece>, `$tags`: list<string>, `$action`: object, `$event`: object, `$move`: object, `$effect`: any, `$target`: any, `$targets`: object, `$candidate`: any, `$choice`: any, `$item`: any, `$index`: integer, `$trigger`: any, `$result`: any, `$analysis`: any, `$assignment`: object, `$order`: list<string>, `$cells`: list<cell>, `$opponent`: player|null, `$evaluation`: number | a bot profile setting (evaluated before each of the bot's moves) |
| `capture` | pure | `$capturedPiece`: piece, `$capturingPiece`: piece|null, `$player`: player|null, `$state`: state, `$params`: object | a piece being put into a reserve by a capture (reserveAs) |
| `cellAppearance` | pure | `$state`: state, `$params`: object, `$cell`: cell, `$viewer`: player|null | how a cell looks (cell appearances; evaluated after every action) |
| `condition` | pure | `$state`: state, `$params`: object, `$player`: player|null, `$owner`: player|null, `$actingPlayer`: player|null, `$affectedPlayer`: player|null, `$lastPlayer`: player|null, `$piece`: piece|null, `$movingPiece`: piece|null, `$capturedPiece`: piece|null, `$capturingPiece`: piece|null, `$source`: piece|null, `$created`: piece|null, `$cell`: cell|null, `$origin`: cell|null, `$destination`: cell|null, `$from`: cell|null, `$to`: cell|null, `$path`: list<cell>, `$captured`: list<piece>, `$tags`: list<string>, `$action`: object, `$event`: object, `$move`: object, `$effect`: any, `$target`: any, `$targets`: object, `$candidate`: any, `$choice`: any, `$item`: any, `$index`: integer, `$trigger`: any, `$result`: any, `$analysis`: any, `$assignment`: object, `$order`: list<string>, `$cells`: list<cell> | a game condition |
| `derivedVariable` | pure | `$state`: state, `$player`: player|null, `$piece`: piece|null, `$owner`: player|null, `$cell`: cell|null | a derived variable |
| `endCondition` | pure | `$state`: state, `$params`: object, `$player`: player, `$lastPlayer`: player|null, `$opponents`: list<player> | an end condition or draw claim |
| `generator` | pure | `$state`: state, `$params`: object, `$assignment`: object, `$order`: list<string>, `$cells`: list<cell> | a starting-position constraint |
| `initialization` | effectful | `$state`: state, `$player`: player|null, `$piece`: piece|null, `$owner`: player|null, `$cell`: cell|null | an initial value (evaluated once at game initialisation) |
| `move` | effectful | `$piece`: piece, `$owner`: player|null, `$player`: player, `$actingPlayer`: player, `$origin`: cell, `$destination`: cell, `$path`: list<cell>, `$captured`: list<piece>, `$action`: object, `$choice`: object|null, `$state`: state, `$params`: object | the actions of a move (onExecute) |
| `moveChoice` | pure | `$piece`: piece, `$owner`: player|null, `$player`: player|null, `$origin`: cell, `$destination`: cell, `$captured`: list<piece>, `$state`: state, `$params`: object | the answers of a move's choice |
| `movement` | pure | `$piece`: piece, `$owner`: player|null, `$origin`: cell, `$destination`: cell, `$path`: list<cell>, `$steps`: integer, `$vector`: coordinate, `$occupant`: piece|null, `$rule`: object, `$state`: state, `$captured`: list<piece>, `$params`: object | a movement rule condition |
| `passThrough` | pure | `$piece`: piece, `$owner`: player|null, `$origin`: cell, `$passed`: piece, `$count`: integer, `$state`: state, `$params`: object | a piece a movement passes through |
| `pieceAppearance` | pure | `$state`: state, `$params`: object, `$piece`: piece, `$owner`: player|null, `$player`: player|null | how a piece is drawn (indicators; evaluated after every action) |
| `pieceStatic` | pure | `$piece`: piece, `$owner`: player|null, `$origin`: cell, `$state`: state, `$params`: object | a per-piece movement parameter |
| `static` | pure | — | a static value |
| `transformation` | pure | `$state`: state, `$params`: object, `$player`: player, `$owner`: player, `$actingPlayer`: player|null, `$affectedPlayer`: player|null, `$lastPlayer`: player|null, `$piece`: piece, `$movingPiece`: piece|null, `$capturedPiece`: piece|null, `$capturingPiece`: piece|null, `$source`: piece|null, `$created`: piece|null, `$cell`: cell|null, `$origin`: cell, `$destination`: cell, `$from`: cell|null, `$to`: cell|null, `$path`: list<cell>, `$captured`: list<piece>, `$tags`: list<string>, `$action`: object, `$event`: object, `$move`: object, `$effect`: any, `$target`: any, `$targets`: object, `$candidate`: any, `$choice`: any, `$item`: any, `$index`: integer, `$trigger`: any, `$result`: any, `$analysis`: any, `$assignment`: object, `$order`: list<string>, `$cells`: list<cell> | a transformation condition |
| `trigger` | effectful | `$state`: state, `$params`: object, `$player`: player|null, `$event`: object, `$trigger`: any | a trigger's conditions and actions |

## 8. Facts (fields of objects)

Read with dots: `$piece.owner.name`, `$cell.occupant.type`, `$state.ply`.

### piece

- `id` *string* — Unique runtime identifier of the piece instance.
- `type` *pieceType* — The piece's current type definition.
- `startCell` *cell|null* — The cell the piece was first placed on (its home), or null (dropped from a reserve, or created off the board).
- `originalType` *pieceType* — The type the piece entered the game with, before any promotion or transformation (= type when it never changed).
- `previousType` *pieceType|null* — The type before the most recent transformation; null if the piece never changed type.
- `transformed` *boolean* — True when the current type differs from originalType (e.g. a promoted pawn).
- `transformations` *list<object>* — Type changes in order: { from, to, ply, cause } (from/to are piece type ids; cause is absent for ordinary transformations, "reserve" for a capture's reserveAs).
- `owner` *player* — Player who owns (controls) the piece.
- `color` *string* — Display colour (owner's colour unless overridden).
- `team` *team|null* — Team of the owner.
- `cell` *cell|null* — Current cell, or null when off the board.
- `location` *string* — "board", "reserve", "captured" or "removed".
- `previousCell` *cell|null* — Cell before the most recent move.
- `moveCount` *integer* — Number of times this piece has moved.
- `captureCount` *integer* — Number of captures made by this piece.
- `hasMoved` *boolean* — True once the piece has moved at least once.
- `tags` *list<string>* — Tags of the piece type.
- `materialValue` *number* — Material value of the piece type.
- `royal` *boolean* — Whether the piece type is royal.
- `effects` *list<string>* — IDs of effects currently on the piece.
- `vars` *object* — Custom piece variables.

### player

- `id` *string* — Player identifier.
- `name` *string* — Display name.
- `color` *string* — Player colour.
- `team` *team|null* — Team the player belongs to.
- `status` *string* — "active", "eliminated", "resigned", "won", "lost" or "drawn".
- `forward` *coordinate* — Forward direction of the player's orientation.
- `right` *coordinate* — Right direction of the player's orientation.
- `regions` *object* — Role → region-name mapping, e.g. regions.promotion.
- `reserve` *list<piece>* — Pieces in the player's reserve.
- `inCheck` *boolean* — A royal piece of the player is attacked (needs a game session).
- `movesMade` *integer* — Actions this player has committed (moves, drops, abilities).
- `turnsTaken` *integer* — Turns this player has started (including the current one).
- `engine` *object* — The player's engine-scope settings (targetElo, depth, evaluation …).
- `evaluation` *number|null* — Latest engine evaluation from this player's view, in centipawns (null until analysed).
- `lastMoveQuality` *string|null* — Quality of this player's latest analysed action: best, excellent, good, inaccuracy, mistake, blunder.
- `lastMoveLoss` *number|null* — Centipawns this player's latest analysed action lost against the engine's best.
- `effects` *list<string>* — IDs of effects on the player.
- `pieces` *list<piece>* — The player's pieces currently on the board.
- `vars` *object* — Custom player variables.

### cell

- `id` *string* — Stable cell identifier.
- `x` *integer* — Zero-based x (file) coordinate.
- `y` *integer* — Zero-based y (rank) coordinate.
- `coordinate` *coordinate* — [x, y].
- `exists` *boolean* — False for holes / removed cells.
- `blocked` *boolean* — True if the cell is blocked.
- `empty` *boolean* — Exists, not blocked and unoccupied.
- `occupant` *piece|null* — Piece on the cell, if any.
- `terrain` *string|null* — Terrain name.
- `tags` *list<string>* — Cell tags.
- `regions` *list<string>* — Names of the regions containing the cell.
- `owner` *player|null* — Owning player, if any.
- `color` *string* — "light" or "dark" (or custom).
- `portal` *cell|null* — Portal destination, if any.
- `inaccessible` *boolean* — Temporarily inaccessible now (setCellInaccessible): no piece may enter or pass.
- `inaccessibleFor` *integer* — Plies until the cell is accessible again (0 when accessible).
- `inaccessibleFraction` *number* — Share of the inaccessible period still to go, from 1 (just made inaccessible) down to 0 (accessible) — e.g. the intensity of a crumbled look.
- `effects` *list<string>* — IDs of effects on the cell.
- `vars` *object* — Custom cell variables.

### pieceType

- `id` *string* — Definition ID.
- `name` *string* — Display name.
- `symbol` *string* — Notation symbol.
- `tags` *list<string>* — Tags.
- `materialValue` *number* — Material value.
- `royal` *boolean* — Royal flag.
- `vars` *object* — Piece-type-scoped variables.

### team

- `id` *string* — Team identifier.
- `players` *list<player>* — Members.
- `vars` *object* — Team variables.

### state

- `ply` *integer* — Number of committed actions (half-moves) so far.
- `turnNumber` *integer* — Current turn number (starts at 1).
- `moveNumber` *integer* — Full-move number (increments after the last player in turn order).
- `currentPlayer` *player|null* — Player to act.
- `phase` *string* — Current control phase/state.
- `actionsThisTurn` *integer* — Actions taken in the current turn.
- `actionsAllowed` *integer* — Actions the player to act may take this turn (the control's actionsPerTurn plus extra actions).
- `actionsLeft` *integer* — Actions still allowed in the current turn (actionsAllowed − actionsThisTurn).
- `lastMove` *object|null* — Most recent action record.
- `lastCapture` *object|null* — Most recent capture record.
- `history` *list<object>* — All committed action records.
- `players` *list<player>* — All players in turn order.
- `activePlayers` *list<player>* — Players not eliminated.
- `pieces` *list<piece>* — All pieces on the board.
- `vars` *object* — Game variables.
- `turnVars` *object* — Turn-scoped variables (reset each turn).
- `seed` *string* — The game's random seed.

## 9. Events

Triggers listen to an `event` (or a `checkpoint`). Before-phase events (marked "before") can be cancelled or modified by before-triggers (`"timing": "before"`). Payload fields are available as `$<field>`.

- `game.initialized` — The initial state has been built. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string.
- `game.started` — Play begins. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string.
- `game.ended` — A result was declared: $winners, $losers, $reason (e.g. checkmate, stalemate, timeout), $status (won/drawn/aborted); $result holds all of them. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$result` object, `$winners` list<player>, `$losers` list<player>, `$reason` string, `$status` string.
- `round.started` — Every active player is about to act once more. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$round` integer.
- `round.ended` — A round completed. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$round` integer.
- `turn.started` — A player's turn begins. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$player` player.
- `turn.ended` — A player's turn ends. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$player` player.
- `move.requested` — A controller submitted an action. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$move` object.
- `move.validated` — The action passed validation. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$move` object.
- `move.executed` (before + after) cancellable modifiable: to — A move is executed (before: may be cancelled/redirected; after: committed). Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$move` object, `$movingPiece` piece, `$from` cell, `$to` cell, `$moveType` string, `$tags` list<string>.
- `piece.moved` — A piece changed cell. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$movingPiece` piece, `$from` cell, `$to` cell.
- `piece.captured` (before + after) cancellable — A piece was captured. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$capturedPiece` piece, `$capturingPiece` piece|null, `$cell` cell, `$affectedPlayer` player|null, `$outcome` string.
- `piece.created` — A piece was created. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$piece` piece, `$cell` cell|null.
- `piece.removed` — A piece left the board without being captured. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$piece` piece, `$cell` cell|null.
- `piece.transformed` (before + after) cancellable modifiable: toType — A piece changed type. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$piece` piece, `$fromType` pieceType, `$toType` pieceType.
- `piece.owner_changed` — A piece changed owner. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$piece` piece, `$oldOwner` player|null, `$newOwner` player|null.
- `promotion.requested` — A promotion choice is needed. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$piece` piece, `$options` list<pieceType>.
- `promotion.completed` — A promotion was resolved. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$piece` piece, `$toType` pieceType.
- `player.checked` — After a move: another player's royal piece is now attacked ($affectedPlayer is in check; $actingPlayer gave check). Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$affectedPlayer` player, `$checkers` list<piece>.
- `player.eliminated` — A player was eliminated (the game goes on): $affectedPlayer is out, $reason says why (e.g. checkmate), $lastPlayer made the last move, $remainingPlayers are still playing. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$affectedPlayer` player, `$reason` string, `$lastPlayer` player|null, `$remainingPlayers` list<player>.
- `player.resigned` — A player resigned. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$affectedPlayer` player, `$player` player.
- `clock.started` — A clock started running. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$clock` string.
- `clock.paused` — A clock was paused. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$clock` string.
- `clock.expired` — A clock reached zero. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$clock` string, `$affectedPlayer` player, `$player` player.
- `variable.changed` — A variable was modified. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$scope` string, `$target` string|null, `$key` string, `$oldValue` any, `$newValue` any.
- `effect.applied` (before + after) cancellable — An effect was applied. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$effect` string, `$target` any.
- `effect.expired` — An effect ended. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$effect` string, `$target` any.
- `ability.activated` (before + after) cancellable — An ability was activated. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$ability` string.
- `ability.completed` — An ability finished. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$ability` string.
- `engine.evaluation_updated` — The analysis engine evaluated the current position (evaluation in centipawns from each player's view: $player.evaluation). Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$player` player, `$evaluation` number.
- `engine.move_quality` — A committed action was classified (best … blunder) by the analysis engine. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$player` player, `$quality` string, `$loss` number.
- `engine.analysis_completed` — An engine analysis finished. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$analysis` object.
- `choice.requested` — A player choice is pending. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$choice` object.
- `choice.completed` — A player choice was resolved. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$choice` object, `$value` any.
- `phase.changed` — The control phase changed. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$from` string, `$to` string.
- `draw.offered` — A player offered a draw. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$player` player.
- `draw.declined` — A draw offer was declined. Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$player` player.
- `clock.updated` — Clock times were updated (after a move or a tick). Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string.
- `trigger.activated` — A trigger fired (debug log). Payload: `$actingPlayer` player, `$turnNumber` integer, `$ply` integer, `$source` string, `$trigger` string.

Aliases: `move.before` = move.executed (before), `move.after` = move.executed (after), `capture.before` = piece.captured (before), `capture.after` = piece.captured (after).

## 10. Available packs and definitions

Reference these by id (declare the pack in `dependencies`) or inherit from them with `extends`.

### Pack `challenges` — Challenges 1.0.0 (built-in, read-only)

Challenge-inspired variants (spec §35) built only from generic primitives: no gamemode-specific code.

Dependencies: standard ^1.0.0.

**ability** (1): `challenges:ability/open_horse` Open the horse — Once per knight: two pawns of its owner step out onto empty cells next to it (not on the first or last rank). Right-click or long-press the 

**asset** (3): `challenges:asset/cannon` Cannon — Recolourable cannon sprite (original SVG): currentColor = fill, var(--outline) = border, var(--detail) = inner details (light on dark pieces; `challenges:asset/horse_black` Horse (black side) — Per-colour piece art: a dark body keeps a light outline and light details.; `challenges:asset/horse_white` Horse (white side) — Per-colour piece art: fixed colours, not recoloured (recolor: false).

**board** (6): `challenges:board/cylinder` Cylinder 8×8 — Files wrap around: moving off the h-file continues on the a-file.; `challenges:board/expanding` Expanding 10×8 — 10×8 board whose outer files (a and j) start missing and are added during the game.; `challenges:board/four_player_cross` Four-Player Cross — 14×14 cross-shaped board (3×3 corners removed) for four-player chess.; `challenges:board/portals` Portal board — Classic 8×8 board with two linked portal pairs: a piece that stops on a portal is carried to its twin (if empty).; `challenges:board/shrinking` Shrinking 8×8 — Classic board with the outer rings named ring0 (edge) and ring1 for shrinking-board rules.; `challenges:board/swamps` Swamp board — Classic board whose four centre-adjacent cells (c4, f4, c5, f5) are swamps.

**cell_appearance** (3): `challenges:cell_appearance/crumbled` Crumbled cell — Rubble while a cell is inaccessible; the stones clear away as it restores, and the rest fades out when it is usable again.; `challenges:cell_appearance/portal` Portal — A swirling ring on portal cells (in the cell's own colour).; `challenges:cell_appearance/swamp` Swamp — Murky water with reeds on swamp terrain.

**control** (4): `challenges:control/coin_toss` Coin toss for the first move; `challenges:control/four_player` Four players clockwise; `challenges:control/moves_and_abilities` Moves or piece abilities — Alternating turns; a turn is a move or the use of a piece's ability.; `challenges:control/progressive` Progressive turns — Turn n has n moves (or at most `maxMoves`).

**effect** (3): `challenges:effect/fog` In the fog — Hidden from opponents unless one of their pieces is within two cells (an example of visibility effects; the Fog of war gamemode now uses the; `challenges:effect/golden` Golden — Worth twice as much and also moves like a king.; `challenges:effect/stuck` Stuck in the swamp — Cannot move for one of its owner's turns.

**gamemode** (27): `challenges:gamemode/asymmetric` Survivors — Asymmetric armies and objectives: White has the usual army and must checkmate; Black has cannons and xiangqi horses and wins by surviving 60; `challenges:gamemode/blinking_knights` Blinking knights — Each knight may once per game teleport to any empty cell of its own half of the board: right-click (or long-press) the cell. Cells it can al; `challenges:gamemode/coin_toss` Coin toss — Standard chess, but a coin decides whether White or Black moves first.; `challenges:gamemode/crumbling_board` Crumbling board — Every few moves a random empty cell crumbles and cannot be entered or crossed for a while.; `challenges:gamemode/cylinder_chess` Cylinder chess — The a- and h-files are joined: pieces may move off one side and continue on the other.; `challenges:gamemode/dice_chess` Dice chess — Each turn dice pick which piece types you may move (only types with a legal move are rolled). With more than one roll you may move any piece; `challenges:gamemode/event_chess` Event chess — Every ten moves a random event changes the game: a piece transforms, a cell is blocked, or the player whose turn just ended gets an extra mo; `challenges:gamemode/evolution` Evolution — Minor pieces evolve: a knight or bishop that has captured twice becomes a queen.; `challenges:gamemode/expanding_board` Expanding board — The board starts as the usual 8 files but new cells appear on both sides as the game goes on.; `challenges:gamemode/first_to_15` First to 15 — Objective-based chess: captures score the piece's value (pawn 1 … queen 9). The first player to 15 points wins; checkmate still wins at once; `challenges:gamemode/fog_of_war` Fog of war — You only see what your pieces see: by default the cells they could move to or capture on (rooks and bishops see along open lines, pawns thei; `challenges:gamemode/forced_captures` Forced captures — If you can capture, you must (any capture you like).; `challenges:gamemode/four_player` Four-player chess — Red, Blue, Yellow and Green on a cross-shaped board. A checkmated player is eliminated; the last player standing wins.; `challenges:gamemode/golden_pieces` Golden pieces — One random piece of each side starts golden (marked with a star): it is worth double and can also step like a king.; `challenges:gamemode/hazard_cells` Swamps — Four swamp cells: a piece (other than a king) that stops on one cannot move on its owner's next turn.; `challenges:gamemode/horde` Horde — Horde (as on lichess): White has 36 pawns and no king; Black has the usual army. White pawns on the first rank may also advance two cells. B; `challenges:gamemode/launchable_pawns` Launchable pawns — Once per game each pawn may be launched straight ahead over everything in its way, landing on an empty cell or capturing the enemy piece the; `challenges:gamemode/no_capture` Peaceful race — A race without captures: nothing can be taken, so there is no check. Pawns may also step diagonally forward onto an empty cell (an option), ; `challenges:gamemode/pawn_duplication` Multiplying pawns — Every capture by a pawn creates another pawn: a copy stays behind on the cell it came from.; `challenges:gamemode/portal_chess` Portal chess — Coloured cells on the a- and h-files are portals: a piece ending its move on one is carried to the twin portal of the same colour, if it is ; `challenges:gamemode/progressive` Progressive chess — Scottish progressive chess: White makes one move, Black two, White three, and so on. Giving check ends your series at once; if you are in ch; `challenges:gamemode/random_transformations` Random transformations — Pieces are unstable: after a knight, bishop, rook or queen moves it may turn into one of the other three.; `challenges:gamemode/shifting_alliances` Shifting alliances — Four-player chess where opposite players become temporary allies (they cannot capture each other) and fall out again every 16 moves.; `challenges:gamemode/shrinking_board` Shrinking board — The edge of the board falls away twice during the game: empty cells of the outer ring vanish (occupied ones stay until left).; `challenges:gamemode/sniper_bishops` Sniper bishops — Bishops can shoot the first enemy piece on a diagonal without moving: right-click (or long-press, or press the 🎯 button and tap) the target; `challenges:gamemode/trojan_knights` Trojan knights — Knights are Trojan horses. Right-click (or long-press) one of your knights to open it once per game: two of your pawns step out next to it (; `challenges:gamemode/turncoats` Turncoats — Captured pieces are not lost: they change sides and appear on the cell the capturing piece left.

**piece** (2): `challenges:piece/cannon` Cannon — Moves like a rook; captures only by jumping over exactly one piece (xiangqi cannon). Demonstrates screens.; `challenges:piece/horse` Horse — Knight-like move along a path that can be blocked (xiangqi horse): one orthogonal step, then one diagonal step outward. Appearance: one fixe

**player** (4): `challenges:player/blue` Blue — Four-player seat facing east.; `challenges:player/green` Green — Four-player seat facing west.; `challenges:player/red` Red — Four-player seat facing north.; `challenges:player/yellow` Yellow — Four-player seat facing south.

**ruleset** (26): `challenges:ruleset/asymmetric` Survivors — Black wins by surviving.; `challenges:ruleset/blinking_knights` Blinking knights — A one-use teleport move for knights.; `challenges:ruleset/coin_toss` Coin toss — Shows the toss.; `challenges:ruleset/crumbling_board` Crumbling board — Temporarily unavailable cells.; `challenges:ruleset/dice_chess` Dice chess — Random piece type each turn + an action filter.; `challenges:ruleset/event_chess` Event chess — Periodic random events from a trigger.; `challenges:ruleset/evolution` Evolution — A promotion-like transformation that depends on captures, not on a region.; `challenges:ruleset/expanding_board` Expanding board — Adds cells over time.; `challenges:ruleset/first_to_15` First to 15 — Points for captures and a score threshold.; `challenges:ruleset/fog_of_war` Fog of war — Visibility from each player's pieces.; `challenges:ruleset/forced_captures` Forced captures — An action filter: only capturing moves when one exists.; `challenges:ruleset/golden_pieces` Golden pieces — A golden status effect given at the start.; `challenges:ruleset/hazard_cells` Swamps — Hazard cells apply an effect when entered.; `challenges:ruleset/horde` Horde — Only Black's king is royal; White loses when it has no pieces left.; `challenges:ruleset/king_capture` King Capture overrides — Replaces only what differs from standard chess: royal safety off, castling without attack checks, win by capturing the king, draw without le; `challenges:ruleset/launchable_pawns` Launchable pawns — A pawn's one-time launch: a forward jump of `launchDistance` cells that may capture.; `challenges:ruleset/no_capture` Peaceful race — Captures disabled; pawns may side-step diagonally forward; a promotion ends the game.; `challenges:ruleset/pawn_duplication` Multiplying pawns — Captures by pawns duplicate them.; `challenges:ruleset/portals` Portals — Board portals (cell.portal) used by a trigger: the board only says where each portal leads.; `challenges:ruleset/progressive` Progressive chess — A check ends the series.; `challenges:ruleset/random_transformations` Random transformations — Pieces change type at random after moving.; `challenges:ruleset/shifting_alliances` Shifting alliances — Relationships changed by a trigger.; `challenges:ruleset/shrinking_board` Shrinking board — Removes empty outer cells over time.; `challenges:ruleset/sniper_bishops` Sniper bishops — Bishops gain a capture that leaves them in place (relocate: false).; `challenges:ruleset/trojan_knights` Trojan knights — Captured knights release pawns.; `challenges:ruleset/turncoats` Turncoats — Captures convert (outcome convert) and the converted piece is placed where the capturer stood.

**starting_board** (8): `challenges:starting_board/asymmetric` Classic army vs cannons and horses; `challenges:starting_board/cylinder` Cylinder, standard setup; `challenges:starting_board/expanding` Expanding board setup; `challenges:starting_board/four_player` Four-player setup — Full armies on the cross board, kings on the right of their queens as seen by each player.; `challenges:starting_board/horde` Horde; `challenges:starting_board/portals` Portal board, standard setup; `challenges:starting_board/shrinking` Shrinking board, standard setup; `challenges:starting_board/swamps` Swamp board, standard setup

**tag_group** (1): `challenges:tag_group/custom_minors` Custom minor pieces — Derives the standard "minor_piece" tag for pieces tagged "challenges:minor", so rules written for minor pieces (insufficient material) also 

**trigger** (21): `challenges:trigger/alliance_shift` Alliances shift — Every 16 actions Red and Yellow switch between being allies and enemies (Blue and Green likewise).; `challenges:trigger/check_ends_series` A check ends the series — Scottish progressive chess: giving check ends the player's series of moves.; `challenges:trigger/coin_flip` Coin flip — Shows the coin toss when the first turn starts.; `challenges:trigger/crumbling_cell` A cell crumbles — Every 6 actions a random empty cell becomes unavailable for 8 actions.; `challenges:trigger/evolved` Evolved! — Shows when a knight or bishop evolves.; `challenges:trigger/expand` The board grows — Every 8 actions one missing cell of the outer files appears.; `challenges:trigger/fog_new` New pieces are in the fog — Promoted and created pieces are put in the fog too.; `challenges:trigger/fog_start` Fog covers the board — Every piece is put in the fog when the game starts.; `challenges:trigger/gild` Gild a piece of each player — When the game starts, one random non-royal, non-pawn piece of every player turns golden.; `challenges:trigger/king_capture_timeout` King Capture time-out — The opponent of the flagged player wins (no material exception).; `challenges:trigger/pawn_duplication` Pawns multiply — A pawn that captures leaves a copy of itself on the cell it came from.; `challenges:trigger/portal` Portal — A piece that ends its move on a portal cell is carried to the portal's destination if that cell is empty.; `challenges:trigger/promotion_wins` First promotion wins — The first player to promote a pawn wins.; `challenges:trigger/random_event` Random event — Every 10 actions something unexpected happens, announced with a pop-up: a random piece (not a king or pawn) changes type, a random empty cel; `challenges:trigger/random_transformation` Random transformation — After a knight, bishop, rook or queen moves, it has a 1 in 4 chance to turn into another of those types.; `challenges:trigger/roll_piece` Roll for a piece type — At the start of each turn the dice pick `rolls` piece types among those that can move (repeats possible); only pieces of a rolled type may m; `challenges:trigger/score_captures` Score captures — The capturing player scores the captured piece's material value.; `challenges:trigger/shrink` The board shrinks — Every 20 actions (from action 30) the empty cells of the outermost remaining ring disappear for good.; `challenges:trigger/swamp` Swamp — A non-royal piece that ends its move on a swamp cell is stuck for its owner's next turn.; `challenges:trigger/trojan_knight` Trojan knight — A captured knight releases up to two pawns of its owner onto empty cells next to it.; `challenges:trigger/turncoats` Captured pieces switch sides — A captured piece joins the capturer and reappears on the cell the capturer came from.

**visual** (6): `challenges:visual/appear` Cell appears — A cell growing into place.; `challenges:visual/event` Event pop-up — A pop-up card announcing an event.; `challenges:visual/impact` Impact — A small red burst where a shot lands.; `challenges:visual/puff` Puff — A grey puff of smoke.; `challenges:visual/shot` Shot — A fast red projectile.; `challenges:visual/sparkle` Sparkle — Golden stars.

### Pack `examples` — Examples 1.0.0 (built-in, read-only)

Built-in examples that exercise the generic primitives: custom pieces, boards with holes, wrapping, four players, gamemode extensions (extra clocks and an optional rule for Standard Chess) and review concepts.

Dependencies: standard ^1.0.0.

**ability** (1): `examples:ability/freeze` Freeze — Spend 1 mana: an enemy piece cannot move on its owner's next turn.

**action** (4): `examples:action/count_check` Count a check — Adds 1 to the player variable checksGiven of $player and declares them the winner at 3 (Three-check).; `examples:action/explode` Explode around a cell — Removes every non-pawn, non-royal piece next to $cell (8 neighbours). Shows forEach over a filtered list with a named loop variable ($c).; `examples:action/extra_turn` Give an extra turn — $player moves again right after this turn, with a message. Run it with {"type": "call", "action": "examples:action/extra_turn", "args": {"pl; `examples:action/skip_next_turn` Skip the next turn — $player misses their next turn.

**asset** (6): `examples:asset/cannon` Cannon — Recolourable cannon sprite (original SVG): currentColor = fill, var(--outline) = border, var(--detail) = inner details (light on dark pieces; `examples:asset/grain` Grain texture — Subtle diagonal grain laid over the board (original SVG).; `examples:asset/horse_black` Horse (black side) — Per-colour piece art: a dark body keeps a light outline and light details.; `examples:asset/horse_white` Horse (white side) — Per-colour piece art: fixed colours, not recoloured (recolor: false).; `examples:asset/night_sky` Night sky — Window background (original SVG).; `examples:asset/snowflake` Snowflake — Icon for freezing effects (original SVG).

**board** (3): `examples:board/cylinder` Cylinder 8×8 — Files wrap around: moving off the h-file continues on the a-file.; `examples:board/four_player_cross` Four-Player Cross — 14×14 cross-shaped board (3×3 corners removed) for four-player chess.; `examples:board/with_holes` Board With Holes — 8×8 board whose four centre cells do not exist.

**bot_profile** (16): `examples:bot_profile/alternating_colours` Colour alternator — Must alternate between light-square and dark-square destinations; when no such move exists it plays its best move (explicit fallback of the ; `examples:bot_profile/blunderer` Occasional blunderer — Full-strength Stockfish with a 5% chance on every move of deliberately playing a random legal move.; `examples:bot_profile/capture_hunter` Capture hunter — The built-in engine, but whenever it can capture it takes the most valuable piece available. Works in every gamemode.; `examples:bot_profile/equalizer` Equalizer — Stockfish that picks the move keeping the evaluation closest to equal (0.00) — it neither wins nor loses on purpose.; `examples:bot_profile/jekyll_hyde` Jekyll & Hyde — Alternates between full strength and very weak play on every move.; `examples:bot_profile/light_squares` Light-square lover — Prefers moves that land on light squares, worth about a pawn to it (configurable preference).; `examples:bot_profile/mercy` Mercy — Plays at full strength while behind, and eases off to about 1400 Elo once it is winning by more than two pawns (evaluation-based strength).; `examples:bot_profile/mirror` Mirror — Imitates you: tries to make a move exactly as good (or as bad) as your previous move, judged by the engine's evaluation.; `examples:bot_profile/monte_carlo` Monte Carlo — The built-in engine using Monte Carlo Tree Search: it samples random continuations (including random rule outcomes) instead of a full minima; `examples:bot_profile/opening_explorer` Opening explorer — Stockfish that stays in the opening book longer and varies its early moves more (any move within 40 cp of the best during the first 12 plies; `examples:bot_profile/pawn_storm` Careless pawns — Thinks hard about piece moves but barely at all about pawn moves (piece-specific search settings).; `examples:bot_profile/repeatable` Repeatable — Built-in engine with opening books and variety turned off: with the same seed it plays the same game every time (useful for tests and puzzle; `examples:bot_profile/second_best` Second-best — Stockfish that always plays its second-highest-ranked move.; `examples:bot_profile/time_pressure` Time pressure — Plays weakly while it has plenty of time and grows stronger as its clock runs down (about 15 Elo per second less). Needs a timed game; witho; `examples:bot_profile/warming_up` Warming up — Starts weak (about 800 Elo) and gains 60 Elo with every move it makes.; `examples:bot_profile/weakening` Weakening Stockfish — Starts at about 3000 Elo and loses 50 Elo after every move it makes (dynamic strength).

**clock** (2): `examples:clock/blitz_4_2` 4 | 2 Blitz — Four minutes per player, two seconds added after every move.; `examples:clock/classical_120_30` 120 | 30 Classical — Two hours per player, thirty seconds added after every move.

**condition** (3): `examples:condition/first_move` Piece has not moved yet — True while $piece has never moved. Reuse it with {"type": "ref", "condition": "examples:condition/first_move"}.; `examples:condition/gave_check` Opponent is in check — True when any opponent of $player is in check (uses a list filter and any).; `examples:condition/in_center` Cell is in the centre — True when $cell is one of d4, e4, d5, e5. Pass the cell as an argument: {"type": "ref", "condition": "examples:condition/in_center", "args":

**control** (3): `examples:control/marseillais` Two moves per turn (Marseillais) — White's first turn has one move; every later turn has two. actionsPerTurn is an expression evaluated at each turn start.; `examples:control/move_drop_ability` Move, drop or use an ability — White begins; each turn one move, drop or ability.; `examples:control/random_order` Random order each round — Each round the order of the players is shuffled: sometimes a player moves twice in a row (turn order as a sequence + orderMode).

**effect** (2): `examples:effect/frozen` Frozen — The piece cannot move during its owner's next turn.; `examples:effect/shielded` Shielded — The piece cannot be captured during its owner's next two turns.

**expression** (4): `examples:expression/dice_roll` Dice roll — A random whole number from 1 to 6. Random, so only usable where randomness is allowed (actions, initial values).; `examples:expression/material` Material of a player — Sum of the material values of $player's pieces (map + sum).; `examples:expression/pieces_left` Pieces left — How many pieces $player still has on the board. Use it with {"op": "call", "expression": "examples:expression/pieces_left", "args": {"player; `examples:expression/range_with_level` Range with level — base + the piece's level variable.

**gamemode** (14): `examples:gamemode/cannons_horses` Cannons & Horses — Chess with xiangqi cannons (capture by jumping a screen) and lame-leaping horses. Custom pieces translated for Fairy-Stockfish (the cannon d; `examples:gamemode/capture_bonus` Capture bonus — Capturing gives an extra turn and shields the capturing piece for two turns.; `examples:gamemode/check_sensitive` Check-sensitive bots — Standard chess where an engine opponent loses 300 Elo every time you give it check (a gamemode trigger changes the bot's engine settings).; `examples:gamemode/chess960` Chess960 — Fischer random chess: standard rules with a randomised back rank; castling puts king and rook on the standard castled files.; `examples:gamemode/crazyhouse` Crazyhouse — Standard chess where captured pieces change sides and can be dropped back onto the board; a captured promoted piece comes back as a pawn. Fa; `examples:gamemode/explosive` Explosive captures — Standard chess where captures blow up neighbouring pieces (pawns and kings survive) — a gentle Atomic.; `examples:gamemode/ghost_rooks` Ghost Rooks — Rooks pass through friendly pieces. No engine supports that exactly, so Fairy-Stockfish plays an approximation (ghost rook ≈ rook, declared ; `examples:gamemode/king_capture` King Capture — Standard chess where check does not restrict moves and you win by capturing the opposing king. Reuses every standard definition except the K; `examples:gamemode/king_of_the_hill` King of the Hill — Standard chess; bringing your king to one of the four centre squares wins.; `examples:gamemode/loop_crazyhouse` Loop Crazyhouse — Crazyhouse where captured pieces keep their current type: a promoted pawn captured as a queen is dropped back as a queen (known as Loop ches; `examples:gamemode/marseillais` Marseillais (double move) — Two moves per turn (one on White's first turn). Only the control definition differs from standard chess.; `examples:gamemode/random_order` Random turn order — Standard chess, but the order of the players is shuffled every round, so a player sometimes moves twice in a row. Only the control definitio; `examples:gamemode/reserve_freeze` Reserves & Freeze — Standard chess where captured pieces can be dropped back, plus a limited Freeze ability. Demonstrates reserves, abilities, effects and custo; `examples:gamemode/three_check` Three-check — Standard chess, but giving check three times also wins. Extends standard:gamemode/classic and adds one rule set.

**gamemode_extension** (2): `examples:gamemode_extension/standard_clocks` More time controls for Standard Chess — Built-in example of an addition: two more time controls for Standard Chess, from the Examples pack (the Standard pack is unchanged).; `examples:gamemode_extension/standard_hill` King of the Hill rule — Built-in example of an optional extension: a king that reaches one of the four centre squares wins. Switch it on under Extensions when start

**opening_book** (1): `examples:opening_book/cannons_horses` Cannons & Horses openings — A few weighted first moves for Cannons & Horses. Lines that are illegal in a position are skipped; bots fall back to their engine.

**piece** (9): `examples:piece/cannon` Cannon — Moves like a rook; captures only by jumping over exactly one piece (xiangqi cannon). Demonstrates screens.; `examples:piece/ghost_rook` Ghost Rook — Slides like a rook but passes through friendly pieces. Demonstrates pass-through. Tagged "rook", so it castles like a rook (standard castlin; `examples:piece/horse` Horse — Knight-like move along a path that can be blocked (xiangqi horse): one orthogonal step, then one diagonal step outward. Appearance: one fixe; `examples:piece/hurdler` Hurdler — Slides like a rook and may jump over up to two pawns (of either side) on the way — but never over other pieces. Advanced pass-through: a pie; `examples:piece/leveling_knight` Leveling Knight — Orthogonal slider whose range is 1 + its level (a per-piece variable). Demonstrates variable-driven movement.; `examples:piece/skipper` Skipper — Slides diagonally up to 3 cells and can cross holes in the board.; `examples:piece/sower` Sower — Steps one square orthogonally (never captures). With every move its player chooses whether to leave a pawn behind on the square it left — a ; `examples:piece/spectre` Spectre — Moves like a bishop but only by drifting through other pieces: it must pass at least one piece before it can stop, may pass as many pieces a; `examples:piece/teleporter` Teleporter — Steps like a king, or teleports to any empty cell of the owner's promotion region. Its steps slide; its teleports fade out and in (a movemen

**player** (4): `examples:player/blue` Blue — Four-player seat facing east.; `examples:player/green` Green — Four-player seat facing west.; `examples:player/red` Red — Four-player seat facing north.; `examples:player/yellow` Yellow — Four-player seat facing south.

**review_concept** (2): `examples:review_concept/freeze` Freeze — Built-in example of a review concept: explains uses of the Freeze ability in Reserve Freeze.; `examples:review_concept/hill_king` King to the hill — Explains king moves in games with the King of the Hill rule.

**ruleset** (8): `examples:ruleset/capture_bonus` Capture bonus — A capture gives an extra turn and shields the capturing piece. Triggers run in the order listed (both have priority 0).; `examples:ruleset/crazyhouse` Crazyhouse drops — Captured pieces join the capturer's reserve and may be dropped on any empty cell instead of moving. A promoted piece returns to the reserve ; `examples:ruleset/explosive_captures` Explosive captures — Captures blow up the surrounding pieces (pawns and kings survive).; `examples:ruleset/king_capture` King Capture overrides — Replaces only what differs from standard chess: royal safety off, castling without attack checks, win by capturing the king, draw without le; `examples:ruleset/king_of_the_hill` King of the Hill — Standard rules plus: a king on a centre square wins.; `examples:ruleset/loop_drops` Loop drops — Like Crazyhouse drops, but a captured piece keeps the type it has when captured (a promoted queen goes to the reserve as a queen): capture.r; `examples:ruleset/reserves` Captures go to the reserve — Captured pieces join the capturer's reserve and may be dropped on any empty cell; players start with 2 mana.; `examples:ruleset/three_check` Three-check — Declares a per-player counter and the trigger that counts checks.

**starting_board** (5): `examples:starting_board/cannons_horses` Cannons & horses — The standard army with xiangqi cannons instead of bishops and xiangqi horses instead of knights.; `examples:starting_board/chess960` Chess960 (random) — Random back rank: bishops on opposite colours, king between the rooks; Black mirrors White. Generated from the game's seed.; `examples:starting_board/four_player_demo` Four-player demo — One king and a pawn per seat on the cross board.; `examples:starting_board/ghost_rooks` Ghost rooks — The standard setup with ghost rooks.; `examples:starting_board/holes_demo` Holes demo — Kings, a rook and the example pieces around a board with a hole.

**tag_group** (1): `examples:tag_group/custom_minors` Custom minor pieces — Derives the standard "minor_piece" tag for pieces tagged "examples:minor", so rules written for minor pieces (insufficient material) also ap

**theme** (1): `examples:theme/midnight` Midnight — Blue board with a grain texture over a night-sky background; shows texture, background and font assets.

**trigger** (7): `examples:trigger/check_penalty` Check costs the engine 300 Elo — At the start of a turn in check, the player's engine strength drops by 300 Elo (from full strength: 3190). Only matters for bots.; `examples:trigger/explosion` Captures explode — After a capturing move, the pieces around the destination are removed (not pawns or kings, and not the capturing piece, which stands at the ; `examples:trigger/extra_turn_on_capture` Extra turn after a capture — Whoever captures moves again. Shows an event binding ($actingPlayer) and calling a reusable action with an argument.; `examples:trigger/king_capture_timeout` King Capture time-out — The opponent of the flagged player wins (no material exception).; `examples:trigger/king_of_the_hill` King reaches the hill — A king that reaches d4, e4, d5 or e5 wins. Combines the event binding $movingPiece with a reusable condition that takes an argument.; `examples:trigger/shield_capturer` Capturer is shielded — The capturing piece becomes immune to capture for two of its owner's turns (applyEffect on $capturingPiece).; `examples:trigger/three_check_counter` Count checks (Three-check) — Every check counts for the checking player; the third check wins. $affectedPlayer is the checked player, $actingPlayer the one who gave chec

**variable** (1): `examples:variable/captures` Captures made — A separate variable file with piece scope: every piece of a game that includes it has "captures" (read as $piece.vars.captures). Same as dec

**visual** (1): `examples:visual/explosion` Explosion — A fiery burst of particles (used by the explosive captures example).

### Pack `standard` — Standard Chess 1.0.0 (built-in, read-only)

Protected built-in definitions of standard chess. Read-only: duplicate into a custom pack to modify.

**board** (1): `standard:board/classic` Classic 8×8 — The standard 8×8 chessboard.

**bot_profile** (4): `standard:bot_profile/builtin` Built-in engine — Plays every gamemode — including abilities, triggers and custom pieces no other engine understands — by searching the game's own rules. Stre; `standard:bot_profile/fairy_stockfish` Fairy-Stockfish — Strong play in custom variants it can understand (custom boards and pieces, King Capture, drops). Choose a target rating or maximum strength; `standard:bot_profile/random` Random mover — Plays a random legal action every turn. Works in every gamemode; useful for testing.; `standard:bot_profile/stockfish` Stockfish — World-class strength for standard chess and Chess960. Choose a target rating (Elo) or maximum strength. Below 1320 its rating is approximate

**clock** (9): `standard:clock/blitz_3_2` 3 | 2 Blitz — 3 | 2 Blitz time control.; `standard:clock/blitz_5_3` 5 | 3 Blitz — 5 | 3 Blitz time control.; `standard:clock/bronstein_5_5` 5 min + 5 s Bronstein — 5 min + 5 s Bronstein time control.; `standard:clock/bullet_1_0` 1 | 0 Bullet — 1 | 0 Bullet time control.; `standard:clock/classical_30_0` 30 | 0 Classical — 30 | 0 Classical time control.; `standard:clock/delay_5_5` 5 min + 5 s delay — 5 min + 5 s delay time control.; `standard:clock/rapid_10_0` 10 | 0 Rapid — 10 | 0 Rapid time control.; `standard:clock/rapid_15_10` 15 | 10 Rapid — 15 | 10 Rapid time control.; `standard:clock/unlimited` Unlimited — Unlimited time control.

**condition** (2): `standard:condition/cannot_mate` Cannot checkmate — True if `player` cannot checkmate `opponent` by any series of legal moves: a lone king, or king and one minor piece against a lone king. (Ra; `standard:condition/insufficient_material` Insufficient material (dead position) — Only kings and minor pieces remain, and either at most one minor piece or only bishops all on the same colour. Selected by tags (king, minor

**control** (1): `standard:control/alternating_turns` Alternating turns — White begins; players alternate, one move per turn.

**engine** (3): `standard:engine/fairy_stockfish` Fairy-Stockfish — Stockfish for chess variants (WebAssembly, multi-threaded). Plays gamemodes whose JSON rules translate into a Fairy-Stockfish variant: custo; `standard:engine/generic` Built-in engine — The application's own engine. It searches the game's own legal actions (moves, drops, abilities), so it plays every gamemode, including cust; `standard:engine/stockfish` Stockfish 19 — The world-class open-source chess engine (Stockfish 19 lite, WebAssembly). Only for standard chess rules on the 8×8 board with the standard 

**gamemode** (1): `standard:gamemode/classic` Standard Chess — Classical chess under FIDE Laws, built entirely from modular definitions.

**glyph** (12): `standard:glyph/bishop` Bishop shape — The built-in bishop drawing (Cburnett set, BSD licence), recoloured per player. Use it for your own pieces through appearance.glyph, or copy; `standard:glyph/king` King shape — The built-in king drawing (Cburnett set, BSD licence), recoloured per player. Use it for your own pieces through appearance.glyph, or copy i; `standard:glyph/knight` Knight shape — The built-in knight drawing (Cburnett set, BSD licence), recoloured per player. Use it for your own pieces through appearance.glyph, or copy; `standard:glyph/modern/bishop` Bishop shape (Modern set) — The bishop of the built-in Modern piece set (the default look), traced from the reference picture: the same drawing for every colour, recolo; `standard:glyph/modern/king` King shape (Modern set) — The king of the built-in Modern piece set (the default look), traced from the reference picture: the same drawing for every colour, recolour; `standard:glyph/modern/knight` Knight shape (Modern set) — The knight of the built-in Modern piece set (the default look), traced from the reference picture: the same drawing for every colour, recolo; `standard:glyph/modern/pawn` Pawn shape (Modern set) — The pawn of the built-in Modern piece set (the default look), traced from the reference picture: the same drawing for every colour, recolour; `standard:glyph/modern/queen` Queen shape (Modern set) — The queen of the built-in Modern piece set (the default look), traced from the reference picture: the same drawing for every colour, recolou; `standard:glyph/modern/rook` Rook shape (Modern set) — The rook of the built-in Modern piece set (the default look), traced from the reference picture: the same drawing for every colour, recolour; `standard:glyph/pawn` Pawn shape — The built-in pawn drawing (Cburnett set, BSD licence), recoloured per player. Use it for your own pieces through appearance.glyph, or copy i; `standard:glyph/queen` Queen shape — The built-in queen drawing (Cburnett set, BSD licence), recoloured per player. Use it for your own pieces through appearance.glyph, or copy ; `standard:glyph/rook` Rook shape — The built-in rook drawing (Cburnett set, BSD licence), recoloured per player. Use it for your own pieces through appearance.glyph, or copy i

**notation** (1): `standard:notation/san` Standard algebraic notation — SAN with FEN mapping for standard chess.

**opening_book** (3): `standard:opening_book/classical` Classical openings — Common master-level openings with rough relative frequencies (up to 10 plies). Bots follow them while the game matches, choosing continuatio; `standard:opening_book/classical_extended` Classical openings (extended) — Common master-level openings and playable sidelines with rough relative weights (up to 16 plies). Bots follow them while the game matches, c; `standard:opening_book/classical_extended_two` Classical openings (expanded and weighted) — Expanded standard opening book: original lines, additional named variations, and legally replayed alternative move orders (up to 16 plies). 

**piece** (6): `standard:piece/bishop` Bishop — Slides any distance diagonally.; `standard:piece/king` King — Royal piece; steps one cell in any direction. Castling is added in phase 2.; `standard:piece/knight` Knight — Jumps in an L shape (2+1) over any pieces.; `standard:piece/pawn` Pawn — Moves one cell forward (two from its starting rank), captures one cell diagonally forward. En passant and promotion are added in phase 2 by ; `standard:piece/queen` Queen — Slides any distance in all eight directions.; `standard:piece/rook` Rook — Slides any distance horizontally or vertically.

**player** (2): `standard:player/black` Black — Moves down the board (towards rank 1).; `standard:player/white` White — Moves up the board (towards rank 8).

**ruleset** (5): `standard:ruleset/core` Standard core — Repetition key (castling rights, available en passant captures), resignation and time-out rules.; `standard:ruleset/draws` Draw rules — Fivefold repetition and the 75-move rule end the game automatically; threefold repetition and the 50-move rule can be claimed; dead position; `standard:ruleset/royal_safety` Royal safety — An action is illegal if it leaves any of the mover's royal pieces attacked (no moving into, staying in, or exposing check).; `standard:ruleset/special_moves` Standard special moves — En passant, castling and promotion, added to the standard pieces as data.; `standard:ruleset/victory` Checkmate and stalemate — Checkmate loses; stalemate draws. Evaluated for the player to move after every action.

**starting_board** (1): `standard:starting_board/classic` Standard starting position — The standard chess starting position.

**tag_group** (1): `standard:tag_group/castling_partner` Castling partners — Pieces a king may castle with: anything tagged "rook" (and anything declaring castling_partner directly). Add the "rook" tag to a custom pie

**theme** (3): `standard:theme/brown` Brown — Classic wood colours.; `standard:theme/green` Green — Dark interface with green and cream squares.; `standard:theme/high_contrast` High contrast — Strong contrast for low vision.

**trigger** (4): `standard:trigger/halfmove_clock` Halfmove clock — Counts plies since the last capture or pawn move.; `standard:trigger/king_captured` King captured — Capturing a royal piece wins immediately.; `standard:trigger/resignation` Resignation — The other player wins.; `standard:trigger/timeout` Time-out — The opponent wins on time, unless they cannot checkmate by any series of legal moves (then it is a draw).

## 11. Example definitions

Real, valid definitions as written in their packs.

### `standard:piece/knight`

```json
{
 "schemaVersion": 1,
 "id": "standard:piece/knight",
 "name": "Knight",
 "description": "Jumps in an L shape (2+1) over any pieces.",
 "author": "Modular Chess Platform",
 "tags": [
  "standard",
  "minor_piece",
  "knight",
  "promotion_target"
 ],
 "symbol": "N",
 "materialValue": 3,
 "appearance": {
  "glyph": "knight"
 },
 "movementRules": [
  {
   "id": "jump",
   "type": "leap",
   "vectors": [
    [
     1,
     2
    ]
   ],
   "symmetry": "rotate8"
  }
 ]
}
```

### `standard:piece/pawn`

```json
{
 "schemaVersion": 1,
 "id": "standard:piece/pawn",
 "name": "Pawn",
 "description": "Moves one cell forward (two from its starting rank), captures one cell diagonally forward. En passant and promotion are added in phase 2 by rulesets.",
 "author": "Modular Chess Platform",
 "tags": [
  "standard",
  "pawn"
 ],
 "symbol": "P",
 "materialValue": 1,
 "appearance": {
  "glyph": "pawn"
 },
 "movementRules": [
  {
   "id": "advance",
   "type": "leap",
   "vectors": [
    [
     0,
     1
    ]
   ],
   "destination": {
    "empty": true,
    "enemy": false
   },
   "capture": "none",
   "threatens": false,
   "tags": [
    "pawn_move"
   ],
   "description": "One cell straight forward onto an empty cell."
  },
  {
   "id": "double_step",
   "type": "ray",
   "vectors": [
    [
     0,
     1
    ]
   ],
   "minSteps": 2,
   "maxSteps": 2,
   "enabledWhen": {
    "op": "and",
    "args": [
     {
      "op": "eq",
      "args": [
       "$piece.moveCount",
       0
      ]
     },
     {
      "op": "inRegion",
      "cell": "$origin",
      "region": "pawnStart",
      "player": "$owner"
     }
    ]
   },
   "destination": {
    "empty": true,
    "enemy": false
   },
   "capture": "none",
   "threatens": false,
   "tags": [
    "pawn_move",
    "double_step"
   ],
   "description": "Two cells forward from the owner's pawn-start region if the pawn has not moved; both cells must be empty."
  },
  {
   "id": "capture",
   "type": "leap",
   "vectors": [
    [
     1,
     1
    ]
   ],
   "symmetry": "mirror",
   "destination": {
    "empty": false,
    "enemy": true
   },
   "tags": [
    "pawn_move",
    "capture"
   ],
   "description": "Captures one cell diagonally forward. Attacks both diagonals even when empty."
  }
 ]
}
```

### `challenges:board/swamps`

```json
{
 "schemaVersion": 1,
 "id": "challenges:board/swamps",
 "name": "Swamp board",
 "description": "Classic board whose four centre-adjacent cells (c4, f4, c5, f5) are swamps.",
 "extends": "standard:board/classic",
 "cells": [
  {
   "at": "c4",
   "terrain": "swamp",
   "tags": [
    "hazard"
   ]
  },
  {
   "at": "f4",
   "terrain": "swamp",
   "tags": [
    "hazard"
   ]
  },
  {
   "at": "c5",
   "terrain": "swamp",
   "tags": [
    "hazard"
   ]
  },
  {
   "at": "f5",
   "terrain": "swamp",
   "tags": [
    "hazard"
   ]
  }
 ],
 "author": "Modular Chess Platform",
 "tags": [
  "challenge"
 ],
 "cellAppearances": [
  "challenges:cell_appearance/swamp"
 ]
}
```

### `examples:board/cylinder`

```json
{
 "schemaVersion": 1,
 "id": "examples:board/cylinder",
 "name": "Cylinder 8×8",
 "description": "Files wrap around: moving off the h-file continues on the a-file.",
 "author": "Modular Chess Platform",
 "tags": [
  "example"
 ],
 "topology": "grid",
 "dimensions": {
  "width": 8,
  "height": 8
 },
 "wrap": {
  "x": true
 }
}
```

### `challenges:starting_board/swamps`

```json
{
 "schemaVersion": 1,
 "id": "challenges:starting_board/swamps",
 "name": "Swamp board, standard setup",
 "extends": "standard:starting_board/classic",
 "board": "challenges:board/swamps",
 "author": "Modular Chess Platform",
 "tags": [
  "challenge"
 ]
}
```

### `challenges:starting_board/cylinder`

```json
{
 "schemaVersion": 1,
 "id": "challenges:starting_board/cylinder",
 "name": "Cylinder, standard setup",
 "extends": "standard:starting_board/classic",
 "board": "challenges:board/cylinder",
 "author": "Modular Chess Platform",
 "tags": [
  "challenge"
 ]
}
```

### `standard:gamemode/classic`

```json
{
 "schemaVersion": 1,
 "id": "standard:gamemode/classic",
 "name": "Standard Chess",
 "description": "Classical chess under FIDE Laws, built entirely from modular definitions.",
 "author": "Modular Chess Platform",
 "tags": [
  "standard",
  "classic"
 ],
 "players": [
  "standard:player/white",
  "standard:player/black"
 ],
 "minPlayers": 2,
 "maxPlayers": 2,
 "startingBoards": [
  "standard:starting_board/classic"
 ],
 "rulesets": [
  "standard:ruleset/core",
  "standard:ruleset/special_moves",
  "standard:ruleset/royal_safety",
  "standard:ruleset/victory",
  "standard:ruleset/draws"
 ],
 "control": "standard:control/alternating_turns",
 "clocks": [
  "standard:clock/unlimited",
  "standard:clock/bullet_1_0",
  "standard:clock/blitz_3_2",
  "standard:clock/blitz_5_3",
  "standard:clock/rapid_10_0",
  "standard:clock/rapid_15_10",
  "standard:clock/classical_30_0",
  "standard:clock/delay_5_5",
  "standard:clock/bronstein_5_5"
 ],
 "defaultClock": "standard:clock/unlimited",
 "notation": "standard:notation/san",
 "parameters": [
  {
   "key": "autoClaimDraws",
   "label": "Automatically claim draws (casual)",
   "description": "Threefold repetition and the 50-move rule end the game without a claim.",
   "type": "boolean",
   "default": true
  }
 ],
 "drawOffers": true,
 "premoves": {
  "enabled": true,
  "multiple": true
 },
 "playModes": [
  "local",
  "engine",
  "engineVsEngine",
  "online"
 ],
 "engineRequirements": {
  "variant": "chess",
  "standardChessCompatible": true
 },
 "assistance": {
  "evaluation": false,
  "moveQuality": false
 },
 "icon": "♔",
 "openingBooks": [
  "standard:opening_book/classical_extended",
  "standard:opening_book/classical"
 ],
 "category": "Standard"
}
```

### `examples:gamemode/king_capture`

```json
{
 "schemaVersion": 1,
 "id": "examples:gamemode/king_capture",
 "name": "King Capture",
 "description": "Standard chess where check does not restrict moves and you win by capturing the opposing king. Reuses every standard definition except the King Capture overrides.",
 "author": "Modular Chess Platform",
 "tags": [
  "example",
  "variant",
  "win_condition"
 ],
 "players": [
  "standard:player/white",
  "standard:player/black"
 ],
 "minPlayers": 2,
 "maxPlayers": 2,
 "startingBoards": [
  "standard:starting_board/classic"
 ],
 "rulesets": [
  "standard:ruleset/core",
  "standard:ruleset/special_moves",
  "standard:ruleset/draws",
  "examples:ruleset/king_capture"
 ],
 "control": "standard:control/alternating_turns",
 "clocks": [
  "standard:clock/unlimited",
  "standard:clock/bullet_1_0",
  "standard:clock/blitz_3_2",
  "standard:clock/blitz_5_3",
  "standard:clock/rapid_10_0",
  "standard:clock/rapid_15_10",
  "standard:clock/classical_30_0",
  "standard:clock/delay_5_5",
  "standard:clock/bronstein_5_5"
 ],
 "defaultClock": "standard:clock/unlimited",
 "notation": "standard:notation/san",
 "drawOffers": true,
 "playModes": [
  "local",
  "engine",
  "engineVsEngine",
  "online"
 ],
 "engineRequirements": {
  "standardChessCompatible": false
 },
 "parameters": [
  {
   "key": "autoClaimDraws",
   "label": "Automatically claim draws (casual)",
   "description": "Threefold repetition and the 50-move rule end the game without a claim.",
   "type": "boolean",
   "default": true
  }
 ],
 "premoves": {
  "enabled": true,
  "multiple": true
 },
 "assistance": {
  "evaluation": false,
  "moveQuality": false
 },
 "icon": "👑",
 "category": "Classic variants"
}
```

### `examples:condition/first_move`

```json
{
 "schemaVersion": 1,
 "id": "examples:condition/first_move",
 "name": "Piece has not moved yet",
 "description": "True while $piece has never moved. Reuse it with {\"type\": \"ref\", \"condition\": \"examples:condition/first_move\"}.",
 "author": "Modular Chess Platform",
 "tags": [
  "example",
  "building-block"
 ],
 "condition": {
  "type": "compare",
  "left": "$piece.moveCount",
  "operator": "equal",
  "right": 0
 }
}
```

### `examples:condition/gave_check`

```json
{
 "schemaVersion": 1,
 "id": "examples:condition/gave_check",
 "name": "Opponent is in check",
 "description": "True when any opponent of $player is in check (uses a list filter and any).",
 "author": "Modular Chess Platform",
 "tags": [
  "example",
  "building-block"
 ],
 "condition": {
  "type": "expression",
  "value": {
   "op": "any",
   "list": "$state.activePlayers",
   "as": "p",
   "where": {
    "op": "and",
    "args": [
     {
      "op": "neq",
      "args": [
       "$p",
       "$player"
      ]
     },
     "$p.inCheck"
    ]
   }
  }
 }
}
```

### `challenges:trigger/swamp`

```json
{
 "schemaVersion": 1,
 "id": "challenges:trigger/swamp",
 "name": "Swamp",
 "description": "A non-royal piece that ends its move on a swamp cell is stuck for its owner's next turn.",
 "event": "piece.moved",
 "conditions": {
  "type": "expression",
  "value": {
   "op": "and",
   "args": [
    {
     "op": "not",
     "value": "$movingPiece.royal"
    },
    {
     "op": "contains",
     "list": "$to.tags",
     "value": "hazard"
    }
   ]
  }
 },
 "actions": [
  {
   "type": "applyEffect",
   "effect": "challenges:effect/stuck",
   "target": "$movingPiece"
  },
  {
   "type": "showVisual",
   "style": "text",
   "text": "Stuck!",
   "at": "$movingPiece",
   "color": "#aed581"
  },
  {
   "type": "showVisual",
   "style": "ripple",
   "at": "$to",
   "color": "#558b2f"
  }
 ],
 "author": "Modular Chess Platform",
 "tags": [
  "challenge"
 ]
}
```

### `challenges:trigger/crumbling_cell`

```json
{
 "schemaVersion": 1,
 "id": "challenges:trigger/crumbling_cell",
 "name": "A cell crumbles",
 "description": "Every 6 actions a random empty cell becomes unavailable for 8 actions.",
 "event": "turn.ended",
 "every": 6,
 "actions": [
  {
   "type": "forEach",
   "as": "c",
   "list": [
    {
     "op": "choice",
     "values": {
      "op": "filter",
      "list": {
       "op": "regionCells",
       "region": "all"
      },
      "as": "c",
      "where": "$c.empty"
     }
    }
   ],
   "actions": [
    {
     "type": "setCellInaccessible",
     "cell": "$c",
     "plies": 8,
     "onFailure": "skip"
    },
    {
     "type": "showVisual",
     "style": "burst",
     "at": "$c",
     "colors": [
      "#8d6e63",
      "#a1887f",
      "#5d4037"
     ],
     "shape": "square",
     "count": 16,
     "spread": 0.8
    },
    {
     "type": "showVisual",
     "style": "text",
     "text": {
      "op": "format",
      "text": "{c} crumbles",
      "values": {
       "c": "$c"
      }
     },
     "at": "$c",
     "color": "#ffcc80"
    }
   ]
  }
 ],
 "author": "Modular Chess Platform",
 "tags": [
  "challenge"
 ]
}
```

### `examples:action/explode`

```json
{
 "schemaVersion": 1,
 "id": "examples:action/explode",
 "name": "Explode around a cell",
 "description": "Removes every non-pawn, non-royal piece next to $cell (8 neighbours). Shows forEach over a filtered list with a named loop variable ($c).",
 "author": "Modular Chess Platform",
 "tags": [
  "example",
  "building-block"
 ],
 "parameters": [
  {
   "name": "cell",
   "description": "Centre of the explosion."
  }
 ],
 "actions": [
  {
   "type": "showVisual",
   "visual": "examples:visual/explosion",
   "at": "$cell"
  },
  {
   "type": "showVisual",
   "style": "ripple",
   "at": "$cell",
   "color": "#ff7043",
   "spread": 1.5
  },
  {
   "type": "forEach",
   "list": {
    "op": "filter",
    "list": {
     "op": "neighbors",
     "cell": "$cell",
     "diagonal": true
    },
    "as": "c",
    "where": {
     "op": "and",
     "args": [
      {
       "op": "not",
       "value": "$c.empty"
      },
      {
       "op": "neq",
       "args": [
        "$c.occupant.type",
        "standard:piece/pawn"
       ]
      },
      {
       "op": "not",
       "value": {
        "op": "coalesce",
        "args": [
         "$c.occupant.royal",
         false
        ]
       }
      }
     ]
    }
   },
   "as": "c",
   "actions": [
    {
     "type": "removePiece",
     "piece": "$c.occupant"
    }
   ]
  },
  {
   "type": "showVisual",
   "style": "text",
   "text": "Boom!",
   "at": "$cell",
   "color": "#ffca28",
   "size": 1.2
  }
 ]
}
```

### `examples:action/skip_next_turn`

```json
{
 "schemaVersion": 1,
 "id": "examples:action/skip_next_turn",
 "name": "Skip the next turn",
 "description": "$player misses their next turn.",
 "author": "Modular Chess Platform",
 "tags": [
  "example",
  "building-block"
 ],
 "parameters": [
  {
   "name": "player"
  }
 ],
 "actions": [
  {
   "type": "skipTurn",
   "player": "$player",
   "turns": 1
  },
  {
   "type": "showMessage",
   "text": "Turn skipped"
  }
 ]
}
```

### `challenges:control/coin_toss`

```json
{
 "schemaVersion": 1,
 "id": "challenges:control/coin_toss",
 "name": "Coin toss for the first move",
 "initialPlayer": {
  "op": "choice",
  "values": [
   "white",
   "black"
  ]
 },
 "actionsPerTurn": 1,
 "skipEliminated": true,
 "phases": [
  {
   "id": "play",
   "permits": [
    "move"
   ]
  }
 ],
 "author": "Modular Chess Platform",
 "tags": [
  "challenge"
 ]
}
```

### `challenges:control/four_player`

```json
{
 "schemaVersion": 1,
 "id": "challenges:control/four_player",
 "name": "Four players clockwise",
 "initialPlayer": "red",
 "turnOrder": [
  "red",
  "blue",
  "yellow",
  "green"
 ],
 "actionsPerTurn": 1,
 "skipEliminated": true,
 "phases": [
  {
   "id": "play",
   "permits": [
    "move"
   ]
  }
 ],
 "author": "Modular Chess Platform",
 "tags": [
  "challenge"
 ]
}
```

### `standard:clock/unlimited`

```json
{
 "schemaVersion": 1,
 "id": "standard:clock/unlimited",
 "name": "Unlimited",
 "description": "Unlimited time control.",
 "author": "Modular Chess Platform",
 "tags": [
  "standard"
 ],
 "type": "none"
}
```

### `examples:clock/blitz_4_2`

```json
{
 "schemaVersion": 1,
 "id": "examples:clock/blitz_4_2",
 "name": "4 | 2 Blitz",
 "description": "Four minutes per player, two seconds added after every move.",
 "type": "fischer",
 "initialSeconds": 240,
 "incrementSeconds": 2,
 "startOn": "firstAction"
}
```

### `examples:variable/captures`

```json
{
 "schemaVersion": 1,
 "id": "examples:variable/captures",
 "name": "Captures made",
 "description": "A separate variable file with piece scope: every piece of a game that includes it has \"captures\" (read as $piece.vars.captures). Same as declaring it inline on each piece type.",
 "author": "Modular Chess Platform",
 "tags": [
  "example"
 ],
 "variable": {
  "key": "captures",
  "type": "integer",
  "scope": "piece",
  "default": 0,
  "min": 0,
  "label": "Captures",
  "display": {
   "location": "piece"
  }
 }
}
```

### `examples:expression/dice_roll`

```json
{
 "schemaVersion": 1,
 "id": "examples:expression/dice_roll",
 "name": "Dice roll",
 "description": "A random whole number from 1 to 6. Random, so only usable where randomness is allowed (actions, initial values).",
 "author": "Modular Chess Platform",
 "tags": [
  "example",
  "building-block"
 ],
 "parameters": [],
 "returns": "integer",
 "purity": "effectful",
 "body": {
  "op": "randomInt",
  "min": 1,
  "max": 6
 }
}
```

### `examples:expression/range_with_level`

```json
{
 "schemaVersion": 1,
 "id": "examples:expression/range_with_level",
 "name": "Range with level",
 "description": "base + the piece's level variable.",
 "author": "Modular Chess Platform",
 "tags": [
  "example"
 ],
 "parameters": [
  {
   "name": "base",
   "type": "integer"
  },
  {
   "name": "piece",
   "type": "piece"
  }
 ],
 "returns": "integer",
 "body": {
  "op": "add",
  "args": [
   "$base",
   {
    "op": "variable",
    "scope": "piece",
    "key": "level",
    "target": "$piece"
   }
  ]
 }
}
```

### `standard:ruleset/victory`

```json
{
 "schemaVersion": 1,
 "id": "standard:ruleset/victory",
 "name": "Checkmate and stalemate",
 "description": "Checkmate loses; stalemate draws. Evaluated for the player to move after every action.",
 "author": "Modular Chess Platform",
 "tags": [
  "standard"
 ],
 "rules": [
  {
   "key": "checkmate",
   "type": "endCondition",
   "priority": 100,
   "condition": {
    "type": "checkmate"
   },
   "outcome": {
    "result": "loss"
   },
   "reason": "checkmate"
  },
  {
   "key": "stalemate",
   "type": "endCondition",
   "priority": 90,
   "condition": {
    "type": "stalemate"
   },
   "outcome": {
    "result": "draw"
   },
   "reason": "stalemate"
  },
  {
   "key": "king_captured",
   "type": "triggers",
   "triggers": [
    "standard:trigger/king_captured"
   ]
  }
 ]
}
```

### `challenges:ruleset/crumbling_board`

```json
{
 "schemaVersion": 1,
 "id": "challenges:ruleset/crumbling_board",
 "name": "Crumbling board",
 "description": "Temporarily unavailable cells.",
 "rules": [
  {
   "key": "crumble",
   "type": "triggers",
   "triggers": [
    "challenges:trigger/crumbling_cell"
   ]
  }
 ],
 "author": "Modular Chess Platform",
 "tags": [
  "challenge"
 ],
 "cellAppearances": [
  "challenges:cell_appearance/crumbled"
 ]
}
```

### `standard:player/white`

```json
{
 "schemaVersion": 1,
 "id": "standard:player/white",
 "name": "White",
 "description": "Moves up the board (towards rank 8).",
 "author": "Modular Chess Platform",
 "tags": [
  "standard"
 ],
 "playerId": "white",
 "color": "white",
 "orientation": "north",
 "controller": "any",
 "regions": {
  "home": "rank_1",
  "pawnStart": "rank_2",
  "promotion": "rank_8"
 }
}
```

### `standard:player/black`

```json
{
 "schemaVersion": 1,
 "id": "standard:player/black",
 "name": "Black",
 "description": "Moves down the board (towards rank 1).",
 "author": "Modular Chess Platform",
 "tags": [
  "standard"
 ],
 "playerId": "black",
 "color": "black",
 "orientation": "south",
 "controller": "any",
 "regions": {
  "home": "rank_8",
  "pawnStart": "rank_7",
  "promotion": "rank_1"
 }
}
```

### `challenges:effect/stuck`

```json
{
 "schemaVersion": 1,
 "id": "challenges:effect/stuck",
 "name": "Stuck in the swamp",
 "description": "Cannot move for one of its owner's turns.",
 "target": "piece",
 "duration": {
  "unit": "ownerTurns",
  "amount": 1
 },
 "stacking": "refresh",
 "icon": "🪤",
 "modifiers": [
  {
   "type": "preventMovement"
  }
 ],
 "author": "Modular Chess Platform",
 "tags": [
  "challenge"
 ]
}
```

### `examples:effect/shielded`

```json
{
 "schemaVersion": 1,
 "id": "examples:effect/shielded",
 "name": "Shielded",
 "description": "The piece cannot be captured during its owner's next two turns.",
 "author": "Modular Chess Platform",
 "tags": [
  "example"
 ],
 "target": "piece",
 "duration": {
  "unit": "ownerTurns",
  "amount": 2
 },
 "stacking": "refresh",
 "icon": "🛡️",
 "modifiers": [
  {
   "type": "immuneToCapture"
  }
 ]
}
```

### `challenges:ability/open_horse`

```json
{
 "schemaVersion": 1,
 "id": "challenges:ability/open_horse",
 "name": "Open the horse",
 "description": "Once per knight: two pawns of its owner step out onto empty cells next to it (not on the first or last rank). Right-click or long-press the knight.",
 "icon": "🐴",
 "interaction": {
  "input": "self",
  "label": "Open the horse",
  "icon": "🐴"
 },
 "maxUses": 1,
 "consumesTurn": true,
 "activation": {
  "type": "expression",
  "value": {
   "op": "gt",
   "args": [
    {
     "op": "count",
     "list": {
      "op": "slice",
      "end": 2,
      "list": {
       "op": "filter",
       "list": {
        "op": "neighbors",
        "cell": {
         "op": "notNull",
         "value": "$piece.cell"
        },
        "diagonal": true
       },
       "as": "c",
       "where": {
        "op": "and",
        "args": [
         "$c.empty",
         {
          "op": "gt",
          "args": [
           "$c.y",
           0
          ]
         },
         {
          "op": "lt",
          "args": [
           "$c.y",
           7
          ]
         }
        ]
       }
      }
     }
    },
    0
   ]
  }
 },
 "visual": "challenges:visual/puff",
 "actions": [
  {
   "type": "forEach",
   "as": "c",
   "list": {
    "op": "slice",
    "end": 2,
    "list": {
     "op": "filter",
     "list": {
      "op": "neighbors",
      "cell": {
       "op": "notNull",
       "value": "$piece.cell"
      },
      "diagonal": true
     },
     "as": "c",
     "where": {
      "op": "and",
      "args": [
       "$c.empty",
       {
        "op": "gt",
        "args": [
         "$c.y",
         0
        ]
       },
       {
        "op": "lt",
        "args": [
         "$c.y",
         7
        ]
       }
      ]
     }
    }
   },
   "actions": [
    {
     "type": "createPiece",
     "pieceType": "standard:piece/pawn",
     "owner": "$player",
     "cell": "$c",
     "ifOccupied": "skip"
    },
    {
     "type": "showVisual",
     "style": "highlight",
     "animation": "appear",
     "color": "#8d6e63",
     "at": "$c"
    }
   ]
  },
  {
   "type": "showVisual",
   "visual": "challenges:visual/event",
   "title": "Trojan horse",
   "text": {
    "op": "format",
    "text": "{piece} ({cell}) opens: soldiers step out!",
    "values": {
     "piece": "$piece",
     "cell": "$piece.cell"
    }
   },
   "at": "$piece"
  }
 ],
 "author": "Modular Chess Platform",
 "tags": [
  "challenge"
 ]
}
```

### `examples:ability/freeze`

```json
{
 "schemaVersion": 1,
 "id": "examples:ability/freeze",
 "name": "Freeze",
 "description": "Spend 1 mana: an enemy piece cannot move on its owner's next turn.",
 "author": "Modular Chess Platform",
 "tags": [
  "example"
 ],
 "icon": "examples:asset/snowflake",
 "maxUses": 2,
 "cost": [
  {
   "scope": "player",
   "key": "mana",
   "amount": 1
  }
 ],
 "targets": [
  {
   "name": "victim",
   "kind": "piece",
   "from": {
    "op": "filter",
    "list": "$state.pieces",
    "as": "p",
    "where": {
     "op": "and",
     "args": [
      {
       "op": "neq",
       "args": [
        "$p.owner",
        "$player"
       ]
      },
      {
       "op": "eq",
       "args": [
        "$p.location",
        "board"
       ]
      },
      {
       "op": "not",
       "value": "$p.royal"
      }
     ]
    }
   }
  }
 ],
 "actions": [
  {
   "type": "applyEffect",
   "effect": "examples:effect/frozen",
   "target": "$victim"
  }
 ]
}
```

### `standard:engine/fairy_stockfish`

```json
{
 "schemaVersion": 1,
 "id": "standard:engine/fairy_stockfish",
 "name": "Fairy-Stockfish",
 "description": "Stockfish for chess variants (WebAssembly, multi-threaded). Plays gamemodes whose JSON rules translate into a Fairy-Stockfish variant: custom boards up to 12×10, custom leaping/riding/hopping pieces, King Capture, drops. Rules it cannot express (abilities, triggers, effects …) make it unavailable.",
 "author": "Modular Chess Platform",
 "tags": [
  "standard"
 ],
 "provider": "uci",
 "icon": "🧚",
 "uci": {
  "binary": "fairy-stockfish",
  "variants": "fairy",
  "eloOptions": {
   "limit": "UCI_LimitStrength",
   "elo": "UCI_Elo",
   "min": 500,
   "max": 2850
  },
  "options": {
   "Threads": 2,
   "Hash": 32
  }
 },
 "strength": {
  "offered": {
   "min": 0,
   "max": 2850
  },
  "below": {
   "temperature": [
    0.5,
    3
   ],
   "maxMistakeRate": 0.5,
   "exponent": 1.5
  }
 },
 "capabilities": {
  "evaluate": true,
  "multiPV": 500,
  "limits": [
   "depth",
   "timeMs",
   "nodes"
  ],
  "nonMovementActions": true
 },
 "compatibility": {
  "translator": "fairy"
 },
 "defaultLimits": {
  "timeMs": 800
 }
}
```

### `standard:engine/stockfish`

```json
{
 "schemaVersion": 1,
 "id": "standard:engine/stockfish",
 "name": "Stockfish 19",
 "description": "The world-class open-source chess engine (Stockfish 19 lite, WebAssembly). Only for standard chess rules on the 8×8 board with the standard pieces (Chess960 included).",
 "author": "Modular Chess Platform",
 "tags": [
  "standard"
 ],
 "provider": "uci",
 "uci": {
  "binary": "stockfish-lite",
  "eloOptions": {
   "limit": "UCI_LimitStrength",
   "elo": "UCI_Elo",
   "min": 1320,
   "max": 3190
  }
 },
 "capabilities": {
  "evaluate": true,
  "multiPV": 500,
  "limits": [
   "depth",
   "timeMs",
   "nodes"
  ],
  "nonMovementActions": false
 },
 "compatibility": {
  "rulesets": [
   "standard:ruleset/core",
   "standard:ruleset/special_moves",
   "standard:ruleset/royal_safety",
   "standard:ruleset/victory",
   "standard:ruleset/draws"
  ],
  "boards": [
   "standard:board/classic"
  ],
  "pieceTypes": [
   "standard:piece/king",
   "standard:piece/queen",
   "standard:piece/rook",
   "standard:piece/bishop",
   "standard:piece/knight",
   "standard:piece/pawn"
  ],
  "requiresFen": true
 },
 "defaultLimits": {
  "timeMs": 700
 },
 "icon": "🐟",
 "strength": {
  "offered": {
   "min": 0,
   "max": 3190
  },
  "below": {
   "temperature": [
    0.5,
    3
   ],
   "maxMistakeRate": 0.5,
   "exponent": 1.5
  },
  "calibrated": {
   "min": 1000,
   "max": 1319
  }
 }
}
```

### `examples:bot_profile/repeatable`

```json
{
 "schemaVersion": 1,
 "name": "Repeatable",
 "icon": "🔁",
 "author": "Modular Chess Platform",
 "tags": [
  "example"
 ],
 "category": "engine",
 "description": "Built-in engine with opening books and variety turned off: with the same seed it plays the same game every time (useful for tests and puzzles).",
 "engine": "standard:engine/generic",
 "openings": false,
 "id": "examples:bot_profile/repeatable"
}
```

### `examples:bot_profile/second_best`

```json
{
 "schemaVersion": 1,
 "author": "Modular Chess Platform",
 "tags": [
  "example",
  "challenge"
 ],
 "category": "challenge",
 "name": "Second-best",
 "icon": "🥈",
 "description": "Stockfish that always plays its second-highest-ranked move.",
 "engine": "standard:engine/stockfish",
 "maxStrength": true,
 "adjustable": false,
 "selection": {
  "strategy": "nthBest",
  "n": 2
 },
 "limits": {
  "depth": 10
 },
 "id": "examples:bot_profile/second_best"
}
```

### `standard:notation/san`

```json
{
 "schemaVersion": 1,
 "id": "standard:notation/san",
 "name": "Standard algebraic notation",
 "description": "SAN with FEN mapping for standard chess.",
 "author": "Modular Chess Platform",
 "tags": [
  "standard"
 ],
 "omitSymbolTags": [
  "pawn"
 ],
 "captureMark": "x",
 "promotionPrefix": "=",
 "checkMark": "+",
 "mateMark": "#",
 "fen": {
  "pieces": {
   "K": "standard:piece/king",
   "Q": "standard:piece/queen",
   "R": "standard:piece/rook",
   "B": "standard:piece/bishop",
   "N": "standard:piece/knight",
   "P": "standard:piece/pawn"
  },
  "players": [
   "white",
   "black"
  ],
  "sideToMove": {
   "w": "white",
   "b": "black"
  },
  "castlingPartnerTag": "castling_partner",
  "royalTag": "royal",
  "enPassantVariable": "enPassant",
  "halfmoveVariable": "halfmoveClock"
 }
}
```

### `standard:theme/brown`

```json
{
 "schemaVersion": 1,
 "id": "standard:theme/brown",
 "name": "Brown",
 "description": "Classic wood colours.",
 "author": "Modular Chess Platform",
 "tags": [
  "standard"
 ],
 "board": {
  "light": "#f0d9b5",
  "dark": "#b58863",
  "lastMove": "rgba(205,210,106,0.75)",
  "selected": "rgba(20,85,30,0.5)",
  "check": "rgba(235,64,52,0.85)",
  "legalDot": "rgba(20,85,30,0.35)",
  "capture": "rgba(20,85,30,0.35)",
  "premove": "rgba(20,30,85,0.5)",
  "arrow": "rgba(21,120,27,0.8)",
  "markers": [
   "rgba(235,97,80,0.8)",
   "rgba(172,206,89,0.8)",
   "rgba(82,176,220,0.8)",
   "rgba(255,170,0,0.8)"
  ],
  "blocked": "#6b5440"
 },
 "ui": {
  "background": "#302e2b",
  "panel": "#262522",
  "panelAlt": "#3c3a37",
  "text": "#ffffff",
  "muted": "#bababa",
  "accent": "#81b64c",
  "danger": "#e02828"
 },
 "pieceStyle": {
  "light": "#ffffff",
  "dark": "#000000",
  "outline": "#000000"
 }
}
```

### `standard:theme/green`

```json
{
 "schemaVersion": 1,
 "id": "standard:theme/green",
 "name": "Green",
 "description": "Dark interface with green and cream squares.",
 "author": "Modular Chess Platform",
 "tags": [
  "standard"
 ],
 "board": {
  "light": "#ebecd0",
  "dark": "#739552",
  "lastMove": "rgba(255,255,51,0.5)",
  "selected": "rgba(255,255,51,0.5)",
  "check": "rgba(235,64,52,0.85)",
  "legalDot": "rgba(0,0,0,0.14)",
  "capture": "rgba(0,0,0,0.14)",
  "premove": "rgba(20,85,200,0.55)",
  "arrow": "rgba(255,170,0,0.8)",
  "markers": [
   "rgba(235,97,80,0.8)",
   "rgba(172,206,89,0.8)",
   "rgba(82,176,220,0.8)",
   "rgba(255,170,0,0.8)"
  ],
  "blocked": "#5a5550"
 },
 "ui": {
  "background": "#302e2b",
  "panel": "#262522",
  "panelAlt": "#3c3a37",
  "text": "#ffffff",
  "muted": "#bababa",
  "accent": "#81b64c",
  "danger": "#e02828"
 },
 "pieceStyle": {
  "light": "#ffffff",
  "dark": "#000000",
  "outline": "#000000"
 }
}
```

### `examples:asset/snowflake`

```json
{
 "schemaVersion": 1,
 "id": "examples:asset/snowflake",
 "name": "Snowflake",
 "description": "Icon for freezing effects (original SVG).",
 "author": "Modular Chess Platform",
 "tags": [
  "example"
 ],
 "type": "svg",
 "viewBox": "0 0 100 100",
 "data": "<g stroke='#7fd3ff' stroke-width='8' stroke-linecap='round' fill='none'><path d='M50 8v84M14 29l72 42M14 71l72-42'/><path d='M38 14l12 12 12-12M38 86l12-12 12 12M10 45l17 5-5 17M90 55l-17-5 5-17M22 82l5-17-17-5M78 18l-5 17 17 5'/></g>"
}
```

### `examples:asset/horse_white`

```json
{
 "schemaVersion": 1,
 "id": "examples:asset/horse_white",
 "name": "Horse (white side)",
 "description": "Per-colour piece art: fixed colours, not recoloured (recolor: false).",
 "author": "Modular Chess Platform",
 "tags": [
  "example"
 ],
 "type": "svg",
 "viewBox": "0 0 100 100",
 "recolor": false,
 "data": "<path d='M30 85 L34 60 Q22 52 26 38 L40 18 L46 26 Q62 22 72 36 Q80 50 74 62 L68 85 Z' fill='#f4ead2' stroke='#3b2f1e' stroke-width='4' stroke-linejoin='round'/><circle cx='44' cy='36' r='4' fill='#3b2f1e'/><path d='M50 26 Q60 34 62 48' fill='none' stroke='#3b2f1e' stroke-width='3'/>"
}
```

### `standard:glyph/pawn`

```json
{
 "schemaVersion": 1,
 "id": "standard:glyph/pawn",
 "name": "Pawn shape",
 "description": "The built-in pawn drawing (Cburnett set, BSD licence), recoloured per player. Use it for your own pieces through appearance.glyph, or copy it as a starting point.",
 "tags": [
  "builtin-art"
 ],
 "viewBox": "0 0 45 45",
 "light": "<path d=\"M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z\" fill=\"{B}\" stroke=\"{L}\" stroke-width=\"1.5\" stroke-linecap=\"round\"/>",
 "dark": "<path d=\"M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z\" stroke=\"{B}\" stroke-width=\"1.5\" stroke-linecap=\"round\"/>"
}
```

### `standard:glyph/rook`

```json
{
 "schemaVersion": 1,
 "id": "standard:glyph/rook",
 "name": "Rook shape",
 "description": "The built-in rook drawing (Cburnett set, BSD licence), recoloured per player. Use it for your own pieces through appearance.glyph, or copy it as a starting point.",
 "tags": [
  "builtin-art"
 ],
 "viewBox": "0 0 45 45",
 "light": "<g fill=\"{B}\" fill-rule=\"evenodd\" stroke=\"{L}\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M9 39h27v-3H9v3zm3-3v-4h21v4H12zm-1-22V9h4v2h5V9h5v2h5V9h4v5\" stroke-linecap=\"butt\"/><path d=\"M34 14l-3 3H14l-3-3\"/><path d=\"M31 17v12.5H14V17\" stroke-linecap=\"butt\" stroke-linejoin=\"miter\"/><path d=\"M31 29.5l1.5 2.5h-20l1.5-2.5\"/><path d=\"M11 14h23\" fill=\"none\" stroke-linejoin=\"miter\"/></g>",
 "dark": "<g fill-rule=\"evenodd\" stroke=\"{B}\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M9 39h27v-3H9v3zm3.5-7l1.5-2.5h17l1.5 2.5h-20zm-.5 4v-4h21v4H12z\" stroke-linecap=\"butt\"/><path d=\"M14 29.5v-13h17v13H14z\" stroke-linecap=\"butt\" stroke-linejoin=\"miter\"/><path d=\"M14 16.5L11 14h23l-3 2.5H14zM11 14V9h4v2h5V9h5v2h5V9h4v5H11z\" stroke-linecap=\"butt\"/><path d=\"M12 35.5h21m-20-4h19m-18-2h17m-17-13h17M11 14h23\" fill=\"none\" stroke=\"{D}\" stroke-width=\"1\" stroke-linejoin=\"miter\"/></g>"
}
```

### `examples:visual/explosion`

```json
{
 "schemaVersion": 1,
 "id": "examples:visual/explosion",
 "name": "Explosion",
 "description": "A fiery burst of particles (used by the explosive captures example).",
 "author": "Modular Chess Platform",
 "tags": [
  "example"
 ],
 "style": "burst",
 "colors": [
  "#ff6f00",
  "#ffca28",
  "#e53935",
  "#fff3e0"
 ],
 "count": 30,
 "spread": 1.6,
 "size": 1.3,
 "durationMs": 900,
 "sound": "capture"
}
```

### `challenges:visual/shot`

```json
{
 "schemaVersion": 1,
 "id": "challenges:visual/shot",
 "name": "Shot",
 "description": "A fast red projectile.",
 "style": "projectile",
 "color": "#e53935",
 "arc": 0.12,
 "durationMs": 420,
 "sound": "capture",
 "author": "Modular Chess Platform",
 "tags": [
  "challenge"
 ]
}
```

### `challenges:cell_appearance/crumbled`

```json
{
 "schemaVersion": 1,
 "id": "challenges:cell_appearance/crumbled",
 "name": "Crumbled cell",
 "description": "Rubble while a cell is inaccessible; the stones clear away as it restores, and the rest fades out when it is usable again.",
 "match": {
  "inaccessible": true
 },
 "color": "#3e2723",
 "opacity": 0.92,
 "pattern": "rubble",
 "patternColor": "#a1887f",
 "icon": "⛔",
 "border": {
  "color": "#d84315",
  "width": 0.05,
  "dashed": true
 },
 "intensity": {
  "op": "add",
  "args": [
   0.3,
   {
    "op": "multiply",
    "args": [
     0.7,
     "$cell.inaccessibleFraction"
    ]
   }
  ]
 },
 "label": {
  "op": "format",
  "text": "Crumbled: no piece may land on or pass through this cell for {n} more moves",
  "values": {
   "n": "$cell.inaccessibleFor"
  }
 },
 "transition": {
  "appearMs": 350,
  "disappearMs": 1600,
  "changeMs": 900
 },
 "priority": 5,
 "author": "Modular Chess Platform",
 "tags": [
  "challenge"
 ]
}
```

### `challenges:cell_appearance/portal`

```json
{
 "schemaVersion": 1,
 "id": "challenges:cell_appearance/portal",
 "name": "Portal",
 "description": "A swirling ring on portal cells (in the cell's own colour).",
 "match": {
  "tags": [
   "portal"
  ]
 },
 "pattern": "glow",
 "patternColor": "#ffffff",
 "border": {
  "color": "#ffffff",
  "width": 0.05,
  "dashed": true
 },
 "opacity": 0.55,
 "animation": "pulse",
 "label": {
  "op": "format",
  "text": "Portal to {to}",
  "values": {
   "to": "$cell.portal"
  }
 },
 "author": "Modular Chess Platform",
 "tags": [
  "challenge"
 ]
}
```

### `standard:tag_group/castling_partner`

```json
{
 "schemaVersion": 1,
 "name": "Castling partners",
 "description": "Pieces a king may castle with: anything tagged \"rook\" (and anything declaring castling_partner directly). Add the \"rook\" tag to a custom piece to let it castle like a rook.",
 "author": "Modular Chess Platform",
 "tags": [
  "standard"
 ],
 "tag": "castling_partner",
 "match": [
  "rook"
 ],
 "id": "standard:tag_group/castling_partner"
}
```

### `challenges:tag_group/custom_minors`

```json
{
 "schemaVersion": 1,
 "name": "Custom minor pieces",
 "description": "Derives the standard \"minor_piece\" tag for pieces tagged \"challenges:minor\", so rules written for minor pieces (insufficient material) also apply to horses and cannons.",
 "author": "Modular Chess Platform",
 "tags": [
  "challenge"
 ],
 "tag": "minor_piece",
 "match": [
  "challenges:minor"
 ],
 "id": "challenges:tag_group/custom_minors"
}
```

### `examples:opening_book/cannons_horses`

```json
{
 "schemaVersion": 1,
 "name": "Cannons & Horses openings",
 "description": "A few weighted first moves for Cannons & Horses. Lines that are illegal in a position are skipped; bots fall back to their engine.",
 "author": "Modular Chess Platform",
 "tags": [
  "example"
 ],
 "gamemodes": [
  "examples:gamemode/cannons_horses"
 ],
 "lines": [
  {
   "moves": "e4 e5 Hf3 Hc6",
   "weight": 4,
   "name": "Open game"
  },
  {
   "moves": "d4 d5 c4 e6",
   "weight": 3,
   "name": "Closed game"
  },
  {
   "moves": "Hf3 Hf6 g3 g6",
   "weight": 2,
   "name": "Flexible"
  },
  {
   "moves": "c4 e5",
   "weight": 1,
   "name": "English-like"
  }
 ],
 "id": "examples:opening_book/cannons_horses"
}
```

### `examples:review_concept/hill_king`

```json
{
 "schemaVersion": 1,
 "id": "examples:review_concept/hill_king",
 "name": "King to the hill",
 "description": "Explains king moves in games with the King of the Hill rule.",
 "category": "rules",
 "when": {
  "pieceTags": [
   "king"
  ],
  "captures": false
 },
 "text": "With the King of the Hill rule, every king step towards the centre matters: a king on d4, e4, d5 or e5 wins.",
 "weight": 20
}
```

### `examples:review_concept/freeze`

```json
{
 "schemaVersion": 1,
 "id": "examples:review_concept/freeze",
 "name": "Freeze",
 "description": "Built-in example of a review concept: explains uses of the Freeze ability in Reserve Freeze.",
 "category": "rules",
 "when": {
  "abilities": [
   "examples:ability/freeze"
  ]
 },
 "text": "It freezes an enemy piece with {ability}: that piece cannot move for a while, so plan around it.",
 "weight": 45
}
```

### `examples:gamemode_extension/standard_clocks`

```json
{
 "schemaVersion": 1,
 "id": "examples:gamemode_extension/standard_clocks",
 "name": "More time controls for Standard Chess",
 "description": "Built-in example of an addition: two more time controls for Standard Chess, from the Examples pack (the Standard pack is unchanged).",
 "extends": [
  "standard:gamemode/classic"
 ],
 "mode": "addition",
 "adds": {
  "clocks": [
   "examples:clock/blitz_4_2",
   "examples:clock/classical_120_30"
  ]
 }
}
```

### `examples:gamemode_extension/standard_hill`

```json
{
 "schemaVersion": 1,
 "id": "examples:gamemode_extension/standard_hill",
 "name": "King of the Hill rule",
 "description": "Built-in example of an optional extension: a king that reaches one of the four centre squares wins. Switch it on under Extensions when starting Standard Chess.",
 "extends": [
  "standard:gamemode/classic"
 ],
 "mode": "option",
 "enabledByDefault": false,
 "adds": {
  "rulesets": [
   "examples:ruleset/king_of_the_hill"
  ],
  "reviewConcepts": [
   "examples:review_concept/hill_king"
  ]
 }
}
```

## 12. Validation

- **Always validate before delivering:** `node mc-validate.mjs <pack folder | pack.zip | pack.json> --strict` checks the pack exactly like Modular Chess and its editor: folders and file placement, schemas, ids and namespaces, references and dependencies, inheritance, expression types and bindings per context, conditions, primitive parameters, semantic checks (e.g. starting boards against their boards), then starts every gamemode and plays random legal moves to catch runtime errors.
- Each problem is printed with the file, the JSON pointer and a message (unknown types list the known ones; misspelt folders suggest the right one). Fix them all and validate again until it prints VALID with no warnings (`--strict` makes warnings fail). `--json` prints a machine-readable report. Exit code 0 means valid.
- The validator contains the built-in packs (and, when exported with them, the user's custom packs), so dependencies on them resolve.
