# Content basics: packs, pieces, boards and starting positions

> Status: Phase 1. Everything below works today and is covered by tests. Gamemodes, conditions,
> triggers, actions, control and clocks are added in Phase 2 and documented then.

## 1. Content packs

A pack is a folder under `content/custom/` (user packs) or `content/builtin/` (protected) with a
`manifest.json`:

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
* Any `*.json` file anywhere inside the pack (any depth) is a definition. Folder names are only
  for organisation; moving or renaming files never breaks references.
* Referencing another pack's definitions (`standard:piece/rook`) requires declaring that pack in
  `dependencies`.
* Run `npm run validate-content` to see every error, warning and hint with file and JSON pointer.

## 2. Definition IDs and metadata

```json
{ "schemaVersion": 1, "id": "mypack:piece/dragon", "name": "Dragon", "description": "…", "author": "me", "tags": ["fantasy"], "extends": null }
```

`id` = `namespace:kind/path`. Kinds: `piece, board, starting_board, player, variable, expression`
(interpreted now) and `gamemode, condition, trigger, action, control, clock, ruleset, effect,
ability, engine, bot_profile, notation, theme, asset` (validated and preserved; interpreted from
later phases).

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
`path`, or `{ "target": "offset", "offset": [0, -1] }`, with `required`), `threatens`, `when`
(per-candidate condition), `enabledWhen` (per-piece condition), `tags`.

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

More examples: `examples/pieces/cannon.json` (screens), `ghost_rook.json` (pass-through),
`horse.json` (blockable path), `skipper.json` (crosses holes), `teleporter.json` (teleport).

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

Opponents are derived from teams (same team = allied) and can be overridden per pair in the game
state; nothing assumes "the other colour".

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
variable is reported when the content loads.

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
