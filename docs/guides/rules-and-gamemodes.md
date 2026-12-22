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

**Piece values (`pieceValues`).** A gamemode can change what pieces are worth for every AI and
analysis: entries `{ "pieces": { "types"|"tags"|"players": … }, "value": n, "multiplier": m }` apply in
order to each piece's `materialValue` (`value` replaces it — `0` makes a piece worth nothing, so no
bot gains anything by taking it; `multiplier` scales it). They are used by `rules.materialValue`, i.e.
the built-in engine and every bot built on it, move explanations and review classification, the
material counts in player bars and the `materialValue` field in expressions. Effects can adjust a
single piece on top (`materialValue` modifier: `set`, `multiplier`, `delta`). Engines with their own
fixed values (Stockfish, Fairy-Stockfish) cannot follow them, so they are not offered for such a
gamemode (the built-in engine is used instead).

**Royal pieces and engines.** The built-in engine values a royal piece by its material value
(standard kings: 0) and treats its capture as decisive only when the gamemode's rules end the
game. Triggers that end the game (e.g. King Capture's `king_captured`) need
`"includeSimulated": true` so searches see them.

**Inheriting (`extends`).** A definition that extends another inherits every field it does not set;
objects merge, lists and values replace. To drop an inherited field write `{ "$delete": true }`
(e.g. `"tags": { "$delete": true }`, `"category": { "$delete": true }`), or set an empty list. The
editor's **Inherited from …** card lists each inherited field with Override / Remove / Restore, and
*New* can create a definition that inherits instead of copying.

**Finding gamemodes.** The new-game screen has a search box (name, description, tags, category,
pack), category tabs and tag chips. A gamemode's `category` (e.g. `"Classic variants"`,
`"Fairy pieces"`) groups it; without one, the pack manifest's `gamemodeCategory` applies, else the
pack's name. `Standard` comes first; categories and tags are plain content, so packs add their own.
Starting positions are chosen on board cards (preview, name, description, board and size, player
colours) listing every starting board the gamemode allows; *Advanced* only holds a custom FEN
position and the seed.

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
| `amend` | changes other entries without replacing them (see below) |

**Amending rules.** An `amend` entry targets other entries by key (`rules`), every entry of whole
ruleset files (`rulesets`) and/or triggers (`triggers`). `when` is an extra condition the targets
need to apply (`$player` = the player to act); several amendments on one entry must all hold.
`set` merges properties into the targets (their key and type stay). The originals keep working
unchanged elsewhere, and amendments are applied after all rulesets are merged:

```json
{ "key": "after_opening", "type": "amend", "rulesets": ["my:ruleset/house_rules"], "rules": ["no_knights"],
  "when": { "type": "compare", "left": "$state.ply", "operator": "greaterOrEqual", "right": 10 } }
```

Fairy-Stockfish cannot express conditional rules: it applies amended rules always and reports it.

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
`priority` first, then registration order. Triggers ignore legality simulations unless
`includeSimulated`.

**Bindings inside a trigger** (validated: using a name that is not bound is an error):

| Binding | Meaning |
|---|---|
| `$state`, `$params` | The game; the gamemode's setup parameters |
| `$player` | The event's `player`, else its `actingPlayer`, else the player to move |
| `$event` | The event: `$event.type`, `$event.timing` and every payload field |
| payload fields | Bound by name, e.g. `piece.captured` → `$capturedPiece`, `$capturingPiece`, `$cell`, `$affectedPlayer`; every event has `$actingPlayer`, `$turnNumber`, `$ply` |
| loop / `let` names | Inside `forEach`, `map`, `filter`, … (`$item`/the `as` name and `$index`) |

Termination and elimination events:

| Event | Payload |
|---|---|
| `player.checked` | after a move: `$affectedPlayer` (in check), `$checkers`, `$actingPlayer` (gave check) |
| `player.eliminated` | `$affectedPlayer` (out), `$reason` (e.g. checkmate), `$lastPlayer` (made the last move), `$remainingPlayers` |
| `game.ended` | `$winners`, `$losers`, `$reason` (checkmate, stalemate, timeout, resignation…), `$status` (won/drawn/aborted), `$result` |

`move.executed` (after) runs once the whole move is complete — use it for consequences of a move
(e.g. an explosion around `$to`). `piece.captured` runs *during* the move, before the capturing
piece arrives; if a reaction removes the moving piece, the move simply ends there.

Actions (72 primitives) run inside the move's transaction: if one fails, the whole move is
rolled back with its message. Categories: pieces, variables, effects, cells/links/regions,
players/relationships, turn flow, results, clocks, engine requests, presentation, choices,
custom events and control flow (`sequence`, `if`, `forEach`, `repeat`, `randomBranch`, `let`,
`call`, `fail`). Placement accepts `ifOccupied`: `fail`, `replace`, `skip`, `nearestEmpty`,
`randomEmpty`; any action accepts `onFailure: "skip"`.

### End conditions

Rule-set `endCondition` entries are checked after every action (highest `priority` first). Their
`condition` and `outcome.players` see only: `$player` — the player to act (the one who is
checkmated or stalemated), `$lastPlayer` — who made the last move, `$opponents` — the other
active players, plus `$state` and `$params`. `outcome.result`: `win` (players default to the
others), `loss`, `draw` or `eliminate` (players default to `$player`); `players` must be a player
or a list of players. In games of more than two players an eliminated player is skipped from then
on (unless the control sets `skipEliminated: false`); if it was their turn, the turn passes to the
next player at once, whose position is then checked too.

## 5. Effects

`target` (piece/cell/player/team/game/any), `duration` (`permanent`, `turns`, `ownerTurns`,
`rounds`, `plies`, `activations`, `ms`, `counter` with `amount`), `stacking` (`refresh`, `stack`
+ `maxStacks`, `ignore`, `replace`), `conditions`, `removeWhen`, `expireOn` (events), `onApply`,
`onExpire`, `priority`, `icon`, `visibility` and `modifiers` — each a typed primitive with its own
options (the editor offers them like any other type; every modifier also takes `pieces`, a piece
filter for effects on players, teams or the game):
`preventMovement`, `preventCapture`, `immuneToCapture`, `movementRange` (`delta`, `max`),
`addMovementRules` (`movementRules`), `removeMovementRules` (`ids`, `tags`), `materialValue`
(`set`, `multiplier`, `delta`), `appearance` (`tint`, `opacity`, `overlay`, `badge`), `visibility`
(`hiddenFrom`), `grantAbility` (`ability`), `extraActions` (`delta`), `preventAbilities`,
`ownership` (`player`), `blockCell`.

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

When a turn has several actions, the game shows how many are allocated for the turn and how many
are left, updated after every action (`$state.actionsAllowed`, `$state.actionsLeft` in
expressions). A gamemode's `display.turnActions` sets `show` (`auto` — only when a turn has more
than one action —, `always`, `never`) and the `label` (default "Moves this turn"); Progressive
Chess shows it always.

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

## 9. Extending existing gamemodes from another pack

A pack can extend gamemodes of other packs — e.g. add a time control to Standard Chess — without
changing them, with a `gamemode_extension` definition (folder `gamemode_extensions/`). There are
three kinds (`mode`):

| Mode | What it does | When it applies |
|---|---|---|
| `addition` | adds compatible options: `clocks`, `startingBoards`, `botProfiles`, `openingBooks`, `reviewConcepts`, `cellAppearances` | always, while the pack is enabled; the rules change only if the player picks the new option |
| `option` | an optional extension: also `rulesets`, `triggers`, `effects`, `abilities`, `parameters` appended to the gamemode's own | when the player switches it on under **Extensions** in the game setup (or the analysis board); `enabledByDefault` pre-selects it |
| `override` | like `option`, but meant to replace behaviour: its rule entries come after the gamemode's, so entries with the same `key` win | switched on at setup, marked "rule change" |

Other fields: `extends` (gamemode ids, at least one), `adds`, `defaultClock` (becomes the
default time control while the extension applies), `requires` (other extensions switched on
with it) and `conflicts` (extensions it cannot be combined with; the setup reports it).

The extension pack must declare a **dependency** on the packs it extends (references into other
packs require one); an extension of a disabled, deleted or invalid pack is simply not offered, and
a game that asked for a missing extension cannot start (a clear message says which). The extended
gamemode is merged into the game's **rule snapshot**, so saved games, replays, reviews and
network peers keep exactly the rules they started with, even after the extension pack changes
or is removed. Online lobbies apply additions (e.g. extra clocks); options are local for now.

### Tutorial: a custom clock for Standard Chess

Locked, working examples are built in (Examples pack): `content/builtin/examples/clocks/`
(`blitz_4_2.json`, `classical_120_30.json`), `gamemode_extensions/standard_clocks.json` (adds
them to Standard Chess), `gamemode_extensions/standard_hill.json` (an optional King of the Hill
rule) and `review_concepts/` (`hill_king.json`, `freeze.json`). To make your own, create a custom
pack (e.g. `clock_extras`) and copy those files into the same folders, giving every `id` your
pack's prefix:

```
clock_extras/
  manifest.json                          id "clock_extras", dependencies: { "standard": "^1.0.0" }
  clocks/blitz_4_2.json                  { "id": "clock_extras:clock/blitz_4_2", "type": "fischer", "initialSeconds": 240, "incrementSeconds": 2, … }
  gamemode_extensions/standard_clocks.json
```

`gamemode_extensions/standard_clocks.json`:

```json
{
  "schemaVersion": 1,
  "id": "clock_extras:gamemode_extension/standard_clocks",
  "name": "More time controls for Standard Chess",
  "extends": ["standard:gamemode/classic"],
  "mode": "addition",
  "adds": { "clocks": ["clock_extras:clock/blitz_4_2"] }
}
```

* `id` — `<pack>:gamemode_extension/<name>`; `name` shows in the setup's **Extensions** panel.
* `extends` — the gamemodes to extend (here Standard Chess, from the `standard` pack — hence the
  dependency in the manifest).
* `mode: "addition"` — nothing changes until a player chooses the added clock.
* `adds.clocks` — clock definitions (from this pack or any pack it depends on).

With the pack enabled, **Play → Standard Chess → Time control** lists the new clock next to the
built-in ones; the Standard pack's files are untouched.

**In the visual editor:** *New → Clock* (type Fischer, 240 s, increment 2 s), then *New →
Gamemode extension*: pick *Extends* → Standard Chess, *Mode* → Adds options, and under *Adds →
Clocks* pick the new clock. The editor validates references and dependencies as you go.

**An optional rule** (`standard_hill.json`): `"mode": "option"` with `"adds": { "rulesets":
["examples:ruleset/king_of_the_hill"], "reviewConcepts": [...] }` — offered as a switch under
**Extensions**; when on, a king reaching the centre wins.
