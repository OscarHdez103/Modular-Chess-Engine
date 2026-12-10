# Settings and editor audit (2026-12-10)

`npm run audit:settings` regenerates `docs/audit/settings.md`: every field content can set (each
definition kind and every movement/action/condition/trigger primitive, 1,371 fields), whether the
runtime reads it and whether the editor has a dedicated control for it (fields without one are
edited through the generic form, which shows every schema field). The runtime check is a name
match, so it can miss a field whose name is used for something else; the findings below were
checked by hand.

## How the editor shows settings

* Every definition kind is edited with the generic schema form (**all** fields), plus dedicated
  editors for: piece movement rules, trigger event/conditions/actions/timing, control phases and
  turn order, starting-board pieces, player regions, board cells, variable declarations.
* Rule for dedicated editors: a dedicated control may only take over a field when it can show the
  value exactly; otherwise the field stays in the generic form ("All settings").

## Fixed in this audit

| Problem | Cause | Fix |
|---|---|---|
| A movement rule's computed distance (`maxSteps`/`minSteps` expression, e.g. the Leveling Knight's `range_with_level` call) was invisible; editing the distance replaced it with 1 | The movement card's distance box only knew numbers and "unlimited", and the field was hidden from "All settings" | Distance has *fixed / unlimited / computed*; *computed* opens the expression editor. Values the simple controls cannot show (unusual capture/destination combinations, extra path options) stay in "All settings" (`simpleFields`) |
| A movement rule's `frame` (absolute/relative vectors) could not be edited | Hidden by the movement card, which has no control for it | Shown under "All settings" |
| Effects written on a board cell (`board.cells[].effects`) or on a placed piece (`starting_board.pieces[].effects`) did nothing | Marked "interpreted from phase 2" and never implemented | Applied when the game starts (`tests/integration/start-effects.test.ts`) |
| Bot strength had two scales (levels and Elo); low Elo did not play badly | Levels were the built-in engine's real control and the lowest one still saw every capture | Elo only (see the engines guide) |
| `uci.skillOption` / `skillRange` in the Stockfish definition | Only used with levels | Removed |

## Duplicates and unused settings — decisions (2026-12-10)

| Setting | Decision | Done |
|---|---|---|
| `piece.appearance.colorSource` / `fixedColor` | Removed (use `colors` / `tint`) | Old files load; the fields are dropped on load (info message) |
| `piece.abbreviation` | Removed (use `symbol`) | Same |
| Variable `persistence` | Removed | Same |
| `piece.appearance.badges` | Merged into `indicators` | Old files load with badges converted to image indicators |
| `starting_board.fen` | Made to work | Used when there is no piece list; the position editor keeps it in sync and warns on a mismatch |
| Movement rule `choices` | Implemented | One legal move per answer, asked when needed, `$choice.<key>` in `onExecute` (`examples:piece/sower`) |
| `piece.appearance.animations` | Implemented | `move` (slide/jump/fade/none, duration, speed, easing), `appear`, `disappear` |
| `gamemode.minPlayers` / `maxPlayers` / `engineRequirements` / `recommended`, `engine.uci.chess960Option` / `chess960Gamemodes`, `engine.capabilities.nonMovementActions` | Kept (not chosen for removal) | Still unused by the runtime — they are descriptive only |
| `starting_board.initialEffects` vs per-piece/per-cell `effects` | Both work | `initialEffects` also covers game and player effects |
| `bot_profile.information`, cell/player `visibility` | Kept for Phase 6B | — |

## Custom packs checked

All custom packs validate and their gamemodes start and play. `behind_the_mirror`: the
`level_knight` trigger works (levels go up after captures); its `"target": "piece"` is not a
trigger setting (ignored, reported as a warning), and it names `examples:piece/leveling_knight`,
not the copy in your pack (the starting board also uses the examples one, so it is consistent).
