# ROADMAP.md

Implementation phases follow `PROJECT_SPEC.md` §42. Each phase lists its milestones, the spec
sections it delivers, and **exit criteria** that must be verified (tests or a real run) before the
phase is marked complete in `PROGRESS.md`. Nothing is dropped: any requirement moved between
phases is noted in the *Re-planning log* below.

Status keys: ☐ not started · ◐ in progress · ☑ done (verified)

---

## Phase 1 — Foundation ☑ (verified 2026-12-02)

Spec: §2, §3, §5, §6, §7, §8 (identity, movement primitives, piece state), §10 (player model),
§11, §12 (fixed positions), §13, §15, §37 (limits), §38 (diagnostics).

| Milestone | Contents |
|---|---|
| 1.1 Architecture | Stack, layering, state model, schema conventions, interfaces (`docs/ARCHITECTURE.md`); requirement index + progress tooling. |
| 1.2 Core | IDs, diagnostics, limits, seedable RNG, stable JSON + hashing. |
| 1.3 Content | TypeBox schemas → `schemas/*.json`; pack manifests; recursive discovery; duplicate/namespace checks; `extends`; migrations; reference + cycle validation; quarantine; safe mode; read-only built-ins; hot reload; hashed `RuleSnapshot`. |
| 1.4 Expressions & variables | Operator registry, type checker, purity contexts, evaluator with limits, random operators, `once`, reusable parameterised expressions; scoped variable stores and modify operations. |
| 1.5 Board & state | Grid topology with holes, masks, wrapping, links, regions, orientation frames; `GameState`, piece instances, journaled transactions, state factory from fixed starting boards. |
| 1.6 Movement | `leap`, `ray`, `path`, `teleport` primitives: distances, sliding, jumping pieces/holes, screens, pass-through, relative frames, conditions, threats. |
| 1.7 Events | Event catalogue, before/after timing, cancellation rules, deterministic ordering, depth/volume limits. |
| 1.8 Content | Standard pack: 6 pieces, classic board, white/black players, classic starting board. Examples pack: custom pieces and boards that exercise the primitives. |

**Exit criteria:** `npm test` green; layering test green; requirements-coverage test green;
`npm run validate-content` and `npm run demo` run; all standard pieces' geometric movement
verified on test positions; holes/wrapping/screens verified; transactions roll back state and RNG.

## Phase 2 — Rules engine ☑ (exit criteria verified 2026-12-03)

Spec: §14, §16, §17, §18, §19, §20, §21, §22, §23, §24, §25, §12 (generated positions, FEN), §40 (standard + modularity tests).

Milestones: 2.1 conditions · 2.2 actions + transactional executor · 2.3 triggers · 2.4 effects ·
2.5 abilities · 2.6 rulesets, threat maps, legal-action levels 1–5, royal-safety modes ·
2.7 control state machine · 2.8 clocks · 2.9 `GameSession` · 2.10 Standard Chess content
(en passant, castling via `coordinated` primitive, promotion choices, draws incl. claims, dead
positions) · 2.11 King Capture by overriding rulesets · 2.12 FEN, SAN · 2.13 generated starting
positions (Chess960) · 2.14 perft suite.

Missing primitives found by the challenge analysis (`docs/requirements/challenge-coverage.md`),
scheduled here: capture without moving (`relocate: false`); capture outcomes
`remove`/`reserve`/`convert`; `coordinated` multi-piece movement (castling, Chess960);
`multiStage` movement; drop generator for reserve pieces; `cellsWithin`/`neighbors` operators;
legal-action filters (`onlyIfAny`, `restrictTo`); movement modifiers for rulesets/effects;
`appliesTo` player scoping of rulesets/triggers; placement fallback policies for actions;
deduplication of equivalent candidates (e.g. both directions around a cylinder).

Performance milestone 2.15: the Phase 1 generator measures ~3,750 full standard positions/s
(`npm run bench`). Perft depth 5 with legality checks needs roughly 50–100× more: reuse
evaluators/bindings per position, precompile relative vectors per owner, attack detection by
reverse scanning from royal pieces instead of full threat maps, and make/unmake via the journal.
Features are not removed to reach this (spec §37).

**Exit criteria:** perft initial position depths 1–5 exact (20 / 400 / 8,902 / 197,281 /
4,865,609) plus Kiwipete and other reference positions; all §40 standard-chess cases; King
Capture played headlessly to every terminal condition; modularity tests of §40.

## Phase 3 — Playing interface ☐

Spec: §9, §29, §30 (menu + play setup), §39 (UI settings). Electron shell + React UI; SVG board
renderer for arbitrary square grids; click/drag moves; legal-move and capture indicators;
promotion popup; arrows and highlights; premoves; sounds; animations; move history; captured
pieces; custom variable display from gamemode definitions; dark Chess.com-inspired theme.

**Exit criteria:** Playwright e2e: play a full local game, promotion, castling, premove,
arrows; standard chess and King Capture both playable in the app.

## Phase 4 — Engines and play modes ☐

Spec: §26, §27, §28 (local, vs engine, engine vs engine, mixed). Engine-provider interface,
UCI Stockfish adapter + wasm worker, compatibility gating, generic negamax/alpha-beta engine with
configurable heuristics, bot profiles with all selection strategies, dynamic difficulty from
expressions, cancellation/timeouts/stale-result rejection.

Also from the challenge analysis: move-quality records in history, per-candidate-group engine
search, `engineValue` expression readings.

**Exit criteria:** §40 engine tests; human vs Stockfish; engine vs engine batch; second-best,
equalizer and dynamic-Elo bots.

## Phase 5 — Editor ☐

Spec: §31, §32. Content tree, file operations, Monaco raw editor, schema-driven forms with
lossless round-trip, specialised editors (piece, board, starting board, condition, trigger,
action, control, clock, bot, gamemode), Test Gamemode sandbox, inspector, event log, "why"
explanations.

**Exit criteria:** §40 editor tests; acceptance criteria 4–12, 19, 20 demonstrated.

## Phase 6 — Persistence and networking ☐

Spec: §33, §34, §36, §28 (online). Saves, autosave, replays, undo/redo, PGN, extended formats,
content packs (import/export archives, safe extraction), private rooms, authoritative server,
reconnection, spectators, content sync, player views for hidden information.

**Exit criteria:** §40 persistence & multiplayer tests; acceptance criteria 22, 25, 26, 27.

## Phase 7 — Modularity verification and polish ☐

Spec: §35, §37, §39, §41. Challenge-inspired example packs, complex variant tests (four-player,
fog of war, reserves, Chess960, …), performance profiling, accessibility, error recovery, full
documentation set, UI polish.

**Exit criteria:** all 30 acceptance criteria of §43 verified and recorded in `PROGRESS.md`.

---

## Re-planning log

| Date | Change | Reason |
|---|---|---|
| 2026-12-02 | `src/board`, `src/state`, `src/variables`, `src/session`, `src/effects`, `src/abilities`, `src/platform`, `src/cli`, `tools/` added to the §3 folder layout. | Clear ownership of subsystems the spec names but does not give a folder. |
| 2026-12-02 | Castling, en passant and promotion definitions move to Phase 2. | They need the action/choice system; Phase 1 content only covers geometric movement. |
| 2026-12-03 | PGN import/export implemented in Phase 2 (was listed under Phase 6 persistence). | Required by Standard Chess (§24) and its notation tests (§40). |
| 2026-12-03 | `appliesTo` player scoping is realised by selectors (`pieces.players`) and trigger `players` (ARCHITECTURE D9). | Same capability without a second, overlapping field (§44 "do not add a property per challenge"). |
| 2026-12-03 | Added action `setPlayerOrientation`, effect modifier option `movementRange.max`, condition shorthands for cell/player ids, own-turn counter `turnsTaken`. | Gaps found while testing §17–§19 examples (orientation change, freezing ranges of unlimited sliders). |
| 2026-12-03 | Role coverage is validated per starting board (pieces' region/role names vs. player mappings). | Phase 1 open item. |
