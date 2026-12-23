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

## Phase 3A — Application foundation and basic playing interface ☑ (verified 2026-12-04)

Spec: §9 (asset/theme foundation), §29 (board, indicators, player info, clocks, history,
captured pieces, results), §30 (main menu, local setup), §39 (settings). Electron + React/Vite,
reusable SVG board (any grid, holes, custom pieces, player colours), original vector piece set,
themes, GameSession integration, click-to-move, legal/check indicators, promotion selection.

**Exit criteria:** Standard Chess, King Capture and Chess960 playable locally through the GUI
(Playwright e2e `e2e/play.spec.ts`, Electron smoke `e2e/electron.spec.ts`).

## Phase 3B — Advanced gameplay interactions ☑ (verified 2026-12-04)

Drag and drop, smooth animations, selection/capture/drop-target indicators, animated board
orientation (flip/rotate the whole board, pieces turn with it), mouse/keyboard/touch input,
sounds, resignation/draw UI, non-mutating history navigation, premove chains with a preview of
future piece positions, click-to-inspect pieces, viewport-fitting layout, redesigned menu and
setup screens. Visual polish remains for Phase 3C.

**Exit criteria:** Playwright e2e `e2e/play.spec.ts` (18 tests incl. premove chains, inspection,
no-scroll layout at 1024×768/1280×720/1920×1080) and `e2e/electron.spec.ts`.

## Phase 3C — Customization, polish and final Phase 3 verification ☑ (verified 2026-12-04)

Premoves disabled in local pass-and-play (kept for engine/online modes); clocks configurable to
start after the first action with a first-move charge (`startOn`, `firstActionChargeSeconds`);
separate time-control card, compact auto-following move list, tabbed in-game settings; asset
support for textures, backgrounds, terrain, avatars, fonts, theme sounds/music, ability/effect
icons; ability cooldown display; data-driven content verified end to end with a user pack.

**Exit criteria:** `npm run check` and Playwright `e2e/` (20 tests) green.

## Phase 4 — Engines and play modes ☑ (2026-12-05)

Spec: §26, §27, §28 (local, vs engine, engine vs engine, mixed). Engine-provider interface,
UCI Stockfish adapter + wasm worker, compatibility gating, generic negamax/alpha-beta engine with
configurable heuristics, bot profiles with all selection strategies, dynamic difficulty from
expressions, cancellation/timeouts/stale-result rejection.

Also from the challenge analysis: move-quality records in history, per-candidate-group engine
search, `engineValue` expression readings.

**Exit criteria:** §40 engine tests; human vs Stockfish; engine vs engine batch; second-best,
equalizer and dynamic-Elo bots.

### Phase 4A — Engine integration and basic engine gameplay ☑ (2026-12-04)

Provider interface, compatibility gating, generic engine, Stockfish (WASM, UCI) via Worker/Node
transports, data-driven engine definitions and bot profiles (best/random/top-N/weighted,
difficulty curves, limits), async BotRunner (cancel/timeout/stale rejection/fallback), setup
controller selection (human/bot per player, difficulty, swap/random sides), engine vs engine with
pause/resume, multi-premoves against engines; reserve drag-and-drop and selection fixes.
Verified: `tests/integration/engines.test.ts` (13), `e2e/engines.spec.ts` (6), Electron+Stockfish.

### Phase 4B — Completion ☑ (2026-12-05)

Engine fixes: bots stop on any result; positions without legal actions are resolved by the
gamemode (`noLegalActions`: draw/loss/pass/none) and never searched; rule services registered
per game state (a search on a fork could previously change the live game's check/legality
evaluation). Built-in engine improved (quiescence, MVV-LVA, killers, position table, cheap
centrality term, MCTS mode with stochastic sampling) and moved into a Web Worker. Fairy-Stockfish
(WebAssembly) with JSON → variants.ini translation. Target-Elo / max-strength UI with documented
approximation; profiles renamed and consolidated (casual Stockfish removed: strength is a
setting); generated names follow controllers; autoClaimDraws on by default.
All selection strategies, dynamic difficulty (profile expressions + engine variables changed by
rules), candidate groups, move-quality tracking, evaluation bar, game analysis, rule engine
requests, engine-match screen and `npm run match`, playback speed/step.
Content: generated identifiers, tag matches (all/any/none, namespaces, wildcards), tag groups,
tag-based castling/promotion/insufficient material/ability grants/engine weights, gamemode icons
and recolourable piece art examples, protected built-in content with automatic restoration.

### Phase 4C — Patches ☑ (2026-12-06)

Elo accuracy (bots play the engine's own `bestmove`; below-native mistakes strictly worse than the
engine's choice; built-in target Elo via measured level table; native/calibrated/estimated labels;
benchmark tool `tools/elo-bench.ts` with measured results in the engines guide). Opening books
(weighted, seeded; equivalent gamemodes), opening variety, best-move arrows, recalibrated move
quality (winning chances; Brilliant/Great/Forced). Explicit piece glyphs and fill/outline/detail
colours. Example pack additions and an examples index (content basics §11).

**Final fixes (2026-12-05):** assistance rules (gamemode `assistance`, analysis mode, settings),
vertical evaluation bar for the displayed position, move-quality icons on pieces, analysis with
the strongest compatible engine, Elo 0–3600 (native/estimated/maximum), asset files and a
consistent `icon` property, Fairy-Stockfish partial compatibility with validation and fallback.

- **Fixes after completion (2026-12-13):** visual editors for every open-ended value (no raw JSON
  boxes), list parameters given as one expression shown and editable, configured vs runtime seeds
  (new seed every game unless one is entered), visuals from content packs (particles, pop-ups,
  projectiles, coin flips … with a `visual` definition kind and the showVisual action), fog of war
  as a rule entry (sight by moves or distance, fog overlay), right-click / long-press board
  interactions, corrected challenge rules (Fog of war, Horde, Progressive, Peaceful race, Dice
  chess, Event chess, Trojan knights, Sniper bishops) and engine contempt against easy repetition
  draws.

**Exit criteria met:** §40 engine tests (`engines.test.ts`), human vs Stockfish, engine vs engine
batch, second-best, equalizer and dynamic-Elo bots (`e2e/engines.spec.ts`, Electron incl.
Fairy-Stockfish).

## Phase 5 — Editor ☑ (2026-12-06)

Spec: §31, §32. Content tree, file operations, Monaco raw editor, schema-driven forms with
lossless round-trip, specialised editors (piece, board, starting board, condition, trigger,
action, control, clock, bot, gamemode), Test Gamemode sandbox, inspector, event log, "why"
explanations.

**Exit criteria:** §40 editor tests; acceptance criteria 4–12, 19, 20 demonstrated.

Split (2026-12-06) into two sub-phases:

### Phase 5A — Editor core and review analysis ☑ (2026-12-06)

Editor screen (tree, tabs, visual/JSON, properties, problems/log, toolbar), workspace with file
operations (create from scratch or copy, duplicate built-in content into custom packs with
automatic dependencies, rename/move, change id with reference updates, delete with reference
warning, search/filter, packs, import/export bundles, undo/redo, validation of unsaved changes),
schema-driven lossless forms with reference/icon (emoji, asset, piece)/colour/primitive/expression
widgets, Monaco JSON editor (schema validation, completion of ids and primitive types, format,
search/replace), gamemode overview with engine compatibility and **Test gamemode** sandbox,
piece appearance previews and movement-testing board; writable custom content on desktop (IPC)
and web (storage). Review: stopped-search race fixed (illegal engine moves), structured debug
log, top-3 lines with continuations, progressive deepening, confident vs candidate arrows,
analysis variations, Book class, consistent explanations, comparable classification depth.
Gamemode description clipping fixed.

### Phase 5B — Specialised visual editors and development sandbox ☑ (2026-12-06)

Board editor (cells, gaps, regions, terrain, portals, zoom/pan), starting-board editor (drag and
drop, palette, mirror/rotate/random, FEN), visual condition/expression builder, trigger and action
editors, control state-machine editor, clock editor with preview, bot editor with ranked-move
preview and "why", movement-pattern editor; development mode (§32): inspector, structured event
log, why-explanations, variable editing, manual triggers/actions, simulations.
Also: folder tree with context menus, drag and drop and cut/copy/paste (identifiers kept on
moves), safe reload with external-change detection, asset browser with imports, library of
templates and "copy from" per section, persistent collapsible panels, themed dropdowns, correct
singular/plural names, piece icons drawn with each piece's real appearance (and overlays).

### Phase 5 refinements — understandable logic ☑ (2026-12-06)

Tabs (context menu, close others/all, reveal in tree, open file location, drag to reorder, per-tab
scroll/cursor/mode); pack rename (namespace and references follow), duplicate and delete; plain-
language summaries of logic definitions with execution order; inline reference previews with
"copy & use"; searchable categorised type pickers with parameters, examples and usages in content;
visual expression builder with context-aware binding autocomplete (event payloads, loop variables,
parameters, ability targets, field paths, `$victim`-style hints); argument editors for reusable
actions/conditions/expressions; typed variable declarations; turn-order editor; floating panels
that never clip and close together; composable examples (Three-check, King of the Hill, explosive
captures, Marseillais, capture bonus, random order and their building blocks); `player.checked` is
now emitted; Run last test with recent configurations; responsive test/analysis layouts.

### Phase 5 patch — analysis, engine recovery, packs, multiplayer, search ☑ (2026-12-07)

Historical-position analysis (UCI abort fix, sweep scheduling, no-evaluation state, concrete
explanations); bounded bot recovery after rejected actions and moves ended by capture reactions;
enable/disable any non-required pack; normalised generated ids; draft asset validation;
multiplayer elimination turn passing; precise trigger/end-condition bindings; player controller
semantics in setup; find/replace in the editor; compact nesting; JSON editor start-up fix;
Escape → settings with clock pause; evaluation-bar and continuation layout.

### Phase 5 patch 2 — promotion replay, game browser, regions, piece styles, examples ☑ (2026-12-08)

Promotion records with canonical keys and choice answers (analysis/branches after promotions);
engine restart when `stop` is ignored; `exactly` condition crash fixed and error boundaries;
lexical binding scopes and property autocomplete; searchable, categorised gamemode browser and
starting-board cards; explicit piece drawing style; region roles explained and navigable in the
player and board editors; editing switched-off packs; generated, validated parameter examples.

**Exit criteria (Phase 5):** §40 editor tests; acceptance criteria 4–12, 19, 20 demonstrated.

## Phase 6 — Persistence and networking (split into 6A and 6B)

### Phase 6A — Persistence, game history and content sharing ☑ (2026-12-09)

Spec: §33, §36, §34 (saved views), §28 (local profiles). Complete session serialization (state,
RNG, clocks, pending choices, trigger state, action history with canonical keys and choice
answers, external engine decisions) with an immutable content snapshot; manual saves, autosaves,
named slots, resume; saved-games and history screen; replay viewer with navigation, annotations and
analysis branches; undo/redo in local and sandbox games; import/export of games, replays, PGN and
FEN; documented extended format; portable content-pack archives with dependencies and assets (safe
import/export); local profiles, avatars and statistics; serialization reusable by 6B.

**Exit criteria:** §40 persistence tests (save/restore identical state and identical subsequent
deterministic outcomes, random events, replay accuracy) for standard and complex custom gamemodes;
acceptance criteria 22 and 25.

**Status:** complete. Exit criteria verified by `tests/integration/save-restore.test.ts` (six
gamemodes incl. random, reserves/drops, triggers and pending choices: identical state after restore
and identical continuation; frozen clocks; snapshot independence; tampered/oversized files),
`import-export.test.ts`, `archives.test.ts` (criterion 25: custom gamemode exported and played
after import), `controller-undo.test.ts` and `e2e/saves-6a.spec.ts` (criterion 22: save, load,
replay in the app).

### Phase 6B — Private player-hosted multiplayer ☑ (2026-12-10)

Spec: §28 "Private player-hosted multiplayer" (permanent decision 2026-12-09), §34, §22 (clocks).
Host lobby (persistent, multiple games, gamemode/setting changes, rematches), invitations,
guests, spectators, mixed human/bot seats, session content transfer (isolated, validated), host
validation through the host's GameSession, per-player views, clock sync, reconnection. Direct
connections only; no dedicated servers, accounts or mandatory services (docs/ARCHITECTURE.md §12b).

**Exit criteria:** §40 multiplayer tests (host validation, content sync, clock sync,
reconnection, unauthorized modification rejected); acceptance criteria 26 and 27.

Also delivered (user request 2026-12-10): movement-rule animations with editor preview; advanced
pass-through (min/max, type/tag/condition filters); selectable opening books with the extended
classical book as default; locally timed multiplayer clocks; lobby chat, practice board, puzzles
and gamemode browser. Guide: `docs/guides/multiplayer.md`.

Phase 6 improvements (user request 2026-12-10): one reusable lobby code (LAN discovery, direct
address, optional self-hostable signalling relay, manual fallback), access protection (expiry, rate
limits, approval, lock, kick with ban, new code), automatic reconnection, host migration (deputy
backup, sealed for hidden information), multiplayer saves and statistics, profile screen with
identities, game options separated from personal settings (premove cost default 0.5 s), shared
setup UI for local games and lobbies, seat eligibility for nobody/hidden players, seat tools
(claim for everyone, locks, shuffles, bot autofill), and the Territory lobby activity replacing the
practice board and puzzles.

## Phase 7 — Modularity verification and polish (split into 7A and 7B)

### Phase 7A — Modularity verification and polish ✅ (complete 2026-12-13)

Spec: §35, §37, §39, §41. Challenge-inspired example packs, complex variant tests (four-player,
fog of war, reserves, Chess960, …), performance profiling, accessibility, error recovery, full
documentation set, UI polish.

Delivered:

- **Challenges pack** (`content/builtin/challenges`, 27 gamemodes, data only): sniper bishops,
  launchable pawns, trojan knights, golden pieces, random transformations, multiplying pawns,
  turncoats, evolution, blinking knights, portals, crumbling/shrinking/expanding boards, swamps,
  cylinder, four-player chess, shifting alliances, forced captures, peaceful race, dice chess,
  progressive chess, coin toss, fog of war, event chess, asymmetric survivors, first to 15, horde.
  Every gamemode is played for 80 random actions, saved, restored and continued identically, and
  each mechanic has its own test (`tests/integration/challenges.test.ts`).
- **Generic fixes found by the challenges** (no gamemode code): `capture.reserveAs` with piece
  provenance (Crazyhouse returns promoted pieces as pawns, Loop Crazyhouse keeps them; Fairy-Stockfish
  `~` markers / `dropLoop`); `modifyMovement` merges objects (Crazyhouse en passant works again);
  effects count in the repetition key; effect `visibility` applied to per-player views; `rotateAs`
  (formerly `turnLike`) proven non-null inside movement rules.
- **Performance:** `npm run bench:variants` profiles every built-in gamemode
  (`docs/audit/performance.md`); wrapped boards test attacks by stepping through the topology
  (20.6 → 4.3 ms per action), checked against full generation; 32×32 board rendering test.
- **Accessibility and polish:** accessible names on every control of the main screens, board cells
  announce "e4 White Pawn", phone-width layouts without sideways scrolling (`e2e/accessibility.spec.ts`).
- **Error recovery:** broken custom packs (hijacked ids, invalid JSON, bad expressions, missing
  dependencies) are isolated from standard chess; a failing trigger undoes the whole move;
  corrupt saves are refused (`tests/integration/error-recovery.test.ts`); invalid definitions can be
  kept as drafts in the editor.
- **Documentation:** `docs/guides/tutorials.md` (how standard chess is built, condition, trigger,
  control, clock and gamemode tutorials, debugging, sharing, the challenges pack, extensions).
- **Architecture test:** the rule layers never name a gamemode or example content
  (`tests/architecture/no-gamemode-code.test.ts`).
- Earlier in 7A: engines play turn-order variants move by move; rematches with random sides; bot
  Elo badges; watchable engine matches; analysis engine choice; profile pictures from phones;
  editor deep search and hidden packs; `amend` rule entries; custom piece shapes.

**Exit criteria met:** all 30 acceptance criteria of §43 verified and recorded (29 tested, 1
implemented — the documentation criterion). Known limitations are listed in `PROGRESS.md`.

### Phase 7B — AI-assisted pack authoring and animated main screen ✅ (complete 2026-12-16)

Spec: §42 Phase 7B (planned 2026-12-12, revised 2026-12-16). **Both AI systems** (the user
revised the earlier choice of shareable files only), on **one generated knowledge**
(`src/authoring/knowledge.ts`, from the schemas, registries, contexts, facts, events, packs and
examples; ARCHITECTURE D18, D29):

- **Shareable files** (Content packs → ✨ AI pack creation → Use another AI): the reference
  (`docs/ai/modular-chess-pack-reference.md`, also generated at download time, optionally with
  chosen custom packs), `AI-INSTRUCTIONS.md` and the standalone validator `mc-validate.mjs` (the
  app's own validation bundled with the built-in packs; Node.js 20+; folders, zips or a JSON
  bundle). `npm run ai:kit` writes the shipped copies; a test fails when they are stale.
- **Local AI** (… → Create here): retrieval from the knowledge, a plan step, generation, automatic
  fixes, the app's validation (including playing the gamemodes) and repair attempts; review with
  diffs, apply / reject / undo, refinement by conversation, open in the editor, play. Runtimes:
  node-llama-cpp (llama.cpp) installed on request into the user's data folder and run in a utility
  process (desktop), or an OpenAI-compatible local server (Ollama, LM Studio; also in the browser).
  Model presets Qwen2.5-Coder 3B / 7B (recommended) / 14B with hardware requirements; any GGUF.
- **Main screen**: slow engine games from 24 middlegame positions, fading between games, paused
  while the window is hidden, stopped off the main screen (setting "Animated main-screen board").
- **Also** (same request): cell appearances (new kind `cell_appearance`; crumbled, swamp and portal
  cells), pointer recovery for arrows, parameter selection lists with `showWhen`, profile-specific
  saves with migration and delete-all, detailed profile statistics, the projectile impact fix, and
  readable notification durations (reading time, accessibility scale, until dismissed, queueing).

**Exit criteria:** both AI workflows run end to end — scripted model answers through the whole
local pipeline (browser build with a local server, and the Electron utility process with a real
llama.cpp and a test model) and the standalone validator giving the app's verdicts on sample packs
(same problems and pointers); the shipped reference matches a fresh generation and picks up new
registry entries; the main-screen board plays from middlegames (never the initial position) and
stops off-screen. Not verifiable here: the answer quality of real models and of third-party AI
assistants (no model weights or external AI in the development environment) — see PROGRESS.md.

**Fixes and improvements (2026-12-17, user request):** turn actions for multi-move gamemodes
(`$state.actionsAllowed` / `actionsLeft`, gamemode `display.turnActions`; Progressive Chess);
the CUDA install's npm deprecation warning investigated (transitive through node-llama-cpp's
downloader, no compatible replacement, harmless; explained in the log); a compact AI interface
(Create / Model / Other AIs) and an **AI panel in the content editor** (current file with unsaved
changes, ＠ references, answers, per-file apply, undo, validate and test in place); AI work kept in
a store outside the screens with a **global indicator**; content-placement warnings
(`content.folder-unknown` / `-kind` / `-missing`, the cause of an external AI's accepted
`abilitys/` folder) and `--strict` validation required by the AI instructions; the main-screen board
at about one move per second; **Fog of War recomputed after every action** (the overlay was stale);
**resizable editor panels** with persisted sizes and Reset layout.

**Second round (2026-12-17):** the editor AI panel keeps its conversation when hidden (its pack
choice lives in the AI store); intentional model shutdown (no "model process stopped" error on
closing, no orphan process, one generation at a time, fresh context after a cancel); **GPU
acceleration verified** (CUDA asked for by name — node-llama-cpp's "auto" skipped it without the
CUDA Toolkit —, fallback reason, NVIDIA/VRAM/layer diagnostics, ⚡ Test acceleration); hideable
editor panels; pack exports in the pack context menu (.mcpack, .zip, .pack.json); the **Modern
piece set** as the default (Classic kept); hidden packs left out of the AI pack list.

**2026-12-18:** NVIDIA's CUDA libraries for the CUDA backend (pinned PyPI wheels); a **startup
screen** painted before any script (real stages and counts, recovery screen, safe start); an
**interactive evaluation chart** in the game review (from the existing analysis, key moments only,
click/hover/keys, synchronised, variation-safe, multiplayer curves, collapsible).

**2026-12-22 (third request):** Challenges pack no longer depends on Examples; AI repairs of
common mistakes (paths, kind spellings, extension shape, clock fields) and task recipes; proposals
with errors can be applied and fixed in the editor; AI downloads import; visual manifest editor;
AI settings return to the editor. ✅

**2026-12-22 (second request):** analysis panel uses the free width on computers (two columns),
resizing grows only to the left, fewer cards (engine choice back in the engine card, one chart
header), automatic overlap checks for every screen at three computer sizes, instant review
browsing (← → ↑ ↓; no board cursor), short explanations without move sequences, rule-found mate
threats / prophylaxis / zugzwang, x-rays, pawn breaks, built-in extension and review-concept
examples, new main menu. ✅

**2026-12-22:** undo fix (positions restored in place kept a stale piece index — pieces captured
by undone moves could not move); consistent move-quality marks (classification from the lines
shown, provisional cross-search errors verified by deeper searches, re-classification on better
evidence); a move-analysis system for review explanations (tactical, positional and endgame
concepts, highlights, arrows, clickable lines; review_concept for packs); the **analysis board**
(any position, both sides, study trees, position editor, engines for chosen players, studies);
adjustable analysis panels; opening explorer and book information in the review; **gamemode
extensions** (gamemode_extension: additions, options, overrides; example pack clock_extras).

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
| 2026-12-03 | Theme and asset kinds implemented in Phase 3 (theme colours, asset-based piece images); board textures, backgrounds, avatars, music and particles from assets move to Phase 7 polish. | The playing interface needs themes and piece images; the remaining asset uses are presentation polish. |
| 2026-12-03 | Play setup accepts an optional FEN start position. | Needed to start from arbitrary positions (spec §12 FEN import) and for interface tests. |
| 2026-12-03 | Example gamemode `examples:gamemode/reserve_freeze` (reserves, drops, an ability, an effect, a displayed variable). | Exercises the generic ability/drop/variable interface end to end. |
| 2026-12-04 | Built-in piece art switched to the BSD-licensed Cburnett set (recolourable), at the user's request. | Matches the requested visual style; licence recorded in docs/licenses/THIRD_PARTY.md. |
| 2026-12-04 | Premove chains are allowed unless a gamemode sets `premoves.multiple: false`. | Requested; previews show future positions. |
| 2026-12-04 | Premoves are offered only when some opponent is not a local human (engine/online); built-in clocks start after the first move and charge 1 s for it (clock definition fields). | User decision for pass-and-play. |
| 2026-12-13 | Phase 7A completed; per-cell and ability visibility and single-definition sharing recorded as limitations (not needed by any variant: fog of war uses piece visibility effects, sharing uses packs). | Review of outstanding requirements within 7A scope. |
| 2026-12-12 | Phase 7 split into 7A (verification and polish, started) and 7B (AI pack authoring with generated reference + validator; animated main-screen games), at the user's request. | 7B is planned only; its option (shareable files) chosen over a local model. |
| 2026-12-12 | Bots no longer offer Elo levels above an engine's native UCI_Elo range; full strength is shown as the native top followed by "+". | User request: no ratings invented on top of an engine. |
| 2026-12-16 | Phase 7B: both AI pack authoring systems (shareable files and an in-app local AI) on one generated knowledge, replacing the choice of files only; plus the user's additional fixes (cell appearances, pointer recovery, parameter lists, profile saves and statistics, projectile, notification durations). | User request; the earlier decision is superseded, nothing removed. |
| 2026-12-17 | Phase 7B fixes and improvements (see the Phase 7B section). | User request; nothing removed. |
| 2026-12-17 | Phase 7B fixes, second round (see the Phase 7B section). | User request; nothing removed. |
| 2026-12-18 | CUDA libraries, startup screen, review evaluation chart (see the Phase 7B section). | User request; nothing removed. |
| 2026-12-22 (3) | Pack independence, AI repairs, apply anyway, manifest editor, AI Back. | User request; nothing removed. |
| 2026-12-22 (2) | Analysis layout, overlap checks, instant browsing, shorter explanations, new concepts, built-in examples, main menu (see the Phase 7B section). | User request; the multi-section panel stack replaced by fewer cards at the user's request. |
| 2026-12-22 | Undo fix, review accuracy and explanations, analysis board, adjustable panels, opening explorer, gamemode extensions (see the Phase 7B section). | User request; nothing removed. |
| 2026-12-09 | Phase 6 split into 6A (persistence, history, sharing) and 6B (private player-hosted multiplayer); "authoritative server" replaced by the host's game session; no dedicated servers, accounts or mandatory services. | User decision (spec §28 subsection, change log 2026-12-09). |
