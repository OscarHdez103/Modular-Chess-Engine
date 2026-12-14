# Tutorials: building variants step by step

These tutorials build working content from the same generic definitions the built-in packs use.
Every JSON snippet is complete and loads as written (put each in a file of a custom pack, e.g.
`content/custom/mypack/<folder>/<name>.json`, with a `manifest.json` as in
[content basics §1](content-basics.md#1-content-packs)). The finished, tested versions of most of
them are in the built-in **challenges** pack (`content/builtin/challenges`).

Contents: [how Standard Chess is built](#1-how-standard-chess-is-built) ·
[conditions](#2-tutorial-a-condition) · [triggers and actions](#3-tutorial-a-trigger-with-actions) ·
[control](#4-tutorial-a-control-system) · [clocks](#5-tutorial-a-clock) ·
[gamemodes](#6-tutorial-a-gamemode-from-parts) · [debugging](#7-debugging-guide) ·
[sharing](#8-sharing-packs) · [the challenges pack](#9-the-challenges-pack) ·
[extending the engine](#10-future-extensions) · visuals, fog and interactions: [their own guide](visuals-and-interactions.md)

## 1. How Standard Chess is built

`standard:gamemode/classic` contains no chess logic of its own. It lists parts:

| Part | Definition | What it contributes |
|---|---|---|
| Players | `standard:player/white`, `standard:player/black` | colour, orientation (`forward`), regions by role (`promotion`, `pawnStart`) |
| Board | `standard:board/classic` (via the starting board) | an 8×8 grid with file/rank labels |
| Starting board | `standard:starting_board/classic` | the 32 pieces on their cells |
| Pieces | `standard:piece/king` … `pawn` | movement rules (`leap`, `ray`), tags (`royal`, `pawn`, `promotion_target`), material values |
| Rule sets | `core` | repetition key (castling rights, en passant), resignation, timeout |
|  | `special_moves` | castling and en passant (`addMovement` for kings and pawns), promotion (`transformation` into `promotion_target` pieces when a pawn reaches its owner's `promotion` region) |
|  | `royal_safety` | an action may not leave the mover's royal pieces attacked (check) |
|  | `victory` | `endCondition`s: checkmate (loss for the player to act), stalemate (draw) |
|  | `draws` | threefold/fivefold repetition, 50/75-move rules, dead positions, automatic claims |
| Control | `standard:control/alternating_turns` | White starts, one action per turn, moves only |
| Clocks | `standard:clock/*` | Fischer/delay/Bronstein time controls |
| Notation | `standard:notation/san` | SAN move text |

A pawn, for example, is three movement rules (one step, a double step enabled only from the
`pawnStart` region before it has moved, diagonal captures); en passant and promotion are added by
the `special_moves` rule set, so a variant can drop or replace them. Every other gamemode in the app
is built the same way: by listing different parts, or by `extends`-ing classic and replacing a few.
The editor's **Understanding logic** view (see the [editor guide](editor.md)) shows this as prose.

## 2. Tutorial: a condition

A *condition definition* is a reusable yes/no question with parameters. Conditions can be written
as condition primitives (`{"type": "cellEmpty", …}`) or as expressions
(`{"type": "expression", "value": …}`); both can be combined with `all`/`any`/`not`.

`mypack/conditions/on_edge.json` — "the cell is on the edge of the board":

```json
{ "schemaVersion": 1, "id": "mypack:condition/on_edge", "name": "Cell is on the edge",
  "parameters": [ { "name": "cell", "type": "cell", "description": "The cell to test." } ],
  "condition": { "type": "expression", "value":
    { "op": "lt", "args": [ { "op": "count", "list": { "op": "neighbors", "cell": "$cell", "diagonal": false } }, 4 ] } } }
```

Use it anywhere a condition is accepted, passing the parameters as `args`:

```json
{ "type": "ref", "condition": "mypack:condition/on_edge", "args": { "cell": "$to" } }
```

The validator checks the types of every argument and binding (a misspelt `$too` is reported with
the bindings available there), and warns when a value may be null where it must not be (see
*Conditions that follow a rule's symmetry* in [content basics](content-basics.md#3-pieces) for a
worked example of when that warning is real and how to write the safe form).

## 3. Tutorial: a trigger with actions

A *trigger* listens to an event, checks its `conditions` and runs `actions`. Event payloads become
bindings (`piece.captured` gives `$capturedPiece`, `$capturingPiece`, `$cell`, `$affectedPlayer`,
`$actingPlayer`; the editor lists them for the chosen event).

"A pawn that captures leaves a copy of itself behind" (`challenges:trigger/pawn_duplication`):

```json
{ "schemaVersion": 1, "id": "mypack:trigger/pawn_duplication", "name": "Pawns multiply",
  "event": "move.executed",
  "conditions": { "type": "expression", "value": { "op": "and", "args": [
    { "op": "eq", "args": ["$movingPiece.type", "standard:piece/pawn"] },
    { "op": "gt", "args": [ { "op": "count", "list": "$move.captures" }, 0 ] } ] } },
  "actions": [ { "type": "duplicatePiece", "piece": "$movingPiece", "cell": "$from", "ifOccupied": "skip" } ] }
```

Triggers do nothing until a rule set activates them:

```json
{ "schemaVersion": 1, "id": "mypack:ruleset/pawn_duplication", "name": "Multiplying pawns",
  "rules": [ { "key": "duplication", "type": "triggers", "triggers": ["mypack:trigger/pawn_duplication"] } ] }
```

Things worth knowing:

* `timing` is `after` by default; `before` triggers of cancellable events can cancel them.
* `every: N` fires on every Nth matching event; `once`, `activationLimit`, `cooldownPlies` limit it.
* Triggers do not run while engines and legality checks simulate moves unless `includeSimulated`
  is true. Set it when the trigger changes what is legal (e.g. it creates pieces that could give
  check), leave it off for random or cosmetic effects.
* Random choices in actions (`choice`, `randomBranch`) use the game's seeded generator, so replays,
  saves and online games reproduce them exactly. Random operators are refused in conditions: put
  the randomness into the actions (`randomBranch` with an empty branch for "nothing happens").
* Reusable action lists are `action` definitions, run with `{ "type": "call", "action": …, "args": … }`.

## 4. Tutorial: a control system

The *control* definition decides who acts, how often and what they may do. Progressive chess —
one action, then two, three, and four from then on (`challenges:control/progressive`):

```json
{ "schemaVersion": 1, "id": "mypack:control/progressive", "name": "Progressive turns",
  "initialPlayer": "white",
  "actionsPerTurn": { "op": "min", "args": ["$state.turnNumber", 4] },
  "skipEliminated": true,
  "phases": [ { "id": "play", "permits": ["move"] } ] }
```

`initialPlayer` and `turnOrder` are expressions too: `{"op": "choice", "values": ["white", "black"]}`
tosses a coin for the first move (`challenges:control/coin_toss`). `orderMode` gives fixed, random
each round or custom orders; `permits` lists what a phase allows (`move`, `drop`, `ability`, `pass`);
phases can have entry/exit actions and transitions for multi-stage turns.

## 5. Tutorial: a clock

```json
{ "schemaVersion": 1, "id": "mypack:clock/blitz_4_2", "name": "4 | 2 Blitz",
  "type": "fischer", "initialSeconds": 240, "incrementSeconds": 2,
  "startOn": "firstAction", "firstActionChargeSeconds": 1,
  "pauseDuring": { "choices": false, "animations": false, "engine": false, "disconnection": true } }
```

`type` is `fischer` (increment), `delay`, `bronstein`, `fixedPerMove`, `hourglass` or `unlimited`.
List the clock in a gamemode's `clocks` (and optionally `defaultClock`). Time running out emits
`clock.expired`; what it means is content too (`standard:trigger/timeout`, part of the core rule set,
declares the loss or the draw against insufficient material).

## 6. Tutorial: a gamemode from parts

Put the pieces together. A gamemode can start from classic and replace only what changes:

```json
{ "schemaVersion": 1, "id": "mypack:gamemode/multiplying_pawns", "name": "Multiplying pawns",
  "extends": "standard:gamemode/classic", "icon": "🧬", "category": "My variants",
  "rulesets": ["standard:ruleset/core", "standard:ruleset/special_moves", "standard:ruleset/royal_safety",
               "standard:ruleset/victory", "standard:ruleset/draws", "mypack:ruleset/pawn_duplication"] }
```

Other common replacements: `startingBoards` (a starting board can `extends` classic and change
the `board`, or give `pieces` or a `fen`), `control`, `players` (with `minPlayers`/`maxPlayers`),
`parameters` (options shown in the game setup, read as `$params.<key>`), `effects` and `abilities`
used by the rules, `display` (variables shown during the game). The editor's *Test* button starts a
game of the definition being edited straight away.

## 7. Debugging guide

1. **Validation first.** The editor shows problems as you type (and the content panel lists every
   invalid definition with the pointer to the field). On the command line: `npm run validate-content`.
2. **Read the logic.** *Understanding logic* turns rules and triggers into sentences — wrong
   bindings or a missing condition usually show up there.
3. **Test mode** (🛠 in a test game): the *Inspector* shows every piece, variable and effect
   (editable); *Events* lists what happened ply by ply with the action chains; *Why?* explains why a
   move is or isn't legal, why the game ended, and which triggers ran or were skipped and why;
   *Tools* switches seats between human and bot, rewinds, restarts with a seed and runs actions or
   conditions on the spot.
4. **When a move fails** at run time the whole action is undone and the notice names the trigger
   and action that failed (also in the log, channel `rules`).
5. **Reproduce.** Games are deterministic for a seed: restart with the same seed, or save the game
   (saves contain the content hash, the seed and every action) and reload it.
6. **Safety limits** (Settings → Advanced) stop runaway content — trigger chains, expression steps,
   collection sizes and search budgets — with a message saying which limit was hit.

## 8. Sharing packs

* **A pack file:** Content packs → ⤓ Export writes a `.mcpack` archive with the pack, the custom
  packs it depends on and their assets; *Import pack archive* installs one (validated, never runs
  code, never overwrites built-in packs; *Replace custom packs with the same id* updates). Details:
  [saves and sharing](saves-and-sharing.md#content-pack-archives).
* **Copy and change:** *Duplicate pack* makes an editable copy of any pack, built-in ones included.
* **Playing online:** the host's game content (including custom packs) is sent to every guest for
  that game, so friends do not need to install anything ([multiplayer](multiplayer.md)).
* Saved games record the content they were played with; loading one with different content warns
  and still replays the actions with checks.

## 9. The challenges pack

`content/builtin/challenges` recreates challenge-style variants with no gamemode-specific code —
each is listed under the *Challenges* category and tested by `tests/integration/challenges.test.ts`
(every gamemode is played for 80 random actions, saved, restored and continued identically, and
each mechanic is checked on its own):

| Gamemode | Mechanic | Built from |
|---|---|---|
| Sniper bishops | capture from a distance (right-click shoots) | `addMovement` ray with `relocate: false`, `interaction: secondary`, projectile visual |
| Launchable pawns | one-use special move, configurable | piece variable + `enabledWhen` + `onExecute`, distance from `$params` |
| Trojan knights | capture side effects; right-click a knight to open it | `piece.captured` trigger creating pieces; a piece ability with `interaction: self` |
| Golden pieces | status that changes looks and play | effect with a badge, sparkle `visual`, `materialValue` and `addMovementRules` modifiers, applied on `game.started` |
| Random transformations | random type changes | `move.executed` trigger + `randomBranch` + `transformPiece` |
| Multiplying pawns | duplication | `duplicatePiece` |
| Turncoats | conversion | capture `outcome: "convert"` + `dropFromReserve` |
| Evolution | custom promotion | `transformation` with a capture-count condition |
| Blinking knights | teleportation | `teleport` movement with computed `targets` |
| Portal chess | portals | board cells with `portal` + a trigger using `teleportPiece` |
| Crumbling board | disappearing cells | `setCellInaccessible` every N turns |
| Shrinking board | shrinking play area | board regions + `removeCell` |
| Expanding board | growing play area | inactive cells + `addCell` |
| Swamps | hazard cells | cell tags/terrain + effect with `preventMovement` |
| Cylinder chess | wrapped board | board `wrap` |
| Four-player chess | 4 players, orientations, elimination | 4 player definitions, cross-shaped board, turn order |
| Shifting alliances | dynamic relationships | `setRelationship` from a trigger |
| Forced captures | mandatory captures | `actionFilter` `onlyIfAny` |
| Peaceful race | no captures + other victory | `modifyMovement`, optional pawn side-steps (`addMovement` gated by a parameter), `piece.transformed` trigger |
| Dice chess | random-piece control (1–3 rolls) | `turn.started` trigger, list variable, `actionFilter` `restrictTo`, roll pop-up |
| Progressive chess | growing turns (Scottish rules) | `actionsPerTurn` expression, a check ends the series (`endTurn`) |
| Coin toss | random first player | `initialPlayer` expression, coin-flip visual |
| Fog of war | hidden information (dark chess) | `visibility` rule entry (sight by moves or distance, fog overlay), king capture; each player (and online guest) gets their own view |
| Event chess | periodic random events, announced | `turn.ended` trigger with `every` + `randomBranch`, `format` pop-ups and highlights |
| Survivors | asymmetric armies and objectives | per-player starting pieces + `endCondition` for one side |
| First to 15 | objective scoring | `awardPoints` + `scoreThreshold` |
| Horde | different royal requirement (lichess rules) | `royalPieces` for one player, an extinction `endCondition`, first-rank double steps |

The examples pack adds King Capture, Marseillais (double moves), Three-check, King of the Hill,
Crazyhouse and Loop Crazyhouse (reserves), Chess960, explosive captures, frozen pieces (an
ability), leveling and teleporting pieces and the random-order control.

## 10. Future extensions

New *kinds of behaviour* (as opposed to new combinations) are added as primitives in code —
an expression operator, condition, action, movement type, effect modifier, rule-entry type,
region, event type or engine provider — each registered in its layer's registry with a schema, so
validation, the editor's forms and the documentation pick it up with no change to existing content.
[Extending](extending.md) shows each registration with an example; [ARCHITECTURE](../ARCHITECTURE.md)
explains the layers and the decision log. Content written today keeps working: definitions carry a
`schemaVersion`, operators that are renamed keep their old name as an alias (for example `turnLike`
→ `rotateAs`), and saved games record the content hash they were played with.
