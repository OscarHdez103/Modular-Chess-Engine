# Content basics: packs, pieces, boards and starting positions

> Status: Phase 1. Everything below works today and is covered by tests. Gamemodes, conditions,
> triggers, actions, control and clocks are added in Phase 2 and documented then.

## 1. Content packs

A pack is a folder under `content/custom/` (user packs) or `content/builtin/` (protected) with a
`manifest.json`. Any pack can be switched off on the **Content packs** screen (remembered between
sessions) except Standard Chess, which is marked `"required": true`; packs that depend on a
switched-off pack are switched off with it (shown as "off: needs pack …", not as an error).

```json
{
  "schemaVersion": 1,
  "id": "mypack",
  "name": "My Pack",
  "version": "1.0.0",
  "engineVersion": ">=0.1.0 <1.0.0",
  "dependencies": { "standard": "^1.0.0" }
}
```

* `id` is the pack's **namespace**: every definition in the pack must have an ID starting with
  `mypack:`. A pack can never define or overwrite another pack's IDs.
* Any `*.json` file anywhere inside the pack (any depth) is a definition. Moving or renaming files
  never breaks references. Keep each definition in the folder of its kind (`pieces/`,
  `abilities/`, `gamemodes/`, …; subfolders inside it are fine): a definition in a misspelt folder
  (`abilitys/`), another kind's folder or the pack root still loads but gets a **warning** naming
  the right folder (`content.folder-unknown`, `content.folder-kind`, `content.folder-missing`).
* Referencing another pack's definitions (`standard:piece/rook`) requires declaring that pack in
  `dependencies`.
* Run `npm run validate-content` to see every error, warning and hint with file and JSON pointer.

## 2. Definition IDs and metadata

```json
{ "schemaVersion": 1, "id": "mypack:piece/dragon", "name": "Dragon", "description": "…", "author": "me", "tags": ["fantasy"], "extends": null }
```

`id` = `namespace:kind/path`. Kinds: `piece, board, starting_board, player, variable, expression,
gamemode, condition, trigger, action, control, clock, ruleset, effect, ability, engine,
bot_profile, notation, theme, asset, tag_group`.

**Generated IDs.** `id` may be omitted. It is then generated from the pack id, the nearest kind
folder in the file's path and the rest of the path without `.json`:

| File in pack `mypack` | Generated id |
|---|---|
| `pieces/dragon.json` | `mypack:piece/dragon` |
| `pieces/fairy/amazon.json` | `mypack:piece/fairy/amazon` |
| `bots/easy.json` (`bot_profiles/` also works) | `mypack:bot_profile/easy` |

| `gamemodes/4 Player Chess.json` | `mypack:gamemode/4_player_chess` |

Generated ids are predictable (same file → same id). Folder and file names are normalised: lower
case, accents removed, any other character becomes `_`. A file outside a kind folder needs an
explicit id. If a generated
id equals another definition's id, both are reported as duplicates and neither is used. Keep
explicit ids for definitions other packs reference or that you may rename or move — renaming a
file changes its generated id.

**Inheritance:** `"extends": "standard:piece/rook"` copies the parent; your properties override it.
Objects merge recursively, arrays replace, and `{ "$delete": true }` removes an inherited property:

```json
{ "schemaVersion": 1, "id": "mypack:piece/super_rook", "name": "Super Rook",
  "extends": "standard:piece/rook", "materialValue": 7, "tags": { "$delete": true } }
```

## 3. Pieces

A piece has identity fields and a list of `movementRules`, each using a registered primitive.

| Primitive | What it does |
|---|---|
| `leap` | Jumps by each vector (single steps, knight jumps, fixed displacements). Ignores pieces in between. |
| `ray` | Repeats a vector between `minSteps` and `maxSteps` (`"unlimited"` = slide). Stops at pieces unless `path.passThrough` allows them; `path.screens` requires jumping exactly N pieces first; `path.jumpMissingCells` crosses holes. |
| `path` | Follows a fixed sequence of steps; each intermediate cell must be passable (blockable horse). |
| `teleport` | Moves to any cell of a region (owner role names allowed) or of an expression's cell list. |

Shared rule fields: `frame` (`relative` = `[right, forward]` in the owner's orientation;
`absolute` = board `[dx, dy]`), `symmetry` (`mirror`, `rotate4`, `rotate8`), `destination`
(`empty`/`enemy`/`friendly`/`neutral` occupants allowed), `capture` (`destination`, `none`,
`path`, or `{ "target": "offset", "offset": [0, -1] }`, with `required`, `outcome` and
`reserveAs`), `threatens`, `when` (per-candidate condition), `enabledWhen` (per-piece condition),
`tags`.

**Captures into a reserve (Crazyhouse and friends).** `capture.outcome: "reserve"` puts the
captured piece into the capturer's reserve. `capture.reserveAs` decides which type it has there:
`"current"` (default) keeps it unchanged — a promoted queen stays a queen (*Loop Crazyhouse*,
`examples/rulesets/loop_drops.json`); `"original"` gives it the type it entered the game with — a
promoted pawn comes back as a pawn (*Crazyhouse*, `examples/rulesets/crazyhouse.json`); anything
else is an expression giving a piece type, with `$capturedPiece` (still as it stood on the
board), `$capturingPiece` and `$player` bound — `null` keeps the type, `"$capturedPiece.previousType"`
undoes only the last transformation, `"standard:piece/pawn"` turns everything into pawns. A rule
set usually applies it to every piece with `modifyMovement`:

```json
{ "key": "captures_to_reserve", "type": "modifyMovement", "pieces": { "tags": ["standard"] },
  "set": { "capture": { "outcome": "reserve", "reserveAs": "original" } } }
```

`set` merges objects one level deep, so leaving out `target` keeps every rule's own capture target
(en passant still takes the passed pawn); a `"target"` in `set` would replace it for every rule.

Every piece remembers its type changes (`$piece.transformations`: `{ from, to, ply, cause }`),
so `$piece.originalType`, `$piece.previousType` and `$piece.transformed` work in any expression,
and the history survives drops, repeated promotions, saves, replays and online games (a type
change made by `reserveAs` is recorded with `cause: "reserve"`). The `capturePiece` and
`toReserve` actions take the same `reserveAs`.

**Example — the standard pawn** (`content/builtin/standard/pieces/pawn.json`, abbreviated):

```json
"movementRules": [
  { "id": "advance", "type": "leap", "vectors": [[0, 1]],
    "destination": { "empty": true, "enemy": false }, "capture": "none", "threatens": false },
  { "id": "double_step", "type": "ray", "vectors": [[0, 1]], "minSteps": 2, "maxSteps": 2,
    "enabledWhen": { "op": "and", "args": [
      { "op": "eq", "args": ["$piece.moveCount", 0] },
      { "op": "inRegion", "cell": "$origin", "region": "pawnStart", "player": "$owner" } ] },
    "destination": { "empty": true, "enemy": false }, "capture": "none", "threatens": false,
    "tags": ["pawn_move", "double_step"] },
  { "id": "capture", "type": "leap", "vectors": [[1, 1]], "symmetry": "mirror",
    "destination": { "empty": false, "enemy": true } }
]
```

Because vectors are relative, the same pawn moves north for White, south for Black and in each
seat's direction in four-player chess. `pawnStart` is a *role*: each player maps it to a board
region (`"regions": { "pawnStart": "rank_2" }`).

**Example — a variable-driven piece** (`content/builtin/examples/pieces/leveling_knight.json`):
range = 1 + its `level` variable, through a reusable expression:

```json
"variables": [{ "key": "level", "type": "integer", "default": 0, "min": 0, "max": 5 }],
"movementRules": [{ "id": "stride", "type": "ray", "vectors": [[1, 0]], "symmetry": "rotate4",
  "maxSteps": { "op": "call", "expression": "examples:expression/range_with_level",
                "args": { "base": 1, "piece": "$piece" } } }]
```

**Variables written inside a definition vs. variable files.** Both declare the same thing; they
differ only in where the declaration lives and what it applies to by default:

| Where | Scope (default) | Who gets it |
|---|---|---|
| `"variables": [...]` inside a piece | `piece` | every piece **of that type** — starting pieces, pieces created later (spawn, drop, reserve) and pieces transformed into that type |
| `"variables": [...]` inside a player definition | `player` | every player using that definition |
| a variable file (`kind: "variable"`, e.g. `examples/variables/captures.json`) with `"scope": "piece"` | `piece` | **every** piece in games that load it |
| a variable file with `"scope": "player"` / `"game"` / `"cell"` | as written | every player / the game / every cell |

An inline declaration may set another `scope` (e.g. `"game"`), which declares a game-wide
variable from inside the piece file. Each instance starts at the declaration's `default` (a plain
value, or an expression evaluated when the piece or player is created). A starting
board can override starting values: per placed piece with `"vars": { "level": 2 }`, and for the
game, players or cells with `"variables": { "game": {...}, "players": { "white": { "score": 3 } }, "cells": {...} }`. When a piece is transformed, variables
the new type declares are added with their defaults; `transformPiece` with `"preserveState": false` resets all of them to defaults.
Read them in expressions as `$piece.vars.level`, `$owner.vars.score`, `$state.vars.x` (indicators
use the same syntax: `"text": "$piece.vars.level"`).

**Choices with a move.** A movement rule may ask its player something with each move —
`"choices": [{ "key": "plant", "prompt": "Leave a pawn behind?", "options": [{ "value": "pawn",
"label": "Leave a pawn" }, { "value": "none", "label": "Just move" }] }]` (or `optionsFrom`, an
expression giving a list: cells, pieces, piece types, numbers…). Every answer is its own legal move
(notation `Wd5[pawn]`; engines and bots consider each), the player is asked when they move to a
square with several, and `onExecute` reads the answer as `$choice.plant`. See
`examples/pieces/sower.json`.

**Computed distances.** `minSteps` / `maxSteps` may be expressions evaluated per piece, e.g. a
range growing with a variable (`examples/pieces/leveling_knight.json`); the movement editor's
distance has *fixed*, *unlimited* and *computed*.

**Animations (`appearance.animations`).** `move.style`: `slide` (default), `jump` (arcs over the
board), `fade` or `none`, with `durationMs` or `speed` (relative to the animation speed setting)
and `easing` (`ease`, `linear`, `ease-in`, `ease-out`, `ease-in-out`, `bounce`); `appear.style`
(`fade`, `grow`) when the piece is placed or created; `disappear.style` (`fade`, `shrink`) when it is
captured or removed. Setting the animation speed to 0 turns all of them off.

**Rule animations.** A movement rule may carry its own `animation` (`style`, `durationMs` or
`speed`, `easing`), which replaces the piece's `move` animation for moves made with that rule —
in games, replays and multiplayer games (e.g. `teleporter.json` slides normally but blinks when
teleporting). The movement editor's *Animation* row has a ▶ preview.

**Passing over pieces (`path.passThrough`).** `friendly`, `enemy`, `neutral` allow passing own,
enemy and unowned pieces. Further options, all combinable and optional (old files are unchanged):
`min` / `max` — how many pieces must / may be passed (numbers or expressions such as
`"$piece.vars.charges"`); `pieces` — which pieces count: `types` (piece ids), `tags` / `notTags`,
and a `condition` evaluated for each passed piece (bindings `$passed`, `$count`, `$piece`,
`$owner`, `$origin`, `$state`, `$params`). A filter alone means "any owner". Examples:
`examples/pieces/hurdler.json` (a rook that hops over at most two pawns) and `spectre.json` (a
bishop that must pass at least one non-royal piece worth less than 5, at most as many as its
`charges` variable, with a fade animation).

More examples: `examples/pieces/cannon.json` (screens), `ghost_rook.json` (pass-through),
`horse.json` (blockable path), `skipper.json` (crosses holes), `teleporter.json` (teleport).

**Conditions that follow a rule's symmetry.** A rule written once with `symmetry` produces moves
in several directions; inside its `when`, `$vector` is the direction of the move being checked
(absolute `[dx, dy]`, after the symmetry and the player's orientation). To look at a square
*relative to that direction*, write a vector the same way as the rule's own vector and let
`rotateAs` rotate (or mirror) it exactly the way the rule's vector was rotated for this move:
`vector` = what to turn, `from` = the vector as written in the rule, `to` = `$vector`.
A xiangqi-style horse as a leap whose first orthogonal square must be empty:

```json
{ "id": "leap", "type": "leap", "vectors": [[1, 2]], "symmetry": "rotate8",
  "when": { "type": "cellEmpty",
            "cell": { "op": "offset", "cell": "$origin",
                      "vector": { "op": "rotateAs", "vector": [0, 1], "from": [1, 2], "to": "$vector" } } } }
```

Read it as "the square one step ahead, where *ahead* means the way this leap points". For [1, 2]
the blocking square is [0, 1] (one step along the long side); for each of the 8 moves `rotateAs`
turns [0, 1] the way [1, 2] was turned, so the move to the upper right checks the square above,
the move to the right and up checks the square to the right, and so on. The same pattern works for
anything checked relative to the move (the square behind the destination, both sides of the
path…). A `path` rule (`horse.json`) does the plain "these squares must be empty" case without a
condition.

*When can it be null?* Only when `to` is not a rotation or mirror image of `from` — for example a
rule with vectors `[[1, 2], [1, 0]]`, where the [1, 0] moves have no "[1, 2] direction". The
validator works this out: when every vector of the enclosing rule (after its symmetry) is a turn of
`from`, the result is known to be a coordinate and there is no warning; otherwise it warns that
`offset`'s `vector` may be null. The safe form for such mixed rules gives a fallback with
`coalesce`: `{ "op": "coalesce", "args": [ { "op": "rotateAs", … }, [0, 0] ] }` (here [0, 0] makes
the condition look at the piece's own square). `turnLike` (with `like`/`into`) is the old name of
`rotateAs` and still works.

## 4. Boards

```json
{ "schemaVersion": 1, "id": "mypack:board/arena", "name": "Arena", "topology": "grid",
  "dimensions": { "width": 8, "height": 8 },
  "shape": { "excludedCells": [[3, 3], [4, 3], [3, 4], [4, 4]] },
  "wrap": { "x": false },
  "regions": { "hill": { "type": "rect", "from": "d4", "to": "e5" } } }
```

* Shapes: `excludedCells` (holes), `includedCells` (only these), or an ASCII `mask` (rows from the
  top; `.` = no cell). Holes are *nonexistent*, never empty squares.
* `maxBounds` + `inactiveCells` reserve cells that can appear during the game.
* `links` override adjacency (`from`, `to`, `vector`), e.g. portals or custom geometry.
* `cells` sets per-cell `id`, `terrain`, `tags`, `blocked`, `owner`, `color`, `vars`.
* Regions: `rank`, `file`, `diagonal`, `cells`, `rect`, `union`, `intersection`, `difference`; automatic
  `all`, `rank_N`, `file_x`, `light`, `dark`, `corners`, `center`.
* Cell IDs are algebraic (`a1`, … `aa1` for wide boards) unless `coordinateSystem.type` is
  `numeric`. Coordinates are zero-based `[x, y]`.

## 5. Players

```json
{ "schemaVersion": 1, "id": "mypack:player/red", "name": "Red", "playerId": "red",
  "color": "#d64545", "team": "north", "orientation": "east",
  "regions": { "promotion": "file_n", "pawnStart": "file_b" },
  "variables": [{ "key": "score", "type": "integer", "default": 0 }] }
```

**How a player is shown (`display`).** Presentation only; rules, turns and engines are unchanged:
`hidden` (no player bar, not listed among the new-game seats, not named in results; it keeps its
definition's controller — use `"controller": "automation"` for a seat only the rules move),
`showName` (off: no name in the bar, "a player" in messages), `showCapturedPieces` (off: the pieces
this player took and its material lead are not listed), `piecesCountAsCaptured` (off: this player's
pieces never appear among taken pieces and do not count in material comparisons). Useful for helper
players that exist only for game mechanics.

**Regions and roles.** Three separate things, each in its own place:

1. A **board defines regions** (`board.regions`: named `rank`, `file`, `rect`, `cells`, … plus the
   automatic `rank_N`, `file_x`, `all`, `light`, `dark`, `corners`, `center`). Example:
   `examples:board/four_player_cross` defines `red_promotion` as `{ "type": "rank", "rank": 14 }`.
2. A **player assigns roles** to region names (`player.regions`): `examples:player/red` has
   `{ "promotion": "red_promotion", "pawnStart": "rank_2" }`; standard White has
   `{ "promotion": "rank_8", … }`.
3. **Rules use a role or a name** (`"region": "promotion"` in a promotion rule, `pieces`/
   `pieceInRegion`/`cellInRegion`/`drop`, movement `when`). With a player in context (the piece's
   owner, `player`, `owner`), a role is looked up in that player's mapping first, otherwise the text
   is a board region name. That is why one pawn promotion rule serves every seat.

Built-in roles: `promotion` (where pawns promote), `pawnStart` (first double step), `home` (back
rank). Any other name a rule asks for is a custom role. In the editor, a player's **Regions (roles)**
card lists each role with its meaning, the region it points at on any board you choose (boards the player
sits at, through starting boards or gamemodes, are listed first; cells highlighted),
and the rules that name it, with links to the board and to those rules; the board's **Region** tool
lists named and automatic regions, highlights any of them, shows which players assign it a role and
which rules use it, creates row/column regions from the selected cell, and converts any region to an
editable cell list (click cells to add or remove).

Opponents are derived from teams (same team = allied) and can be overridden per pair in the game
state; nothing assumes "the other colour".

`controller` says who plays the seat **by default**; it decides what the game setup offers:

| Value | Meaning |
|---|---|
| `any` (default) | Human or bot: a person by default, the setup can give the seat to a bot |
| `human` | Human only: the setup offers no bots for this seat |
| `bot` | Bot by default: the setup starts with a bot (which one, or a person, can still be chosen) |
| `automation` | Nobody plays it (e.g. a neutral side): it only acts through the rules; the setup shows it as automatic |
| `remote` | Reserved for online play (Phase 7); played like `human` locally |

The choice made in the game setup overrides the default for that game; the `setController`
action changes it during play.

## 6. Starting boards

```json
{ "schemaVersion": 1, "id": "mypack:starting_board/arena", "name": "Arena start",
  "board": "mypack:board/arena", "players": ["standard:player/white", "standard:player/black"],
  "pieces": [
    { "type": "standard:piece/king", "owner": "white", "cell": "e1" },
    { "type": "examples:piece/leveling_knight", "owner": "black", "cell": [7, 7], "vars": { "level": 2 } }
  ],
  "gameVariables": [{ "key": "round", "type": "integer", "default": 1 }],
  "variables": { "players": { "white": {} }, "cells": { "e4": {} } } }
```

Placing a piece on a hole, on an occupied cell, for an unknown owner, or setting an undeclared
variable is reported when the content loads. Placed pieces may carry `effects` (applied when the
game starts), like board cells (`board.cells[].effects`).

**FEN.** Instead of `pieces`, a starting board may give `"fen": "4k3/8/8/8/8/8/8/R3K2R b K - 3 20"`:
pieces, side to move, castling, en passant and move counters are set from it (letters come from
the gamemode's notation). With both, the piece list is used; the position editor keeps the FEN in
sync with the pieces and warns when they disagree (**FEN…** applies a FEN to the pieces).

## 7. Expressions

Any property marked as accepting an expression takes a literal or:

* `"$name.field"` references (`$piece.moveCount`, `$owner.regions.promotion`, `$state.ply`) —
  `"$$x"` is the literal string `$x`;
* `{ "op": "…" }` operations — see `schemas/expression-operators.json` for all operators, their
  parameters, types and examples;
* lists and plain objects whose values are expressions.

Expressions are type-checked at load time. Random operators (`randomInt`, `chance`,
`weightedChoice`, `shuffle`, `sample`, …) are only allowed where values are computed at a
declared moment (initial values today; triggers/actions in Phase 2) — never in movement or
conditions, so previews and redraws can never change random outcomes. `once` memoises a value
per game / player / piece / turn.


## 8. Tags as gameplay selectors

Tags are strings on definitions (`"tags": ["rook", "mypack:flying"]`). A tag only affects gameplay
where a rule or selector refers to it — adding a tag never adds behaviour by itself.

**Matching.** Wherever pieces are selected by tags (`pieces` selectors of rule entries, effect
modifiers and ability grants, castling partners, board cell restrictions, the `pieceHasTag`
condition, the `pieces` and `matchTags` expressions, promotion `optionTags`, engine `tagWeights`,
bot `candidateGroups`) a tag match is either

* a list — any of the tags: `["rook", "queen"]`, or
* an object — `{ "all": [...], "any": [...], "none": [...] }` (AND / OR / NOT).

A trailing `*` matches a namespace: `"mypack:*"`.

**Functional tags of the standard pieces:** `king` (+ `royal`), `queen`, `rook`, `bishop`, `knight`,
`pawn`, `major_piece`, `minor_piece`, `promotion_target`. Standard rules select by these tags:
castling (`king` castles with `castling_partner`), en passant and promotion (`pawn`), promotion
choices (`promotion_target`, see below), insufficient material (`king`, `minor_piece`, `bishop`).

**Tag groups** (`tag_group` definitions) name a reusable selector as a derived tag. The standard
group `standard:tag_group/castling_partner` gives `castling_partner` to every piece tagged `rook`:

```json
{ "schemaVersion": 1, "name": "Castling partners", "tag": "castling_partner", "match": ["rook"] }
```

Groups apply in games whose rulesets or gamemode list them in `tagGroups`. So a custom rook castles
like a standard rook just by carrying the `rook` tag — the castling definition is unchanged:

```json
{ "schemaVersion": 1, "name": "Ghost Rook", "symbol": "G", "materialValue": 6, "tags": ["rook"],
  "movementRules": [{ "id": "phase", "type": "ray", "vectors": [[1, 0]], "symmetry": "rotate4",
    "maxSteps": "unlimited", "path": { "passThrough": { "friendly": true } } }] }
```

More examples:

```json
"optionTags": ["promotion_target"]
"abilityGrants": [{ "ability": "examples:ability/freeze", "pieces": { "tags": { "all": ["mypack:mage"], "none": ["royal"] } } }]
"heuristics": { "tagWeights": [{ "tags": ["mypack:valuable"], "multiplier": 2 }] }
{ "type": "pieceHasTag", "tags": { "any": ["rook", "queen"], "none": ["mypack:frozen"] } }
```

## 9. Assets, icons and custom piece art

**Piece shapes — your own pieces drawn like the built-in ones.** A *piece shape* (definition
kind `glyph`, folder `glyphs/`) is a recolourable drawing exactly like the built-in king or pawn: a
drawing for light colours and one for dark colours, with colour slots `{B}` (body: the player's
fill), `{L}` (outline) and `{D}` (inner lines on dark pieces). Every player's piece colours and
light/dark choice (Players → *Pieces and colours*) apply to it just as to the built-in pieces.

1. **＋ New → Piece shape**, name it.
2. **Make from pictures:** choose the picture of your white piece and, if you have it, of your black
   piece (one picture is enough — the dark drawing is then made from it). Pictures with a
   transparent background work best; a plain background is removed automatically. The preview
   shows the shape in white, black and other colours, with the light and the dark drawing.
   *Detail* trades smoothness for precision; the body/lines split is automatic or set by hand;
   *Enlarge to fill the square* centres and enlarges the piece (off: the picture's framing is
   kept, so pieces drawn at the same scale keep their relative sizes).
3. In a piece's **Appearance**, pick it under **Glyph** (next to the built-in shapes).

The built-in shapes are also available as definitions (`standard:glyph/king` …) to copy and edit;
the drawings can be written by hand as SVG with the three colour slots.

**One picture for every player:** Appearance → **Asset** → **Upload…** (or Browse…). The picture is
drawn as it is for every player (an SVG drawn with `currentColor` takes each player's colour).
**Assets By Color** sets a different picture per player.

Images are **asset** definitions (kind `asset`, folder `assets/`); other definitions refer to
them by id. Three steps:

1. **Put the image in your pack**, e.g. `mypack/assets/images/dragon.png` (svg, png, jpg, gif and
   webp; sounds: wav, ogg, mp3).
2. **Describe it** with an asset definition next to it — `file` is relative to the definition's
   folder (or to the pack root when it starts with `/`); SVG may also be written inline in `data`:

   ```json
   { "schemaVersion": 1, "name": "Dragon", "type": "image", "file": "images/dragon.png" }
   ```

   Saved as `mypack/assets/dragon.json`, its generated id is `mypack:asset/dragon`. Files are read
   when the pack loads and embedded as data URLs, so they work in the desktop app and the browser
   build. A missing file is reported as a warning and the fallback icon is used.
3. **Reference it** with the property for that kind:

| Definition | Property | Value |
|---|---|---|
| piece | `appearance.asset` (or `appearance.assetsByColor: { "white": …, "black": … }`) | asset id — the piece as drawn on the board |
| gamemode, engine, bot_profile, ability, effect, display variable | `icon` | an emoji (`"🐉"`) or an asset id (`"mypack:asset/dragon"`) |
| player | `avatar` | asset id |
| theme | `texture`, `backgroundImage`, `terrain`, `sounds`, `music` | asset ids |

Without these properties, generated fallbacks are used: the player's piece set (Modern by default,
Classic or Letters in Settings → Board; chosen by the standard role tags/symbol) or a lettered disc
for pieces, a generated icon and mini-board for
gamemodes, the engine's icon for bots, a ✦ for abilities.

**Piece sets.** A piece set is a group of piece shape definitions (kind `glyph`) tagged
`piece-set:<set id>` and `glyph:<role>` (king, queen, rook, bishop, knight, pawn) — see the
standard pack's `glyphs/modern/` folder (the default set: one drawing for every colour, traced
from a picture with `tools/art/trace-piece-set.py`; all six pieces share one scale and baseline). An optional `palette` gives the set its own white and
black (`palette.white`, `palette.black`: fill, outline, detail) and an outline for other colours;
it only replaces the theme's default white and black, never colours chosen by a player, a piece or
an effect. Sets found in the loaded content appear in Settings → Board → Piece set.

**Recolourable pieces.** An SVG used as piece art is recoloured per player: `currentColor` becomes
the fill colour, `var(--outline)` the outline and `var(--detail)` the details (eyes, inner lines),
so dark pieces keep visible borders. Set `"recolor": false` on the asset to keep its own colours
(for PNGs, use `assetsByColor` with one image per player id or colour name).

**Piece colours** are resolved per piece: `appearance.colors[<player id>]` (or `"default"`) →
`appearance.tint` → the owner's `pieceColors` (player definition) → the theme. Each is
`{ "fill", "outline", "detail" }`, all optional. Built-in shapes are chosen explicitly with
`appearance.glyph` (`king` … `pawn`); the standard pieces declare theirs, so nothing is mapped by
hidden id rules. Without `glyph` or an asset a lettered disc is generated.

**Indicators (`appearance.indicators`).** Things drawn on a piece that follow the game, recomputed
after every action: `text` (an expression, e.g. `"$piece.vars.checksLeft"` for a 3-Check counter on
the king), `asset` (an image/SVG asset), `when` (a condition: shown only while true), `position`
(`center`, `top`, `bottom`, `topLeft`, `topRight`, `bottomLeft`, `bottomRight`), `size`, `shape`
(`circle`, `square`, `none`), `background`, `color`, `visibleTo` (`all`/`owner`) and `preview` (text
for editor previews). Bindings: `$piece`, `$owner`, `$player` (the owner), `$state`, `$params`.
(Older files with `badges` load as image indicators.) A failing expression is logged once and skipped.

```json
"appearance": { "glyph": "king", "indicators": [
  { "text": "$piece.vars.checksLeft", "position": "topRight", "preview": "3" },
  { "asset": "my_pack:asset/crack", "position": "center", "when": { "type": "expression", "value": { "op": "lt", "args": ["$piece.vars.checksLeft", 2] } } }
] }
```

Effects change looks too: the `appearance` modifier (`tint`, `opacity`, `overlay` — an emoji/text or
asset id over the piece — and a corner `badge`) and the `visibility` modifier (`hiddenFrom`:
`opponents`/`everyone`; test mode shows hidden pieces faded).

**White-piece or black-piece drawing (`style`).** The built-in shapes exist as two drawings: the
white set's (dark inner lines on the fill) and the black set's (light inner lines, a few filled
details). Recolouring takes one of them and paints it with fill, outline and detail. Which one is
set by `style` in the same colour object (`pieceColors`, `appearance.colors[…]`):

| `style` | Drawing used |
|---|---|
| `"auto"` (default) | By the fill's brightness: above 50 % → white-piece drawing, otherwise black-piece drawing |
| `"light"` | Always the white-piece drawing, whatever the colour |
| `"dark"` | Always the black-piece drawing, whatever the colour |

So a dark red with `"auto"` gets the black-piece drawing; `"style": "light"` keeps the white set's
look in the same red. `detail` (default: light grey on the black-piece drawing, the outline colour
on the white-piece drawing) and `outline` apply in both cases. The editor's player page shows a
live preview with the three choices (`examples:player/red` uses `"light"`). The style is used wherever a player's pieces are drawn — board, captured
pieces, reserves, promotion dialog, setup previews, the starting-board and appearance editors —
always taken from that player's own definition (several definitions may share a player id such as
`white`; the one seated in the game, or the one a starting board lists, is used). Note: built-in packs are protected, so edits to their files on disk are
restored when the app starts; change a duplicate in your own pack.

```json
"appearance": { "glyph": "rook", "colors": { "black": { "fill": "#24304a", "outline": "#a9c4ea", "detail": "#a9c4ea" } } }
```

```json
{ "schemaVersion": 1, "name": "Cannon", "type": "svg", "viewBox": "0 0 100 100",
  "data": "<g fill='currentColor' stroke='var(--outline)' stroke-width='4'><circle cx='50' cy='60' r='25'/></g>" }
```

```json
"appearance": { "asset": "mypack:asset/cannon" }
"icon": "mypack:asset/cannon"
```

The examples pack uses both (`examples:asset/cannon`, `examples:piece/cannon`,
`examples:gamemode/cannons_horses`).

## 10. Protected built-in content

The original built-in packs (Standard Chess and the examples) are stored as a protected copy in
`resources/protected/builtin-content.json` (every file with its SHA-256). The app always loads
the built-ins from that copy, and on start it checks `content/builtin`: missing or modified files
are restored, and the previous versions (plus any unexpected files) are moved to
`content/.recovered/<date-time>/` so nothing is lost. Your own packs in `content/custom` are never
touched. To change a game, copy the definition into your own pack (or use `extends`). Developers
who intentionally change `content/builtin` run `npm run content:protect` to update the protected
copy (`npm run validate-content` reports any difference).

## 11. Where the examples are

The Examples pack also holds locked examples of gamemode extensions (two clocks and an optional
rule for Standard Chess, `gamemode_extensions/`) and review concepts (`review_concepts/`) — see
`docs/guides/rules-and-gamemodes.md` §9 for making your own in a custom pack.
Definition kinds `gamemode_extension` and `review_concept` are described there and in the engines
guide (review explanations).

Everything below lives in `content/builtin/examples/` (pack id `examples`):

| Feature | Files |
|---|---|
| Custom piece art, recolouring, `var(--detail)` | `assets/cannon.json`, `pieces/cannon.json` |
| One explicit image per colour (`assetsByColor`, `recolor: false`) | `assets/horse_white.json`, `assets/horse_black.json`, `pieces/horse.json` |
| Built-in glyph with per-player colours | `pieces/ghost_rook.json`, `pieces/leveling_knight.json` |
| Player default piece colours (`pieceColors`) | `players/blue.json`, `players/yellow.json` |
| Gamemode and bot icons (emoji or asset) | every `gamemodes/*.json`, `bot_profiles/*.json` |
| Explicit ids vs generated ids | `pieces/ghost_rook.json` (explicit `id`); `gamemodes/cannons_horses.json` (none → `examples:gamemode/cannons_horses`) |
| Captured pieces keep or lose their promotion (`capture.reserveAs`) | `rulesets/crazyhouse.json` (`"original"`), `rulesets/loop_drops.json` (`"current"`) |

The **challenges** pack (`content/builtin/challenges/`) has 27 more variants built the same way —
portals, shrinking and expanding boards, four-player chess, fog of war, dice chess, horde and more;
[the tutorials](tutorials.md#9-the-challenges-pack) list which primitives each one uses. It depends
only on Standard Chess (not on this Examples pack, which most players keep switched off): the few
definitions it shares with the examples — cannon, horse, the four-player board and seats, the
cylinder board, King Capture — are its own copies (`challenges:…`).
| Tags and tag groups (functional) | `pieces/ghost_rook.json` (tag `rook` → castles); `tag_groups/custom_minors.json` (horses/cannons count as minor pieces) |
| Fairy-Stockfish declarations | `pieces/cannon.json` (`"engine": { "betza": "mRcpR", "exact": true }`) |
| Partial engine compatibility | `gamemodes/ghost_rooks.json` (`engineCompatibility.pieceApproximations`) |
| Opening books | `opening_books/cannons_horses.json`; standard: `standard/opening_books/classical.json` |
| Piece shapes (recolourable, like the built-in pieces) | standard: `standard/glyphs/king.json` … (the built-in drawings); make your own from pictures in the editor |
| Dynamic strength and strategies | `bot_profiles/warming_up.json`, `weakening.json`, `jekyll_hyde.json`, `mercy.json`, `second_best.json`, … |
| Opening settings on bots | `bot_profiles/opening_explorer.json`, `bot_profiles/repeatable.json` |
| Analysis permissions, best-move arrows | `gamemodes/cannons_horses.json`, `gamemodes/ghost_rooks.json` (`assistance`) |
| Reusable conditions with parameters | `conditions/first_move.json`, `conditions/in_center.json` (`$cell`), `conditions/gave_check.json` |
| Reusable expressions | `expressions/dice_roll.json` (random, `purity: effectful`), `pieces_left.json`, `material.json` |
| Reusable actions called with arguments | `actions/extra_turn.json`, `skip_next_turn.json`, `explode.json` (`forEach`), `count_check.json` |
| Triggers using event bindings | `triggers/extra_turn_on_capture.json`, `three_check_counter.json` (`player.checked`), `king_of_the_hill.json`, `explosion.json`, `shield_capturer.json` |
| Turn control | `control/marseillais.json` (actions per turn as an expression), `control/random_order.json` (`turnOrder` + `orderMode`) |
| Small variants that extend Standard Chess | `gamemodes/three_check.json`, `king_of_the_hill.json`, `explosive.json`, `marseillais.json`, `capture_bonus.json`, `random_order.json` (each: `"extends": "standard:gamemode/classic"` + the differing rule sets or control) |
