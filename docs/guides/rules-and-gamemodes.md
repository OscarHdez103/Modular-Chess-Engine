# Rules, gamemodes and game flow (Phase 2)

Everything below is content: JSON files in a pack, validated on load (`npm run validate-content`)
and interpreted by generic engine systems. Full schemas are in `schemas/`.

## 1. Gamemodes

A gamemode combines players, starting boards, rulesets, a control definition, clocks, triggers,
effects, abilities, notation and parameters:

```json
{
  "schemaVersion": 1, "id": "mypack:gamemode/hill", "name": "King of the Hill",
  "players": ["standard:player/white", "standard:player/black"],
  "startingBoards": ["standard:starting_board/classic"],
  "rulesets": ["standard:ruleset/core", "standard:ruleset/special_moves", "standard:ruleset/royal_safety",
               "standard:ruleset/victory", "standard:ruleset/draws", "mypack:ruleset/hill"],
  "control": "standard:control/alternating_turns",
  "clocks": ["standard:clock/blitz_3_2"], "defaultClock": "standard:clock/blitz_3_2",
  "notation": "standard:notation/san",
  "parameters": [{ "key": "autoClaimDraws", "label": "Claim draws automatically", "type": "boolean", "default": false }]
}
```

Parameters are read anywhere as `$params.<key>`.

## 2. Rulesets

A ruleset is a list of keyed entries. Rulesets are merged in order; an entry with the same `key`
replaces the earlier one and `{ "key": "x", "type": "disable" }` removes it. Entry types:

| Type | Purpose |
|---|---|
| `addMovement`, `modifyMovement` | add rules to / patch rules of selected pieces (`set`, `unset`) |
| `transformation` | promotion-style changes after a move (`when`, `options`, `mode`) |
| `royalPieces` | which pieces are royal (default: piece types with `royal: true`) |
| `royalSafety` | `all`, `one` (primary royal), `atLeastOne`, `ignore`, `custom` (+ `condition`) |
| `actionFilter` | `onlyIfAny` (e.g. mandatory capture), `restrictTo`, `forbid` |
| `endCondition` | `condition` + `outcome` (`win`/`loss`/`draw`/`eliminate`) + `reason`, ordered by `priority` |
| `drawClaim` | claimable draws (threefold, 50-move) |
| `drop`, `pass` | reserve drops into a region; passing |
| `triggers`, `variables` | activate triggers / declare variables as part of the ruleset |
| `positionKey` | what makes two positions equal for repetition |

Selectors (`pieces`) match `types`, `tags` and `players` — this is how rules are scoped to players.

## 3. Conditions

Conditions return booleans and are written as `{ "type": … }` nodes (58 primitives: piece, cell,
path, board, turn/phase, history, check/mate/stalemate, repetition, move counters, clocks, scores,
plus `all`/`any`/`none`/`not`/`exactly`/`compare`/`expression`/`ref`). A list means "all".
Cell and player parameters accept ids directly: `{ "type": "cellContains", "cell": "e4", … }`,
`{ "type": "check", "player": "white" }`. Reusable parameterised conditions are `condition`
definitions referenced with `{ "type": "ref", "condition": "…", "args": { … } }`.

## 4. Triggers and actions

```json
{ "id": "mypack:trigger/freeze", "event": "piece.captured", "priority": 0,
  "conditions": { "type": "pieceHasTag", "piece": "$capturingPiece", "tags": ["minor_piece"] },
  "actions": [{ "type": "applyEffect", "effect": "mypack:effect/frozen", "target": "$capturingPiece" }],
  "activationLimit": 3, "cooldownPlies": 2, "every": 1, "once": false, "players": ["white"] }
```

Triggers listen to an `event` (see the event catalogue, or a gamemode's `customEvents`) or a
`checkpoint` (`gameStart`, `turnStart`, `turnEnd`, `roundEnd`, `afterAction`, …). Order: higher
`priority` first, then registration order. Event payload fields are bindings (`$capturedPiece`,
`$actingPlayer`, `$oldValue`, …). Triggers ignore legality simulations unless `includeSimulated`.

Actions (72 primitives) run inside the move's transaction: if one fails, the whole move is
rolled back with its message. Categories: pieces, variables, effects, cells/links/regions,
players/relationships, turn flow, results, clocks, engine requests, presentation, choices,
custom events and control flow (`sequence`, `if`, `forEach`, `repeat`, `randomBranch`, `let`,
`call`, `fail`). Placement accepts `ifOccupied`: `fail`, `replace`, `skip`, `nearestEmpty`,
`randomEmpty`; any action accepts `onFailure: "skip"`.

## 5. Effects

`target` (piece/cell/player/team/game/any), `duration` (`permanent`, `turns`, `ownerTurns`,
`rounds`, `plies`, `activations`, `ms`, `counter` with `amount`), `stacking` (`refresh`, `stack`
+ `maxStacks`, `ignore`, `replace`), `conditions`, `removeWhen`, `expireOn` (events), `onApply`,
`onExpire`, `priority`, `icon`, `visibility` and `modifiers`:
`preventMovement`, `preventCapture`, `immuneToCapture`, `movementRange` (`delta`, `max`),
`addMovementRules`, `removeMovementRules`, `materialValue`, `appearance`, `visibility`,
`grantAbility`, `extraActions`, `preventAbilities`, `ownership`, `blockCell`.

Turn-based durations count whole turns *after* the turn of application.

## 6. Abilities

`targets` (each with `kind`, a candidate list `from` and an optional `filter` that sees earlier
targets and `$candidate`), `cost` (player/piece variables), `cooldownTurns` (owner's own turns),
`maxUses`, `phases`, `consumesTurn` and `actions`. Grant them with the gamemode's `abilityGrants`,
an effect or `grantAbility`. Abilities appear as legal actions (`kind: "ability"`), so bots and
the UI treat them like moves. A control phase must permit `ability`.

## 7. Control and clocks

Control: `initialPlayer` (may be random from the seed), `turnOrder`, `orderMode`
(`fixed`/`reverse`/`randomEachRound`), `actionsPerTurn`, `skipEliminated`, `sharedTeamTurns` and
`phases` (`permits`, `simultaneous` + `conflict`, `automatic`, `entryActions`/`exitActions`,
`transitions` with `when` and `at`). The turn never advances while a choice is pending.

Clocks: `type` (`none`, `countdown`, `fischer`, `delay`, `bronstein`, `hourglass`),
`initialSeconds`, `initialSecondsByPlayer`, `incrementSeconds`, `delaySeconds`,
`moveLimitSeconds`, `stages`, `shared: "team"`, `pauseDuring`, `displayPrecision`. What happens on
flag fall is content: a trigger on `clock.expired`.

## 8. How King Capture overrides standard chess

`examples:gamemode/king_capture` uses the standard pieces, board, starting position, control,
clocks, notation and the rulesets `core`, `special_moves` and `draws`, then adds one ruleset,
`examples:ruleset/king_capture`, that changes only what differs:

| Entry | Overrides | Why |
|---|---|---|
| `royal_safety` → `mode: "ignore"` | the standard royal-safety rule | check no longer restricts moves; kings may enter attacked squares, pinned pieces may move |
| `castling_without_attack_checks` (`modifyMovement`) | the castling rules' `requireUnthreatened` | castling keeps its history/occupancy/rook requirements but not the attack checks |
| `no_legal_action` (`endCondition`) | — (new) | a player without legal actions gets a draw |
| `dead_position` → `disable` | standard insufficient-material draw | mating material is irrelevant when kings are captured |
| `standard_timeout` → `examples:trigger/king_capture_timeout` | the standard time-out trigger | the opponent wins on time even with a lone king |
| `king_captured` (`triggers`) | — (new) | capturing a royal piece declares the capturer the winner |

The standard `victory` ruleset (checkmate, stalemate) is simply not included. Repetition and
move-count draws, promotion, en passant, resignation and draw offers are reused unchanged.
There is no King Capture code in the engine.
