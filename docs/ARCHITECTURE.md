# Architecture

This document is the Phase 1 architecture baseline. It records the technology stack, layering,
state model, schema conventions and the interfaces between the major systems. It is binding for
all later phases; changes require an entry in the *Decision log* (§12).

Requirement references use the IDs from `docs/requirements/requirements.json` (e.g. `R3.14`) or
spec sections (`§3`).

---

## 1. Technology stack

| Concern | Choice | Why |
|---|---|---|
| Language | **TypeScript 5 (strict)**, ES2022 modules | Strong typing across engine, editor, server; one language everywhere (§44). |
| Engine core runtime | Pure TypeScript, **no DOM and no Node APIs** in `src/core … src/persistence` | Runs unchanged in Node (tests, server, CLI), browser, Web Worker, Electron (§2 "independent of the GUI"). |
| Desktop shell | **Electron** (Phase 3) | Reliable local filesystem through the main process, native Stockfish via child process (UCI), embedded multiplayer host. The renderer never gets raw `fs`; it gets a narrow, root-scoped IPC file API (§44 browser/filesystem rule). |
| UI | **React 19 + Vite**; board rendered as layered SVG (cells, highlights, arrows) + absolutely positioned piece layer driven by pointer events | Familiar Chess.com-style interactions, crisp scaling, arbitrary square-grid shapes. Renderer sits behind a `BoardRenderer` interface so a Canvas/WebGL renderer can be added for very large boards. |
| Raw JSON editor | **Monaco** with JSON Schema autocompletion | Syntax highlighting, completion, validation, search/replace, shortcuts (§31). |
| Schemas | **TypeBox** (JSON Schema 2020-12 + TS types from one source) validated with **Ajv** | One source of truth for types, runtime validation, exported `schemas/*.json`, and editor form generation (custom `x-*` keywords). |
| Hashing | `@noble/hashes` SHA-256 (pure JS) | Content-addressed rule snapshots identical in Node and browser. |
| Versioning | `semver` | Pack dependency ranges and engine compatibility (§3, §36). |
| Background work | Web Workers (browser/Electron renderer), `worker_threads` (Node) behind a `TaskRunner` interface | Engine search and bot legal-move generation never block the UI (§27, §37). |
| Native engines | Stockfish via **UCI** over stdio (desktop/server); `stockfish.wasm` in a worker for web builds; optional Fairy-Stockfish | §26. |
| Networking | Node **`ws`** server running the same headless core authoritatively | §28, §33. |
| Tests | **Vitest** (unit/integration), **Playwright** (end-to-end from Phase 3) | §40. |
| Piece art | A legally reusable set with a familiar look (candidate: *cburnett*; license to be verified before inclusion) + user-importable sets | §8, §9. Chess.com assets are **not** used (not licensed). |

## 2. Layering and dependency rules

```
 L6  ui/  editor/  authoring/           (DOM allowed in ui/editor; never authoritative; authoring/ is DOM-free)
 L5  engines/  persistence/  networking/  session/
 L4  rules/  control/  clocks/  abilities/  effects/
 L3  movement/  conditions/  actions/  triggers/  events/
 L2  state/  board/  variables/
 L1  content/  expressions/
 L0  core/                              (ids, diagnostics, rng, limits, json utils)
 platform/                              (filesystem + worker adapters; injected, never imported by L0–L5)
```

* A module may import only from its own layer or lower layers. `tests/architecture/layering.test.ts`
  scans every import and fails on violations.
* Nothing below L6 may import React, the DOM, Electron or Node built-ins (`fs`, `path`, …).
  Platform services are passed in through interfaces (`ContentFileSystem`, `TaskRunner`, `Clock`).
* Game-specific rules never live in code: code implements **primitives** registered in registries
  (movement types, expression operators, condition types, action types, …); content composes them.

### Folder structure

```text
project/
├── src/
│   ├── core/          ids, diagnostics, rng, limits, stable JSON, hashing
│   ├── content/       schemas (TypeBox), pack manifests, loader, registry, resolver, snapshot compiler, migrations, in-memory file systems
│   ├── authoring/     AI pack authoring: generated knowledge, reference renderer, pack validation, bundles, the local assistant, model runtimes (Phase 7B)
│   ├── expressions/   expression language: operator registry, type checker, evaluator, random ops
│   ├── variables/     variable declarations, scoped stores, modify operations
│   ├── board/         topology (grid), cell status, regions, orientation frames
│   ├── state/         GameState model, piece instances, transactional writer, state factory
│   ├── movement/      movement primitive registry + generators (leap, ray, path, teleport, …)
│   ├── events/        event bus, event catalogue, ordering and limits
│   ├── conditions/    (Phase 2) condition primitives
│   ├── actions/       (Phase 2) action primitives + transactional executor
│   ├── triggers/      (Phase 2) trigger scheduler
│   ├── effects/       (Phase 2) status effects
│   ├── abilities/     (Phase 2) abilities
│   ├── rules/         (Phase 2) rulesets, legal-action generation, threat maps
│   ├── control/       (Phase 2) flow state machine
│   ├── clocks/        (Phase 2) clock models
│   ├── session/       (Phase 2) authoritative GameSession facade
│   ├── engines/       (Phase 4) engine providers, bot profiles
│   ├── persistence/   (Phase 6) saves, replays, FEN/PGN, extended formats
│   ├── networking/    (Phase 6) authoritative server/client protocol
│   ├── editor/        (Phase 5) editor application
│   ├── ui/            (Phase 3) game application
│   ├── platform/      node / memory / electron adapters
│   └── cli/           headless command-line tools
├── content/builtin/standard/   protected standard chess pack
├── content/builtin/examples/   protected example pack (variants, stress tests)
├── content/custom/             user packs (writable)
├── schemas/                    generated JSON Schemas (npm run schemas)
├── docs/                       architecture, requirements index, guides
├── tests/                      unit, integration, architecture, requirements
├── saves/ replays/ settings/ logs/
└── tools/                      repository scripts (requirements index, progress generation)
```

## 3. Identifiers

* **Definition IDs:** `namespace:kind/path`, e.g. `standard:piece/rook`, `examples:board/with_holes`.
  * `namespace` = the owning pack's ID (`[a-z][a-z0-9_]*`). A pack may only declare IDs in its own
    namespace, so a custom pack can never shadow or overwrite `standard:` content (§4, §36).
  * `kind` ∈ the registered definition kinds (§6.2).
  * `path` = one or more `[a-z0-9_]+` segments joined by `/`. Independent of file name/location.
* **Runtime IDs:** pieces `p1, p2, …` (deterministic allocation order), events `e1, …`,
  actions `a1, …`. Counters live in the game state so replays reproduce them.
* **Cell IDs:** stable strings. Grid boards default to algebraic names (`a1` … `z99`, then `aa1` …)
  with zero-based coordinates `[x, y]` (x = file, y = rank, origin at the first file / first
  rank). Boards may name cells explicitly. Content may reference a cell by ID or by `[x, y]`.
* **Player IDs:** strings declared by player definitions in the game (e.g. `white`, `red`).

## 4. Content pipeline

```
discover packs ─▶ read manifests ─▶ dependency order & version checks
   ─▶ recursive *.json discovery ─▶ parse (with line/column errors) ─▶ migrate schemaVersion
   ─▶ register (duplicate-ID detection, namespace ownership) ─▶ resolve `extends`
   ─▶ schema validation ─▶ reference validation (existence, kind, declared dependency)
   ─▶ composition-cycle detection ─▶ static expression type-checking
   ─▶ quarantine invalid definitions and their dependents ─▶ ContentRegistry
   ─▶ compile a gamemode/test setup ─▶ immutable, hashed RuleSnapshot
```

* **Fail soft:** every problem is a `Diagnostic` (`error | warning | info`, code, message, pack,
  file, JSON pointer, definition ID, related IDs). An invalid definition is quarantined together
  with everything that depends on it; everything else keeps working. Built-in packs never depend
  on custom packs, so broken custom content cannot break standard chess (§4, §38).
* **Duplicate IDs:** both definitions are rejected with an error naming both files. Nothing is
  silently overwritten (§3).
* **Inheritance (`extends`):** deep merge, child wins; objects merge recursively, arrays replace;
  `{"$delete": true}` removes an inherited key. Chains are cycle-checked.
* **Protection:** built-in packs are mounted through a read-only filesystem wrapper. `--safe-mode`
  loads only built-in packs. Custom packs can be disabled individually.
* **Hot reload:** `ContentManager.reload()` rebuilds the registry. Running games are unaffected
  because they hold their own `RuleSnapshot` (§4 "retain the exact ruleset version").
* **Snapshots:** a `RuleSnapshot` is the transitive closure of definitions a game needs, deep
  frozen, serialised with stable key order and hashed (SHA-256). Saves embed it (§33).
* **Filesystem access** goes through `ContentFileSystem` (root-scoped, rejects absolute paths,
  `..`, and symlink escapes). Implementations: Node, in-memory, read-only wrapper; Electron IPC in
  Phase 3.

## 5. Game state model

`GameState` is **plain JSON-serialisable data** (no classes, no functions), so it can be saved,
hashed, diffed, sent over the network and projected per player.

```ts
interface GameState {
  stateVersion: 1;
  snapshotHash: string;                 // RuleSnapshot this game runs on
  board: { boardId; cells: Record<CellId, CellState>; links: CellLink[] };
  pieces: Record<PieceId, PieceInstance>;
  occupancy: Record<CellId, PieceId>;   // derived index, kept in sync by the writer
  players: Record<PlayerId, PlayerState>;
  playerOrder: PlayerId[];
  teams: Record<TeamId, TeamState>;
  relationships: Record<string, Relationship>;  // "a>b" overrides of team-derived defaults
  vars: { game; turn; pieceType: Record<DefinitionId, Vars>; triggers: Record<string, Vars>; engine: Record<PlayerId, Vars> };
  memo: Record<string, JsonValue>;      // `once` expression results (per game / per piece / …)
  control: { phase; currentPlayer; turnNumber; ply; actionsThisTurn; pendingChoice; … };
  clocks: Record<string, ClockState>;   // Phase 2
  history: { actions: ActionRecord[]; positionCounts: Record<string, number> };
  rng: { seed: string; state: [u32, u32, u32, u32]; draws: number };
  result: GameResult | null;
  counters: { piece; event; action };
  flags: { sandbox: boolean; modified: boolean };
}
```

* **Cell states** distinguish `nonexistent`, `blocked`, `inaccessible` (temporarily), `empty`,
  `occupied` (§11). A coordinate missing from `cells` (or with `exists: false`) is never empty.
* **Piece instances** carry `type`, `owner`, optional `color` override, `location`
  (`board` / `reserve` / `captured` / `removed`), built-in counters (`moveCount`,
  `captureCount`, `previousCell`, `transformations`), `vars`, `effects`.
* **Rule state is variables:** castling rights, en-passant targets, check counters etc. are
  ordinary variables declared by content, not special fields (§13, §24).
* **Mutation discipline:** all changes go through a `StateWriter` that journals inverse
  operations. `transaction(fn)` commits on success and rolls back on failure → failed action
  chains never leave corrupted state (§17). Legal-move simulation runs inside a transaction that is
  always rolled back, which also restores the RNG state, so previews never consume authoritative
  randomness or mutate the live game (§7, §40).
* **Read-only built-ins:** `$state.ply`, `$state.turnNumber`, `$state.currentPlayer`,
  `$state.lastMove`, `$piece.moveCount`, `$piece.cell`, … are exposed through accessors, so
  content never re-implements standard bookkeeping (§13).
* **Views:** the authoritative state is never sent to clients directly; a `PlayerView`
  projection (Phase 6 / §34) filters pieces, cells, variables and history by visibility rules.

## 6. Schema conventions

### 6.1 Common metadata (every definition)

```json
{ "schemaVersion": 1, "id": "ns:kind/path", "name": "…", "description": "…",
  "author": "…", "tags": [], "extends": null }
```

* camelCase property names, no undocumented abbreviations.
* Every schema property carries `title`, `description`, `default` (where meaningful) and
  `examples`; editor hints use `x-editor` (`widget`, `group`, `order`), references use
  `x-ref: { kind, composition? }`, expression-capable properties use `x-expression: <type>`.
* Unknown properties are **preserved** (never stripped) but produce a warning, so visual ↔ raw
  editing never loses data (§31).
* `schemaVersion` drives migrations: `migrations[kind][fromVersion] → toVersion`.

### 6.2 Definition kinds

`piece, board, starting_board, gamemode, condition, trigger, action, control, clock, variable,
expression, ruleset, player, effect, ability, engine, bot_profile, notation, theme, asset`.
Folder names are organisational hints only; the kind is taken from the ID.

### 6.3 Expressions (§6, §7)

* A property marked `x-expression` accepts a literal **or** an expression.
* Expression forms:
  * literal: number, boolean, `null`, string, array (elements are expressions);
  * reference string: `"$name.path.to.field"` (`"$$…"` escapes a literal `$`);
  * operation object: `{ "op": "<operator>", …params }`. Objects without `op` are literal
    objects whose values are expressions; `{ "op": "literal", "value": … }` embeds anything raw.
* Operators are registered with: parameter schema, static type rule, **purity**
  (`pure` | `random` | `stateful`), and evaluator.
* **Purity contexts:** movement, conditions, threat generation and legality are *pure* contexts —
  random or stateful operators there are a static error. Random operators are allowed only in
  *effectful* contexts that the engine evaluates at declared moments (game initialisation, turn
  start, trigger firing, action commit). `{"op": "once", "scope": "game|player|piece|turn", …}`
  memoises a value so "once per game / once per piece" semantics are explicit (§7).
* Static type checking happens at load time; runtime evaluation re-checks types defensively and
  is bounded by a step budget, collection-size cap and call-depth cap (§37).
* Reusable expressions: `expression` definitions with typed `parameters` and a `body`, called via
  `{"op": "call", "expression": "<id>", "args": {…}}`; parameters are read as `$params.x`.

### 6.4 Variables (§13)

Declaration: `{ key, scope, type, default, min, max, bounds: "clamp"|"error", readOnly,
visibility, resetOn, persistence, derived, label, description, display }`. Scopes: `game,
player, team, piece, pieceType, cell, turn, event, trigger, engine, temporary`. Declarations may
live in `variable` definitions or inline in pieces, players, boards and gamemodes.
Modify operations: `set, add, subtract, multiply, divide, min, max, clamp, reset, toggle, append,
remove`.

### 6.5 Movement rules (§8)

Each piece has `movementRules: MovementRule[]`. Shared fields:

| Field | Meaning |
|---|---|
| `id` | local rule name (effects can add/remove rules by name) |
| `type` | registered primitive: `leap`, `ray`, `path`, `teleport`, (Phase 2: `coordinated`, `multiStage`) |
| `frame` | `absolute` or `relative` (vectors are `[right, forward]` in the owner's orientation) |
| `vectors` / `symmetry` | displacements; `symmetry: none \| mirror \| rotate4 \| rotate8` expands them |
| `minSteps`, `maxSteps` | expressions; `maxSteps: "unlimited"` slides to the edge/blocker |
| `path` | `requireExistingCells`, `jumpMissingCells`, `passThrough {friendly, enemy, neutral}`, `screens {exactly \| min \| max}` |
| `destination` | allowed occupants `{empty, enemy, friendly, neutral}`; terrain/region restrictions via `when` |
| `capture` | `none` \| `destination` \| `{offset}` \| `path`; what gets captured, independent of movement |
| `threatens` | whether the rule contributes to attack maps (pawn push: false; pawn diagonal: true) |
| `when` | pure boolean expression evaluated per candidate (`$piece`, `$origin`, `$destination`, `$path`, `$rule`, `$state`) |
| `enabledWhen` | pure boolean expression evaluated once per piece |
| `consumesTurn`, `mandatory`, `choices`, `onExecute` | consumed by the rules/actions layer (Phase 2) |

Generators yield `MoveCandidate { ruleId, pieceId, from, to, path, captures, flags }`. Movement
generation is purely geometric/pseudo-legal; legality (royal safety, mandatory moves, …) is the
rules layer's job (§20 distinctions 1–5).

### 6.6 Boards (§11)

`topology: "grid"`, `dimensions`, optional `maxBounds` (room for expanding boards), shape given by
`excludedCells`, `includedCells` or an ASCII `mask`, `wrap {x, y}`, custom `links`
(direction-labelled adjacency overrides, portals as cell properties), per-cell `cells` overrides
(terrain, tags, color, owner, vars, blocked), named `regions` (`rank`, `file`, `diagonal`,
`cells`, `rect`, `union`, `intersection`, `difference`, plus automatic `rank_N`, `file_X`,
`all`, `corners`). Players map role names to region names (`regions.promotion: "rank_8"`), read
in content as `$owner.regions.promotion`.

## 7. Events (§15, §16)

* `GameEvent { id, type, timing: "before" | "after", payload, parentId, rootActionId, depth,
  simulated, source }`. Event types are declared in a catalogue (built-in + content-defined
  custom events) stating payload fields and whether before-events are `cancellable` /
  `modifiable`.
* Dispatch is synchronous and **depth-first**: an event emitted while handling another is fully
  processed before control returns. Handler order is deterministic: higher `priority` first, then
  registration order (triggers register in gamemode declaration order, then by ID).
* Limits: `maxEventDepth`, `maxEventsPerRootAction`, `maxHandlerActivations`; exceeding one aborts
  the root action's transaction with a diagnostic instead of freezing (§16).
* Before-handlers may return `cancel` or a payload patch only when the event type allows it.
* Simulated events (inside legality checks) carry `simulated: true`; triggers opt in explicitly.

## 8. Rules engine and session (implemented in Phase 2)

```text
GameSession (src/session) ── the only authoritative mutator
  ├─ RulesEngine (src/rules)       legal-action levels, royal safety, transformations, execution
  │    ├─ MovementGenerator        compiled movement rules (+ effect modifiers) per piece
  │    ├─ EffectSystem             modifiers, durations, stacking, hooks
  │    └─ AbilitySystem            ability actions (targets, costs, cooldowns, uses)
  ├─ ControlSystem (src/control)   turn order, phases/transitions, extra/skipped turns, simultaneous
  ├─ ClockSystem (src/clocks)      none/countdown/Fischer/delay/Bronstein/hourglass, stages, team
  ├─ TriggerSystem (src/triggers)  events/checkpoints → conditions → actions (limits, cooldowns)
  ├─ ActionExecutor (src/actions)  transactional action primitives
  └─ EventBus (src/events)         deterministic before/after dispatch
```

Legal-action levels (§20), all on `RulesEngine`:

| Level | Method | Meaning |
|---|---|---|
| 1 geometric | `movement.generate(state, piece, "moves")` | movement rules only |
| 2 pseudo-legal | `pseudoLegal(player)` | + phase permissions, effects, drops, passes, abilities, transformations (promotion choices expand into separate actions) |
| 3 threats | `threatMap(player)`, `isThreatened`, `attackers` | cells attacked (pawn pushes are moves, not threats) |
| 4 legal | `legal(player)` | + royal safety (`all`/`one`/`atLeastOne`/`ignore`/`custom`), action filters, dedupe of equivalent candidates |
| 5 premoves | `premoves(player)` | geometric candidates for the waiting player |

`GameSession.submit` pipeline: resolve input (key, short key, from/to, or SAN through the
notation definition) → transaction { SAN, `move.requested`, `RulesEngine.execute` (events,
captures, transformations, `onExecute` actions, triggers), history record, ply, pending choice or
`ControlSystem.afterAction` → `ClockSystem.press` → position key → end conditions } → commit →
check/mate marks. Any thrown action error rolls the whole move back.

Searches (`perft`, later engines) use `applyForSearch` inside `writer.simulate`: execution and
control without history, position keys or end conditions; committed-only triggers do not fire.

### 8.1 Performance design (milestone 2.15, spec §37)

Features are not removed for speed; work is avoided where it provably cannot change the result.

* Rule lists cached per (piece type, owner) while no effects or rule toggles exist, otherwise per
  effect signature; rule entries cached per toggle state.
* Attack detection: per-rule-list *attack profiles* (leap vector set, ray directions with step
  bounds) and, on plain grids, a **reverse scan from the target cell** over the union of all
  attack vectors. Rules that are not simple leaps/rays fall back to generation.
* **Royal-safety shortcut**: when every hostile threat is a simple leap/ray, no effects/toggles
  are active, nobody listens to simulated events and the move only relocates its piece (capture
  on the destination, no partners, side effects or transformations), safety is decided by a
  reverse scan over a virtual occupancy. All other moves are simulated. A differential test
  compares both paths on random playouts.
* Per-player piece index keyed by the writer's `pieceEpoch` (bumped when pieces appear/disappear
  or change type/owner/location, including rollbacks); orientation-dependent caches key on
  `orientationEpoch`.
* Evaluator: one operator-API object per operator call, error paths built lazily; interned
  immutable references; dense coordinate→cell lookup table; event payloads built only for
  listeners; promotion options computed once per generated action.
* `npm run perft` bundles the suite with esbuild and splits root moves over worker threads.
  Measured on the 2-core build machine: start position depth 5 (4,865,609) in ~34 s; position 4
  depth 5 (15.8 M) in ~3 min; position 5 depth 5 (89.9 M) in ~18 min.

### 8.2 Engines and bots (Phase 4)

```text
src/engines/types.ts      EngineProvider: analyse(session, player, limits, multiPV, restrictTo, signal) → ranked actions
src/engines/compat.ts     data-driven compatibility (rulesets/boards/pieces/control/triggers, or a translator)
src/engines/generic.ts    built-in engine: alpha-beta over the session's own legal actions (fork)
src/engines/uci.ts        UCI provider (Stockfish, Fairy-Stockfish); engine moves mapped onto legal actions
src/engines/fairy.ts      gamemode JSON → Fairy-Stockfish variants.ini / FEN / move mapping
src/engines/bots.ts       bot settings (Elo, approximation, levels) and move-selection strategies
src/engines/runner.ts     BotRunner: async searches, dynamic settings, cancellation, timeouts, stale rejection
src/engines/analysis.ts   AnalysisService: evaluations, move quality, rule engine requests; analyseGame
src/engines/batch.ts      engine-versus-engine matches and statistics
src/platform/engine-host.ts   built-in engine behind a message port (Web Worker)
src/platform/web/uci-worker.ts, src/platform/node-uci.ts   UCI transports
```

Providers never change game state: they read the session or a fork, and every chosen action is
submitted through the session like a human's. Rule services (`inCheck`, legal actions) are
registered per game state on the shared `GameWorld`, so a search on a fork cannot affect how the
live game evaluates its conditions. In the app the built-in engine runs in a worker
(`resumeSession` rebuilds the game from its self-contained rule snapshot + state); UCI engines run
in workers (Fairy-Stockfish needs cross-origin isolation: COOP/COEP headers in the web build,
the SharedArrayBuffer feature switch in Electron).

**Piece shapes.** Definition kind `glyph`: light/dark SVG drawings with `{B}`/`{L}`/`{D}` slots,
drawn by `shapeMarkup` with the same colour resolution as the built-in Cburnett set (whose own code
path is untouched; a test pins its rendered markup). `src/ui/glyph-trace.ts` traces pictures into
such drawings (background removal, Otsu split of body/lines, pixel-edge contours, simplified and
corner-preserving smoothing); content SVG is drawn through `safeSvg` (no scripts, handlers or
external links).

**Turn-order approximations.** `turnOrderFit` (fairy.ts) classifies a control definition: plain
alternation, "only who moves next differs" (several moves per turn, other orders — a partial
approximation, since every position is still one of the engine's rules and is sent as FEN with the
player to move) or anything else (refused). `uciSafeFen` removes an en-passant square the player
to move cannot use; positions where the waiting player is in check are refused and the
`FallbackEngine` (built-in engine) answers them.

**Watching engine matches.** `runMatch` reports `onStart`/`onMove` and reads a `pace` before each
move; the match screen keeps a spectator `GameController` (no moves or takebacks) per game and
shows it in the normal game screen, attaching the analysis engine for review.

The UI, editor, bots and network server all talk to a `GameSession`; none of them mutate state.

## 8.3 Playing interface (Phase 3)

```text
src/platform/web/main.tsx      renderer entry (web build and Electron renderer): platform services
src/platform/electron/*.ts     Electron main (filesystem: settings, content/custom) + preload bridge
src/ui/App.tsx                 screens: menu, play setup, settings, content packs, docs, game
src/ui/controller.ts           GameController: session wrapper (snapshots, premoves, clocks, cues)
src/ui/Board.tsx               SVG board for any grid (holes, rotation), pointer/keyboard input
src/ui/GameScreen.tsx          player bars, clocks, history, actions, abilities, reserves, dialogs
src/ui/pieces.tsx, theme.ts, sound.ts, settings.ts
```

* The interface never changes game state directly: every action goes through `GameSession`
  (`submit`, `resolveChoice`, `resign`, …). Annotations, selection and premove queues are UI
  state. Premoves are validated against the authoritative state when they execute.
* Everything shown is derived from content: legal targets from `RulesEngine`, choices from
  `pendingChoice`, ability buttons from legal ability actions, reserves from piece locations,
  custom statistics from the gamemode's `display.variables`, setup controls from `parameters`.
* Built-in packs are bundled into the renderer from the protected copy
  (`resources/protected/builtin-content.json`); the `content/builtin` folder is checked and restored
  from it at start (`src/platform/builtin-guard.ts`). Custom packs come from `content/custom`
  through the desktop bridge (or localStorage in a browser).
* CSP allows `unsafe-eval` only because Ajv compiles schemas to functions, and `wasm-unsafe-eval`
  plus same-origin workers for the bundled engines; no remote code loads.
* Tests: `tests/unit/ui` (controller), `e2e/*.spec.ts` (Playwright against the production
  renderer bundle and the Electron app).

## 9. Determinism and randomness

* RNG: `sfc32` (128-bit state) seeded by hashing the seed string (`cyrb128`). State is part of
  `GameState`, so saves, undo and replays restore it exactly.
* Every random draw goes through the session's RNG inside a transaction; rollbacks restore it.
* Bots and UI never use `Math.random()` for anything authoritative; bots receive a forked stream.
* Iteration orders are defined: cells rank-major (y, then x), pieces by allocation order,
  players by gamemode order, triggers by (priority, declaration order, ID).

## 10. Safety limits (§37)

`Limits` object (configurable, defaults in `src/core/limits.ts`): expression steps, expression
call depth, collection size, ray length on wrapped/cyclic boards (a ray stops when it revisits a
cell), board cell count, event depth, events per action, trigger activations, loop iterations.

## 11. Challenge-coverage check (§35)

Each of the 50 challenge mechanics is mapped to primitives in
`docs/requirements/challenge-coverage.md`. Missing primitives discovered there are added to the
roadmap before the relevant phase starts.

## 12a. Persistence, history and sharing (Phase 6A)

Modules (all core-layer, no platform APIs) live in `src/persistence/`:

* `save.ts` — the **extended game format** `modular-chess/game` v1 (documented in
  `docs/guides/saves-and-sharing.md`). A saved game holds the rule snapshot (every resolved
  definition, assets inlined), the gamemode and starting board, the state right after the start,
  the current state, the setup (seats, seed, parameters, clock, FEN) and annotations. Saving
  freezes running clocks. Loading (`restoreGame`) never trusts the stored state: it rebuilds the
  game from the initial state by replaying every recorded action (choices, random outcomes and
  engine-made moves are in the records), compares the result with the stored state (clocks,
  per-move analysis and the logging counter excluded) and uses the replayed state if they differ.
  The history of states it produces seeds the controller (review, undo) without replaying again.
* `store.ts` — `KeyValueStore` (desktop: JSON files under the user data folder through IPC
  `kv:*` with a key whitelist; browser: IndexedDB, memory fallback), `GameLibrary` (index +
  one entry per game, per-kind limits, oldest autosaves pruned), `ProfileStore` (local profiles,
  avatars as emoji or ≤200 KB raster data URLs, statistics counted once per game).
* `pgn.ts` / `importers.ts` — PGN export (with comments) and import (main line + comments;
  variations dropped), FEN positions, and re-import of game files (always with a new id).
* `archive.ts` — `.mcpack` archives (zip via fflate) with an index, the packs and their custom
  dependencies. Reading is bounded (entry count, per-file and total size checked after
  decompression, ratio), paths are normalised and confined to listed packs, file types are
  allow-listed, built-in packs are never written and existing custom packs are replaced only when
  the user chooses "update".

`GameSession.restoreState` replaces the state in place (writer version bump, caches cleared,
clocks rebased to now) — undo/redo and loading use it, and it is the primitive Phase 6B will use to
apply host snapshots. `GameSession.replayRecord` replays one history record (with its choice
sequence), which is how saves, analysis replays and future reconnection rebuild a game.

## 12b. Private multiplayer (Phase 6; updated 2026-12-10)

Private, player-hosted play; no project-run servers (spec §28). Code: `src/networking/` (core
layer: no Node, Electron or React imports, so other clients can reuse it), the desktop listener in
`src/platform/` (Node), and the UI in `src/ui/LobbyScreen.tsx`. Guide: `docs/guides/multiplayer.md`.

* **Lobby codes and routes** (`codes.ts`, `rendezvous.ts`, `routes.ts`, `websocket.ts`). One
  40-bit code per lobby. A `Rendezvous` turns a code into a connection to whoever hosts it now:
  `LanRendezvous` (desktop: `platform/lan.ts` listens with a dependency-free WebSocket server,
  `platform/ws-server.ts`, and answers UDP discovery that carries only a hash of the code),
  `DirectRendezvous` (`code@host:port`), `RelayRendezvous` (optional signalling relay,
  `platform/relay.ts` / `npm run relay`, then WebRTC peer-to-peer), and the manual WebRTC code pair
  (`webrtc.ts`) as fallback. `MemoryNetwork` simulates devices, latency and outages for tests.
  Electron relays LAN connections to the renderer over IPC (`platform/web/ipc-lan.ts`).
* **Host authority** (`host.ts`). `LobbyHost` owns participants, seats, settings, chat, results,
  the activity and the running `GameSession`. Guests send requests tagged with game id and ply; the
  host checks seat ownership and applies them through the session API, then publishes
  per-participant views (`view.ts`: hidden pieces removed, random state withheld). The code is
  checked in the hello whatever the route (rate limits, expiry, lock, approval, bans by identity
  and token hash).
* **Peers** (`lobby.ts`). `LobbyPeer` is one player's side in either role: hosts listen; guests
  dial; a dropped guest re-dials the code with its token; the deputy (first in `succession`: join
  order, connected, able to host) takes over with its `standby` backup when no host answers, and
  re-listens with the same code and host key (a route refuses a second live host for a code).
  Intentional hand-over sends the backup, then `bye {code: "moved"}`.
* **Backups** (`protocol.ts` `LobbyBackup`, `seal.ts`). Lobby view, participants with token hashes,
  bans, code, and the game: plain when nothing is hidden, otherwise AES-GCM sealed with a key sent
  only to the next participant in succession. The new host resumes with `resumeSession` and
  `rebaseClocks` (the switch-over time is charged to nobody).
* **Clocks.** Remote seats use `externalTiming`: guests send measured thinking time; the host
  charges it (`chargeClock`), applies increments/delays/extra turns, times out silent players and
  pauses on disconnection per the clock rules. Premoves carry a flag; the session charges the
  game's premove cost (`state.options`).
* **Shared game options and seats.** `session/options.ts` (game options stored in the state);
  `session/seats.ts` (who may play which player — used by local setup and lobbies).
* **Activity** (`activity.ts`). Territory: pure host-run logic, throttled broadcasts, paused
  during games, exported in backups.
* **Saves.** Each device autosaves online games as `net-<lobby>-<game>`; guests of hidden games save
  their views (`views`, tag `view`, restored as stored); statistics count each id once.
* **Honest limits.** Without TURN some network pairs cannot connect; host changes need the
  deputy reachable by the others; browsers cannot listen.

## 12. Decision log

| # | Date | Decision |
|---|---|---|
| D1 | 2026-12-02 | TypeScript core with no DOM/Node imports; Electron desktop shell; React UI; TypeBox+Ajv schemas. |
| D2 | 2026-12-02 | Plain-data `GameState` + journaled `StateWriter` for transactions, simulation and undo. |
| D3 | 2026-12-02 | Expression purity enforced statically: random/stateful operators forbidden in movement/condition/legality contexts. |
| D4 | 2026-12-02 | Pack namespace ownership: a pack may only define IDs in its own namespace. |
| D5 | 2026-12-02 | Rule state (castling rights, en passant) modelled as content-declared variables, not engine fields. |
| D6 | 2026-12-02 | Synchronous depth-first event dispatch with deterministic priority ordering and hard limits. |
| D7 | 2026-12-03 | Conditions are macros expanded to pure expressions; cell/player parameters accept ids ("e4", "white") as shorthand. |
| D8 | 2026-12-03 | Turn-based effect durations count whole turns after the turn of application; ability cooldowns count the owner's own turns. |
| D9 | 2026-12-03 | Player scoping of rules uses selectors (`pieces.players`) and trigger `players` rather than a separate `appliesTo` field. |
| D10 | 2026-12-03 | Royal-safety shortcut and reverse attack scans, guarded by explicit preconditions and a differential test (§8.1). |
| D11 | 2026-12-03 | The initial player opens the round: the turn order is rotated to start with them so rounds are complete. |
| D12 | 2026-12-03 | `movementRange` modifiers: `delta` counts unlimited rays from the board's longest line; `max` caps absolutely. |
| D13 | 2026-12-09 | Saves store the rule snapshot plus initial state and records; loading replays and verifies instead of trusting the stored state. |
| D14 | 2026-12-09 | Multiplayer is private and player-hosted: host GameSession is authoritative; WebRTC with manual signalling, optional user ICE servers; no project-run servers (§12b). |
| D15 | 2026-12-10 | Multiplayer clocks are timed on each player's device (monotonic, stopped at local submit) and charged by the host (§12b). |
| D16 | 2026-12-10 | One lobby code found through rendezvous routes (LAN discovery + dependency-free WebSocket listener on desktop, direct address, optional self-hostable signalling relay, manual WebRTC fallback); host migration by a deputy with a backup (sealed for hidden information); game options in the game state (§12b). Supersedes D15's "no direct WebSocket listener". |
| D17 | 2026-12-12 | Symmetry-aware movement conditions use an expression operator (`rotateAs`, first named `turnLike`, still accepted) on the existing `$vector` binding instead of new per-primitive bindings; full engine strength is labelled with the engine's native top rating plus "+" (no invented ratings). |
| D18 | 2026-12-12 | Phase 7B AI pack authoring: generated, never-stale reference + standalone validator for any AI provider (chosen over an in-app local model). **Revised 2026-12-16:** both systems are built — the files and an in-app local AI — on one generated knowledge (D29). |
| D19 | 2026-12-13 | Custom piece shapes are a definition kind (`glyph`) traced in the editor from pictures; pieces reference them through `appearance.glyph`, which still accepts the six built-in names. |
| D20 | 2026-12-13 | A capture's reserve type is a capture option (`reserveAs`: current / original / expression) and pieces keep their transformation history (`transformations` with `cause`), instead of a Crazyhouse rule. | Any rule set can demote, keep or remap captured pieces; provenance survives drops, saves, replays and online games; engines translate it (Fairy-Stockfish `~` / `dropLoop`). |
| D21 | 2026-12-13 | `modifyMovement.set` merges objects one level deep; a string capture counts as `{target}`. | Patching one property (the capture outcome) must not erase rule-specific ones (en passant's capture target). |
| D22 | 2026-12-13 | Expression contexts may provide *facts* about the surrounding content (`ExpressionContext.facts`, `CheckApi.fact`); the movement context gives the rule's vectors. | Operators can prove more precise types (rotateAs is not null in a symmetric rule) without special cases in the checker. |
| D23 | 2026-12-13 | Challenge-style variants live in a separate built-in pack (`challenges`) generated as plain data, and an architecture test forbids variant names in the rule layers. | Demonstrates and protects the "no per-gamemode code" principle (§43). |
| D24 | 2026-12-13 | Visuals are presentation items (`showVisual`, effect/ability `visual`, `visual` definitions) pushed only outside simulations, logged per ply in the session (`presentationLog`), filtered per viewer (`visualVisibleTo`) and forwarded to guests with each update; the UI draws them in board space (SVG) or as cards. | Feedback from content without touching game logic; replays, online play and hidden information stay correct; engines never see them. |
| D25 | 2026-12-13 | Fog of war is a rule entry (`visibility`): the rules engine works out each player's visible cells from their own pieces (move/capture cells via the movement generator, or a distance); hidden pieces, history masking, visual filtering and the overlay all derive from it. | One source of truth for what a player may know; sight follows custom movement, topology and obstructions. |
| D26 | 2026-12-13 | Board interactions (`interaction` on movement rules and abilities) only route input (primary/secondary/self) to legal actions in the UI. | Engines and online validation keep working on ordinary legal actions; existing right-click annotations, dragging and premoves are untouched where no interaction applies. |
| D27 | 2026-12-13 | The editor's fallback for open-ended schema values is a visual free-value editor (kind chooser + key/value and list editors, JSON as one option); patches (`x-patch-of`) offer the union of a category's fields. | No definition needs a raw JSON box, without losing anything JSON allows. |
| D28 | 2026-12-13 | A game's configured seed and its runtime seed are separate: an empty configured seed draws a new one for every game (rematches included); the runtime seed is saved and shown. | Sequential games differ unless a seed is asked for; games stay reproducible. |
| D29 | 2026-12-16 | AI pack authoring has one source of truth: `authoring/knowledge.ts` builds the knowledge from the schemas, registries, contexts, facts, events and loaded packs; the downloadable reference is rendered from it and the in-app assistant retrieves from it; both validate with `authoring/validate.ts`, i.e. the app's loader plus a short play of every gamemode, which the standalone validator bundles (esbuild) with the built-in packs. | No hand-written knowledge to drift; the external validator and the app cannot disagree (a test compares their verdicts); a test fails when the shipped reference is stale. |
| D30 | 2026-12-16 | The local model runs outside the interface: node-llama-cpp (installed on request into the user data folder, never a dependency of the app) in an Electron utility process behind a small message protocol, or any OpenAI-compatible local server; the assistant core only sees an `LlmBackend`. | Generation never blocks the UI and a crash or out-of-memory cannot take the app down; the repository and the default install stay small; tests drive the same core with scripted answers. |
| D31 | 2026-12-16 | Cell looks are content (`cell_appearance` definitions referenced from gamemodes, rulesets, boards and effects), computed from the game state in the UI with intensity and fade transitions. | The renderer has no per-gamemode appearance code; replays, previews and online guests show the same because they draw from the state. |
| D32 | 2026-12-17 | AI conversations live in one store (`ui/ai-store.ts`) outside every screen: the AI screen, the editor's AI panel and a global indicator subscribe to it; one request per pack at a time; applying re-reads the pack (disk + unsaved editor text) and refuses if it changed since the AI read it; undo keeps files and the unsaved text they replaced; a cancel frees the conversation at once and the next request awaits the stopping one. | Leaving a screen can't cancel, duplicate or lose a request; the editor and the AI screen continue the same conversation; nothing is overwritten silently. |
| D33 | 2026-12-17 | A definition's kind comes from its id; its folder is checked against the kind (`folderProblem` in `content/loader.ts`): misspelt, foreign and missing kind folders are warnings (nested subfolders allowed), shared by the editor, the app and the standalone validator; `--strict` makes warnings fail for AI workflows. | Explains and prevents the accepted `abilitys/` folder without breaking packs that load; one rule everywhere. |
| D34 | 2026-12-17 | Derived UI state must not be memoised on objects the engine mutates in place (the game state): memos depend on values that change per action (ply, history length, actions this turn). | The Fog of War overlay was computed once and never again; the rule now prevents stale views. |
| D35 | 2026-12-17 | Editor panel sizes are CSS variables set from a small persisted layout (`ui/editor/layout.tsx`), clamped by `clamp()` against the viewport; unset sizes keep the automatic defaults. | Resizing needs no layout engine, works with the visual and JSON editors, adapts to small windows and resets by removing the variables. |
| D36 | 2026-12-17 | The model process is stopped on purpose through `LocalAiHost.stopWorker(reason)`: pending requests end with `ModelStoppedError` (the IPC handler answers `{ stopped }` instead of throwing); only an unrequested exit is a crash. Generations are queued in the model process; a cancelled or failed one makes the next start from a fresh context. | Closing the app logged a handler error; a cancel left the sequence busy ("No sequences left"). |
| D37 | 2026-12-17 | The GPU backend is asked for by name from the installed runtime (`gpuChoice()`), never "auto", and the engine reports what really runs (backend, devices, layers on the GPU, VRAM, fallback reason, node-llama-cpp warnings); NVIDIA state comes from the driver (`nvidia-smi`). | node-llama-cpp's "auto" only tries CUDA when the CUDA Toolkit DLLs are on the PATH, so CUDA installs silently ran on the CPU. |
| D38 | 2026-12-17 | Piece sets are content: glyph definitions tagged `piece-set:<id>` and `glyph:<role>`, with an optional `palette` (the set's own white/black, applied only to theme-default colours). The renderer looks them up in the game snapshot, then in the loaded content. | A new default look without code-only art; packs can add sets; Classic stays pinned (hash test). The Modern set is traced from the owner's picture by `tools/art/trace-piece-set.py` (reproducible). |
| D39 | 2026-12-18 | NVIDIA's CUDA libraries come from NVIDIA's own pinned PyPI wheels (URL + SHA-256 in `models.ts`), streamed out of the zip (`zip-extract.ts`) into `runtime/cuda-libs`, and reach the CUDA backend through the model process's `PATH` / `LD_LIBRARY_PATH`. | node-llama-cpp's prebuilt CUDA binaries link cuBLAS dynamically and do not bring it; no Toolkit install, no npm package carries the libraries, nothing paid; a checked, reproducible download. |
| D40 | 2026-12-18 | The startup screen is static HTML/CSS in `index.html` (no script needed to show it); `ui/splash.ts` only updates its text and bar from real stages; the content loader reports progress through an optional `onProgress` and then yields to the page briefly. | Visible from the first paint, costs nothing when unused, never fakes progress. |
| D41 | 2026-12-18 | The review chart (`ui/EvalChart.tsx`) reads the main game's `AnalysisService` through pure functions (`engines/eval-timeline.ts`: timeline, heights, key moments); it never starts searches and ignores branch analyses. | No duplicate analysis; variations cannot change the game's curve; the selection of markers is testable without a UI. |
| D42 | 2026-12-22 | `GameSession.restoreState` calls `StateWriter.replaced()`, which moves every derived-data counter (version, piece epoch, orientation epoch), and drops the rules engine's legal cache. | The state object keeps its identity when restored in place; caches keyed on it plus an epoch (the per-player piece index) described the undone position — the undo bug. One place covers undo, redo, network corrections and loading. |
| D43 | 2026-12-22 | Move classification uses `AnalysisService.evidence(i)`: the finished deeper search of a position when it exists, else the classification search. Cross-search errors are provisional and queued for verification (deep searches of both positions when nothing displayed needs the engine); a changed evidence basis re-classifies. | The mark must agree with the lines the user sees; comparing two different searches is the usual source of "best move marked as a mistake". |
| D44 | 2026-12-22 | Review explanations are produced by `engines/insight/` (facts from rule queries, detectors per move step, per line and per structure) and stored as structured findings (`MoveAnalysis.insights`, `summary`, `bestLine`, `replyLine`); the UI only renders them. Concepts declare the game features they need; gamemodes disable them and packs add `review_concept`s. | Engine- and rule-agnostic, testable without a UI, serialisable with saved games, extensible without code. |
| D45 | 2026-12-22 | The analysis board reuses `GameController` with `playground` (analysis mode without "exploring" branches; a move at an earlier position truncates the live line) and a `StudyTree` that records every line; studies are saves of kind `study` with the tree. | One game screen for play, review and analysis; the tree, not the session, keeps alternatives, so engines, explanations and the opening panel work unchanged on the current line. |
| D46 | 2026-12-22 | Gamemode extensions are merged into the gamemode definition inside the rule snapshot (`content/gamemode-extensions.ts`, `compileSnapshot(…, extend)`), chosen per game (`createSession({ extensions })`); additions always apply, options/overrides on request. | Built-in packs stay untouched; saved games keep their exact rules; the same mechanism serves clocks, boards, bots, books, rules and review concepts. |
| D47 | 2026-12-22 | The desktop game layout is computed (`ui/game-layout.ts`): panel width, board size and a right padding fixed by the default width; CSS only stacks the phone layout. | CSS centring made a dragged panel grow in both directions; a computed right anchor makes the left edge the only moving one, and lets the analysis panel take the free width (two columns). |
| D48 | 2026-12-22 | Analysis background work waits for a quiet period after the shown position changes (`AnalysisService.QUIET_MS`): pokes, searches and the move explanations (queued, one at a time, shown move first). Explored positions are copies of saved snapshots (`GameSession.forkWith`), never replays. | Holding an arrow key must update the board at once; replays and explanation playouts were what blocked the main thread. |
| D49 | 2026-12-22 | Rule-found threats pass the turn on a copy (`insight/threats.ts`): mate in one and winning captures for the side that would move; used for mate threats, prophylaxis, zugzwang and allowed mates without engine lines. Only for two players with one action per turn. | Needs no engine, works for any pieces and movement; passing is meaningless elsewhere, so the concepts are skipped there. |
| D50 | 2026-12-22 | Built-in packs other than Standard do not depend on each other; shared definitions are copied under each pack's namespace. | Packs can be switched off independently (Examples is a learning aid, Challenges is play content). |
| D51 | 2026-12-22 | AI output goes through deterministic repairs (`authoring/repairs.ts`) only where one answer is right; everything else is left to validation and the user (apply anyway → editor). | Small local models make the same structural mistakes; fixing them without a model round is fast and exact, guessing would hide real errors. |
| D32 | 2026-12-16 | Saved games carry their profile (`meta.profile`); the library lists per profile and older saves are adopted once by the active profile. Statistics live in the profile and are counted once per game id. | Profiles are independent; deleting saves never changes statistics; reconnects and replays never count twice. |
