## Current phase

**All phases complete (Phase 7B finished 2026-12-16).** Phase 7B delivered both AI pack-authoring
systems on one generated knowledge (`src/authoring/`): the downloadable kit — reference,
instructions and the standalone validator `mc-validate.mjs` (`docs/ai/`, `npm run ai:kit`) — and
an in-app local AI (node-llama-cpp in an Electron utility process, or an OpenAI-compatible local
server) that writes, validates, repairs, proposes, applies/rejects/undoes and refines packs. Also:
the animated main-screen board, cell appearances, pointer recovery for arrows, parameter selection
lists, profile-specific saves with detailed statistics, the projectile fix and readable
notification durations. Phase 7A (modularity verification and polish) completed 2026-12-13.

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
- Zugzwang is recognised when every move of the opponent lets the other side mate or win material at once (rule check, up to 16 moves and 10 pieces); slower zugzwangs (e.g. king and pawn races decided several moves later) are not named. Threat-based concepts need two players with one action per turn.
- Optional gamemode extensions are offered in local games and the analysis board; online lobbies apply additions only.
- Ability visibility is not interpreted (R34.6); the per-cell `visibility` field of boards stays reserved — fog of war is the `visibility` rule entry.
- A single definition cannot be shared on its own — packs (with their custom dependencies) are the unit of sharing (R36.23).
- Bots read the full game state even in hidden-information games (R34.13).
- Interface language is English only (R39.19).
- Phase 7B completed 2026-12-16 (see below).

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


## Phase 7B (2026-12-16, user request)
- **Shared knowledge** (`src/authoring/knowledge.ts`): kinds and fields from the definition schemas, primitives from the registries (movement, rules, actions, modifiers, regions, placement), conditions, operators (parameters, result types, examples), contexts and bindings, object facts, events, loaded packs and their definitions, examples; a fingerprint names a generation. `reference.ts` renders the reference and instructions; `retrieval.ts` picks sections for the local AI. Tests: the shipped reference equals a fresh generation; new registry entries appear without edits (`tests/integration/ai-kit.test.ts`).
- **Validation** (`validate.ts`): the app's loader over the built-in packs (read-only) + given packs, then every gamemode started and played 12 random actions. `bundle.ts` reads JSON bundles, plain zips and .mcpack archives (the app's import accepts them too). The standalone validator is `validator-cli.ts` bundled by esbuild with the built-in packs (`tools/validator-build.mjs`, also a lazily loaded chunk of the app); downloads fill in custom packs and the fingerprint. Test: CLI and in-app verdicts identical on sample packs (problem codes and pointers).
- **Local AI** (`assistant.ts`, `backends.ts`, `models.ts`; `src/platform/electron/{local-ai,ai-worker,llama-engine}.ts`; UI `src/ui/AiScreen.tsx`): plan → retrieve → generate (JSON grammar) → deterministic fixes → validate → repair with the validator's errors (attempts); proposals reviewed as diffs; apply (refused if the pack changed elsewhere), reject, undo; refinement; open in the editor; play. Runtime installed on request with npm into `<userData>/local-ai/runtime` (CPU / Vulkan / CUDA / Metal binaries), models in `<userData>/local-ai/models` (resumable downloads, any GGUF), generation in a utility process. Tests: scripted answers (`tests/integration/ai-assistant.test.ts`), downloads + a real llama.cpp with a tiny random-weight model (`tests/integration/local-ai.test.ts`, needs `/tmp/llm` or `MC_TEST_LLAMA_DIR`), e2e with a fake local server and the Electron utility process (`e2e/phase7b.spec.ts`).
- **Main screen** (`src/ui/MenuBoard.tsx`): 24 middlegames from well-known openings, Stockfish (or the best available engine) at 180 ms per move every 2.6 s, decided games fade into the next; paused while hidden, stopped off the main screen; setting "Animated main-screen board".
- **Cell appearances** (kind `cell_appearance`, `src/ui/cell-appearance.tsx`): match/when/intensity/label/look/transition; cell facts `inaccessible`, `inaccessibleFor`, `inaccessibleFraction` (setCellInaccessible records its start); board, mini-board and board-editor drawing, editor preview; swamp, crumbled and portal cells in the challenges pack; boards' custom cell colours honoured (Swamps' root cause: the board drew only light/dark).
- **Fixes:** arrows (pointer capture, cancel, lost capture, blur; released elsewhere), projectile impact (scaled around the board origin → around the target), gamemode parameters (options as selects with descriptions, `showWhen`, piece-type lists; Fog of war), notices (`src/ui/notices.ts`: reading time, kinds, accessibility scale, until dismissed, queue; pop-up cards stack, stay readable, never block), profile saves (`meta.profile`, adoption, per-profile library/Continue, delete-all) and statistics (streaks, time, moves, captures, promotions, by kind and gamemode, strongest bot beaten; once per game id). The CSP now allows HTTP to localhost / 127.0.0.1 (local AI servers).

Verification (2026-12-16): `tsc` clean; content validation 0 errors / 0 warnings; Vitest 76 files / 642 tests passed (including the real llama.cpp pipeline test); Playwright 98 passed, 1 skipped in the full run, with one multiplayer WebRTC test timing out under load and passing on its own; `e2e/phase7b.spec.ts` (10 tests, including the Electron local AI) passed. Main-screen frame timing in a 2-core software-rendered VM: ~57 fps average; occasional long frames only during the engine's search, when no piece is moving.

## Phase 7B fixes (2026-12-17, user request)
- **Turn actions** (`turnActions()` in `src/state/host.ts`; facts `$state.actionsAllowed` / `actionsLeft`; gamemode `display.turnActions`): shown beside the status in any multi-action gamemode, Progressive Chess always. Tests: `tests/integration/turn-actions.test.ts`, e2e.
- **CUDA warning**: `node-llama-cpp@3.22.4 → ipull@3.9.5 → @tinyhttp/content-disposition@2.2.4` (deprecated; no newer 2.x; ipull 4.0.3 / 5.0.0-beta still use it; node-llama-cpp 3.22.4 is the latest). `content-disposition` (jshttp) has another API → an override would be unsafe. ipull is node-llama-cpp's own downloader, unused by the app. Verified: CUDA install (linux-x64 + cuda + cuda-ext binaries) and inference with it (CPU fallback without a GPU). The install log marks the line as harmless.
- **AI interface** (`src/ui/AiScreen.tsx`, `src/ui/AiChat.tsx`): tabs Create / Model / Other AIs, pack selector, model chip, folded settings; per-file selection, answers to questions, 👁 streaming peek, ■ cancel, ↶ undo, ⟲ clear. **Editor AI panel** (`src/ui/editor/EditorAi.tsx`): current file with unsaved text, ＠ references (definitions incl. built-in, files, folders), validate, test, open files.
- **AI store** (`src/ui/ai-store.ts`, ARCHITECTURE D32) and global indicator (`AiActivity`): requests survive navigation; one per pack; immediate cancel, next request waits for the stopping one; apply refuses changed packs, partial selections are re-validated; undo restores unsaved editor text. Tests: `tests/integration/ai-store.test.ts`, e2e (leave and return; editor panel).
- **`abilitys/` cause**: kinds come from explicit ids, and the folder check was an *info* hint that the editor's problem list and the validator hid. Now warnings (`content.folder-unknown` with a suggestion, `-kind`, `-missing`) from `folderProblem()` in `src/content/loader.ts`, shared by the editor, app and standalone validator; nested subfolders allowed; `--strict` (`validate.ts`, CLI) fails on warnings; the reference and instructions require validating with `--strict`, fixing and re-validating (checklist). Missing dependencies and references were already errors (verified). Tests in `tests/integration/ai-kit.test.ts`.
- **Main screen**: `MENU_TIMING` (830 ms + 150 ms think ≈ 1 move/s; 480 ms slides). Test: `tests/unit/ui/menu-timing.test.ts`.
- **Fog of War**: the engine's visibility was right; the game screen memoised the fog on the state object, which the engine mutates in place, so the overlay stayed as at the start (about half the board hidden). Memos now depend on ply / history length / actions this turn (D34). Tests: `tests/integration/fog-of-war.test.ts` (5) and an e2e regression that failed before the fix.
- **Resizable editor panels** (`src/ui/editor/layout.tsx`, D35): splitters for tree, properties, bottom panel and AI panel (pointer and keyboard), clamped sizes, persisted in localStorage, double-click and ⊞ Reset layout.
- Verification (2026-12-17): `tsc` clean; content validation 0/0; Vitest 80 files / 654 tests passed; Playwright 101 passed, 1 skipped, 2 timed out under full-suite load (manual multiplayer invitation, known; sniper-shot animation sampling) and both pass on their own; `e2e/phase7b.spec.ts` incl. the Electron local AI passed. The user's custom packs all validate with the new folder checks (duckchess's misplaced ability had already been moved; its `abilitys/` folder is empty).
- Also found: Chromium's `scrollIntoView()` now returns a promise, so an effect written as `useEffect(() => el.scrollIntoView())` crashed React on unmount; effects now use statement bodies.

## Phase 7B fixes, second round (2026-12-17, user request)
- **AI panel lost its conversation when hidden** — cause: the panel's pack choice (and new-pack id) was component state, reset when the panel unmounted, so reopening showed another pack's (empty) conversation while the request kept running in the store (hence the fans). Now kept in the AI store (`editorTarget`), a sent request pins the panel to its pack, and the panel stays mounted when hidden. Regression e2e `e2e/phase7b-fixes2.spec.ts` failed before the fix, passes after.
- **"Error occurred in handler for 'ai:generate': The model process stopped" on closing** — cause: `before-quit` killed the model process while a generation was pending; its exit rejected the pending IPC call, which Electron logs. Now `stopWorker(reason)` ends pending requests with `ModelStoppedError` (the handler answers `{stopped}`), only unrequested exits are crashes, a destroyed window cancels its request. Reproduced against the old build (e2e log check) and verified after; no utility process left.
- Also found: after a cancel the next generation failed ("No sequences left"); generations are now queued in the model process and a cancelled one leaves a fresh context. The built-in model takes one request at a time across packs.
- **GPU** — node-llama-cpp's `gpu: "auto"` only tries CUDA when `cudart64_*.dll`/`cublas*` are found on the PATH (CUDA Toolkit), so a CUDA runtime with just the NVIDIA driver ran on the CPU silently (`logLevel: "error"` hid the warning). Now the installed backend is asked for by name, `build: "never"` (no compiling), with fallback reason, warnings, devices, layers, VRAM, NVIDIA driver state (nvidia-smi), a notice on requests and ⚡ Test acceleration. Verified here (no GPU): real CUDA prebuilt binaries → "not compatible with the current system" → CPU with the reason shown (integration + Electron e2e). Actual GPU offloading could not be measured here (no NVIDIA GPU) — use ⚡ Test acceleration on the device.
- **CUDA on Windows still fell back to the CPU (2026-12-18, user report: RTX 4060 Laptop, driver 621.47, "The prebuilt binary … with CUDA support is not compatible")** — confirmed cause by reading the import tables of the installed binaries on the user's computer: node-llama-cpp 3.22.4's `ggml-cuda.dll` (CUDA 13) imports `cublas64_13.dll` + `cublasLt64_13.dll`, and the `-cuda-ext` "fallback" (CUDA 12) imports `cudart64_12.dll`, `cublas64_12.dll`, `cublasLt64_12.dll` — none shipped; they come from a CUDA Toolkit. (The earlier claim that the runtime brings the CUDA libraries was wrong.) Fix: `installCudaLibs()` downloads NVIDIA's pinned wheels from PyPI (`nvidia-cublas` 13.11.0.59; Linux also `nvidia-cuda-runtime` 13.5.76), checks SHA-256, extracts only the libraries (`zip-extract.ts`, streamed) into `runtime/cuda-libs`, and the model process gets that folder first on `PATH` / `LD_LIBRARY_PATH`; installing the runtime for CUDA does it automatically; the Acceleration card shows the libraries' state with a button. Verified: real Linux wheels → `ldd` of the CUDA backend resolves cudart/cublas/cublasLt (only the driver's libcuda.so.1 is absent in the test machine); real Windows wheel → `cublas64_13.dll` imports only `cublasLt64_13.dll` + KERNEL32, `cublasLt64_13.dll` only KERNEL32, so the CUDA backend's whole import chain is satisfied with the driver's `nvcuda.dll`. The GPU itself can only be confirmed on the user's computer (⚡ Test acceleration).
- **Hideable editor panels** (toolbar toggles, per-panel buttons; mounted while hidden; persisted; Reset layout) — `src/ui/editor/layout.tsx`.
- **Pack exports** moved to the pack context menu with three formats (`exportArchive`, `exportZip` (new), `exportPack`).
- **Modern piece set** — `content/builtin/standard/glyphs/modern/*.json`, traced from the picture supplied by the project owner (`tools/art/modern-reference.png`, `tools/art/trace-piece-set.py`): one drawing for both colours (silhouette with its openings, outline lines, shading and highlight overlays), one scale and one baseline for all six pieces (the king fills 85 % of the square; a test checks it). Palette white #f8f9f8 / #454644, black #555352 / #302f2d. A first hand-drawn version was rejected by the owner (not the requested design) and replaced entirely. Default `pieceSet: "modern"`, migration of the old default, `pieceSetChosen` for explicit choices; Classic pinned by its hash test. Tests: `tests/unit/ui/piece-sets.test.tsx`.
- Hidden packs left out of the editor AI pack list (and ＠ suggestions).

## Startup screen and review chart (2026-12-18, user request)
- **Startup screen**: static HTML/CSS in `src/platform/web/index.html` (board with a jumping knight — the Modern knight's outline —, stage text, bar), updated by `src/ui/splash.ts` from App's real stages; `loadContent({ onProgress })` reports packs read and definitions validated (and yields to the page every 40 definitions). Recovery: `StartupError.tsx` (Try again, Start without custom packs → one safe-mode start announced by a banner, Copy details); a CSS-only hint appears after 25 s if the code never ran. Measured here: first stage update 0.22 s after navigation, menu at ~0.8 s (desktop starts are longer).
- **Evaluation chart**: `src/engines/eval-timeline.ts` (timeline from the analysis service — `toMoveAt`, `unavailableAt`, `analysed` added —, mate-aware heights, key moments: brilliant/great/blunder/clear mistakes/decisive moment, at most n/8 (2–10), spaced ≥ n/20) and `src/ui/EvalChart.tsx` under the move list in analysis mode (click/tap, hover tooltip, arrows/Home/End, cursor synced with board/move list/eval bar/lines, branch-safe, collapsible in localStorage). Reference video studied (chess.com-style chart); markers reduced as asked. Tests: `tests/integration/eval-timeline.test.ts` (incl. a real 4-player analysis), `tests/unit/content/loader.test.ts` (progress), `e2e/review-chart.spec.ts` (startup stages, safe start, chart behaviour, desktop).

## Undo, review, analysis board, openings, extensions (2026-12-22, user request)
- **Undo bug — confirmed cause.** `GameSession.restoreState` replaced the state *in place* and only bumped `writer.version`. The rules engine's per-player piece index (`boardPieceIds`, keyed on the state object and `writer.pieceEpoch`) survived, so after taking back a move the index described the undone position: a piece captured by an undone move was missing from its owner's list and generated no moves. It showed against engines (undo takes back the human move and the engine's reply — the reply's capture had rebuilt the index) and after redo; hot-seat single undos rebuilt the index by luck. Fix: `StateWriter.replaced()` (version, piece epoch and orientation epoch move on) and `rules.invalidate()` in `restoreState`; bot searches also key on the placement now. Tests: `tests/integration/undo.test.ts` (the reported case vs an engine, captures, castling, promotion, redo, and a property test over classic/crazyhouse/abilities/Marseillais/explosions/ghost rooks/cannons, hot-seat and vs-bot — the vs-bot cases fail without the fix), `e2e/playground.spec.ts` (UI: the knight captured by the engine moves again after undo).
- **Move-quality consistency**: `AnalysisService.evidence()` (finished deep search, else classification search), `basis` recorded per mark, provisional cross-search errors + verification queue (deep searches after the sweep, giving way to the displayed position), re-classification when deep searches finish, `annotateAction` replaces (announces once), `configure()` for the playground's depth/lines. Tests: `tests/integration/review-accuracy.test.ts` (scripted engine: provisional → corrected; best-ranked move never an error; real Stockfish: marks agree with the displayed lines, no provisional marks left).
- **Explanations**: `src/engines/insight/` — `facts.ts` (memoised threat maps, hanging pieces, geometry, playouts), `tactics.ts` (per move: captures, checks, discovered/double check, forks, double/discovered attacks, pins, skewers, trapped/overloaded pieces, interference, promotion/underpromotion, rescue/defence, abilities), `lines.ts` (mates and patterns, material lost/won along lines, removing the defender, deflection, decoy, clearance, in-between move, desperado, forcing sequences, repetition, perpetual, stalemate), `structure.ts` (pawn structure, files, rooks, outposts, development, centre, king cover/luft, activity, king activity, square rule, opposition, rook behind passer), `index.ts` (concept catalogue with needed features, composition, summary, pack concepts). UI: `ReviewExplain.tsx` (summary, continuations, details with hover highlights on the board and clickable lines). Tests: `tests/integration/insight.test.ts`.
- **Analysis board**: `Playground.tsx` (setup, study tree view, position editor, panels), `study.ts` (tree), controller `playground` / `followLine` / `shownPosition`, `persistence/placement.ts`, saves of kind `study`. **Panels**: `panels.tsx` (collapsible/resizable sections, side width, persisted per screen kind, Reset layout); in analysis mode the navigation toolbar sits above the panels so it does not move. **Openings**: `engines/opening-tree.ts`, `OpeningPanel.tsx` (name, status, book moves with shares and the engine's score, alternatives, arrows, search, ideas, practice). **Extensions**: `content/gamemode-extensions.ts`, schema kinds `gamemode_extension` and `review_concept`, built-in examples in the Examples pack (`clocks/`, `gamemode_extensions/`, `review_concepts/`). Tests: `tests/integration/gamemode-extensions.test.ts`, `tests/unit/opening-tree.test.ts`, `e2e/playground.spec.ts`.

- The project owner added `content/builtin/standard/opening_books/classical_extended_two.json` (4 497 weighted lines, heuristic weights) between rounds; it was taken over unchanged (valid, generated id `standard:opening_book/classical_extended_two`), the protected copy and the AI kit were regenerated. The opening panel labels shares as the book's own weights.

## Analysis layout and polish (2026-12-22, second request)
- **Layout**: `ui/game-layout.ts` (computed desktop layout, right-anchored resizing, two columns ≥ 640 px panel), cards in `GameScreen` analysis mode (`an-body`, `an-card`), `panels.tsx` reduced to width + folded cards + `OpeningCard`; the old section stack (and its nested "Evaluation chart › Evaluation") is gone. Playground: the study tree is the move list (`StudyView`), tools in one card (`PlaygroundTools`), the position editor in a dialog. Overlap checks: `e2e/layout-check.ts` + `e2e/layout.spec.ts` (every screen at 1920×1080, 1366×768, 1280×800; a self-test proves the detector finds overlaps). Fixed on the way: editor toolbar overflowing at 1280 px, `label.row` stacking its contents, menu tiles inheriting screen classes.
- **Instant browsing**: measured with a CPU profile (25 steps, Opera game review): 100–700 ms per step before; causes — explored positions rebuilt by replaying the game (`controller.rebuild`), legal actions generated on every step, explanations and analysis replays running between key presses. Now 30–60 ms per step including two animation frames. Board arrow-key cursor removed; ↑/↓ jump to first/last.
- **Explanations**: texts without move sequences, summary `Label — reason. Best was X.` (or the miss), *Best* / *Show on the board* buttons, details list; better-move findings only for misses and big threats; explanations made after stepping stops and kept across re-classification while the mark is unchanged. New: `insight/threats.ts` (mate threats, prophylaxis, zugzwang, allowed mates without lines), x-ray/battery in `tactics.ts`, pawn breaks in `structure.ts`. Tests in `tests/integration/insight.test.ts`.
- **Examples**: the project owner moved the separate `examples/packs/clock_extras` into their custom folder; the built-in Examples pack now carries locked copies (ids `examples:…`), `examples/` was removed from the project. If the custom copy stays enabled, Standard Chess lists those clocks twice (once per pack).
- **Menu**: continue banner, four tiles, one row of links.

## Pack independence, AI repairs, manifest editor (2026-12-22, third request)
- **Challenges ↔ Examples**: the Challenges manifest no longer lists Examples; cannon, horse (with their art), the four-player cross board and seats, the cylinder board, King Capture (ruleset + trigger) and the custom-minors tag group are Challenges' own copies (`challenges:…`). With both packs on, the editor lists two cannons/horses (one per pack). Test: `tests/integration/challenges.test.ts` (every challenge valid and playable with Examples disabled).
- **AI**: `authoring/repairs.ts` (paths, kind spellings in ids and references, extension shape, clock fields), wired into `normalisePack`; recipes in `retrieval.ts` (`RECIPES`); system prompt names gamemode extensions. The project owner's failing local-model answer is a test fixture (`tests/integration/ai-assistant.test.ts`): it now validates without another round. Loader: an extension's string `extends` is a list (warning `content.extends-list`).
- **Apply anyway**: `aiStore.apply(…, { anyway: true })`, turn flag `withErrors`, *Fix in the editor* opens the first file with an error. **Import**: `EditorWorkspace.importBundle` (both bundle shapes, paths cleaned, errors counted per file). e2e: `e2e/ai-manifest.spec.ts`.
- **Manifest editor**: `ui/editor/ManifestEditor.tsx` (also checked by `e2e/layout.spec.ts`, which found and fixed the properties panel's hide button covering the "Definition" heading).
- **AI Back**: `App.tsx` remembers where the AI screen was opened from (`aiReturn`).
- Local models remain limited: the repairs and recipes remove structural mistakes; wrong game logic still needs refinement or the editor.

### Known limitations (after Phase 7B)
- Real models were not run in the development environment (no access to model weights): the pipeline is verified with scripted answers and a tiny random-weight model; the speed and quality figures in the model list are typical values, not measurements of this app. The npm installation of the runtime and Hugging Face downloads were not exercised here.
- The kit was not tried with a third-party AI assistant; its files are self-sufficient (the validator runs alone and matches the app).
- Local models make mistakes: complex mechanics may need several fix attempts or refinement; "valid" means the pack loads and runs, not that it does what was meant.
- The web build has no built-in model (WebGPU inference is not included: multi-GB downloads into the browser cache, WebGPU memory limits, impractical on phones); it can use a local AI server on the same computer.
- The `@tinyhttp/content-disposition` deprecation warning during the CUDA install remains (upstream; harmless).
- Ability visibility is not interpreted (R34.6); bots read the full state in hidden-information games (R34.13); English only (R39.19); packs are the unit of sharing (R36.23).
