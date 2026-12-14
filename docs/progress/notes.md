## Current phase

**Phase 7A — started 2026-12-12 (Phase 7B planned, not started).** Phase 7 is split: 7A
(modularity verification and polish, in progress) and 7B (AI-assisted pack authoring through a
generated reference + validator — the option chosen — and animated main-screen games; planned
only, requirements R42.77–R42.84 not started). Delivered in 7A so far: UCI engines play
turn-order variants (Marseillais, random order) move by move with safe FENs; `turnLike` for
symmetry-aware movement conditions (guide §3); the piece-look editor (built-in shape / one image /
an image per player, with import); rematches that keep random sides; full strength shown as
`3190+`/`2850+` and an Elo slider that reaches its ends; engine matches watchable and reviewable;
analysis-engine choice; profile pictures from phones; editor deep search and hidden packs; `amend`
rule entries; player bars with picture, name and (Elo).

**Connection service (2026-12-11):** `worker/` on Cloudflare Workers free plan — connection
only, no game hosting (the static web-app hosting that was briefly published was removed at the
user's request): Durable Object signalling per code hash and a TURN pass endpoint that only issues
passes for a lobby with a connected host, with per-address and daily limits. Verified live before
the change: signalling and a relay-only TURN data channel work. The app joins by code through it
(`onlineRendezvous`, Settings → Friends toggle). Keys live outside the repo; pre-commit guard
installed. Redeploy only when the service changes (`worker/deploy.bat`).

**Phase 6 fixes after testing (2026-12-10, Phase 7 not started):** running clocks tick on every
device (display estimate from the turn's start on that device; the host still charges the
measured time); lobbies start locked with approval (knock banner); switchable lobby pastimes —
Territory (stars never adjacent, bursts chain, used stars replaced) and Knight rush on a chess
board — with instant local prediction for guests and timers that count down between updates;
shuffle-every-game keeps players ready (could block starting); chat clear (host: everyone, guest:
own view); opening a saved/finished/imported game no longer duplicates it (named saves still
continue in a new autosave); the saved-games "⋯" menu sits above other cards and closes on outside
clicks; a game opened already finished shows no result dialog. Then: Knight rush is the default
pastime; guests' quick moves are no longer refused (the host limits moves per second instead of
the gap between arrivals); predictions are scoped to the pastime and round; join/leave answer at
once; chess-board squares are not dimmed, coins and move hints are centred (capture rings on
coins); the lobby fits the window without page scrolling and seat rows wrap instead of
overflowing.

**Phase 6 improvements (2026-12-10, Phase 7 not started).** One reusable lobby code for all
friends: found on the same network by LAN discovery (desktop app: WebSocket listener + UDP
discovery with a hash of the code), by `code@address` (VPN overlays, forwarded port), or through
an optional self-hostable signalling relay (`npm run relay`); manual WebRTC code pairs remain the
fallback. Access: 24 h code expiry, per-device and global rate limits, approval, lock, kick with
ban (identity + token), new code invalidates the old one. Guests reconnect automatically. Host
migration: the next participant in join order who can host keeps a backup (sealed with a key held
by another participant when the game hides information) and takes over when the host is gone or
hands over; one host only. Online games are autosaved per player (own view for hidden games, review
only), counted once in statistics. Profile screen (menu and lobby): name, picture, colour, line,
statistics, recent games; lobbies identify players by a persistent random identity. Game options
(premoves and their cost — default 0.5 s —, takebacks, training aids) belong to the game: chosen in
setup, saved, synchronized, remembered. The lobby setup reuses the local setup components. Seat
eligibility (nobody/hidden players never seated) is shared by local setup and lobbies. Seat tools:
everyone can take/leave seats, host locks, shuffles (seated, everyone, chosen), swaps, fills bots
(chosen or random, with strength). The Territory grid game replaces the practice board and puzzles.

**Phase 6B — Private multiplayer: complete (2026-12-10). Phase 6 is complete; Phase 7 not started.**
Play with friends: a host lobby on the player's computer, joined with invitation/reply codes over
WebRTC (no server, account or built-in third-party service; optional user STUN/TURN servers);
avatars, names, statistics, ready/connection status, content-sync progress, gamemode/board/clock
previews, seat assignment with bot seats (Elo), spectators, chat in lobby and game, gamemode
browser, (since replaced by the Territory activity) while waiting, rematch with seat swap and gamemode changes
without reconnecting, reconnection keeping seats. The host's session validates everything and
sends per-player views (hidden pieces removed). Clocks are timed on each player's device and
charged by the host (latency not charged; increments, delays, timeouts, disconnection pauses).
Also: movement-rule animations (editor preview), advanced pass-through (min/max, type/tag/
condition filters; hurdler and spectre examples), opening-book choice with the extended
classical book as default. Guide: `docs/guides/multiplayer.md`.

**Patch 2026-12-10 (after 6A):** game-panel messages fade after the next move or 6 s (setting);
the "viewing an earlier position" banner only with debug information; the built-in engine avoids
repetition draws when ahead and converts won endgames; bot strength is an approximate Elo only
(levels removed; the built-in engine's Elo model is interpolated and its weakest settings blunder);
review explanations describe moves (captures, trades, forks, threats, rescues, development) and
never show evaluation numbers or winning chances; the movement editor shows computed distances;
starting-board/board-cell effects work; settings audit (`docs/audit/`). Audit decisions: unused piece
`colorSource`/`fixedColor`/`abbreviation` and variable `persistence` removed (old files still load),
`badges` merged into indicators, starting-board `fen` works, movement-rule `choices` and piece
`animations` implemented.

**Phase 6A — Persistence, game history and content sharing: complete (2026-12-09).**

Phase 6A: autosave after every move, named saves, Continue (last unfinished game), a Saved games &
replays screen (filters, search, previews, rename, export, delete, import), undo/redo in local and
test games, position comments (saved, shown, exported to PGN), import/export of game files (the
documented `modular-chess/game` format), PGN (with comments) and FEN, `.mcpack` content-pack
archives with custom dependencies (bounded, path-safe, never over built-in packs), local profiles
with avatars and statistics. Saves carry their rule snapshot and are verified by replay on load.
Also in this phase: piece indicators now render on the game board (the board had its own look
builder without indicators), variables declared inside piece/player definitions are instantiated
for starting, created and transformed pieces, and the built-in engine gained a transposition table,
late-move reductions and check-aware quiescence (tactical regression tests at level 10).

**Phase 5 — Editor: complete, with the refinements below (2026-12-06) and patch 2 (2026-12-08).**

Phase 5 refinements: the editor can be used without memorising JSON, ids or bindings — logic
summaries with execution order, searchable type pickers showing parameters/examples/usages,
a visual expression builder with binding autocomplete (types and meanings, event payloads, loop
variables, parameters, ability targets), argument editors for reusable logic, typed variables, a
turn-order editor, tab management, pack rename/duplicate/delete with reference updates, composable
examples, Run last test, and responsive test/analysis layouts. JSON stays available everywhere and
both views edit the same document losslessly.

**Phase 4 — Engines and play modes: complete (verified 2026-12-05, final fixes the same day).**

Final Phase 4 fixes: engine assistance governed by gamemode `assistance` (off in live Standard
Chess) and user settings, always permitted in analysis mode; vertical evaluation bar for the
displayed position (outdated analysis cancelled); move-quality icons on the moved piece;
strongest compatible engine for analysis at full strength; Elo 0–3600 with native / estimated /
maximum labels and an engine-data approximation policy; exact Elo entry; consistent `icon`
property and pack image files for assets; Fairy-Stockfish full/partial/unsupported compatibility
with validated suggestions and built-in fallback.

Phase 4 completion: engine fixes (no thinking after the game ends; no-legal-action policy; fork
isolation of rule services), built-in engine in a worker with quiescence/ordering/MCTS,
Fairy-Stockfish with JSON → variants.ini translation, Elo/max-strength settings with an
approximation policy, consolidated bot profiles and challenge bots, all move-selection
strategies, dynamic difficulty, move quality and evaluation, game analysis, rule engine
requests, playback controls, engine matches (UI + CLI); content: generated IDs, tag selectors
and tag groups (tag-based castling, promotion, insufficient material, ability grants), gamemode
icons and recolourable piece art, protected built-in content with restoration.

Phase 4A: `src/engines/` — provider interface (`EngineProvider.analyse` → ranked actions in
centipawns/mate from the requester's view), data-driven compatibility gating, generic engine
(iterative-deepening alpha-beta over the session's own legal actions: moves, drops, abilities,
custom terminal conditions; material/mobility/threat/safety/objective heuristics as data), UCI
adapter (Stockfish 19 lite WebAssembly: Web Worker in browser/Electron, in-process in Node;
MultiPV, Skill Level, UCI_Elo, Chess960 castling mapping, moves that do not map to a legal action
are rejected), bot profiles (difficulty curves, limits, best/random/top-N/weighted selection,
seeded randomness, think delay), `BotRunner` (async, cancellation, timeouts with legal fallback,
stale-result rejection). Setup: per-player Human/bot selection with difficulty slider, swap and
random sides, incompatible bots disabled with reasons. Game: bot indicator, pause/resume, bots act
through the same validated path as humans; multi-premoves run against engines. Reserve pieces
are drawn as pieces and can be dragged or clicked onto legal squares; reserve and board
selections are mutually exclusive.

Phase 3 (3A, 3B, 3C) — Playing interface: complete (verified 2026-12-04).

Phase 3C: premoves only in engine/online games; clocks start after the first move (configurable
per clock definition); in-game tabbed settings; compact auto-following move list; separate
time-control card; texture/background/terrain/avatar/font/sound/music/icon assets; ability
cooldown display; verified that a user content pack (piece with asset art, holed board,
starting position, clock, theme, parameter, displayed variable) works without code changes.

Phase 3B changes: Cburnett piece set (recolourable); premove chains with future-position
preview; animated board rotation; click-to-inspect; viewport-fitting game layout with button
hierarchy (primary/secondary/ghost/danger/icon); redesigned setup (mode cards, mini-board
preview, grouped time-control chips) and main menu.

## Phase 3A exit criteria

| Criterion | Result |
|---|---|
| Playwright e2e: full local game, promotion, castling, premove, arrows | `e2e/play.spec.ts` (15 tests: checkmate game, indicators/selection/illegal drop, castling, promotion popup + underpromotion, premove executed, premove cancelled when illegal, arrows/highlights, keyboard input and board cursor, clocks, King Capture, draw/flip/history, settings persistence, packs, reserves/abilities) |
| Standard Chess, King Capture and Chess960 playable in the app | e2e tests above; `e2e/electron.spec.ts` starts the Electron app and plays a move |

What runs today:

* `npm run app` (Electron desktop app) or `npm run dev` (browser): main menu, play setup
  (gamemode, starting board or FEN, clock, generated gamemode settings, seed, player names),
  game screen, settings, content packs, documentation.

* `npm run check` — typecheck, all automated tests, content validation (all green).
* `npm run perft` — perft suite on 7 reference positions (worker threads). `-- --max-nodes 1e9`
  includes the large depth-5 counts.
* Standard Chess, King Capture and Chess960 are fully playable through `GameSession` (submit by
  SAN, key or from/to; choices; draws, claims, offers, resignation, clocks; FEN and PGN).

## Phase 2 exit criteria

| Criterion | Result |
|---|---|
| Perft, initial position, depths 1–5 | 20 / 400 / 8,902 / 197,281 / 4,865,609 — all exact (depth 5 in 33.5 s on 2 cores) |
| Kiwipete and other reference positions | Depth 4 exact on all 7 positions; depth 5 exact on position 3 (674,624), position 4 and its mirror (15,833,292 each), position 5 (89,941,194), position 6 (164,075,551), Kiwipete (193,690,690) — all exact |
| §40 standard-chess cases | `tests/integration/standard-chess.test.ts` (pins, check, double check, mate, stalemate, en passant incl. exposing the king, castling rights/through check/occupied, promotion/underpromotion, 3/5-fold, 50/75-move, dead positions, clocks, offers, resignation, SAN/FEN/PGN) |
| King Capture to every terminal condition | `tests/integration/king-capture.test.ts` (king captured, no legal action, repetition, 50/75-move, time-out, resignation, agreement) |
| §40 modularity tests | `tests/integration/modularity.test.ts` + systems, catalogues, rulesets, effects, control/clocks, primitives |

## Milestone log

* **Phase 5 patch 4 (2026-12-09).** Effect modifiers are typed primitives ("modifier" category,
  `src/effects/modifiers.ts`) with all their options; `appearance` and `visibility` modifiers are
  now drawn. Gamemode Test uses the starting board chosen in the overview. Inheritance: editor
  card (Override / Remove with `$delete` / Restore), New → "Inherit instead of copying". Test mode
  piece detail (value breakdown, modifiers, moves, JSON) and All variables. Built-in engine: no
  royal-loss shortcut (only the gamemode's end conditions decide; royal material counts);
  King Capture / King of the Hill triggers `includeSimulated`. Piece `appearance.indicators`
  (variable text, conditional images; `pieceAppearance` context). Failed actions: triggers name
  themselves, sessions record `lastFailure`, the log/notice/Why? tab explain undone moves.
* **Phase 5 patch 3 (2026-12-09).** Editor text never runs past the right edge (column flex
  containers no longer wrap — a wrapped column line grew to its widest child; summaries, titles,
  help, picker details, reference ids and palette names wrap; boards fit the width at ≤ 100 %).
  Gamemode `pieceValues` (value / multiplier by piece selector) and effect `materialValue`
  `set`/`multiplier`, used by every evaluation; fixed-value engines are incompatible with them.
  Player `display` (hidden, showName, showCapturedPieces, piecesCountAsCaptured). Review browsing:
  analysis starts after a short pause instead of synchronously, and replays use checkpoints.
* **Phase 5 patch 2 (promotion replay, new-game browser, regions, piece styles, examples) — 2026-12-08.**
  Promotion analysis bug (reproduced first by `e2e/promotion-review.spec.ts` and
  `tests/integration/promotion-review.test.ts`, failing before the fix): a promotion played through
  the board was recorded with the base action's key (no `=piece`) plus a later choice, and replays
  submitted only the key, so every position after a promotion "could not be rebuilt" (Standard and
  Explosive, queen and under-promotions). Records now carry the canonical key and `choiceSequence`;
  `GameSession.replayRecord` is used by analysis, reload and branches; exploring a branch resolves
  the promotion choice. The "no bestmove after stop within 3 s" message was a separate engine issue
  (a WASM search that cannot be interrupted): the adapter now restarts the engine. `exactly`
  condition black screen (reproduced by `e2e/exactly.spec.ts`): required fields were initialised as
  `""` and the summary threw while rendering; fields now start with values of their type, summaries
  tolerate half-configured nodes, and error boundaries wrap screens, documents, cards and single
  fields (with *Try again* / *Edit as JSON*). Lexical scopes (`src/content/scopes.ts`) shared by
  validation and autocomplete fix `forEach` `as` names flagged "not available here". New-game
  screen: search, categories (`gamemode.category`, manifest `gamemodeCategory`), tags and starting
  board cards. Player `pieceColors.style` (auto / light / dark) chooses the recoloured drawing;
  Player Regions (roles) card and board Region tool explain and link
  definition, assignment and use. Switched-off packs: identifiers and an Enable pack banner;
  Standard has no switch. Parameter examples everywhere (validated by
  `tests/integration/editor-examples.test.ts`).
* **Phase 5 patch (analysis, engines, packs, rules, editor search).** Review analysis: a
  stale abort listener in the UCI adapter made every cancelled-after-completion search wait 3 s
  for a "bestmove" that never came, and the sweep of earlier positions kept being cancelled by the
  displayed position's deeper search, so historical positions (e.g. after a promotion) stayed
  unevaluated and were shown as 0.00/depth 0 and misclassified; fixed both, and missing or failed
  analysis is now "no evaluation" (never 0.00, never classified); resignation/time results no
  longer replace the final position's evaluation. Explanations name concrete consequences from the
  engine's lines. Built-in engine: a rejected action is never resubmitted (bounded recovery); the
  engine now ends a move whose piece a capture reaction removed (cause of the Explosive Captures
  rejection loop; the example's explosion now runs after the move). Player eliminated on their
  turn hands the turn on (multiplayer). End-condition and trigger contexts expose only real
  bindings (`$opponents` added; `game.ended`/`player.eliminated` payloads extended);
  `outcome.players` is type-checked. Packs: any pack but the required Standard Chess can be
  switched off (remembered; dependants follow); generated ids normalise file names; draft
  validation reads binary assets correctly. Player `controller` documented and used by the setup.
  Editor: Ctrl+F/Ctrl+H (visual with reveal/highlight, JSON via the code editor), compact nested
  blocks, optional ids. Also fixed: the JSON code editor never started for kinds with nested
  primitives (infinite recursion building its schema; the plain-text fallback was shown).
  Escape opens the in-game settings (pass-and-play clocks pause); evaluation-bar labels fit.

* **Phase 5 refinements (understandable logic).** See "Current phase". Engine change:
  `player.checked` is emitted after every move for each other active player left in check
  (only when a trigger listens), so Three-check-style rules work as content. Known limits: the
  expression builder offers the field catalogue's fields for typed bindings; untyped values
  (`any`, `object`) can still take any path. Turn-order previews show the written sequence (random
  modes are shuffled during play). Collapsed state of nested expression blocks is not kept per tab.

* **Phase 5B (Phase 5 complete).** Specialised editors: movement (direction grid, presets,
  behaviour, jumping, copy from pieces), board (cells, regions, terrain, blocked, colour, portals,
  validation), starting position (palette drag and drop, tools, FEN), condition builder, trigger
  WHEN/IF/THEN with test, control state machine, clock preview, bot test bench with "why". Test
  mode (§32): inspector with editable variables, event log with action-chain stepping, move/result
  explanations, trigger history, controller switching, rewind, seeds, manual triggers/actions,
  condition tests, simulations; modified games are marked as sandboxes. Editor: folder tree with
  context menus, drag and drop, cut/copy/paste (ids kept), safe reload, asset browser/import,
  library and templates, persistent collapsible sections, themed dropdowns, naming fixes, real
  piece appearance in icons. Known limits: undo in test mode is a replay (rewind), not an
  in-place undo; simulations use random moves only.

* **Phase 5A (editor core, review analysis).** Content editor with visual (schema-driven,
  lossless) and JSON (Monaco) editing, file operations, gamemode overview and Test Gamemode
  sandbox, piece appearance and movement test. Review: three engine lines with continuations,
  progressive depth, variations without changing the game, Book marks, explanations consistent
  with marks. Fixed: UCI engines answered "isready" during a stopped search, so its late bestmove
  and info lines were read as the next search's result ("Engine move e3c5 is not a legal action
  here"); searches now wait for the stopped search's bestmove. Phase 5 split into 5A/5B.

* **Phase 4 patch (Elo, openings, appearance, examples, move quality).** Bots now play the
  engine's own `bestmove` (native Elo limiting had been bypassed — bots played at ~full strength).
  Below-native strength = native minimum + deliberate mistakes strictly worse than the engine's
  choice. Built-in engine: target Elo through a measured level→Elo table. Elo labels:
  native / calibrated / estimated / maximum. Opening books (`opening_book` kind, weighted, seeded;
  classical book for Standard Chess and equivalent gamemodes) and opening variety (near-best window).
  Best-move arrows (`assistance.suggestions`, setting 0–3). Move quality on winning chances with
  Brilliant/Great/Forced and reliability guards. Explicit `appearance.glyph`, fill/outline/detail
  colours per player, player `pieceColors`. Examples: tag group, partial compatibility (Ghost Rooks),
  opening books and opening bot settings, player colours; docs list where each example lives.

| Date | Milestone | Verification |
|---|---|---|
| 2026-12-02 | 1.1–1.8 Foundation (architecture, core, content pipeline, expressions/variables, board/state, movement, events, standard + examples packs) | Phase 1 tests |
| 2026-12-02 | 2.1 Conditions (58 primitives as macros over expressions, parameterised definitions) | `conditions-catalogue.test.ts` |
| 2026-12-02 | 2.2 Actions (72 primitives, transactional executor, placement policies, `onFailure`) | `actions-catalogue.test.ts`, `systems.test.ts` |
| 2026-12-02 | 2.3 Triggers (events/checkpoints, priority, scope, limits, cooldown, every, once, recursion, simulated opt-in, runtime toggles) | `systems.test.ts`, `modularity.test.ts` |
| 2026-12-02 | 2.4 Effects (14 modifier kinds, 8 duration units, stacking, conditions, removal, expiry events, hooks) | `effects-modifiers.test.ts` |
| 2026-12-02 | 2.5 Abilities (targets incl. multi-stage, costs, cooldowns, uses, phases, turn consumption) | `systems.test.ts`, `rulesets.test.ts` |
| 2026-12-02 | 2.6 Rulesets, threat maps, legal-action levels 1–5, royal-safety modes, action filters | `rulesets.test.ts`, `standard-chess.test.ts` |
| 2026-12-02 | 2.7 Control state machine (orders, phases, transitions, extra/skipped turns, team turns, simultaneous) | `control-clocks.test.ts`, `systems.test.ts` |
| 2026-12-02 | 2.8 Clocks (none/countdown/Fischer/delay/Bronstein/hourglass, stages, move limits, team, pauses) | `control-clocks.test.ts`, `systems.test.ts` |
| 2026-12-02 | 2.9 `GameSession` pipeline | all integration tests |
| 2026-12-03 | 2.10 Standard Chess content; 2.11 King Capture by overrides; 2.12 FEN/SAN/PGN; 2.13 Chess960 generator | `standard-chess`, `king-capture`, `chess960` tests |
| 2026-12-03 | 3.x Playing interface: Electron + React/Vite renderer, SVG board, original vector piece set, themes/assets, synthesised sounds, animations, premoves, annotations, clocks, history, reserves/abilities, settings, menu/setup/packs/docs screens | `tests/unit/ui`, `e2e/*.spec.ts` |
| 2026-12-05 | 4 completion: Fairy-Stockfish, strategies, dynamic difficulty, analysis, matches, tags, generated IDs, built-in protection | `engines.test.ts`, `content-phase4.test.ts`, `e2e/engines.spec.ts`, `e2e/electron.spec.ts` |
| 2026-12-04 | 4A Engine providers (generic search, Stockfish WASM over UCI), bot profiles, bot runner, engine play in setup/game UI, reserve drag-and-drop | `engines.test.ts`, `e2e/engines.spec.ts`, `e2e/electron.spec.ts` |
| 2026-12-03 | 2.14 Perft suite; 2.15 performance (≈150–300k leaf nodes/s per core with full generic legality, up from ~4k positions/s) | `npm run perft`, `standard-chess.test.ts` |
| 2026-12-09 | 6A Saves/autosave/Continue, saved-games screen, undo/redo, comments, game/PGN/FEN import-export, .mcpack archives, profiles; board indicators; inline variables; engine search | `save-restore.test.ts`, `import-export.test.ts`, `archives.test.ts`, `persistence-store.test.ts`, `controller-undo.test.ts`, `board-indicators.test.tsx`, `piece-variables.test.ts`, `engine-tactics.test.ts`, `e2e/saves-6a.spec.ts` |
| 2026-12-10 | Patch: notices, engine repetition/conversion, Elo-only strength, move explanations, computed distances in the editor, start effects, settings audit; FEN starting boards, movement choices, piece animations, badges→indicators, removed unused fields | `engine-tactics.test.ts`, `engines.test.ts`, `review.test.ts`, `start-effects.test.ts`, `starting-fen.test.ts`, `move-choices.test.ts`, `content-fixups.test.ts`, `piece-animation.test.ts`, `e2e/audit-fixes.spec.ts` |

## Test results

See the summary line written by the last `npm run check` (all files passing; perft depths 1–3 on
all reference positions and depth 4 on position 3 run in `npm test`; depth 4–5 via `npm run perft`).
2026-12-10 (end of Phase 6): Vitest 52 files / 489 tests passed; Playwright 71 passed (including
two browser profiles connecting over WebRTC with invitation codes, playing, chatting and a
rematch); `tsc --noEmit` clean; content validation 0 errors.

## Known limitations and open items

* Saved games store the full rule snapshot, so a save of a large
  gamemode can be a few hundred KB.
* PGN import keeps the main line and its comments; variations and NAGs are dropped.
* Engines: the built-in engine is a generic search over data-driven rules (≈1–3k positions/s), so
  it is far weaker than Stockfish; MCTS samples random rule outcomes but there is no explicit
  expectiminimax over chance nodes. Fairy-Stockfish translation covers leap/ray/hop/lame-leaper
  movement, standard rules, King Capture and drops — anything else (abilities, triggers, effects,
  pass-through, computed ranges, holes, wrapping, >2 players) falls back to the built-in engine.
  Crazyhouse demotion of promoted pieces differs (our rules keep them; Fairy-Stockfish's search
  assumes demotion — only its evaluation is affected). Fairy-Stockfish needs cross-origin
  isolation in browsers (provided by the bundled web server and Electron).
* Elo: native ranges (Stockfish 1320–3190, Fairy-Stockfish 500–2850) use the engine's own
  limiting and its `bestmove`. Benchmarked (small samples, wide intervals — see engines-and-bots
  guide): Stockfish 1000–1319 and built-in levels 5–9 are "calibrated"; below 1000 and above the
  native maximum are "estimated" (700 vs 1000 was not clearly separated in 12 games; 3400 vs 3190
  and Fairy-Stockfish's below-range policy were not benchmarked). Ratings are relative to
  Stockfish's UCI_Elo scale, not to human rating lists.
* Partial Fairy-Stockfish play ignores the listed mechanics: it never proposes ability actions or
  rule-specific moves the variant lacks, and its evaluations can be wrong where those mechanics
  matter (marked ≈). Illegal suggestions are discarded; the built-in engine answers if none remain.
* Analysis of earlier positions replays the game from its start; games whose history needs
  pending random choices may stop replaying early.
* Move quality needs the analysis engine to evaluate each position; very fast play can leave
  moves unclassified until "Analyse game" (which replays the game — games with pending random
  choices may stop replaying early). (Saved games reuse the same replay.)
* Challenge "capture every piece before mating" is approximated (capture-first strategy).
* Premoves are off in local pass-and-play and on against engines (verified end to end).
* Interface icons cannot be replaced by assets; asset-defined animations and particle effects
  are not supported. English only.
* The renderer's Content-Security-Policy allows `unsafe-eval` (Ajv compiles schemas) and
  `wasm-unsafe-eval` + same-origin workers (bundled Stockfish).
* **Dead positions** are detected for insufficient material only (K vs K, K+minor vs K,
  same-coloured bishops). Blocked-pawn fortresses and other rare dead positions are not detected,
  so complete FIDE dead-position compliance is not claimed.
* Searches (`perft`, `applyForSearch`) skip history, position keys and end conditions, and
  committed-only triggers do not fire during simulations (by design: triggers opt in with
  `includeSimulated`).
* Royal-safety mode `one` protects the primary royal (the first created).
* Visibility (hidden information) is enforced for pieces in multiplayer views; hidden variables
  remain part of the state guests receive, and local pass-and-play shows everything.
* Multiplayer: no relay or TURN server is provided (some networks cannot connect directly; the
  optional relay must be run by the players); clock times are measured on players' devices and
  trusted by the host; connections made with manual code pairs cannot be redialled automatically;
  host changes need the next host reachable by the others (LAN or relay; not `code@address`);
  a hidden-information game cannot migrate without a third participant holding the key; no
  takebacks online; browsers cannot host by code without a relay.
* The time-out rule against insufficient material uses the `cannot_mate` condition (the opponent
  has only a king or a single minor piece), the usual practical approximation.
* Schema migrations: framework only (schemaVersion 1 is current).

## Web version on GitHub Pages (2026-12-11)
- `.github/workflows/pages.yml` builds (`npm run build:web`) and publishes `dist/renderer` on every push to master/main, after typecheck and content validation. Verified from a clean `npm ci` copy.
- `src/platform/web/public/coi-sw.js` + `isolate()` in `src/platform/web/main.tsx` give cross-origin isolation on header-less hosting (one reload on first visit); tested on a sub-path static server: `crossOriginIsolated` true, app renders. Falls back to rendering without it if service workers fail.
- Guide: docs/guides/web-version.md. User still has to set Settings → Pages → Source: GitHub Actions and push.

## Phase 6 fixes (2026-12-11, second round)
- Lobby: the "…" next to players was the not-ready chip; it now reads "not ready" and a real ⋯ button opens profile + host actions (make host, kick = may rejoin, ban, remove offline players), with confirmation. `LobbyHost.kick(id, ban)` already supported both.
- Knight rush / Territory: moves carry a sequence number; the host acknowledges every handled move (applied or refused) in `ActivityView.acks`, and the device drops exactly those predictions in order (previously: matched by cell with a 1.2 s expiry, which rolled back fast moves). Host pace 10 moves/s, client 120 ms.
- Online games attach the analysis engine on each device: spectators get live aids (lobby option `spectatorAids`, default on), everyone reviews after the game. Aid chips in the options editor are always clickable.
- A host change no longer pulls a player who went to the lobby back to the game screen (same game id).
- In-game chat has 🧹 clear (shared `useChatLines`).
- `BackButton`/`ScreenHeader` (src/ui/BackButton.tsx): one back control, top-left, on every screen.
- Dependencies: vitest 3 → 5 (fixes 2 critical tinypool + 1 moderate @vitest/mocker advisories), patch updates; `npm audit`: 0 vulnerabilities (app and worker).
- (later, user feedback) Spectator aids are now a full aids card (same three switches) above the players' aids, stored as `GameOptions.spectatorAids` (object | null; old yes/no read as all/none); they never change the players' aids. The game-option switches now draw their toggle track (they had none, so they read as plain text).

## Phase 6 fixes (2026-12-12)
- New game screen: the page no longer scrolls; the gamemode list scrolls inside its box (categories and tags on one sideways-scrolling line each, compact starting-position cards, 2-line description).
- Game screen: the back button has its own column left of the board (board width accounts for it), so it never covers player names (was absolutely positioned on wide screens).
- Board coordinates: rank labels on the first existing square of each visual row, file labels on the last existing square of each column (boards with holes or non-square shapes).
- Rule entry `amend` (src/rules/compile.ts `applyAmendments`): targets `rules` (keys), `rulesets` (all entries of those files) and `triggers`; `when` gates (RulesEngine.enabled → gateHolds, cache keys include gate results; plain movement fast path off when movement entries are gated); `set` merges properties. Ruleset-activated triggers of an amended `triggers` entry are gated through TriggerSystem extra conditions. Fairy-Stockfish reports gated rules as approximations.
- Editor: Find in all files (bottom tab, Ctrl+Shift+F; `EditorWorkspace.findEverywhere`), clicking a hit opens the definition with its find bar on that match (SearchBar `initial`). Hidden packs (`src/ui/editor/hidden-packs.ts`, localStorage) are left out of the tree, deep search and suggestions (RefPicker, Monaco completion, piece palettes, expression variables, library, new-definition sources).

## Phase 6 fixes (2026-12-12, afternoon)
- Engine matches: `runMatch` gained `onStart`/`onMove`/`pace`; MatchScreen keeps a spectator GameController per game (`ControllerOptions.spectator`: no moves, no takebacks) and shows it in the full GameScreen (built by App via `renderGame`), following the live game or reviewing finished ones (analysis attached on review, with a replay so lines can be explored; games stopped by the move limit are reviewed via `startAnalysis`).
- Analysis engine override: `settings.analysisEngine`, `analysisEngineChoices`, picker in the engine-lines header; `attachAnalysisTo` re-attaches (controller unsubscribes the previous service).
- Player bars: side (colour) | square picture, name, (Elo) for bots (`Max`, `≈` estimated); seat names for bots default to the profile name.
- Stockfish/Fairy-Stockfish: no offered Elo above the native UCI_Elo range (3190 / 2850); the next step is Max (no limit).
- Profile pictures: `pickFile` keeps its input in the page (mobile browsers dropped detached inputs), accepts `image/*`; `imageToAvatar` decodes with createImageBitmap (orientation, large photos) and always reduces to 128×128 PNG; the Library's profile editor used the raw file (failed over 150 KB) and now uses it too.
- Editor pack hiding: eye icon in its own column (no overlap).

## Phase 7A start (2026-12-12)
- Bot strength: full strength badge = offered top + "+" (`eloBadge`); Elo slider step 10 so it reaches the top (3190 was unreachable with step 50).
- Rematch: `PlayConfig.randomSides` (base controllers, seats, side names) + `rematchConfig` (draws sides again); Rematch / New game… in the result dialog and side panel (Rematch only once a game is over); setup restores random sides. Online hosts: rematch follows "random seats every game" ("same" mode lets the start shuffle).
- Engines and turn order: `turnOrderFit` (fairy.ts) — controls that only change who moves next are partial approximations for Stockfish and Fairy-Stockfish; `uciSafeFen` drops an en-passant square the mover cannot use; positions with the waiting player in check are refused (the fallback engine plays them). Fairy translation ignores a king-capture trigger when kings are royal (standard victory now includes it).
- `turnLike` expression operator + movement `when` description; guide section with a xiangqi-horse example; test compares a leap+condition horse with the path Horse.
- `PieceLookEditor` card in the piece editor (writes appearance.glyph / asset / assetsByColor).
- Phase 7B recorded in PROJECT_SPEC §42 and ROADMAP (not started).

## Custom piece shapes (2026-12-13, Phase 7A)
- New definition kind `glyph` ("Piece shape", folder `glyphs/`): `light`/`dark` SVG drawings with `{B}` `{L}` `{D}` slots; `appearance.glyph` accepts the six built-in names or a glyph id. `standard:glyph/*` hold the Cburnett drawings for copying; built-in pieces keep their own untouched code path (rendered markup pinned by `tests/unit/ui/standard-pieces-look.test.tsx`).
- `src/ui/glyph-trace.ts` traces one or two pictures (transparency or automatic background removal, automatic body/line split, framing kept or enlarged, corner-preserving curves); checked visually by tracing rasterised built-in pieces back (near-identical) and by unit/e2e tests.
- Editor: "Make from pictures" card on piece shapes with a colour/drawing preview; a shape picker (built-in + pack shapes) for appearance.glyph; image fields have **Upload…**; Appearance always shows Glyph and Asset. The "How the piece looks" card (one image was broken: choosing it reverted the choice) was removed.
- Pack SVG (assets, shapes) is drawn through `safeSvg` (scripts, handlers, external links removed).

## Phase 7A completion (2026-12-13)
- **Reserve type of captured pieces:** `capture.reserveAs` (movement capture objects, and the `capturePiece` / `toReserve` actions): `"current"` (default, unchanged), `"original"` (type before the first transformation) or an expression (`$capturedPiece` as it stood, `$capturingPiece`, `$player`; null = unchanged). Worked out before the capture, applied in `piece-ops.ts` (`applyReserveType`, recorded in `transformations` with `cause: "reserve"`). Piece fields `originalType`, `previousType`, `transformed`, `transformations`. Built-in Crazyhouse uses `"original"`; new example *Loop Crazyhouse* (`loop_drops`) uses `"current"`. Fairy-Stockfish: `~` after promoted pieces in the FEN for Crazyhouse, `dropLoop = true` for Loop Crazyhouse, computed types approximated. The editor shows `reserveAs` as a choice of the named values or *computed…* (an expression).
- **`modifyMovement` `set` merges objects one level deep** (`patchRule` in `rules/engine.ts`): Crazyhouse's capture patch had replaced en passant's capture target (en passant was not legal in Crazyhouse). The built-in rule sets now leave `target` out.
- **Repetition key:** transformed pieces (`~`) and piece effects count (an ability-heavy game had been auto-drawn by "repetition" after freezes).
- **`rotateAs`** replaces `turnLike` (alias kept, hidden from the palette). `CheckApi.fact` + `ExpressionContext.facts`: the movement context gives the enclosing rule's vectors after symmetry, so `rotateAs(…, to: $vector)` is a coordinate (no warning) when every vector is a turn of `from`; literal pairs are folded; genuinely nullable uses still warn (safe form: `coalesce`).
- **Challenges pack** (`content/builtin/challenges`, generated once from a script, data only) and `tests/integration/challenges.test.ts`.
- **Effect visibility** (`visibility: owner | none`) filtered in `viewFor` and the in-game inspector (`effectVisibleTo`).
- **Performance:** `tools/bench-variants.ts` (`npm run bench:variants`, writes `docs/audit/performance.md`); stepping attack test for wrapped boards (`steppableTopology`), compared with full generation in a test.
- **Editor drafts:** saving a definition with errors asks *Save anyway* / *Keep as draft* (`.drafts/<file>` in the pack; `saveDraft`, `restoreDraft`, `discardDraft`, `errorsIn`); a bar offers the draft when the file is opened.
- **Accessibility:** board cells announce owner and piece name; `e2e/accessibility.spec.ts` checks accessible names and phone-width layouts.
- Editor examples reference standard content first (`preferredRef`).

### §43 acceptance criteria (Phase 7A verification)
All 30 criteria verified: R43.1–R43.27, R43.29 and R43.30 tested (evidence in the requirement table), R43.28 (documentation) implemented. New this phase: R43.21 (error-recovery test), R43.29 (challenges pack), R43.30 (architecture test), R43.9/R43.10 (variables and randomness exercised by the challenges).

### Known limitations (after Phase 7A)
- Ability visibility is not interpreted (R34.6); the per-cell `visibility` field of boards stays reserved — fog of war is the `visibility` rule entry.
- A single definition cannot be shared on its own — packs (with their custom dependencies) are the unit of sharing (R36.23).
- Bots read the full game state even in hidden-information games (R34.13).
- Interface language is English only (R39.19).
- Phase 7B (AI pack-authoring files, animated main screen) not started.

## Phase 7A fixes (2026-12-13, user request)
- **Visual editor:** `FreeValue` / `KeyValueEditor` (src/ui/editor/FreeValue.tsx) replace raw JSON boxes for open-ended values (kind chooser; JSON stays one option); `x-patch-of` patches (modifyMovement / amend `set`: union of a category's fields + custom keys); `let` bindings (names + expressions, later ones see earlier names; `in` sees all); object literals in expressions; tuples; inline region references; `x-condition-body`. Ruleset `variables` use the variable-declaration schema. Unknown keys are edited visually. Test: no built-in definition renders a raw JSON box (`tests/unit/ui/editor-forms.test.tsx`).
- **List parameters given as one expression** (e.g. `choice.values` = a filter) were shown empty (the editor only read arrays): exprList parameters now switch between items and one list expression, shown read-only too.
- **Seeds:** the configured seed (setup, kept as typed, empty = random) and the runtime seed (saved in `setup.seed`, shown under the game tools, kept when resuming) are separate; rematches and new games draw new seeds; online games already drew one per game.
- **Visuals:** `visual` definition kind, `showVisual` action, effect/ability `visual`; `format`/`describe`/`notNull` operators; session `presentationLog` (ply + seq); controller `activeVisuals`, replays on stepping forward; `BoardVisuals`/`VisualCards`/`VisualPreview` (src/ui/Visuals.tsx); host forwards visible visuals with each update; setting *Game visuals* (all / calm / off).
- **Fog of war:** `visibility` rule entry; `RulesEngine.fog()` / `visibleCells(player, state?)`; `hiddenPieces`, `fogCells`, `visualVisibleTo`; Board fog overlay, hidden pieces, last-move and move-list masking.
- **Interactions:** `interaction` on movement rules (compiled into candidates) and abilities; Board routes right-click / long-press / hint buttons (`interactionOf`, `pieceAbilitiesAt`); annotations unchanged when nothing applies.
- **Challenges corrected:** Fog of war (dark chess, sight by moves or distance, overlay option), Horde (first-rank double steps), Progressive (Scottish: unlimited series, check ends it, optional cap), Peaceful race (pawn side-steps option: head-on blocked pawns can pass), Dice chess (1–3 rolls with repeats, shown in a pop-up and the display), Event chess (exact pop-ups + highlights), Trojan knights (open-the-horse ability on right-click), Sniper bishops (secondary shot with projectile), Blinking knights (secondary blink), Coin toss (coin flip), visuals for most challenges and explosive captures. Other challenges reviewed: no canonical rules exist for most (they are inspired by challenge videos/ideas), descriptions now match behaviour.
- **Engines:** contempt (default 20 cp) for draws and repetitions; gamemode `engineEvaluation` (Multiplying pawns: contempt 120 — the capture loop dxe6 fxe6 repeated positions).
- **Pieces:** `startCell`.

