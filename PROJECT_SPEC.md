# PROJECT_SPEC.md — Modular Chess Engine, Game and Gamemode Editor

> **Status of this document:** This is the master project specification and the authoritative
> source of requirements. It reproduces the original specification verbatim (sections 1–44).
>
> **Change policy:** Requirements are never silently removed. Any clarification, deferral or
> change must be recorded in the *Specification change log* at the end of this file, with a
> date and reason. Every bullet / numbered item in sections 1–44 receives a stable requirement
> ID (see `docs/requirements/README.md`), and `PROGRESS.md` tracks the status of every ID.
> A test (`tests/requirements/coverage.test.ts`) fails if any requirement lacks a status.
>
> **Reference images supplied with the specification:**
> - `docs/reference/ui-reference-chesscom.png` — playing-interface reference (board, player bars,
>   move list, controls).
> - `docs/reference/architecture-diagram.png` — conceptual architecture: Gamemode combines Boards,
>   Pieces, Rulesets and Control → authoritative game state (pieces, variables, clocks) →
>   Events → Triggers → Conditions → Actions (which feed back into the state) → generic rules
>   interpreter (expressions, validation, execution) → consumed by Game UI, Editor and Engines.

---

# Modular Chess Engine, Game and Gamemode Editor

## 1. Project overview

Create a complete, polished, highly modular chess application that combines:

- A fully functional chess game.
- A generic chess and board-game rules engine.
- A highly customizable chess variant system.
- A visual gamemode and content editor.
- A configurable chess engine and bot integration system.
- A platform for creating, testing, playing, saving, and sharing custom chess gamemodes.

The application should visually and functionally take inspiration from Chess.com, particularly its board design, piece appearance, animations, sounds, controls, movement interactions, highlighting, arrows, premoves, game interface, and overall responsiveness.

However, unlike a conventional chess application, its underlying architecture must not assume that chess always has:

- An 8×8 board.
- A rectangular board.
- Two players.
- Two piece colors.
- Six types of pieces.
- Alternating turns.
- One move per turn.
- Fixed starting positions.
- Standard movement rules.
- Standard capture rules.
- Checkmate as the winning condition.
- Perfect information.
- A conventional chess clock.
- Human-controlled players.
- Unchanging rules throughout a match.

The objective is to create an extremely flexible foundation that can be used to recreate standard chess, existing chess variants, and experimental chess gamemodes without needing to modify the application's source code for every new gamemode.

Modularity, maintainability, usability, extensibility, performance, and organization are the highest priorities.

Do not simplify or remove important functionality to make implementation easier.

---

## 2. Fundamental architecture

The application must be data-driven.

Most game behavior should be described using structured, human-readable JSON files organized into folders and subfolders.

The source code should implement generic primitives and systems that interpret these definitions, rather than directly implementing individual gamemodes.

Standard chess must itself be implemented using these systems.

For example:

- Do not hardcode the rook as a piece that moves horizontally and vertically.
- Implement a generic repeated directional movement primitive, then define the rook using that primitive.
- Do not hardcode a player winning when another player is checkmated.
- Implement generic conditions for detecting royal-piece threats and available legal moves, and generic actions for declaring winners.
- Use these conditions and actions to define standard chess's winning rules.
- Do not hardcode White moving first.
- Define that behavior within the standard chess Control configuration.
- Do not hardcode pawn promotion into the board interface.
- Define promotion through conditions, choices, and actions that the interface can dynamically display.

Some low-level functionality will necessarily be implemented in source code. This is acceptable, but every hardcoded primitive should be as generic, reusable, configurable, and composable as possible.

Clearly separate:

1. The authoritative game state.
2. The rules interpreter.
3. Movement and legal-action generation.
4. Condition and expression evaluation.
5. The event, trigger, and action systems.
6. Turn and game-flow management.
7. Clock management.
8. Engine and bot integration.
9. Content loading and validation.
10. Rendering and user interaction.
11. The content editor.
12. Saving, replaying, and networking.

The game engine must be capable of running independently of the graphical interface so it can also support automated testing, engine-versus-engine games, simulations, networking, and future interfaces.

Never make graphical animations or interface state authoritative over game rules.

---

## 3. Folder and content structure

Use a well-organized folder structure similar to the following. Modify or extend it where necessary, but retain the separation of responsibilities.

```text
project/
├── src/
│   ├── core/
│   ├── rules/
│   ├── movement/
│   ├── expressions/
│   ├── conditions/
│   ├── events/
│   ├── triggers/
│   ├── actions/
│   ├── control/
│   ├── clocks/
│   ├── engines/
│   ├── networking/
│   ├── persistence/
│   ├── content/
│   ├── editor/
│   └── ui/
│
├── content/
│   ├── builtin/
│   │   ├── standard/
│   │   │   ├── manifest.json
│   │   │   ├── pieces/
│   │   │   ├── boards/
│   │   │   ├── starting_boards/
│   │   │   ├── gamemodes/
│   │   │   ├── conditions/
│   │   │   ├── triggers/
│   │   │   ├── actions/
│   │   │   ├── control/
│   │   │   ├── clocks/
│   │   │   ├── variables/
│   │   │   ├── expressions/
│   │   │   ├── rulesets/
│   │   │   ├── players/
│   │   │   ├── effects/
│   │   │   ├── abilities/
│   │   │   ├── engines/
│   │   │   ├── bot_profiles/
│   │   │   ├── notation/
│   │   │   ├── themes/
│   │   │   └── assets/
│   │   └── examples/
│   │
│   └── custom/
│       └── user_created_pack/
│           ├── manifest.json
│           └── ...
│
├── schemas/
├── saves/
├── replays/
├── settings/
├── tests/
├── docs/
└── logs/
```

### Folder behavior

All content folders must support recursive discovery of JSON definitions.

Both of these structures must be valid:

```text
pieces/pawn.json
pieces/rook.json
```

```text
pieces/standard/pawn.json
pieces/standard/rook.json
pieces/fantasy/dragon.json
pieces/experimental/teleporter.json
```

Subfolders must primarily serve organizational purposes and should not require special source-code modifications.

Each definition must have a stable, unique, namespaced identifier, independent of its filename.

Examples:

```text
standard:piece/pawn
standard:board/classic
standard:gamemode/classic
examples:gamemode/king_capture
custom:piece/dragon
```

Moving or renaming a file should not break other definitions as long as its identifier remains unchanged.

Support:

- Recursive folder loading.
- Cross-file references.
- References across content packs.
- Dependency declarations.
- Reusable definitions.
- Optional inheritance and explicit overrides.
- Duplicate-ID detection.
- Circular-reference detection.
- Missing-reference detection.
- Schema validation.
- Version compatibility.
- Content-pack manifests.
- Automatic migrations between supported schema versions.
- Importing and exporting content packs.
- Reloading content without restarting the application.

Never silently overwrite a definition because two files happen to have the same identifier.

---

## 4. Built-in content protection

The application must always contain a fully functional, protected copy of standard chess.

Built-in content must be read-only from the normal editor.

Users must be able to:

- Inspect built-in definitions.
- Duplicate individual definitions.
- Duplicate entire gamemodes.
- Create editable copies of standard chess.
- Create custom content that references built-in definitions.
- Restore original built-in content.
- Disable broken custom packs.
- Launch the application in safe mode using only built-in content.

If a custom file is invalid, the rest of the application should continue functioning wherever possible.

Invalid custom content must never prevent the user from playing standard chess.

Existing games must retain the exact ruleset version they started with, even if the user subsequently modifies the source JSON definitions.

---

## 5. JSON definition standards

Every definition should have consistent metadata where appropriate:

```json
{
  "schemaVersion": 1,
  "id": "custom:piece/example",
  "name": "Example Piece",
  "description": "Description of the piece.",
  "author": "Local User",
  "tags": ["experimental"],
  "extends": null
}
```

JSON property names should be understandable and consistent.

Avoid unnecessarily complicated syntax and undocumented abbreviations.

Provide official JSON schemas for every definition type.

The schemas should define:

- Required properties.
- Optional properties.
- Default values.
- Allowed types.
- Available operators.
- Valid references.
- Parameter descriptions.
- Minimum and maximum values.
- Examples.
- Validation rules.

Design the schemas so that the visual editor can automatically generate appropriate input controls from them.

Do not allow arbitrary JavaScript, Python, or executable code inside imported JSON files. Use a safe, declarative expression and action system instead.

---

## 6. Expressions and dynamic values

Create a reusable expression system that allows configuration values to be calculated dynamically instead of always being fixed constants.

Where semantically appropriate, a property should accept either a literal value or a compatible expression.

For example:

```json
{
  "maxDistance": 3
}
```

Or:

```json
{
  "maxDistance": {
    "op": "add",
    "args": [
      1,
      {
        "op": "variable",
        "scope": "piece",
        "key": "level"
      }
    ]
  }
}
```

Support value types including:

- Integers.
- Decimal numbers.
- Booleans.
- Strings.
- Coordinates.
- Directions.
- Piece references.
- Player references.
- Lists.
- Objects.
- Sets or equivalent collection operations.
- Null values.

Support mathematical, logical, comparison, and collection operations, including:

- Addition, subtraction, multiplication, and division.
- Modulo.
- Minimum and maximum.
- Clamping.
- Absolute values.
- Rounding.
- Conditional expressions.
- AND, OR, NOT, and XOR.
- Equality and inequality.
- Greater-than and less-than comparisons.
- Counting.
- Filtering.
- Sorting.
- Selecting items.
- Checking whether a collection contains something.
- Reading game state.
- Reading variables.
- Reading piece properties.
- Reading event information.
- Reading previous moves.
- Reading engine evaluations.

Expressions should be reusable and may accept parameters.

Ensure expressions are type-checked and evaluated safely.

---

## 7. Randomness

Randomness should be a first-class feature of the configuration system.

Where appropriate, allow dynamic random values and selections within definitions.

Support:

- Random integers.
- Random decimal values.
- Probability checks.
- Random booleans.
- Uniform selection from a list.
- Weighted random selection.
- Random piece selection.
- Random square selection.
- Random player selection.
- Random legal move selection.
- Randomized starting positions.
- Randomized turn orders.
- Randomized event outcomes.
- Shuffling collections.
- Selecting multiple unique items.

Example:

```json
{
  "firstPlayer": {
    "op": "weightedChoice",
    "choices": [
      {
        "value": "white",
        "weight": 50
      },
      {
        "value": "black",
        "weight": 50
      }
    ]
  }
}
```

All authoritative randomness must use a seedable random-number generator.

Allow users to:

- Enter a custom seed.
- Generate a random seed.
- Copy a game's seed.
- Replay the same random outcomes.
- Use seeds during debugging.
- Share randomized challenges with identical starting conditions.

Random results must not change when the interface redraws, when a player hovers over a square, or when legal moves are previewed.

Explicitly define when random expressions are evaluated, such as:

- At game initialization.
- At the start of a turn.
- When a trigger fires.
- When an action is committed.
- Once per game.
- Once per piece.
- Once per explicitly defined event.

Legal-move simulation must not consume authoritative random results or modify the actual game state.

---

## 8. Pieces

Each piece must be defined through JSON.

A piece definition should support:

### Identity and appearance

- Identifier.
- Display name.
- Description.
- Abbreviation.
- Notation symbol.
- Material value.
- Tags and categories.
- Icon or sprite references.
- Different icons for different owners or colors.
- Tinting and recoloring.
- Overlays and badges.
- Optional custom sounds.
- Optional animations.
- Configurable rendering size.

Include all six standard chess piece types.

Use Chess.com piece assets only if legally permitted and properly licensed. Otherwise, use a legally reusable piece set with a similarly familiar appearance. Allow users to import alternative piece sets.

Piece definitions must not assume that there are only black and white pieces.

Support white, black, red, blue, yellow, green, and arbitrary custom player colors, including color schemes suitable for four-player chess.

Separate the concepts of:

- Piece type.
- Individual piece instance.
- Piece owner.
- Piece color.
- Team or alliance.
- Movement orientation.

Each individual piece must have a unique runtime identifier.

### Movement primitives

Create a generic movement system capable of expressing:

- Single-step movement.
- Fixed-distance movement.
- Repeated directional movement.
- Unlimited sliding movement until blocked or reaching the board boundary.
- Movement with configurable minimum and maximum distances.
- Jumping over pieces.
- Jumping over missing board cells where allowed.
- Knight-like displacement.
- Movement through friendly pieces.
- Movement through enemy pieces.
- Movement requiring an intervening piece.
- Movement requiring a specific number of intervening pieces.
- Movement following paths.
- Multi-stage movement.
- Teleportation.
- Movement toward or away from targets.
- Movement to arbitrary valid squares.
- Movement dependent on the previous move.
- Movement dependent on piece or game variables.
- Movement dependent on player orientation.
- Movement dependent on board regions or terrain.
- Movement that changes according to game progress.

Each movement rule should specify:

- Direction or displacement.
- Coordinate reference frame.
- Repetition behavior.
- Maximum and minimum distance.
- Whether intervening squares must exist.
- Whether intervening squares must be empty.
- Whether pieces may be jumped over.
- Whether the destination must be empty or occupied.
- Which occupants may be targeted.
- Additional conditions.
- Additional effects.
- Whether the rule generates threats.
- Whether the rule consumes a turn.
- Whether the movement is mandatory.
- Whether further choices are required.
- Which pieces may be passed over: own, enemy and unowned pieces; minimum and maximum numbers of passed pieces (fixed or computed from piece or game variables); restrictions by piece type, tag, ownership, variables or properties; and conditions or dynamic expressions on each passed piece. These options combine, and existing definitions without them keep their behaviour.
- An optional animation for the rule (style, duration, easing) that overrides the piece's default animation for moves made with that rule, in games, replays and multiplayer games. The editor shows a preview.

For example, a rook could conceptually be defined as:

```json
{
  "id": "standard:piece/rook",
  "name": "Rook",
  "symbol": "R",
  "materialValue": 5,
  "tags": ["standard", "major_piece"],
  "appearance": {
    "asset": "standard:asset/rook",
    "colorSource": "owner"
  },
  "movementRules": [
    {
      "type": "ray",
      "directions": [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1]
      ],
      "maxSteps": "unlimited",
      "path": {
        "requireExistingCells": true,
        "stopAtOccupiedCell": true
      },
      "destination": {
        "allowEmpty": true,
        "allowEnemy": true,
        "allowFriendly": false
      },
      "onEnemyDestination": {
        "action": "standard:action/capture_target"
      }
    }
  ]
}
```

This is an illustrative schema, not a requirement to use these exact property names.

### Capture behavior

Capturing must be independently configurable from ordinary movement.

Support pieces that:

- Move and capture identically.
- Move and capture differently, like pawns.
- Cannot capture.
- Can capture friendly pieces.
- Capture without moving.
- Capture a piece on a different square.
- Capture multiple pieces.
- Capture pieces along a movement path.
- Swap places with another piece.
- Convert captured pieces to another owner.
- Place captured pieces into a reserve.
- Trigger additional effects when capturing.
- Require special conditions before capturing.

### Piece state

Each piece instance should be able to store custom variables and effects.

Examples:

- Number of times moved.
- Number of captures.
- Whether it has moved before.
- Previous position.
- Health.
- Level.
- Experience.
- Remaining ability uses.
- Cooldowns.
- Whether it is frozen.
- Whether it is immune to capture.
- Temporary movement modifications.
- Transformation history.

Provide a way to initialize these values in the piece definition or override them in a starting position.

### Promotion and transformation

Promotion must not be restricted to pawns.

Any piece should be capable of transforming into another piece under configurable conditions.

Support:

- Mandatory promotion.
- Optional promotion.
- Automatic promotion.
- Random promotion.
- Player-selected promotion.
- Engine-selected promotion.
- Promotion into any allowed piece type.
- Promotion triggered by position, captures, variables, or other conditions.
- Preservation or resetting of individual piece state after transformation.

The standard promotion interface must offer queen, rook, bishop, and knight choices, including underpromotion.

---

## 9. Assets and themes

Create an Assets system for:

- Piece images.
- Board textures.
- Backgrounds.
- Player avatars.
- Packs can define their own recolourable piece shapes that work exactly like the built-in ones (a light and a dark drawing with body, outline and detail colour slots, recoloured by each player's piece colours and light/dark choice), made in the editor from a white and a black picture or from one picture; image fields offer direct upload; the built-in pieces' look never changes.
- Player bars show the side (colour) and who plays it: a square picture (profile image, or the bot's icon or image), the name and, for bots, the Elo in brackets (full strength as the engine's top rating followed by "+") whatever name the seat was given. Profile pictures can be uploaded from any device, phone photos included (cropped and reduced automatically); bots can be given an image as their icon.
- UI icons.
- Fonts.
- Sounds.
- Music.
- Animations.
- Particle effects.
- Custom ability icons.
- Status effect indicators.
- Tile and terrain images.

Support common appropriate asset formats such as PNG, SVG, WebP, WAV, OGG, and MP3.

Allow asset references to be reused across multiple definitions.

Provide fallbacks when an asset is missing.

Support theme definitions that control:

- Board light-square color.
- Board dark-square color.
- Piece set.
- Background.
- Coordinate colors.
- Highlight colors.
- Legal-move indicators.
- Arrow colors.
- Selection colors.
- Last-move colors.
- Premove colors.
- Check indicators.
- Interface colors.
- Animation speed.
- Sound sets.

Include a default green-and-cream board and dark neutral interface inspired by the familiar Chess.com playing experience.

All visual assets should be legally reusable or supplied by the user with appropriate rights.

---

## 10. Players, colors and teams

Define player configurations separately from pieces and gamemodes.

A player definition may include:

- Unique identifier.
- Display name.
- Color.
- Team.
- Movement orientation.
- Home region.
- Promotion region.
- Starting region.
- Controller type.
- Starting variables.
- Available abilities.
- Clock configuration.

Support arbitrary player counts where the gamemode permits them.

Do not model opponents simply as the opposite color.

Implement configurable relationships:

- Friendly.
- Hostile.
- Neutral.
- Allied.
- Temporarily allied.
- Independent.

A gamemode may allow these relationships to change during a game.

Support human players, local players, remote players, bots, automated controllers, spectators, and neutral non-player entities.

Player elimination should not necessarily end the game. Remaining players must be able to continue according to the gamemode's rules.

---

## 11. Boards

Board definitions describe the playable space independently of starting pieces.

Support:

- Standard 8×8 boards.
- Larger and smaller boards.
- Rectangular boards.
- Non-rectangular boards.
- Cross-shaped boards.
- Boards with holes.
- Disconnected board regions.
- Custom square arrangements.
- Boards with multiple layers where supported by the renderer.
- Optional wrapping edges.
- Custom adjacency relationships.
- Portal connections.
- Dynamically changing board topology.

The internal board representation should not assume that every coordinate inside a bounding rectangle is a valid cell.

Use stable cell identifiers and coordinates.

Example:

```json
{
  "id": "custom:board/board_with_holes",
  "name": "Board With Holes",
  "topology": "grid",
  "dimensions": {
    "width": 8,
    "height": 8
  },
  "excludedCells": [
    [3, 3],
    [4, 3],
    [3, 4],
    [4, 4]
  ],
  "coordinateSystem": {
    "type": "algebraic"
  }
}
```

Support individual cells with custom properties:

- Color.
- Tags.
- Terrain.
- Occupancy rules.
- Movement restrictions.
- Capture restrictions.
- Portal destinations.
- Visibility.
- Owner.
- Region membership.
- Custom variables.
- Cell-specific effects.

Create reusable board regions, such as:

- Ranks.
- Files.
- Diagonals.
- Promotion zones.
- Starting zones.
- Center squares.
- Corners.
- Custom collections of cells.

The engine must distinguish between:

- Empty cells.
- Occupied cells.
- Nonexistent cells.
- Blocked cells.
- Temporarily inaccessible cells.

Missing cells should never accidentally be interpreted as empty playable squares.

The initial renderer must fully support arbitrary finite square-grid shapes. Keep the topology and renderer interfaces extensible for future hexagonal or other coordinate systems without claiming unsupported board types already work.

---

## 12. Starting boards

A Starting Board describes the initial game state for a defined board.

It must reference:

- A board definition.
- Player configurations.
- Piece definitions.
- Piece positions.
- Initial piece variables.
- Initial game variables.
- Initial player variables.
- Initial cell variables.
- Initial effects.
- Initial ownership.
- Optional initial clock values.
- Optional initial game-control state.

Example:

```json
{
  "id": "custom:starting_board/mini_chess",
  "board": "custom:board/mini",
  "pieces": [
    {
      "type": "standard:piece/king",
      "owner": "white",
      "cell": [0, 0]
    },
    {
      "type": "standard:piece/king",
      "owner": "black",
      "cell": [4, 4]
    }
  ]
}
```

Support both fixed and generated starting positions.

Generated positions may use:

- Random placements.
- Symmetrical placements.
- Weighted piece selection.
- Random piece types.
- Randomized back ranks.
- Placement constraints.
- Player-selected placements.
- Pre-game drafting.
- Pre-game setup phases.

Support FEN importing and exporting for compatible standard positions.

Provide a separate extended format for custom positions that cannot be represented accurately using standard FEN.

---

## 13. Variables and state

Create a generic variable system accessible to conditions, actions, triggers, movement definitions, controls, clocks, abilities, and bot profiles.

Support variable scopes including:

| Scope | Example |
|---|---|
| Game | Total pieces captured |
| Player | Number of checks delivered |
| Team | Shared score |
| Piece | Number of moves made |
| Piece type | Number of queens remaining |
| Cell | Remaining durability |
| Turn | Actions taken this turn |
| Event | Information about a capture |
| Trigger | Number of times activated |
| Engine | Current target Elo |
| Temporary | Intermediate calculation |

Variables should support:

- Default values.
- Explicit types.
- Optional minimum and maximum values.
- Read-only or mutable behavior.
- Visibility restrictions.
- Reset conditions.
- Persistence rules.
- Derived values.
- Editor descriptions.

Actions should be able to set, add, subtract, multiply, divide, clamp, reset, and otherwise modify supported variables.

Built-in game information should be exposed through a consistent read-only state interface.

Do not require users to recreate standard information, such as the number of moves made or the last captured piece, if the engine already tracks it.

---

## 14. Conditions

- Movement conditions can examine squares relative to the direction of the move being generated, following the rule's symmetry and the player's orientation (e.g. a xiangqi horse's blocking square), documented with an example.

Conditions are reusable definitions that return a boolean result.

Conditions must be usable by:

- Pieces.
- Movement rules.
- Capture rules.
- Triggers.
- Actions.
- Gamemodes.
- Clocks.
- Controls.
- Engines.
- Bot profiles.
- Abilities.
- Effects.
- Starting-position generators.

A condition may use generic source-code primitives but must allow their parameters to be configured through JSON.

Example:

```json
{
  "id": "standard:condition/pawn_double_move",
  "type": "all",
  "conditions": [
    {
      "type": "pieceInRegion",
      "piece": "$movingPiece",
      "region": "$owner.pawnStartingRegion"
    },
    {
      "type": "compare",
      "left": "$movingPiece.moveCount",
      "operator": "equal",
      "right": 0
    },
    {
      "type": "movementPathClear"
    }
  ]
}
```

Support condition primitives for:

### Piece conditions

- Piece exists.
- Piece type.
- Piece owner.
- Piece color.
- Piece tags.
- Piece location.
- Piece is in a particular region.
- Piece is threatened.
- Piece is protected.
- Piece has moved.
- Piece has captured.
- Piece has a particular effect.
- Piece has a legal move.
- Piece has a particular variable value.

### Board conditions

- Cell exists.
- Cell is empty.
- Cell is occupied.
- Cell contains a particular piece.
- Cell is in a region.
- Cell is threatened.
- Path is clear.
- Path contains certain pieces.
- Distance between cells.
- Line of sight.
- Cells are adjacent.
- Board contains a certain number of pieces.

### Game conditions

- Current player.
- Current team.
- Turn number.
- Move number.
- Game phase.
- Previous move.
- Last capture.
- Number of available legal actions.
- Position repetition.
- Number of moves since a capture.
- Number of moves since a pawn move or configurable reset event.
- Check.
- Checkmate.
- Stalemate.
- Dead position or insufficient mating potential, where supported.
- Player elimination.
- Clock expiration.
- Score threshold.

### Logical and collection conditions

- All conditions are true.
- At least one condition is true.
- No conditions are true.
- Negation.
- Exactly N conditions are true.
- Count matching pieces.
- Any selected piece satisfies a condition.
- Every selected piece satisfies a condition.
- Compare arbitrary compatible expressions.

Conditions must be side-effect-free.

Evaluating a condition must not directly change game state.

Provide parameterized condition definitions so that a single condition can be reused for different pieces, players, variables, and regions.

---

## 15. Events

Implement a generic event system that connects all gameplay systems.

Events represent things happening in the game and provide structured context to triggers.

Examples:

```text
game.initialized
game.started
game.ended

round.started
round.ended

turn.started
turn.ended

move.requested
move.validated
move.before
move.executed
move.after

piece.moved
piece.captured
piece.created
piece.removed
piece.transformed
piece.owner_changed

capture.before
capture.after

promotion.requested
promotion.completed

player.checked
player.eliminated
player.resigned

clock.started
clock.paused
clock.expired

variable.changed
effect.applied
effect.expired

ability.activated
ability.completed

engine.analysis_completed
choice.requested
choice.completed
```

Each event should provide relevant context such as:

- Acting player.
- Affected player.
- Moving piece.
- Captured piece.
- Previous cell.
- Destination cell.
- Move type.
- Old variable value.
- New variable value.
- Turn number.
- Event source.
- Parent event.
- Root action identifier.
- Game state before and after the event where appropriate.

Support custom named events defined by content packs.

Clearly distinguish between events that occur before an action and events that occur after an action.

Before-events may support explicitly permitted cancellation, replacement, or modification behavior.

After-events should observe the committed outcome and trigger further actions.

---

## 16. Triggers

Triggers automatically respond to events or explicitly defined game checkpoints.

Each trigger should define:

- Identifier.
- Event or evaluation checkpoint.
- Optional conditions.
- Actions to execute.
- Priority.
- Scope.
- Activation limit.
- Cooldown.
- Whether it is enabled.
- Whether it may activate recursively.
- Whether it activates once or repeatedly.
- Whether it reacts to simulated or only committed actions.

Example:

```json
{
  "id": "custom:trigger/gain_elo_on_capture",
  "event": "piece.captured",
  "conditions": [
    {
      "type": "compare",
      "left": "$event.actingPlayer.id",
      "operator": "equal",
      "right": "black"
    }
  ],
  "actions": [
    {
      "type": "modifyVariable",
      "scope": "player",
      "target": "black",
      "key": "engineElo",
      "operation": "add",
      "value": 100
    }
  ]
}
```

Allow triggers such as:

- Every move.
- Every N moves.
- Every turn.
- At the beginning or end of a game.
- When a piece is captured.
- When a particular piece moves.
- When a player gives check.
- When a variable reaches a threshold.
- When a piece enters a region.
- When a clock reaches a threshold.
- When a random probability check succeeds.
- When a piece receives an effect.
- When a custom event is emitted.

Support deterministic trigger ordering.

If multiple triggers activate simultaneously, their execution order must be predictable and documented.

Implement protection against:

- Infinite trigger loops.
- Recursive event explosions.
- Conflicting actions.
- Excessive execution depth.
- Excessive numbers of events within one move.

Support explicit bounded loops and intentional multi-step action chains without allowing malformed content to freeze the application.

Do not continuously poll every condition every graphical frame. Evaluate gameplay triggers at appropriate events and declared checkpoints.

---

## 17. Actions

Actions describe operations that modify the game state or request supported interactions.

Actions may be referenced, parameterized, combined, or embedded in other definitions.

Support action primitives in the following categories.

### Piece actions

- Move a piece.
- Capture a piece.
- Create a piece.
- Remove a piece.
- Transform a piece.
- Change piece ownership.
- Swap pieces.
- Teleport a piece.
- Duplicate a piece.
- Return a captured piece.
- Place a piece into a reserve.
- Drop a piece from a reserve.
- Modify piece properties.
- Modify piece variables.
- Apply or remove a piece effect.

### Board actions

- Add a cell.
- Remove a cell.
- Block a cell.
- Unblock a cell.
- Change terrain.
- Change cell ownership.
- Create or remove portal connections.
- Modify cell variables.
- Apply cell effects.
- Change board regions where supported.

### Player actions

- Modify player variables.
- Change player color.
- Change player relationships.
- Eliminate a player.
- Restore an eliminated player.
- Change player controller.
- Change player abilities.
- Award points.
- Remove points.

### Game-control actions

- End a turn.
- Skip a turn.
- Grant an additional turn.
- Change the current player.
- Change turn order.
- Change the current phase.
- Enable or disable a rule.
- Enable or disable a trigger.
- Declare a winner.
- Declare a loser.
- Declare a draw.
- End the game.

### Clock actions

- Add time.
- Remove time.
- Set remaining time.
- Start a clock.
- Stop a clock.
- Pause a clock.
- Resume a clock.
- Modify increment or delay settings.

### Engine actions

- Request an evaluation.
- Request ranked moves.
- Request a bot move.
- Change engine difficulty.
- Change search limits.
- Select an engine-recommended move.
- Store an engine result in a variable.

### Interaction actions

- Display a message.
- Request a player choice.
- Request a piece selection.
- Request a cell selection.
- Request a direction selection.
- Display a notification.
- Play a sound.
- Display an animation.
- Highlight a cell.
- Display an effect indicator.
- Emit a custom event.

### Logic actions

- Execute a sequence of actions.
- Execute conditional actions.
- Execute one randomly chosen action.
- Iterate over a collection.
- Repeat an action a bounded number of times.
- Set or modify variables.
- Store temporary values.

Define how invalid actions are handled. For example, attempting to spawn a piece on an occupied square may fail, replace the occupant, select another square, or do nothing, depending on explicit configuration.

Game-state modifications should be transactional where possible so failed action chains do not leave the game in a corrupted intermediate state.

---

## 18. Effects and status modifiers

Create an independent Effects system for temporary or permanent modifications.

Effects should support:

- Freezing pieces.
- Preventing movement.
- Preventing capture.
- Preventing a piece from being captured.
- Changing movement range.
- Adding movement rules.
- Removing movement rules.
- Changing capture behavior.
- Changing ownership.
- Increasing or decreasing material value.
- Changing visibility.
- Changing appearance.
- Adding temporary abilities.
- Modifying player or cell behavior.

Each effect should support:

- Target type.
- Conditions.
- Duration.
- Expiration event.
- Source.
- Stacking behavior.
- Maximum stacks.
- Priority.
- Removal conditions.
- On-application actions.
- On-expiration actions.
- Icon.
- Description.
- Visibility.

Durations may be measured in turns, rounds, moves, activations, game-clock time, or custom counters.

Allow effects to be applied to pieces, cells, players, teams, or the entire game.

Example: A piece becomes frozen for three of its owner's turns after being attacked by a particular ability.

---

## 19. Abilities and special player actions

Not every action in a custom gamemode should need to be represented as moving a piece.

Implement configurable abilities that can be activated through the interface.

Examples:

- Spawn a piece.
- Upgrade a piece.
- Teleport a piece.
- Freeze an opponent's piece.
- Swap two pieces.
- Remove a piece.
- Create a portal.
- Change the current player's orientation.
- Spend points to gain an additional move.

Abilities should support:

- Name.
- Description.
- Icon.
- Activation conditions.
- Target selection.
- Multi-stage target selection.
- Costs.
- Cooldowns.
- Limited uses.
- Available phases.
- Whether they consume a turn.
- Whether they replace normal movement.
- Whether they may be used alongside normal movement.
- Actions executed when activated.

The interface must automatically generate ability buttons and targeting interactions from these definitions.

Bots must be capable of considering supported abilities as legal actions, rather than only conventional chess moves.

---

## 20. Rulesets and legal-action validation

Create a Rulesets system for reusable collections of rules.

This allows a gamemode to reuse most of standard chess while replacing only selected behavior.

For example, the King Capture gamemode should reuse standard movement, captures, promotion, en passant, and most turn behavior while replacing royal-piece safety and victory rules.

Rulesets should control:

- Allowed actions.
- Forbidden actions.
- Mandatory actions.
- Movement restrictions.
- Capture restrictions.
- Royal-piece behavior.
- Check behavior.
- Castling behavior.
- Promotion behavior.
- En passant behavior.
- Draw rules.
- Win conditions.
- Action validation.
- Threat generation.
- Post-action resolution.
- Rule entries can amend other rule entries without replacing them (an extra condition they need to apply and/or changed properties), targeting entries by key, every entry of whole ruleset files, and triggers.

Clearly distinguish between:

1. Geometrically possible movements.
2. Pseudo-legal movements.
3. Threatened or attacked cells.
4. Fully legal actions.
5. Actions that can be queued as premoves.

Legal movement must account for the complete relevant game state and the consequences of the action.

Do not simply equate attacked squares with legal capture moves. Standard chess requires more nuanced attack detection, including pawn attacks, pinned pieces, king adjacency, and castling restrictions.

Support configurable royal pieces instead of assuming that every game contains exactly one king per player.

Royal safety may be:

- Required for one royal piece.
- Required for all royal pieces.
- Required for at least one royal piece.
- Ignored entirely.
- Governed by a custom condition.

Special rules should use reusable primitives wherever possible.

---

## 21. Control and game flow

- A finished local game offers a rematch with the same settings (random sides drawn again when chosen) and a way back to the setup that keeps its choices, random sides included; online hosts get rematches that follow the lobby's seat settings.

Control definitions describe how a game progresses.

Standard chess control should be defined as:

1. White begins.
2. White performs one legal move.
3. White's turn ends.
4. Black's turn begins.
5. Black performs one legal move.
6. Black's turn ends.
7. Repeat until a game-ending condition is reached.

The Control system must also support:

- Random starting players.
- Arbitrary player counts.
- Custom turn orders.
- Multiple moves per turn.
- Skipped turns.
- Additional turns.
- Reverse turn order.
- Random turn order.
- Conditional turn advancement.
- Shared team turns.
- Eliminated players being skipped.
- Different actions for different players.
- Automatic turns.
- Engine-controlled phases.
- Pre-game setup phases.
- Ability phases.
- Movement phases.
- Promotion and choice phases.
- End-of-round phases.
- Simultaneous action phases where supported.
- Configurable conflict resolution for simultaneous actions.

Use a generic state machine or an equivalent declarative flow system.

A Control definition may describe states, transitions, conditions, permitted actions, entry actions, exit actions, and automatic transitions.

Example:

```json
{
  "id": "custom:control/random_first_player",
  "initialPlayer": {
    "op": "choice",
    "values": ["white", "black"]
  },
  "turnOrder": ["white", "black"],
  "actionsPerTurn": 1,
  "skipEliminatedPlayers": true,
  "advanceWhen": {
    "type": "turnActionLimitReached"
  }
}
```

The engine must not advance the turn prematurely while a required choice, such as promotion, remains unresolved.

---

## 22. Clocks

Clocks should be reusable across compatible gamemodes.

Support:

- No clock.
- Basic countdown clocks.
- Fischer increment.
- Delay clocks.
- Bronstein delay.
- Per-move time limits.
- Hourglass clocks.
- Shared team clocks.
- Asymmetric starting times.
- Configurable time-control stages.
- Additional time awarded through triggers.
- Time penalties.
- Custom clock expiration behavior.

Example:

```json
{
  "id": "standard:clock/5_plus_3",
  "name": "5 + 3 Blitz",
  "type": "fischer",
  "initialTimeSeconds": 300,
  "incrementSeconds": 3,
  "incrementOn": "turnCompleted"
}
```

The clock system must support:

- Independent clocks per player.
- Multiple active clocks when required by a gamemode.
- Millisecond precision internally.
- Configurable display precision.
- Accurate elapsed-time measurement.
- Pause and resume.
- Configurable behavior during promotion.
- Configurable behavior during animations.
- Configurable behavior during engine calculations.
- Configurable behavior during disconnections.
- Configurable flag-fall consequences.

Separate real gameplay clocks from engine computation limits.

Use authoritative clock state in multiplayer games rather than trusting each client independently.

---

## 23. Gamemodes

A Gamemode combines the content systems into a playable game.

Each gamemode should define:

- Identifier.
- Name.
- Description.
- Icon.
- Preview.
- Author.
- Version.
- Tags.
- Compatible boards.
- Compatible starting boards.
- Supported player counts.
- Player configurations.
- Rulesets.
- Control definition.
- Compatible clocks.
- Default clock.
- Initial variables.
- Active triggers.
- Available abilities.
- Available effects.
- Engine requirements.
- Bot profiles.
- Win conditions.
- Draw conditions.
- Loss conditions.
- Scoring behavior.
- Visibility rules.
- Supported play modes.
- Recommended settings.
- User-configurable parameters.

Example:

```json
{
  "id": "standard:gamemode/classic",
  "name": "Standard Chess",
  "players": ["white", "black"],
  "startingBoards": [
    "standard:starting_board/classic"
  ],
  "rulesets": [
    "standard:ruleset/movement",
    "standard:ruleset/royal_safety",
    "standard:ruleset/special_moves",
    "standard:ruleset/draws"
  ],
  "control": "standard:control/alternating_turns",
  "defaultClock": "standard:clock/unlimited",
  "triggers": [
    "standard:trigger/checkmate",
    "standard:trigger/stalemate",
    "standard:trigger/position_repetition",
    "standard:trigger/move_limit",
    "standard:trigger/dead_position"
  ]
}
```

Allow gamemodes to expose customizable settings without requiring users to edit JSON.

Examples:

- Probability of a random event.
- Maximum number of moves.
- Starting number of queens.
- Starting Elo.
- Elo gained per capture.
- Number of moves per turn.
- Which pieces may promote.
- Whether friendly capture is enabled.
- Whether check is enforced.

The play screen should automatically generate settings controls based on these parameter definitions.

---

## 24. Standard Chess gamemode

Implement a complete Standard Chess gamemode using the modular content architecture.

It must include:

- Standard 8×8 board.
- All six standard piece types.
- Standard starting position.
- White moving first.
- Alternating turns.
- Standard movement and capture rules.
- Pawn double moves.
- En passant with correct timing and king-safety validation.
- Kingside and queenside castling.
- Correct castling-rights tracking.
- Prevention of castling out of, through, or into check.
- Prevention of castling through occupied squares.
- Pawn promotion.
- Queen, rook, bishop, and knight promotion choices.
- Check detection.
- King safety.
- Checkmate.
- Stalemate.
- Threefold repetition.
- Fivefold repetition.
- Fifty-move rule.
- Seventy-five-move rule.
- Dead-position detection.
- Resignation.
- Draw offers.
- Draw acceptance and rejection.
- Clock expiration.
- Appropriate timeout draw behavior when mating is impossible.
- Standard algebraic notation.
- FEN support.
- PGN support.

Implement the distinction between claimable draws and automatic draws.

Threefold repetition and the fifty-move rule should support proper draw claims, including applicable claims based on an intended move. Fivefold repetition and the seventy-five-move rule should be automatic under the formal rules.

Allow an optional casual setting that automatically claims eligible draws.

Ensure position repetition accounts for the side to move, piece placement, castling rights, and relevant en passant availability.

Checkmate must take precedence where required by the standard rules.

Do not claim complete standard-rule compliance if dead-position detection or rare draw cases are only partially implemented. Document limitations explicitly and provide tests.

---

## 25. King Capture gamemode

Implement a second fully playable gamemode called King Capture.

It should demonstrate how the same modular content can be reused with different winning and legality rules.

The rules are:

- Begin with the standard chess starting position.
- Use standard piece movement.
- Use standard captures.
- Use standard pawn promotion.
- Use standard en passant.
- Alternate between White and Black.
- Kings may be captured.
- A player wins immediately by capturing the opposing king.
- Check does not restrict legal movement.
- Players may leave their king threatened.
- Players may move their king onto threatened squares.
- Kings may become adjacent and capture one another when otherwise permitted.
- Pinned pieces may move without considering royal safety.
- Checkmate does not end the game.
- Check indicators may remain informational.
- Castling retains movement-history, occupancy, and rook-position requirements, but attack-based restrictions are disabled.
- A player with no legal action and no captured king receives a draw.
- Repetition and move-count draws remain enabled.
- Standard insufficient-mating-material detection is disabled because king capture uses a different victory condition.
- Resignation, draw offers, and clocks remain available.

For clock expiration, the opposing player wins unless an explicitly defined King Capture draw condition applies.

Implement this gamemode primarily by referencing and overriding existing definitions.

Do not create a separate hardcoded King Capture engine.

---

## 26. Engine integration

Create a generic engine-provider interface.

An engine provider may be used to:

- Control a player.
- Evaluate a position.
- Rank legal moves.
- Suggest a move.
- Select a random or suboptimal move.
- Analyze a completed game.
- Evaluate a hypothetical position.
- Determine move quality.
- Assist a gamemode's trigger or action.
- Engines that implement fixed rules (Stockfish, Fairy-Stockfish) play gamemodes that differ only in who moves next (several moves per turn, other turn orders) as a documented approximation, move by move, and never receive positions they cannot accept.
- Make decisions during an automated game phase.

Support standard Stockfish integration for compatible chess positions.

Use an appropriate supported communication mechanism, such as UCI for native engines or a suitable worker interface for WebAssembly engines.

Engine providers must expose capabilities, including:

- Supported board types.
- Supported piece types.
- Supported rulesets.
- Supported variants.
- Ability to evaluate positions.
- Ability to return multiple ranked moves.
- Supported search limits.
- Supported difficulty settings.
- Support for non-movement actions.

Do not assume standard Stockfish understands arbitrary custom pieces, board shapes, royal rules, abilities, turn systems, or triggers.

A standard Stockfish adapter must only be treated as authoritative for compatible chess rules and positions.

Optional variant-capable engines, such as Fairy-Stockfish, may be integrated for variants they actually support.

### Generic modular engine

Provide a separate generic fallback engine that uses the application's own legal-action generator.

At minimum, support:

- Random legal-action selection.
- Configurable heuristic evaluation.
- Material evaluation.
- Mobility evaluation.
- Threat evaluation.
- Piece safety.
- Objective-based scoring.
- Configurable search depth.
- Time-limited search.
- Basic minimax or negamax for compatible two-player zero-sum games.
- Alpha-beta pruning where appropriate.

For more complex gamemodes, support or prepare interfaces for:

- Expectiminimax or stochastic search.
- Multiplayer search.
- Monte Carlo Tree Search.
- Custom objective evaluation.
- Ability selection.
- Nonstandard terminal conditions.

The fallback engine must support the full authoritative legal-action interface, even if its playing strength is lower than Stockfish.

Unsupported engine combinations should be clearly identified and disabled or replaced with a compatible fallback.

Never pass unsupported custom positions into Stockfish and silently pretend its decisions are valid.

---

## 27. Bot profiles

Separate engine providers from bot profiles.

An engine provider performs analysis or search.

A bot profile determines how the resulting information is used.

A bot profile should define:

- Name.
- Description.
- Avatar.
- Engine provider.
- Initial difficulty.
- Skill settings.
- Target Elo.
- Search depth.
- Node limit.
- Time limit.
- Move-selection strategy.
- Evaluation preferences.
- Randomness.
- Dynamic difficulty rules.
- Restrictions.
- Personality settings.
- Compatible gamemodes.

Support move-selection strategies including:

- Best legal move.
- Second-best legal move.
- Nth-best legal move.
- Random legal move.
- Random selection among the best N moves.
- Random selection among the worst N moves.
- Weighted selection based on rank.
- Weighted selection based on evaluation.
- Move closest to a target evaluation.
- Move that best matches the opponent's previous move quality.
- Move that captures the highest-value piece.
- Move that follows a configurable preference.
- Move that satisfies certain conditions.

Example:

```json
{
  "id": "custom:bot/equalizer",
  "name": "Equalizer",
  "engine": "standard:engine/stockfish",
  "search": {
    "depth": 15,
    "multiPV": 30
  },
  "selection": {
    "type": "closestToEvaluation",
    "target": 0,
    "perspective": "white"
  }
}
```

When a strategy requires considering all legal moves, obtain evaluations for all relevant moves where supported, rather than incorrectly assuming that a small MultiPV result contains every possible candidate.

Define deterministic fallback behavior if fewer moves are available than a strategy requests.

Normalize evaluations to a consistent perspective.

Handle centipawn scores, mate scores, and terminal results distinctly.

Allow engine settings to be calculated from variables.

Example:

```json
{
  "targetElo": {
    "op": "clamp",
    "value": {
      "op": "subtract",
      "args": [
        3000,
        {
          "op": "multiply",
          "args": [
            50,
            {
              "op": "variable",
              "scope": "player",
              "key": "movesMade"
            }
          ]
        }
      ]
    },
    "min": 0,
    "max": 3000
  }
}
```

Engine difficulty settings and requested Elo values must respect the actual provider's supported ranges.

If a requested Elo is unsupported, approximate it through documented move-selection policies or other difficulty controls.

Do not advertise estimated or requested Elo as a guaranteed measured playing strength.

Bot strength is always expressed to players as an approximate Elo (or full strength); there is no separate difficulty or level scale. In this specification "difficulty" means this strength. Engines without native Elo limiting map an approximate Elo onto search settings and deliberate mistakes with a documented, interpolated model; the weakest settings must play clearly badly.

- Engines with native Elo limiting offer ratings only within their own range (Stockfish 1320–3190, Fairy-Stockfish 500–2850, plus documented approximations below it); above it only full strength (no limit, shown as the native top followed by "+", e.g. 3190+) is offered, never ratings made up on top of the engine; the strength slider reaches both ends of its range.
- Engine matches can be watched while they are played (a full game view following the live game, with an adjustable pace between moves) and every finished game can be reviewed with the analysis engine; the results view stays available.
- The analysis engine is chosen automatically (the strongest compatible) and can be overridden with any engine that can analyse the game.

Opening books are selectable per game ("none" or any book the gamemode lists). The built-in gamemodes default to the extended classical book while the original classical book remains available and unchanged.

Bots must not block the graphical interface while computing moves.

Support engine cancellation, timeouts, worker termination, error recovery, and prevention of outdated engine results being applied to changed positions.

---

## 28. Play modes

The Play screen should support at least:

### Human versus engine

- Choose a gamemode.
- Choose a starting board.
- Choose a player color or random color.
- Choose a bot profile.
- Customize supported bot parameters.
- Choose a clock.
- Configure gamemode-specific parameters.
- Start the game.

### Human versus human

Support:

- Local pass-and-play.
- Multiple local players where supported.
- Private online multiplayer.
- Room creation and join codes.
- Player-slot assignment.
- Reconnection.
- Spectating.
- Synchronization of custom gamemode content.

Online games must use authoritative game-state validation.

All players must have matching validated game definitions or receive the required content pack before playing.

Do not trust clients to submit authoritative moves, clocks, random outcomes, or victory results.

Public matchmaking, ratings, accounts, and large-scale competitive services may be treated as separate future systems rather than prerequisites for private multiplayer.

#### Private player-hosted multiplayer (permanent architectural decision, 2026-12-09)

This application is for personal use and playing privately with friends. Multiplayer is therefore
player-hosted; these requirements override any conflicting networking requirement elsewhere in this
specification (references to "authoritative servers" or "server-side validation" mean the host's
game session, not separate infrastructure):

- Private, player-hosted multiplayer over direct peer-to-peer (or equivalent direct) connections.
- No dedicated authoritative servers, public matchmaking, public lobby directories, mandatory
  accounts or login systems; no required paid services or recurring infrastructure costs. No
  third-party service may be introduced silently or made mandatory.
- The application remains fully functional offline for local play.
- Friends connect through invitations, connection information or another intuitive private
  mechanism.
- The host creates a persistent private lobby in which friends play multiple games, change
  gamemodes, adjust settings and rematch without reconnecting.
- More than two participants, spectators and mixed human/bot players are supported.
- Only the host needs the required content packs: the required definitions, dependencies and assets
  are transferred to guests as validated, isolated session content. Guests install nothing manually,
  and transferred content never overwrites their own packs.
- Simple local profiles (username, avatar, game history, statistics) without accounts or external
  databases.
- Networking is independent of Electron-specific functionality so future mobile clients can join.
- Connections are private and authenticated to the invited participants; every incoming message,
  content item and action is validated.
- Hidden-information rules hold: each guest receives only the information they may see (§34).
- The host's existing GameSession coordinates game state, clocks and validation. This is not a
  dedicated server and requires no separate infrastructure.
- Direct connections cannot be guaranteed across every home network, NAT and firewall without
  relay infrastructure. The application must state these limitations honestly, prefer
  infrastructure-free options (same network, manual port forwarding, user-chosen optional relays or
  VPN-style overlays the players already use) and never promise universal connectivity.
- Multiplayer clocks are managed locally: each device times its own player's turns with a monotonic clock and stops that clock when the move is submitted locally, so network latency is not charged to the player. The host coordinates and validates clock values, applies increments, delays and extra turns per the clock rules, handles disconnections, reconnections and timeouts (including players who stop answering), and prevents double deductions and drift.
- Joining uses one reusable lobby code per lobby, short and readable, shared with every friend; guests enter the same code and join without exchanging reply codes. Longer codes or links carry an address or relay when needed. Manual WebRTC invitation and reply codes remain as a fallback.
- Ways to find a lobby are clearly distinguished: the same network (LAN discovery, no internet), direct connections to an address (VPN overlays or a forwarded port), and an optional signalling relay chosen by the players (documented with its dependency, privacy implications and limitations). Gameplay, lobby state and content transfers stay player-hosted.
- Lobby access is protected (new lobbies start locked, asking the host to let people in): codes can expire, wrong codes are rate-limited, the host can require approval, lock the lobby, kick participants and generate a new code that immediately invalidates the old one; kicked participants cannot reconnect with previously issued credentials.
- Each participant has a visible options button (⋯) in the lobby: profile and statistics for everyone; for the host, make host, kick (may rejoin with the code), ban (cannot rejoin this lobby) and removing disconnected participants. The chat can be cleared in the lobby and inside a game (by the host for everyone, by a guest on their own device).
- Participants reconnect automatically wherever the route allows it.
- When the host leaves (on purpose or unexpectedly), host responsibilities move automatically to the next eligible connected participant in join order, preserving membership, chat, settings, seats, transferred content, readiness and a running game (clocks, random state, history, variables, pending choices); only one participant can become host; hidden information stays protected (no unrestricted game states for ordinary guests); when migration cannot be done safely the last valid state is kept with a clear recovery option.
- Multiplayer games are saved through the normal persistence system for each participant (respecting hidden information), can be reviewed, analysed, exported and, where supported, resumed, and count once in statistics regardless of reconnections or host changes.
- The local profile (username, picture, colour, short public line) is editable from the main menu and the lobby, shows personal history and statistics, shares its public part with lobbies, and players are identified by a persistent local identity rather than by their displayed name.
- Settings that change how a game is played (premoves and their clock cost, training aids, takebacks) are game settings: chosen in the game setup (singleplayer and multiplayer), saved with the game, the same for every participant, synchronized in lobbies and fixed during a game; the host's last choices are remembered. Every participant sees running clocks tick, whichever device measures them. Premove clock cost defaults to 0.5 seconds.
- Online games keep takebacks off, but engine help is available where it cannot give a player an advantage: spectator aids (evaluation bar, move-quality marks, best-move arrows) are chosen separately, above the players' training aids, shown live only to spectators and never enabling anything for the players (all on by default; off = same as the players); everyone can review with the engine after the game; training aids for players follow the game settings.
- Every screen offers going back with the same control in the same place (top-left), labelled with where it leads.
- Screens fit the window: long lists (such as the gamemode list) scroll inside their own box instead of the page scrolling; the game screen's back control never covers the board or player names.
- The lobby's game setup reuses the singleplayer setup building blocks (searchable categorized gamemodes, starting-board cards with previews, time controls, gamemode parameters, game options) with changes synchronized to participants.
- Player definitions decide who may play a seat: nobody-controlled, neutral and hidden players need no assignment and are excluded from seat claiming, side swapping, random assignment and bot autofill, with the same eligibility logic in singleplayer and multiplayer.
- Seats can be claimed or left by every participant including the host; the host can also assign seats, lock seats, shuffle selected, seated or all eligible participants (extra participants become spectators), fill empty seats with a default, individual or random compatible bot with strength settings, swap sides and randomize rematches.
- The private lobby is an enjoyable place to wait rather than a bare waiting screen: avatars, usernames, readiness and connection status; profiles and statistics; previews of the gamemode, starting board and settings; seat assignment, team selection and bot configuration; private chat; shared grid-based pastimes in the middle of the lobby (switchable, including one played on a chess board) that everyone can join or leave at any time, independent of readiness and game settings, responsive for every participant (not only the host), which pause when a game starts; automatic content synchronization with visible progress; rematches and gamemode changes without reconnecting. It is responsive, matches the application's style and adds no unnecessary dependencies.

### Engine versus engine

- Select an independent bot profile for each player.
- Configure engine settings independently.
- Select the gamemode.
- Select the starting position.
- Select the clock.
- Start, pause, and resume where permitted.
- Change playback speed.
- Step forward one action at a time.
- Run multiple automated matches.
- View results and statistics.
- Save game replays.

### Mixed controllers

The underlying system should allow arbitrary combinations of humans and bots in gamemodes supporting more than two players.

---

## 29. Visual design and playing experience

The visual experience should feel familiar to users of Chess.com.

Create a polished, responsive interface with:

- Dark neutral backgrounds.
- Green-and-cream default board.
- Clear piece graphics.
- Smooth movement animations.
- Player information above and below the board.
- Player clocks.
- Move history.
- Captured-piece displays.
- Material advantage displays where appropriate.
- Game-result dialogs.
- Minimal visual clutter.
- Responsive layout.
- Configurable board size.
- Fullscreen mode.
- Board flipping.
- Custom board orientation.
- Accessible contrast and readable text.

The board should remain the central focus.

### Movement interactions

Support all of the following:

- Click a piece to select it.
- Display its legal destinations.
- Click a destination to move.
- Drag and drop pieces.
- Display legal moves while dragging.
- Smoothly return a piece to its original position after an invalid drop.
- Switch selection directly to another friendly piece.
- Cancel selection by clicking elsewhere.
- Display capture destinations differently from empty destinations.
- Choose between multiple legal actions sharing the same destination.
- Select promotion pieces through an intuitive popup.
- Support keyboard, mouse, and touch interaction.

### Highlighting and annotations

Support:

- Selected-square highlighting.
- Legal-move indicators.
- Capture indicators.
- Last-move highlighting.
- Check indicators.
- Premove highlighting.
- Right-click square highlighting.
- Right-click drag arrows.
- Multiple arrow colors using configurable modifiers.
- Multiple square-highlight colors.
- Removing individual annotations.
- Clearing annotations.
- Touch-friendly annotation controls.

Annotation arrows and square highlights must not change the actual game state.

### Premoves

Implement a real premove system.

Players should be able to queue a move while another player is acting.

Support:

- Configurable premove enablement.
- Premove highlighting.
- Canceling premoves.
- Replacing premoves.
- Optional multiple queued premoves.
- Promotion selection for premoves.
- Automatic execution when the player's turn begins.
- Cancellation if a premove becomes illegal.
- Correct interaction with extra turns and skipped turns.
- Configurable clock cost (a game setting, default 0.5 seconds).
- Gamemode-specific premove permissions.

A premove may be queued even when the intended destination is not currently legal but could become legal before execution.

Always validate premoves against the authoritative game state when they execute.

### Sounds

Support sounds for:

- Ordinary moves.
- Captures.
- Check.
- Castling.
- Promotion.
- Game start.
- Game end.
- Low time.
- Invalid actions.
- Ability activation.
- Notifications.

Allow sound volume, muting, and alternative sound sets.

### Custom gamemode information

The game interface must dynamically display relevant custom elements.

Examples:

- Player scores.
- Changing engine difficulty.
- Piece health.
- Ability cooldowns.
- Remaining ability uses.
- Active effects.
- Special objective progress.
- Custom game variables.
- Reserve pieces.
- Additional player clocks.
- Phase information.

Gamemode definitions should be able to specify which variables are visible, their labels, formatting, icons, and display locations.

Do not require custom source-code interface components for every basic statistic.

---

## 30. Main menu

The title screen should initially contain two prominent primary buttons:

1. Play.
2. Open Editor.

Secondary options may include:

- Settings.
- Saved Games.
- Replays.
- Content Packs.
- Documentation.
- Exit, where applicable.

Keep the main menu simple and polished.

The Play screen should guide the user through selecting:

1. Gamemode.
2. Starting board.
3. Play type.
4. Player configuration.
5. Clock.
6. Gamemode-specific settings.
7. Optional random seed.
8. Start game.

Show compatibility information before allowing the game to begin.

---

## 31. Visual content editor

The editor is a primary feature, not an optional developer tool.

Users should be able to create and modify custom gamemodes without manually writing JSON.

Use a professional interface inspired by game editors and IDEs.

Suggested layout:

- Left sidebar: Content folder tree.
- Center: Visual definition editor or preview.
- Right sidebar: Properties and contextual documentation.
- Bottom panel: Errors, warnings, logs, and test results.
- Top toolbar: Save, Reload, Undo, Redo, Validate, Test, and Play.

### File and folder operations

Support:

- Creating definitions.
- Creating folders.
- Renaming files.
- Moving files.
- Duplicating definitions.
- Deleting definitions.
- Searching definitions.
- Filtering by type or tag.
- Copying identifiers.
- Opening referenced definitions.
- Finding all references to a definition.
- Reloading files from disk.
- Saving individual files.
- Saving all files.
- Importing content.
- Exporting content.
- Creating content packs.
- Duplicating built-in content into editable content.

Warn users before deleting definitions referenced elsewhere.

When changing a definition identifier, offer to update dependent references safely.

### Visual and raw JSON editing

Every definition should have both:

- A visual editor.
- A raw JSON editor.

Changes in either representation should synchronize with the other when valid.

The raw editor should include:

- Syntax highlighting.
- Autocompletion.
- Schema validation.
- Formatting.
- Property descriptions.
- Error line indicators.
- Reference suggestions.
- Search and replace.
- Deep search across all content (keys and values at any depth, unsaved changes included), opening the definition at the match.
- Packs can be hidden from the editor (tree, search and suggestions) and shown again, without disabling them for games.
- Keyboard shortcuts.

Never silently remove unknown or unsupported fields when switching between visual and raw editing.

### Piece editor

Provide:

- Piece appearance preview.
- Piece name and value controls.
- Color previews.
- Movement-pattern editor.
- Interactive movement testing board.
- Direction-vector controls.
- Jumping and sliding settings.
- Capture-rule editor.
- Condition editor.
- Ability editor.
- Effect editor.
- Test positions with friendly pieces, enemy pieces, and obstacles.

Allow users to visually distinguish movement squares, capture squares, threatened squares, and invalid destinations.

### Board editor

Provide:

- Board dimension controls.
- Add/remove cell tools.
- Region painting.
- Terrain painting.
- Cell-property editing.
- Portal linking.
- Coordinate preview.
- Board-color preview.
- Zooming and panning.
- Board-shape validation.

Users should be able to create boards with gaps by clicking or painting cells.

### Starting-board editor

Provide:

- Drag-and-drop piece placement.
- Piece palette.
- Player-color selection.
- Remove-piece tool.
- Clear board.
- Reset position.
- Duplicate and mirror positions.
- Rotate positions.
- Random placement tools.
- Initial variable editing.
- Initial effect editing.
- FEN import/export for compatible positions.

### Condition editor

Provide a visual expression builder.

For example:

```text
ALL of the following:

  Moving piece is a Pawn

  Owner is White

  Piece move count equals 0

  Destination rank equals 4
```

Allow nested conditions, reusable condition references, variable selectors, comparison operators, and previews of evaluation results.

### Trigger editor

Provide an intuitive event-condition-action workflow.

For example:

```text
WHEN:
  A piece is captured

IF:
  The capturing player is Black

THEN:
  Increase Black's engine Elo by 100
  Play a notification sound
```

Allow triggers to be duplicated, reordered, enabled, disabled, and tested.

### Action editor

Provide:

- Action-type selector.
- Parameter controls.
- Target selectors.
- Variable selectors.
- Action sequences.
- Conditional branches.
- Random branches.
- Collection iteration.
- Reusable action references.

### Control editor

Provide a visual state-machine or flowchart editor.

Allow users to define:

- Phases.
- States.
- Turn orders.
- Transitions.
- Transition conditions.
- Available actions.
- Automatic actions.
- Initial states.
- Terminal states.

### Clock editor

Provide clock previews and test controls.

Allow users to configure starting time, increment, delay, expiration behavior, time penalties, and custom clock actions.

### Engine and bot editor

Provide:

- Engine provider selection.
- Difficulty controls.
- Dynamic difficulty expressions.
- Move-selection strategy.
- Search settings.
- Conditions.
- Variable-driven behavior.
- Test-position analysis.
- Ranked-move preview.
- Explanation of why a move was selected.

### Gamemode editor

Provide a central interface for assembling content.

Allow users to choose:

- Board.
- Starting positions.
- Players.
- Rulesets.
- Triggers.
- Variables.
- Abilities.
- Effects.
- Controls.
- Clocks.
- Engines.
- Bot profiles.
- Win conditions.
- Draw conditions.
- Exposed settings.

Display dependencies and compatibility information.

Provide a prominent Test Gamemode button that immediately launches a sandbox using the current valid editor configuration.

---

## 32. Testing, debugging and simulation

Create a dedicated development and testing mode.

Support:

- Playing both sides.
- Replacing a human controller with a bot.
- Replacing a bot controller with a human.
- Pausing the game.
- Stepping through moves.
- Stepping through action chains.
- Rewinding game state.
- Editing variables.
- Inspecting piece state.
- Inspecting cell state.
- Manually activating triggers.
- Manually invoking actions.
- Testing conditions.
- Testing random seeds.
- Viewing engine evaluations.
- Running automated simulations.

Create a game-state inspector.

It should show:

- Current player.
- Current phase.
- Current turn.
- Board state.
- All pieces.
- Piece variables.
- Game variables.
- Player variables.
- Active effects.
- Clock state.
- Last move.
- Legal actions.
- Active rules.
- Trigger execution history.
- Random-number generator state.

Create a structured event log.

For example:

```text
Turn 14: Black
  piece.moved
    Piece: Black Knight
    From: f6
    To: e4

  piece.captured
    Captured piece: White Pawn

  trigger.activated
    Trigger: gain_elo_on_capture

  variable.changed
    Black.engineElo: 1800 -> 1900
```

Allow users to inspect why:

- A movement was permitted.
- A movement was forbidden.
- A condition returned false.
- A trigger activated.
- A trigger did not activate.
- An action failed.
- An engine selected a particular move.
- A player won or lost.

Debug features that modify game state should mark the game as a sandbox or modified game.

---

## 33. Saving, history and replays

Support saving and loading games.

A save must preserve:

- Content-pack identifiers and versions.
- Exact resolved ruleset definitions or an equivalent immutable snapshot.
- Board topology.
- Piece instances.
- Piece positions.
- Player states.
- Team relationships.
- Variables.
- Active effects.
- Turn and phase state.
- Clock state.
- Castling rights or equivalent rule state.
- En passant state or equivalent rule state.
- Position repetition history.
- Pending choices.
- Relevant trigger state.
- Random seed.
- Random generator state.
- Game result.
- Move and action history.

Support:

- Autosaves.
- Manual saves.
- Resume last game.
- Multiple save slots.
- Save naming.
- Exporting games.
- Importing games.
- Replay viewing.
- Replay navigation.
- Jumping to a specific move.
- First and last position buttons.
- Previous and next move buttons.
- Keyboard navigation.
- Replay annotations.
- Branching into a sandbox from an earlier position.

Support undo and redo in appropriate local or sandbox games.

Undo must restore the complete game state, including variables, clocks, effects, and randomness, rather than merely moving a piece back.

Online takebacks, if supported, must require authoritative approval according to the gamemode's policy.

Reviewing previous positions during a live game must not accidentally modify the live position.

For standard chess, support PGN and FEN.

For custom gamemodes, provide a documented extended game and replay format.

Replays should record committed outcomes and random or external engine decisions so they remain reproducible even when a particular engine behaves nondeterministically.

---

## 34. Visibility and hidden information

Prepare the architecture for gamemodes in which players do not have access to identical information.

Support configurable visibility for:

- Pieces.
- Cells.
- Variables.
- Effects.
- Abilities.
- Move history.
- Opponent actions.
- Engine evaluations.

This should make future variants such as Fog of War and hidden-piece chess possible.

Separate the authoritative game state from each player's permitted view.

In multiplayer, hidden information must not be sent to unauthorized clients merely because the interface does not display it.

Bot profiles should also declare whether they operate on full game information or only the information available to their controlled player.

---

## 35. Example challenge compatibility

The architecture must be capable of recreating unusual chess challenges inspired by IWantCheckmate.

References:

- https://www.youtube.com/@iwantcheckmate/videos
- https://iwantcheckmate.com/challenges/

The following examples describe the kinds of mechanics the system must support. Some are inspired directly by the creator's challenges, while others are additional architecture stress tests.

These are not all required as fully polished launch gamemodes, but they must be achievable using the planned reusable systems without writing an entirely new game engine.

### Engine-based challenges

1. **Weakening Stockfish:** The bot loses 50 Elo after every move.

2. **Check-sensitive Stockfish:** The bot loses 300 Elo whenever the human gives check.

3. **Strengthening Stockfish:** The bot gains difficulty after captures or moves.

4. **Alternating difficulty:** The bot switches between very weak and very strong play.

5. **Random mistakes:** The bot has a 5% chance of selecting a deliberately poor legal move.

6. **Second-best move:** The bot always chooses the second-highest-ranked move.

7. **Equalizer:** The bot selects moves that bring the evaluation as close to zero as possible.

8. **Probabilistic move ranking:** Move rank is selected with exponentially decreasing probability, normalized over available legal moves.

9. **Move-quality imitation:** The bot tries to match the human player's previous move quality.

10. **Capture objective:** The bot attempts to capture every opposing non-king piece before delivering checkmate, where possible.

11. **Alternating square colors:** The bot prefers or is required to alternate between light-square and dark-square destinations, with an explicit fallback when no qualifying move exists.

12. **Evaluation-based difficulty:** The bot changes strength depending on whether it is winning or losing.

13. **Time-dependent difficulty:** The bot grows stronger or weaker according to elapsed game time.

14. **Piece-specific difficulty:** The bot uses different search settings depending on the piece it is considering moving.

### Piece and ability challenges

15. **Sniper bishops:** Bishops can capture distant targets without necessarily moving to their squares.

16. **Launchable pawns:** Pawns can be launched as a special ability with configurable movement and capture behavior.

17. **Trojan knights:** Knights have special capture, transformation, spawning, or reserve-related effects.

18. **Golden pieces:** Pieces may gain a golden status that changes their appearance and gameplay behavior.

19. **Frozen pieces:** Pieces may become unable to move for several turns.

20. **Leveling pieces:** Pieces gain experience and unlock stronger movement after captures.

21. **Exploding pieces:** Captures may remove additional nearby pieces.

22. **Random transformations:** A piece changes type after moving or capturing.

23. **Piece duplication:** Capturing or completing objectives creates additional pieces.

24. **Piece conversion:** Captured pieces change ownership rather than disappearing.

25. **Custom promotions:** Any piece can evolve after reaching certain conditions.

26. **Teleporting pieces:** Pieces gain configurable teleportation abilities.

### Board-based challenges

27. **Portal chess:** Entering one cell can transport a piece to another cell.

28. **Disappearing board:** Cells become permanently or temporarily unavailable.

29. **Shrinking board:** The playable area decreases as the game progresses.

30. **Expanding board:** New cells become available during the game.

31. **Hazard cells:** Entering certain cells applies special effects.

32. **Four-player chess:** Four colors, multiple movement orientations, a cross-shaped board, and player elimination.

33. **Wrapped board:** Movement can continue across configured opposite edges.

### Rule and control challenges

34. **King Capture:** Capture the opposing king instead of delivering checkmate.

35. **Double-move chess:** Players make two moves during each turn.

36. **Random first player:** White or Black begins with equal probability.

37. **Three-check chess:** A player wins after delivering three checks.

38. **King of the Hill:** A player wins by moving their king into a defined region.

39. **Mandatory captures:** Players must capture whenever an eligible capture is available.

40. **No-capture chess:** Ordinary captures are disabled and an alternative victory condition is used.

41. **Random-piece control:** Each turn, a player may only move a randomly selected eligible piece.

42. **Progressive chess:** The number of actions per turn increases as the game progresses.

43. **Chess with reserves:** Captured pieces enter a reserve and may subsequently be placed onto the board.

44. **Dynamic alliances:** Player relationships may change during a multiplayer game.

45. **Fog of War:** Players see only permitted portions of the board.

46. **Event-driven chess:** Random events periodically change pieces, rules, or board properties.

47. **Asymmetric chess:** Different players use different pieces, objectives, abilities, or turn systems.

48. **Objective-based chess:** Players earn points through configurable actions rather than only checkmate.

49. **Horde chess:** One side begins with a large number of pieces and uses a different royal-piece requirement.

50. **Chess960:** Randomized back ranks follow placement constraints and compatible castling rules.

Use these examples to identify missing primitives before finalizing the architecture.

Do not implement them as fifty unrelated hardcoded gamemodes.

---

## 36. Content packs and sharing

Allow users to organize related definitions into content packs.

A pack should have a manifest containing:

- Pack identifier.
- Name.
- Description.
- Author.
- Version.
- Required engine version.
- Dependencies.
- Optional dependencies.
- Included content.
- Preview image.
- License.
- Changelog.

Support:

- Installing packs from local files.
- Exporting packs as portable archives.
- Including required assets.
- Dependency validation.
- Enabling and disabling packs.
- Updating packs.
- Duplicating packs.
- Compatibility checks.
- Sharing gamemodes with other players.
- Importing a single definition with its required dependencies.

Imported packs must be treated as untrusted content.

Prevent path traversal, unsafe archive extraction, arbitrary code execution, excessive resource consumption, and unauthorized access to local files.

A malicious or broken pack must not be able to modify protected built-in content.

---

## 37. Performance and responsiveness

The application must remain responsive during:

- Legal-move generation.
- Engine analysis.
- Large-board rendering.
- Trigger execution.
- Content reloading.
- Automated simulations.
- Multiplayer synchronization.

Use appropriate background workers or asynchronous processing for expensive computations.

Do not repeatedly reload and parse all JSON files for every move.

Compile or normalize validated definitions into efficient runtime structures.

Cache reusable calculations where safe, with proper invalidation when game state changes.

Prevent unbounded movement generation on cyclic or wrapped boards.

Prevent custom expressions or triggers from exhausting system resources.

Separate visual update frequency from game-state evaluation frequency.

Implement configurable search limits, trigger limits, expression limits, board-size limits, and memory safeguards.

Do not silently remove features to achieve performance.

---

## 38. Error handling and validation

Provide meaningful, user-friendly error messages.

Examples:

```text
Piece "Dragon" references an unknown movement type.

Trigger "Random Promotion" may recursively activate itself.

Gamemode "Four Player Chess" requires four player definitions.

Starting Board "Custom Arena" places a piece on a nonexistent cell.

Engine "Stockfish" does not support this board topology.

Condition "Promotion Check" expects a piece reference but received a number.
```

Validate content:

- When loaded.
- When edited.
- Before saving, with the option to preserve invalid drafts separately.
- Before testing.
- Before starting a game.
- Before importing a pack.
- Before multiplayer synchronization.

Distinguish between errors, warnings, and informational suggestions.

Where possible, identify the exact file, property, identifier, and related definitions causing a problem.

Do not crash the entire application because one custom definition is invalid.

---

## 39. Settings and accessibility

Include persistent application settings for:

- Board theme.
- Piece set.
- Sound volume.
- Music volume.
- Animation speed.
- Reduced motion.
- Show legal moves.
- Show coordinates.
- Coordinate labels go on the next existing square of each rank and file on boards with missing squares.
- Show last move.
- Show check.
- Premove settings.
- Auto-queen.
- Board orientation.
- Arrow colors.
- Highlight colors.
- Interface scaling.
- Keyboard shortcuts.
- Language.
- Engine resource limits.
- Autosave behavior.
- Debug settings.

Support:

- Mouse interaction.
- Touch interaction.
- Keyboard navigation.
- High-contrast options.
- Colorblind-friendly indicators.
- Reduced-motion preferences.
- Text labels or shapes where colors alone are insufficient.

Auto-queen must only activate where the corresponding promotion option is available and the gamemode permits it.

---

## 40. Automated testing

Automated tests are mandatory.

Implement unit tests, integration tests, and end-to-end tests.

### Standard chess tests

Test:

- Every standard piece's movement.
- Blocked movement.
- Captures.
- Pinned pieces.
- Check.
- Double check.
- Checkmate.
- Stalemate.
- En passant.
- En passant exposing a king.
- Castling.
- Castling rights after moving a king or rook.
- Castling rights after capturing an eligible rook.
- Castling through check.
- Promotion.
- Underpromotion.
- Position repetition.
- Move-count draws.
- Dead positions.
- Clock expiration.
- Draw claims.
- Move notation.

Use known standard chess perft reference positions to validate the legal-move generator.

The standard initial position should produce:

| Depth | Legal move sequences |
|---|---:|
| 1 | 20 |
| 2 | 400 |
| 3 | 8,902 |
| 4 | 197,281 |
| 5 | 4,865,609 |

Test additional reference positions involving castling, en passant, promotions, and complex king safety.

### Modularity tests

Verify that:

- Adding a new piece requires only supported content definitions.
- Changing movement range requires no source-code modification.
- Adding a board with holes works correctly.
- Adding a custom winning condition works.
- Changing the first player works.
- Creating multiple actions per turn works.
- Applying effects works.
- Variables are correctly scoped.
- Trigger ordering is deterministic.
- Random seeds produce reproducible outcomes.
- Invalid content does not break built-in chess.
- Custom gamemodes can reuse standard definitions.
- Legal-move previews do not mutate authoritative state.

### Engine tests

Verify:

- Stockfish communication.
- Engine compatibility detection.
- Generic fallback engine.
- Ranked-move selection.
- Second-best move selection.
- Target-evaluation selection.
- Dynamic difficulty.
- Engine timeouts.
- Engine cancellation.
- Rejection of stale engine results.
- Rejection of illegal engine moves.

### Editor tests

Verify:

- Creating files.
- Editing definitions.
- Saving.
- Reloading.
- Undo and redo.
- Schema validation.
- Dependency resolution.
- Importing and exporting.
- Protecting built-in content.
- Launching test games.
- Maintaining consistency between visual and JSON editors.

### Persistence and multiplayer tests

Verify:

- Saving and restoring complete game state.
- Reproducing random events.
- Replay accuracy.
- Reconnection.
- Content synchronization.
- Clock synchronization.
- Host-side move validation (the host's game session; no dedicated server).
- Prevention of unauthorized state modifications.

---

## 41. Documentation

Create comprehensive documentation alongside the application.

Include:

- Installation instructions.
- Build instructions.
- Running instructions.
- Architecture overview.
- Folder structure.
- JSON schema reference.
- Content creation guide.
- Piece creation tutorial.
- Board creation tutorial.
- Starting-position tutorial.
- Condition tutorial.
- Trigger and action tutorial.
- Control-system tutorial.
- Clock tutorial.
- Bot profile tutorial.
- Gamemode creation tutorial.
- Debugging guide.
- Engine integration guide.
- Content-pack sharing guide.
- Known limitations.
- Future extension guide.

Provide complete, working JSON examples rather than only abstract descriptions.

Explain how standard chess is constructed from modular definitions.

Explain exactly which definitions King Capture overrides and why.

Document how developers can register additional primitives without changing existing gamemode content.

Keep documentation synchronized with actual implementation.

---

## 42. Implementation approach

Before implementing large amounts of interface code, establish the architecture, definition schemas, state model, and rules interpreter.

Use the following development order.

### Phase 1: Foundation

- Project architecture.
- Content loading.
- Schema validation.
- Stable identifiers.
- Game state.
- Expressions.
- Variables.
- Board representation.
- Piece instances.
- Movement primitives.
- Event system.

### Phase 2: Rules engine

- Conditions.
- Actions.
- Triggers.
- Rulesets.
- Legal-action generation.
- Threat detection.
- Game control.
- Clocks.
- Standard Chess.
- King Capture.
- Automated correctness tests.

### Phase 3: Playing interface

- Board renderer.
- Piece interactions.
- Drag and drop.
- Click-to-move.
- Legal-move indicators.
- Captures.
- Promotion choices.
- Arrows.
- Highlights.
- Premoves.
- Game screen.
- Sounds.
- Animations.
- Move history.

### Phase 4: Engines and play modes

- Engine-provider interface.
- Stockfish integration.
- Generic fallback engine.
- Bot profiles.
- Human versus human.
- Human versus engine.
- Engine versus engine.
- Mixed controllers.

### Phase 5: Editor

- Content tree.
- Raw JSON editor.
- Schema-driven forms.
- Visual piece editor.
- Visual board editor.
- Starting-position editor.
- Condition builder.
- Trigger builder.
- Action builder.
- Control editor.
- Bot editor.
- Gamemode editor.
- Testing and debugging.

### Phase 6: Persistence and networking

Phase 6A — persistence, history and content sharing:

- Saves (manual, autosave, slots, resume) with immutable content snapshots.
- Replays, history, annotations and analysis branches.
- Undo and redo.
- Content-pack archives and import/export of games, PGN and FEN.
- Local profiles and statistics.
- Session serialization reusable for networking.

Phase 6B — private player-hosted multiplayer (§28 "Private player-hosted multiplayer"):

- Host lobbies, invitations, guests, spectators and mixed human/bot seats.
- Session content transfer to guests.
- Host-validated actions, clock synchronization and per-player views.
- Reconnection.

### Phase 7: Modularity verification and polish

Phase 7A — modularity verification and polish:

- Challenge-inspired example definitions.
- Complex variant tests.
- Performance testing.
- Accessibility.
- Error recovery.
- Documentation.
- Interface polishing.
- Captures into a reserve can keep or undo transformations (`capture.reserveAs`: the current type, the original type, or a computed type); pieces keep their transformation history (original type, previous type, every change) through drops, repeated promotions, saves, replays and online games; Crazyhouse returns captured promoted pieces as pawns and Loop Crazyhouse keeps them; Fairy-Stockfish plays both.
- Symmetry-aware movement conditions use `rotateAs` (first named `turnLike`, still accepted); the validator knows its result is not null inside a movement rule whose vectors are all rotations or mirror images of `from`, and still reports genuinely nullable uses, with a documented safe form.
- A definition with errors can be saved anyway or kept as a draft next to the saved version, which stays in use.
- The visual editor edits every valid configuration visually, including open-ended values (patches such as modifyMovement set, let bindings, variable declarations, objects and lists inside expressions, list parameters given as one expression), without losing anything JSON allows.
- An empty random seed gives every new game its own seed (new games, rematches and other ways of starting); an entered seed is kept as configured; the seed a game uses is recorded in saves and replays and shown in the game; resumed games keep their seed and random state, locally and online.
- Content packs can show visual feedback (particles, highlights, projectiles, images and animated images, floating text, pop-ups, coin flips, ripples) through reusable visual definitions, a showVisual action and effect/ability visuals, with dynamic text (format); visuals show only committed outcomes (never during simulations or engine searches), are filtered by hidden information, replay with the game, reach online guests, and can be reduced or turned off in the settings.
- Fog of war is configurable content: each player sees the cells their pieces could move to or capture on, or everything within a distance, with a fog overlay drawn only from what the player may know.
- Movement rules and abilities can declare board interactions (ordinary click, right-click / long-press on the target, or on the piece itself), with hints and touch alternatives, routed to ordinary legal actions without breaking annotations, dragging, drops or premoves.
- Challenge rules match their known originals where they exist (Fog of war as dark chess, Horde as on lichess, Scottish progressive chess) and are otherwise made playable (Peaceful race side-steps, Dice chess with up to three rolls), with options for alternatives; engines avoid easily avoidable repetition draws (contempt, gamemode engine settings).

Phase 7B — AI-assisted pack authoring and an animated main screen (planned 2026-12-12; revised 2026-12-16: both AI systems):

- AI-assisted pack authoring without token costs for the project, by two systems that share one knowledge. Decision 2026-12-12 chose only the shareable files; revised 2026-12-16 at the user's request: both systems are required.
- Shared knowledge: the reference and the validation of both systems are generated from the application itself — definition schemas, primitive registries, conditions, expression operators, bindings per context, object facts, events, the loaded packs and example definitions — so they reflect new features, schema changes and updated packs automatically and cannot silently go stale (a test fails when the shipped reference differs from a fresh generation); there are no two hand-written knowledge systems.
- Option 1, shareable files: the app offers downloadable files for any AI provider: a complete pack-authoring reference (everything packs can do, optimised for an AI), a standalone validator that checks a pack exactly as the app does (schemas, ids, references, dependencies, inheritance, expressions, conditions, primitives, semantic checks, and playing every gamemode briefly) and runs with only a common runtime (Node.js), and instructions for generating, modifying, validating and importing packs. Packs can be given as folders, zips or one JSON bundle; the app imports the same forms.
- The reference can include chosen installed custom packs (listed in the reference, embedded in the validator so packs depending on them validate); the files name the app version and the reference fingerprint (version compatibility).
- An AI given only these files and a description of a gamemode can write, validate and fix a pack without the application's source code.
- Option 2, local AI: an assistant inside the application, running locally with an existing open model and inference runtime (no paid APIs, accounts or external AI services): users describe a gamemode, piece, ability, rule or whole pack, create a new pack or change an editable (custom) pack, continue the conversation to refine, review the proposed changes (files and diffs) before applying, apply, reject or undo them, open the result in the editor and play it immediately.
- The local AI retrieves the relevant parts of the shared knowledge and of the installed definitions (dependencies, reusable examples) for each request, validates every proposal with the application's own validation, corrects errors automatically through iterative attempts (deterministic fixes plus the model shown the validator's errors), and presents a proposal as valid only when the real validation passed. It may not use unsupported operations, fields or bindings (they fail validation).
- Local AI runtime and models: optional downloads (runtime installed on request into the user's data folder, models resumable), clear hardware requirements, configurable resources (GPU layers, CPU threads, context size, answer length, attempts), generation progress and cancellation; generation runs outside the interface (a separate process) and never freezes the application. A local OpenAI-compatible server (Ollama, LM Studio, llama.cpp server) can be used instead, also in the browser build. Hardware limits and quality are stated honestly.
- Built-in content stays protected (never a target), and AI changes never silently overwrite user content (reviewed diffs; refused when the pack changed elsewhere meanwhile).
- The main screen's board plays a slow, self-running engine game (Stockfish or the built-in engine) for visual interest, starting from interesting middlegame positions (never the standard initial position).
- When that game becomes decided (large advantage, mate in sight, few pieces left, a result) it fades out and a new middlegame position fades in, endlessly; it looks exactly like the current main-screen board apart from the moves, is not interactive, must not cause lag and stops using resources when the main screen is not visible.
- Cell appearances: content defines how cells look (colours, patterns, textures, images, overlays, icons, borders, labels) by terrain, cell tags, effects on the cell, temporarily inaccessible cells or any condition, with an intensity and fade-in/out/change transitions; they follow the game state throughout (gameplay, board previews, the editor, replays, multiplayer). Crumbled cells stay visibly crumbled while unavailable and dissipate gradually as they restore; Swamps' cells look like swamps; custom cell colours of boards are honoured.
- Board pointer handling: releasing the button outside the board, losing window focus or a cancelled pointer always ends an arrow drawing or drag, without breaking annotations, custom right-click interactions or touch controls.
- Gamemode parameters with a predefined set of values are offered as selection lists with understandable names and descriptions; parameters can be shown only when another parameter has certain values (e.g. Fog of war's sight distance only for distance sight, with an explanation of how it is measured).
- Saved games are specific to each profile: saves, autosaves, game history and Continue belong to the active profile, switching profiles shows its games, existing saves are kept (adopted once), and a profile's saved games can all be deleted (with confirmation) without touching its statistics or other profiles.
- Profile statistics: the main totals stay as they were, with detailed statistics below them (results by gamemode and by opponent type, winning streaks, playing time, moves, captures, promotions, most played gamemodes, online and engine results, the strongest bot beaten), recorded once per game (reconnecting, reviewing or reopening never counts twice) and without standard-chess assumptions.
- Projectile visuals keep their start, path, impact and clean-up correct for any origin, target, board orientation, board shape, replays and online games (no stray movement after the shot).
- Notifications and visual feedback stay long enough to read: per-type defaults based on reading time, durations configurable in content (also by expression), a personal setting to lengthen them, optional "until dismissed", never removed just because a move happened, several at once queued without hiding each other, independent of purely visual effects, and never blocking play.

Phase 7B fixes and improvements (2026-12-17, user request):

- Turn actions for multi-move gamemodes: the actions allocated for the current turn, those used and those left are available as data (`$state.actionsAllowed`, `$state.actionsLeft`) and shown beside the game status, updating after every action; a gamemode's `display.turnActions` (show auto / always / never, label) controls it, so any gamemode with several actions per turn reuses it (Progressive Chess shows "Moves this turn").
- Dependency warnings of optional components are investigated rather than hidden or overridden with incompatible packages: the CUDA runtime installation's npm deprecation warning (`@tinyhttp/content-disposition`, through node-llama-cpp's own downloader `ipull`) has no compatible replacement, is harmless, and is explained in the installation log; the CUDA installation and inference were verified.
- AI pack creation interface: compact, icon-led, with progressive disclosure — tabs Create / Model / Other AIs; a pack selector and a model chip instead of long forms; advanced settings collapsed; little explanatory text.
- An optional, collapsible AI panel in the content editor continues the pack's conversation beside the editor: it knows the current pack and file (unsaved changes included), can reference definitions, files and folders (built-in ones read-only), answers questions, proposes changes reviewed as diffs with per-file accept / reject, applies them into the pack (open documents follow), undoes them (also restoring unsaved text they replaced), and validates and tests without leaving the editor.
- AI work survives navigation: requests, streaming progress, validation attempts, pending proposals, cancellations, errors and results live outside the screens; leaving the AI screen or the editor never cancels, duplicates or loses them; a compact global indicator shows running or unseen AI work and returns to it; a cancelled request frees the conversation at once and a new request waits until the model has stopped.
- What each platform can do with AI is stated honestly in the app and the guide: the website can use a local AI server on the user's computer (localhost) and the files for other AIs; the desktop app also installs and runs models itself (CPU / GPU). No control is shown that cannot work on the current platform.
- Content placement is validated: a definition outside the folder of its kind (a misspelt folder such as `abilitys/`, another kind's folder, or the pack root) gets an actionable warning naming the right folder; subfolders inside a kind's folder stay allowed; the same check runs in the editor, the app and the standalone validator (`--strict` makes warnings fail). The reference and instructions require AIs to run the validator, fix everything and validate again before delivering a pack; the local AI validates every proposal itself.
- The main-screen animation plays about one move per second, smoothly and without overlapping moves, keeping its fades between games.
- Fog of War hides exactly what the rules say after every action (no stale overlay): what each player sees is recomputed from the current position for pieces, the overlay, hidden information and online games, with regression tests for sliders (open and blocked), knights, pawns and promotions.
- The content editor's panels are resizable — content tree, properties, bottom tools and the AI panel — with draggable (and keyboard) dividers, minimum and maximum sizes, sizes kept between sessions, double-click to restore one panel and a "Reset layout" button; defaults adapt to the window and the document area always keeps room.

Phase 7B fixes, second round (2026-12-17, user request):

- The AI panel keeps its conversation when hidden and shown again: the panel's choice of pack lives with the AI conversations (not in the panel), a sent request pins the panel to its pack, and the request, progress, proposals and errors stay visible and cancellable while generation goes on.
- The model process is stopped on purpose when the app closes, the model is unloaded or the runtime is reinstalled: running requests end as stopped (no error), an unexpected end is reported as a crash, a window that goes away cancels its request, and no model process is left running. The built-in model serves one request at a time (others wait or are refused with the busy pack's name); a request after a cancel always works.
- GPU acceleration is verified rather than assumed: the backend that was installed (CUDA, Vulkan) is asked for by name; when it cannot start, inference falls back to the CPU and the app says why; the Model tab shows the detected NVIDIA GPU (driver, memory, load), the runtime, the backend in use, the layers on the GPU, GPU memory, and has a "Test acceleration" button (speed and where it ran); a request running on the CPU because the GPU failed says so.
- The CUDA backend gets the NVIDIA libraries it links (cuBLAS; on Linux also the CUDA runtime): downloaded on request (and with a CUDA runtime installation) from NVIDIA's pinned PyPI packages, checked by SHA-256, only the libraries kept; a CUDA Toolkit already present is used instead; the Acceleration card shows their state (2026-12-18).
- Every editor panel (file tree, properties, bottom panel, AI) can be hidden and shown again from the toolbar or its own button; hidden panels keep their contents, size and any work; visibility is kept between sessions; Reset layout restores the default layout.
- Pack exports are in the pack's context menu (no permanent buttons in the tree): Shareable pack (.mcpack, with the custom packs it needs — the Content Packs format), Pack folder (.zip) and JSON bundle (.pack.json), each with a one-line explanation; built-in packs can be copied but not shared as .mcpack.
- New default piece look: the Modern piece set (glyph definitions tagged piece-set:modern in the standard pack, with their own white and black) for new and existing installations; the Classic (Cburnett) and Letters sets stay selectable; explicit choices are kept; players' colours, piece colours and effect tints still apply; the chosen set is used in games, previews, reserves, captured pieces, analysis, menu boards and the editor. Content packs can add piece sets the same way.
- The editor AI panel's pack list leaves out packs hidden in the editor; hidden packs still load and the AI's validation still knows their definitions.

Startup screen and evaluation chart (2026-12-18, user request):

- A startup screen appears as soon as the app opens — plain HTML and CSS in the page, painted before any script loads (no extra resources): the name, a small board with a jumping knight (a transform animation that keeps moving while the app is busy) and the real current stage — loading the interface, loading settings, reading content packs, validating content (with the count of definitions checked), restoring the profile, preparing the main menu. The bar advances by completed stages and counted work only; no invented percentages. It fades into the main menu when everything is ready. If starting fails, a recovery screen names the stage and the error and offers Try again, Start without custom packs (safe mode for one start, announced in the app) and Copy details; if the code never runs, the screen says after a while how to reload.
- Game review shows an interactive evaluation chart of the whole game under the move list, from the existing analysis (same numbers as the evaluation bar and lines, no duplicate searches): the advantage of each side, mates at the edges, progressive filling as positions are analysed, blank pending or unavailable positions; only important moments marked (brilliant, great, blunder, clear mistakes, the decisive moment; few and spaced); click/tap/keys to navigate; hover for move, evaluation and mark; the current position highlighted and synchronised with the board, move list, evaluation bar, lines and explanations; variations never change the game's curve; collapsible (remembered). Games with more than two players get one curve per player at the positions where that player acts.

Undo, review accuracy and explanations, analysis board, opening explorer, gamemode extensions (2026-12-22, user request):

- Undo restores a fully playable position: after taking back moves (one, or a human move with the engines' replies), every own piece can be selected and moved — including pieces captured, dropped or transformed by the undone moves — for ordinary moves, captures, promotions, castling, abilities and games against engines; no rules-engine cache, selection, premove, pending choice, engine search or historical view of the undone position survives it. Covered by regression tests reproducing the original fault.
- Move-quality marks are consistent with the engine's lines: a move is classified from the lines shown for the position before it (the finished deeper search, else the classification search; same engine and side's view); the move ranked first there is never an Inaccuracy, Mistake or Blunder; an error judged across two different searches is provisional (shown as such) until a deeper search of both positions confirms or corrects it; finished deeper searches re-classify the moves into and out of their position; winning-chance scaling stays; failed, incomplete or unavailable analysis never produces a mark.
- Review explanations come from a reusable move-analysis system: what the move does, what it allows (the opponent's best line), what the better move would have done and why, the opponent's punishing reply, and what to notice — concise summary plus expandable findings with highlighted squares, arrows and clickable lines (exploring them as variations). Concepts cover tactics (hanging and undefended pieces, exchanges, delayed material loss, forks and double attacks, pins, skewers, discovered attacks and checks, double check, deflection, decoy, removing the defender, overloaded defenders, interference, in-between moves, trapped pieces, sacrifices, clearance, desperado, perpetual check, forcing sequences, missed tactics, mates allowed and missed, faster mates, back-rank and smothered mates, stalemate tricks, promotion and underpromotion), strategy (development, centre, castling, king cover and escape squares, pawn weaknesses, passed/protected/connected pawns, outposts, open and half-open files, connected rooks, the bishop pair, piece activity, simplification when ahead) and endgames (king activity, opposition, rule of the square, passed-pawn pushes, rooks behind passed pawns, throwing away a win, saving a lost position, missed draws, repetition). Only what the position or the engine's lines show is claimed; concepts that need royal pieces, pawns, a grid or two players are skipped where they do not apply; gamemodes can disable concepts and packs can add explanations (definition kind review_concept, gamemode review settings). No generative AI is needed.
- Analysis board (main menu): a playground separate from the developer test mode — any gamemode and starting board, the start, a FEN or position text, a saved game or study, or a position edited by hand (place, move, remove pieces, player to move); every side moved by the user, optional engines for chosen players; back/forward, a tree of lines (variations, main line, deletion, comments per move), reset, Copy FEN; no clocks, resignation, draw offers or statistics; play continues to be explorable after a position ends the game; live evaluation bar and chart, several engine lines, arrows, move marks and explanations, configurable search depth and number of lines; studies saved and reopened (library filter Studies).
- Review and analysis board panels (moves and variations, evaluation chart, engine lines and explanation, opening, playground sections) are collapsible and resizable, the side panel's width too; the layout is remembered per screen kind and Reset layout restores it; the navigation stays in place while panel contents change.
- Opening books in the review: book moves marked, opening and variation names, where the game left the book, the book's continuations from the shown position with the book's own weights, the engine's view of each, alternatives to the move played, optional book arrows; book moves and engine lines stay distinguishable. In the analysis board an opening explorer: search by name, browsing by moves, continuations and variations, arrows (switchable), comparison with the engine, typical ideas where a book line carries them (book lines may have eco and ideas), practice against the book, studies. Any gamemode with SAN notation and books works (custom books too); no statistics are invented.
- Gamemode extensions (definition kind gamemode_extension): a pack extends gamemodes of other packs without changing them — additions (compatible options: clocks, starting boards, bots, opening books, review concepts), optional extensions the player switches on at setup (rulesets, triggers, effects, abilities, parameters) and rule overrides (marked as rule changes); requires/conflicts, dependency validation, unavailable extensions (disabled, deleted or invalid packs) reported and never applied; the extended gamemode is merged into the game's rule snapshot so saved games keep their rules. Worked examples are built into the Examples pack (locked): two clocks for Standard Chess, an optional King of the Hill rule and review concepts; making one's own in a custom pack is documented field by field for JSON and the visual editor.

Analysis layout, navigation and explanation polish (2026-12-22, second request):

- On computers the game screen uses the window's width: in the review and the analysis board the side panel takes the free space (two columns on wide screens) instead of leaving empty margins; the board stays where the user expects it. Resizing the panel by its left edge grows or shrinks it towards the left only — its right edge never moves. Few cards: moves with the evaluation chart (one header, not nested), the engine card (the engine choice is always visible, then the shown move's explanation, then the lines), the opening, and the analysis board's tools; no overlapping elements at any window size.
- Every screen is checked automatically at common computer window sizes (1920×1080, 1366×768, 1280×800): visible controls and texts must never overlap and nothing may stick out at the sides.
- Browsing a review is instant: holding the arrow keys updates the board at every step; engine searches, explanations and other background work wait until stepping stops. ← / → step, ↑ / ↓ jump to the first / last position; the arrow keys never move a cursor or a selection on the board.
- Explanations are short and correct: one or two sentences, no move sequences in the text; the better move is named, and explained only when it was a miss or a big threat; the line behind an explanation is played on the board on request. Detected additionally: x-rays (batteries, x-ray defence), mate threats, prophylaxis against the opponent's threat, zugzwang and pawn breaks — found by the rules themselves (the turn passed on a copy), not only from engine lines, in two-player games with one action per turn.
- Locked built-in examples of gamemode extensions (clocks and an optional rule for Standard Chess) and review concepts (Reserve Freeze, King of the Hill) in the Examples pack.
- Main menu: an unfinished game appears as a distinct "Continue your game" banner; four main destinations as distinct tiles (Play, Analysis board, Play with friends, Editor); everything else in one row of small links.

Pack independence, AI repairs and the manifest editor (2026-12-22, third request):

- The Challenges pack depends only on Standard Chess, never on the Examples pack: the Examples pack is a learning aid most players keep switched off, while challenges are ordinary fun gamemodes. Shared definitions are the Challenges pack's own copies.
- AI pack creation fixes, without another model round, what models commonly write wrong with one right answer: the pack namespace in file paths, folder names used as kinds in identifiers and references, a gamemode extension's options outside `adds` and synonyms of its `mode`, a single-string `extends` of an extension, a one-item list as `extends` of other kinds, common names for a clock's starting time and increment and a missing clock type. For common tasks (a time control for an existing gamemode, an optional rule) the model is shown a complete recipe. A gamemode extension's `extends` given as one string is read as a list (warning), never as inheritance.
- A proposal with errors can be applied anyway (marked "with errors", undoable) and opened in the editor at the first file with an error; its download is a JSON bundle the editor imports; imported bundles keep definitions with errors so they can be fixed in the editor; unsafe file names are made safe.
- The pack manifest has a visual editor: name, author, description; version with bump buttons; engine version range with presets checked against the app; licence as free text with suggestions; dependencies chosen from installed packs with version-range presets, a live check against installed versions, optional dependencies and a fix for packs used but not declared; changelog; preview and include folders.
- Opening the AI settings from the editor and going back returns to the editor (in general: the AI screen's Back returns to where it was opened from).

Keep the application runnable at every major milestone.

Do not treat unimplemented buttons, placeholder interfaces, simulated functionality, or TODO comments as completed features.

---

## 43. Final acceptance criteria

The project should only be considered complete when the following requirements are satisfied:

1. Standard Chess is fully playable using the modular rules system.

2. King Capture is fully playable using the same engine and mostly reused content.

3. Standard chess passes appropriate automated legal-move correctness tests.

4. The user can create a custom piece without modifying source code.

5. The user can create a non-rectangular board with gaps without modifying source code.

6. The user can create a custom starting position using drag and drop.

7. The user can create custom win, loss, and draw conditions.

8. The user can create event-driven triggers and actions.

9. The user can create and modify variables.

10. The user can define randomized game behavior.

11. The user can change turn order and the number of actions per turn.

12. The user can create custom abilities and effects using existing primitives.

13. The user can play against another local human.

14. The user can play against a compatible engine.

15. The user can make two engines play against one another.

16. The user can create a bot that changes difficulty dynamically.

17. The user can create a bot that chooses the second-best move.

18. The user can create a bot that aims for an equal evaluation.

19. The user can edit definitions through both visual controls and raw JSON.

20. The user can reload externally modified files.

21. Invalid custom content cannot break protected standard chess.

22. The user can save, load, and replay games.

23. The interface supports drag and drop, click movement, highlighting, arrows, sounds, promotion choices, and premoves.

24. Custom gamemodes can expose their own settings and statistics in the playing interface.

25. A supported custom gamemode can be exported and imported as a content pack.

26. Private multiplayer validates actions against the host's game session (player-hosted; no dedicated servers).

27. Existing games remain reproducible after their original content files are edited.

28. The documentation explains how to add new content and extend generic primitives.

29. Representative challenge-inspired variants demonstrate that the architecture is genuinely modular.

30. The implementation does not rely on separate hardcoded game engines for each custom gamemode.

---

## 44. Final development instructions

Prioritize a genuinely reusable, extensible game engine over an implementation that merely appears modular from its folder structure.

Do not introduce a custom JSON property for every individual challenge if the same behavior can be expressed using existing generic conditions, actions, variables, events, and expressions.

Do not put game-specific rules inside graphical interface components.

Do not assume all future gamemodes will resemble standard chess.

When a new source-code primitive is necessary:

1. Make it generic.
2. Give it documented parameters.
3. Register it with the appropriate subsystem.
4. Add its JSON schema.
5. Expose it in the visual editor.
6. Provide validation.
7. Provide automated tests.
8. Document its behavior.

Choose a suitable technology stack based on these requirements. Prefer maintainable, strongly typed implementations, clear subsystem interfaces, efficient rendering, and reliable filesystem support.

If using a browser-based architecture, do not pretend unrestricted local filesystem access is available. Provide an appropriate desktop integration, backend, or explicitly authorized filesystem mechanism.

Start by presenting the proposed architecture, technology stack, folder structure, initial schema designs, and implementation plan.

Then implement the project systematically, ensuring all major features are functional, interconnected, tested, and documented.

Do not merely produce a visual prototype. Build a complete foundation for an indefinitely extensible chess variant creation platform.

---

## Specification change log

| Date | Change | Reason |
|---|---|---|
| 2026-12-02 | Initial master specification recorded verbatim. | Project start. |
| 2026-12-02 | Clarification: requirement IDs are assigned by `tools/requirements-lib.ts` (R<section>.<n>); status lives in `docs/requirements/status.json`. | Traceability. No requirement removed. |
| 2026-12-02 | Clarification: the illustrative JSON property names in §§6–27 are design guidance; the implemented schemas (see `schemas/` and `docs/ARCHITECTURE.md` §6) are authoritative for syntax. Where implemented names differ from the examples (e.g. the rook example's `directions`/`maxSteps`/`allowEnemy` are `vectors`+`symmetry`/`maxSteps`/`destination.enemy`), the semantics of the spec example remain required. | §8 explicitly states example property names are illustrative. No requirement removed. |
| 2026-12-09 | Multiplayer is private and player-hosted: direct peer-to-peer connections, no dedicated servers, accounts, matchmaking, mandatory services or recurring costs; host session coordinates and validates; content transferred to guests as isolated session content; local profiles; honest NAT/firewall limitations. Phase 6 split into 6A (persistence, history, sharing) and 6B (multiplayer). | §28 new subsection overrides conflicting networking requirements ("authoritative server" = host session). §40, §42, §43 wording adjusted. No other requirement removed. |
| 2026-12-10 | Bot strength is set only as an approximate Elo; difficulty levels removed (engine `difficulty`/`difficultyCurve`, profile `difficulty`, UCI skill level). The built-in engine maps Elo through an interpolated model of search depth, capture search and mistakes. | §27 clarification added; "difficulty" elsewhere means this strength. No requirement removed. |
| 2026-12-10 | Settings audit decisions: piece `colorSource`/`fixedColor`/`abbreviation` and variable `persistence` removed (old files still load); piece `badges` merged into `indicators`; starting-board `fen` made functional; movement-rule `choices` and piece `animations` implemented; effects on placed pieces and board cells applied. | docs/audit/README.md. No requirement removed. |
| 2026-12-10 | Phase 6B additions (user request): movement-rule animations and advanced pass-through options (§8 movement rules); selectable opening books with the extended classical book as default (§27); locally managed multiplayer clocks and lobby experience requirements (§28 private multiplayer). | User request "Phase 6B — Private Multiplayer and Final Phase 6 Completion". No requirement removed. |
| 2026-12-10 | Phase 6 improvements (user request): one reusable lobby code with LAN/direct/relay routes and manual fallback, access protection, automatic reconnection, host migration, multiplayer saves, profile screen and identities, game settings separated from personal settings (premove cost default 0.5 s), shared setup UI, seat eligibility for nobody/hidden players, flexible seat assignment and bot autofill (§28); premove clock cost becomes a game setting (§29). The lobby activities "practice board, puzzles" are replaced by a shared grid-based activity at the user's request. | User request "Continue improving Phase 6". The replaced activity requirement is reworded, not removed. |
| 2026-12-10 | Phase 6 fixes (user request): lobbies start locked with approval; switchable lobby pastimes (Territory, Knight rush on a chess board) responsive for guests; running clocks visible on every device (§28). | User feedback after testing. No requirement removed. |
| 2026-12-11 | Phase 6 fixes (user request): lobby player options menu (make host, kick, ban, remove offline players), chat clearing inside games, engine evaluation for spectators and review in online games, one consistent back control on every screen (§28). | User feedback after testing. No requirement removed. |
| 2026-12-12 | User requests: amend rule entries (§20), editor deep search and hidden packs (§31), coordinate labels on boards with holes, screens that fit the window. | No requirement removed. |
| 2026-12-12 | User requests: watch and review engine-match games, choose the analysis engine, player bars with picture/name/(Elo), no Elo levels above an engine's native range, working profile pictures from phones, bot images. | No requirement removed (offered Elo above native range withdrawn at the user's request). |
| 2026-12-12 | Phase 7 split into 7A (started) and 7B (AI pack authoring by generated reference + validator — option chosen —, animated main-screen games; planned only). Added: turn-order approximations for UCI engines, symmetry-aware movement conditions, piece-look editor, rematch with random sides; full-strength label as "top+". | User requests. No requirement removed. |
| 2026-12-13 | Custom piece shapes (definition kind glyph) traced from one or two pictures, replacing the short-lived "How the piece looks" card; direct upload on image fields. | User request. Built-in look pinned by a test. |
| 2026-12-13 | Phase 7A completion (user request): reserve type of captured pieces (`reserveAs`) with piece provenance, `turnLike` renamed `rotateAs` with non-null inference in movement rules, drafts for invalid definitions; challenge-inspired variants pack, complex-variant/performance/accessibility/error-recovery tests, tutorials. | No requirement removed. |
| 2026-12-13 | Phase 7A fixes (user request): visual editors for open-ended values, list-expression parameters, configured vs runtime seeds, visuals from content, fog of war rule, board interactions, challenge rule corrections, engine contempt. | No requirement removed. |
| 2026-12-16 | Phase 7B revised and implemented: both AI pack authoring systems (shareable files and a local AI) on one generated knowledge — replaces the 2026-12-12 decision for only the files; animated main-screen board; cell appearances (crumbling, swamps); pointer recovery; parameter selection lists; profile-specific saves and detailed statistics; projectile fix; readable notification durations. | User request (Phase 7B). The "option 1 only" decision is superseded, its requirements kept. |
| 2026-12-17 | Phase 7B fixes: turn actions for multi-move gamemodes, AI interface redesign, editor AI panel, AI work kept across screens with a global indicator, content-placement warnings and mandatory validation in the AI instructions, 1-move-per-second main-screen board, Fog of War recomputed after every action, resizable editor panels; CUDA deprecation warning investigated. | User request (Phase 7B fixes). No requirement removed; the folder hint became a warning. |
| 2026-12-17 | Phase 7B fixes, second round: AI panel state, intentional model shutdown, verified GPU acceleration with diagnostics and a test, hideable editor panels, pack exports in the context menu, Modern piece set as the default, hidden packs left out of the AI pack list. | User request; nothing removed (Classic set kept). |
| 2026-12-18 | Startup screen (shown before any script, real stages and counts, recovery on failure) and the review's interactive evaluation chart. | User request; nothing removed. |
| 2026-12-22 (3) | Challenges pack independent of Examples, AI repairs and recipes, apply-anyway for proposals with errors, importable AI downloads, visual manifest editor, AI settings Back returns to the editor. | User request; nothing removed. |
| 2026-12-22 (2) | Analysis panel layout (wide screens, right-anchored resizing, fewer cards), layout overlap checks for every screen, instant review browsing, arrow keys, shorter explanations, rule-found threats (mate threats, prophylaxis, zugzwang), x-rays, pawn breaks, built-in extension/review-concept examples, main menu redesign. | User request; the panel stack with many sections was replaced by fewer cards (user asked); nothing else removed. |
| 2026-12-22 | Undo fix (stale piece index after restoring positions), consistent move-quality marks with provisional errors and re-classification, structured review explanations (move-analysis concepts), analysis board with study trees and position editor, adjustable analysis panels, opening explorer, gamemode extensions (review_concept and gamemode_extension kinds). | User request; nothing removed. |
