# Challenge coverage (spec §35)

Every challenge mechanic is mapped to the generic primitives that will express it. **No challenge
gets its own engine or bespoke JSON property.** "Have" = exists and tested now; otherwise the
phase that delivers it. The last section lists the *missing primitives* this analysis found; they
are scheduled in `ROADMAP.md`.

Legend: **V** variables · **X** expressions (incl. random) · **E** events · **T** triggers ·
**A** actions · **C** conditions · **F** effects · **Ab** abilities · **RS** rulesets ·
**Ctl** control · **BP** bot profiles · **EP** engine providers · **M** movement primitives ·
**B** board topology/regions.

| # | Challenge | Expressed as | Have now | Missing / phase |
|---|---|---|---|---|
| 1 | Weakening Stockfish (−50 Elo per move) | engine-scope V `targetElo`; T on `turn.ended` → A modify V; BP `targetElo` = X of V | V, X | T/A (2), BP/EP (4) |
| 2 | Check-sensitive Stockfish | T on `player.checked` (acting player = human) → A −300 | V, E catalogue | T/A (2), BP (4) |
| 3 | Strengthening Stockfish | T on `piece.captured` / `turn.ended` → +N | V | T/A (2), BP (4) |
| 4 | Alternating difficulty | BP settings = X `if mod(ply,2)=0 …` | X | BP (4) |
| 5 | 5 % deliberate mistake | BP selection strategy chosen by X `chance(0.05)` → worst-N | X random | BP strategies (4) |
| 6 | Second-best move | BP strategy `nthBest n=2` with deterministic fallback | — | 4 |
| 7 | Equalizer | BP strategy `closestToEvaluation target=0`, all legal moves evaluated | — | 4 (needs "evaluate every legal move") |
| 8 | Probabilistic rank | BP strategy `weightedByRank` weight = X `2^-rank`, normalised over legal moves | X | 4 |
| 9 | Move-quality imitation | history stores engine eval before/after each human move → `moveQuality`; BP strategy `matchQuality` | X history access | **move-quality record** (4) |
| 10 | Capture objective | BP preference filter C "captures non-royal", fallback to best | C via X | 4 |
| 11 | Alternating square colours | BP filter C on `$destination.color` vs V last colour, explicit fallback | X `cell.color` | 4 |
| 12 | Evaluation-based difficulty | BP settings = X of `$engine.lastEval` | engine V scope | `engineValue` host reading (4) |
| 13 | Time-dependent difficulty | BP settings = X of clock elapsed | — | clocks (2), BP (4) |
| 14 | Piece-specific difficulty | BP rule: per moving-piece-type search settings; Stockfish `searchmoves` per group | — | **per-candidate-group search** (4) |
| 15 | Sniper bishops | M ray with capture that does **not** move the piece | M ray, capture modes | **`relocate: false`** (2) |
| 16 | Launchable pawns | Ab with target selection that generates M candidates (ray) for the chosen pawn | M | Ab using M (2) |
| 17 | Trojan knights | T on capture by knight → A create piece / to reserve / transform | — | 2 |
| 18 | Golden pieces | F `golden`: appearance override + rule modifiers + V | — | F modifiers (2), appearance (3) |
| 19 | Frozen pieces | F `frozen` duration 3 owner-turns: modifier "prevent movement" | — | F (2) |
| 20 | Leveling pieces | piece V `xp`/`level`; T on capture → A add; M range = X of level | **V + variable-driven M (tested)** | T/A (2) |
| 21 | Exploding pieces | T on `piece.captured` → A iterate cells within radius → remove | X collections | **`cellsWithin` operator** (2), T/A (2) |
| 22 | Random transformations | T on `piece.moved` → A transform to X `choice(...)` | X random | A transform (2) |
| 23 | Piece duplication | T → A create piece with placement policy (adjacent empty / random / fail) | state `createPiece` | **placement fallback policy** (2) |
| 24 | Piece conversion | capture outcome "convert" (owner change instead of removal) | capture modes | **capture outcome `convert`** (2) |
| 25 | Custom promotions | generic transformation rules (region / variable / capture conditions) | — | 2 |
| 26 | Teleporting pieces | M `teleport` (region or X targets) or Ab | **M teleport (tested)** | Ab (2) |
| 27 | Portal chess | B links (geometry) and/or cell portal + T on `piece.moved` → A teleport | **B links (tested)** | portal T/A (2) |
| 28 | Disappearing board | A set cell existence / inaccessibleUntil; T every N moves | **state ops (tested)** | T/A (2) |
| 29 | Shrinking board | T every N turns → A remove ring of cells (X region minus …) | state ops, regions | T/A (2) |
| 30 | Expanding board | `maxBounds` potential cells + A add cell | **maxBounds + setCellExists (tested)** | T/A (2) |
| 31 | Hazard cells | cell terrain/tags; T on `piece.moved` with C destination terrain → A apply F | cell props | T/A/F (2) |
| 32 | Four-player chess | cross board mask, 4 players with orientations, Ctl turn order skipping eliminated, RS royal per player | **board + orientations (tested)** | Ctl/RS (2) |
| 33 | Wrapped board | B `wrap` | **tested** | — |
| 34 | King Capture | RS overrides: royal safety ignored; T on royal captured → A declare winner | royal flag | 2 (required gamemode) |
| 35 | Double-move chess | Ctl `actionsPerTurn: 2` | — | 2 |
| 36 | Random first player | Ctl `initialPlayer` = X `weightedChoice` (effectful init context) | **X random at init (tested)** | Ctl (2) |
| 37 | Three-check | player V `checksGiven`; T on `player.checked` → add; C ≥ 3 → win | V | T/A/C (2) |
| 38 | King of the Hill | C royal piece in region `center` → A declare winner | **regions (tested)** | C/A (2) |
| 39 | Mandatory captures | RS legal-action filter: if any candidate with tag `capture`, keep only those | rule tags | **RS action filters** (2) |
| 40 | No-capture chess | RS movement modifier: set `destination.enemy=false` on all rules; alternative win C | — | **RS movement modifiers** (2) |
| 41 | Random-piece control | Ctl turn-entry A chooses X `choice(pieces with legal moves)` → V; RS filter piece = V | X random | RS filters (2) |
| 42 | Progressive chess | Ctl `actionsPerTurn` = X of turn number; check rules per action | X | Ctl (2) |
| 43 | Chess with reserves | capture outcome `reserve`; **drop** action generator (reserve piece → empty cell, C) | state reserve location | **drop generator** (2) |
| 44 | Dynamic alliances | A change relationship; relationships drive movement relations | **relationship overrides (tested)** | A (2) |
| 45 | Fog of War | visibility rules → PlayerView projection; bots declare info level | — | 6 (view projection), 4 |
| 46 | Event-driven chess | T every N moves → A random branch (weightedChoice of action lists) | X random | T/A (2) |
| 47 | Asymmetric chess | per-player starting pieces (have), RS/Ctl scoped to players, objectives per player | per-player pieces/orientation | **RS `appliesTo` players** (2) |
| 48 | Objective-based chess | player V score; T award points; C threshold → win | V | T/A/C (2) |
| 49 | Horde | per-player royal requirement (none for horde) + loss C "no pieces" | royal flag | RS per player (2) |
| 50 | Chess960 | starting-board generator with placement constraints (bishops opposite colours, king between rooks) + castling via `coordinated` M with absolute destinations | X random/shuffle | generator (2), **`coordinated` M** (2) |

## Missing primitives identified (added to ROADMAP)

| Primitive | Category | Needed by | Phase |
|---|---|---|---|
| `relocate: false` (capture without moving) | movement rule option | 15 | 2 |
| capture outcomes `remove` / `reserve` / `convert` | movement capture | 24, 43 | 2 |
| `coordinated` (multi-piece move, e.g. castling incl. Chess960) | movement primitive | 50, standard chess | 2 |
| `multiStage` movement with intermediate choices | movement primitive | spec §8 | 2 |
| drop generator (reserve → board) | legal-action generator | 43 | 2 |
| `cellsWithin` / `neighbors` | expression operator | 21, 31 | 2 |
| legal-action filters (`onlyIfAny`, `restrictTo`) | ruleset primitive | 39, 41 | 2 |
| movement modifiers (patch rules by tag/rule id) | ruleset / effect primitive | 18, 19, 40 | 2 |
| `appliesTo` players on rulesets/triggers | ruleset/trigger field | 47, 49 | 2 |
| placement fallback policy (fail / replace / nearest empty / random empty) | action option | 23, spec §17 | 2 |
| move-quality record in history (eval before/after) | engine/history | 9 | 4 |
| per-candidate-group engine search | engine provider | 14 | 4 |
| `engineValue` host readings (`$engine.lastEval`) | expression host | 12 | 4 |
| player-view projection | persistence/networking | 45 | 6 |

## Phase 7A: the challenges are built

Every mechanic of §35 now has a working, tested definition — the built-in **challenges** pack
(`content/builtin/challenges`, 27 gamemodes) plus the examples pack (King Capture, Marseillais,
Three-check, King of the Hill, Crazyhouse/Loop Crazyhouse, Chess960, explosive captures, freeze
ability, leveling and teleporting pieces). The table in `docs/guides/tutorials.md` §9 maps each
gamemode to the primitives it uses; `tests/integration/challenges.test.ts` plays and checks them.
Building them found four gaps, closed generically: the reserve type of captured pieces
(`capture.reserveAs`), object merging in `modifyMovement`, effects in the repetition key, and
effect visibility in per-player views.

