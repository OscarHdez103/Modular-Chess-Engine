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
 L6  ui/  editor/                      (DOM allowed; never authoritative)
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
│   ├── content/       schemas (TypeBox), pack manifests, loader, registry, resolver, snapshot compiler, migrations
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

### 8.2 Interfaces still to come

```ts
interface Controller { id; kind: "human" | "bot" | "remote" | "automation"; requestAction(view, legal): Promise<GameAction> }  // Phase 3/4
interface EngineProvider { capabilities(); supports(snapshot, state); analyse(request, signal): Promise<AnalysisResult>; dispose() } // Phase 4
```

The UI, editor, bots and network server all talk to a `GameSession`; none of them mutate state.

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
