# Modular Chess Platform

A data-driven chess engine, variant system and gamemode editor. Standard chess and every variant
are described by JSON content interpreted by generic primitives.

Content packs can also show **visuals** (particles, pop-ups, projectiles, coin flips), give cells
their own **appearance** (swamps, crumbled cells, portals), play in **fog of war**, and offer
**right-click / long-press interactions** on pieces and squares
(`docs/guides/visuals-and-interactions.md`). **AI pack creation** (Content packs → ✨): a local AI
writes, validates and fixes packs inside the app — also from an AI panel in the content editor,
and it keeps working when you leave the screen — or download a generated reference and validator
for any AI assistant (`docs/guides/ai-authoring.md`; the website uses a local AI server, the
desktop app can also run models itself, on the GPU when available — the Model tab shows what is
really used and can test it). The editor's panels are resizable and can be hidden (⊞ Reset layout).
Pieces use the **Modern** set by default; the Classic (Cburnett) and Letters sets are in Settings.

**Current state: all phases complete (1–6, 7A, 7B).** Standard Chess, King Capture,
Chess960, Crazyhouse, Loop Crazyhouse, Cannons & Horses, a reserves/abilities demo and 27
challenge-inspired variants (*Challenges* category: four-player chess, fog of war, portals, horde,
shrinking boards, dice chess, progressive chess, …) are playable in a desktop app (Electron) or browser
build with a Chess.com-style interface — locally, against Stockfish, Fairy-Stockfish or the
built-in engine, or engine versus engine (including automated matches). Everything runs on the
generic, data-driven rules engine (verified by perft and integration tests). The **content
editor** (Main menu → Open Editor; see `docs/guides/editor.md`) edits every kind of definition
visually or as JSON, with specialised editors for pieces, boards, positions, logic, controls,
clocks and bots, and a test mode with inspector, event log and "why" explanations. Games are
saved automatically and by name, resumed with **Continue**, replayed, commented, undone/redone,
imported/exported (game files, PGN, FEN) and content packs are shared as `.mcpack` archives, with
local profiles and statistics (Phase 6A; `docs/guides/saves-and-sharing.md`). **Play with
friends** hosts a private lobby on your computer that friends join with the lobby code — no
server or account (Phase 6; `docs/guides/multiplayer.md`). Each profile has its own saved games and
detailed statistics. The main screen's board plays slow engine games from middlegame positions.
See `PROGRESS.md` and `ROADMAP.md`.

## Playing against the computer

In **New game → Players**, set any player to a bot instead of 👤 Human (both players for engine
versus engine):

* 🐟 **Stockfish** — standard chess and Chess960. Target Elo 0–3190 (steps of 50 or an exact
  value): *native* inside 1320–3190 (Stockfish's own scale), *estimated (≈)* below it, or **Max**
  (no limit).
* 🧚 **Fairy-Stockfish** — custom variants whose rules translate automatically from their JSON
  (custom boards and pieces, King Capture, drops). Gamemodes it only partly understands are
  played as an approximation (warned; its moves are validated, the built-in engine is the
  fallback); unsupported ones show why.
* ⚙️ **Built-in engine** — every gamemode, including abilities and triggers; approximate Elo.
* 🎲 **Random mover** and **challenge bots** (examples pack): second-best move, equalizer,
  weakening/strengthening Stockfish, Jekyll & Hyde, imitation, capture hunter, …

In the game: the evaluation bar (left of the board) and move-quality icons (on the moved piece)
are external help — shown live only where the gamemode allows it (not in Standard Chess), always
in analysis mode after the game (**🔍 Analyse game**; with an interactive evaluation chart of the
whole game), and subject to your settings;
⏸ pause / ⏯ step / speed for engine games. **⚔ Engine matches** (main menu) or `npm run match`
run series of games with statistics. Details: `docs/guides/engines-and-bots.md`. Stockfish and
Fairy-Stockfish are GPL-3 (see `docs/licenses/THIRD_PARTY.md`).

The review explains every move (what it does, what it allows, what was better and why — forks,
pins, hanging pieces, mates, pawn structure, endgame ideas …) with highlighted squares, arrows and
clickable lines; marks always agree with the engine lines shown. **🔬 Analysis board** (main menu):
set up any position (FEN, saved game, or the position editor), move every side, keep variations in
a study tree, let an engine play chosen sides, explore openings (search, book moves, practice) and
save studies. On wide screens the analysis panel uses the free space (two columns); its width can
be dragged. Arrow keys step through a review instantly (↑/↓: first/last position).

Packs can **extend existing gamemodes** without changing them — e.g. add a clock to Standard
Chess: built-in examples in `content/builtin/examples/gamemode_extensions/`, tutorial in
`docs/guides/rules-and-gamemodes.md` §9.

Built-in content is protected: the app restores `content/builtin` from
`resources/protected/builtin-content.json` if files are missing or changed (backups in
`content/.recovered/`). Put your own content in `content/custom`.

Dead-position detection covers insufficient material only, so complete FIDE dead-position
compliance is not claimed.

## Playing with friends

**Online:** friends anywhere join your lobby by code from their app, through a small free
connection service (`worker/`; it never hosts or sees the game — see `docs/guides/multiplayer.md`,
“Playing online”).

**Web version:** every push publishes the app to GitHub Pages automatically
(`.github/workflows/pages.yml`; setup in `docs/guides/web-version.md`).


Main menu → **Play with friends** → **Create lobby**, and share the lobby code (e.g. `K7QM-2XRA`)
with everyone; friends type it under *Join a lobby*. With the desktop app the code alone works on
the same network; `code@address` works over VPN overlays or a forwarded port; an optional
signalling relay you run (`npm run relay`, then Settings → Friends) makes the code work anywhere
the devices can reach each other; manual invitation/reply codes remain as a fallback. Reconnection
and host changes are automatic where the route allows; games are saved and counted in your
profile. Only the host needs the content packs. No accounts or project servers. Details and
limitations: `docs/guides/multiplayer.md`.

## Documents

| File | Purpose |
|---|---|
| `PROJECT_SPEC.md` | Master specification (authoritative requirements) |
| `ROADMAP.md` | Phases, milestones, exit criteria |
| `PROGRESS.md` | Generated status of all 1,739 indexed requirements, test results, limitations |
| `docs/ARCHITECTURE.md` | Stack, layering, state model, schema conventions, interfaces |
| `docs/requirements/` | Requirement index, statuses, challenge-coverage analysis |
| `docs/guides/` | Content authoring, extension, engines, editor, saves and sharing, multiplayer guides |
| `schemas/` | Generated JSON Schemas for every definition kind and primitive |

## Requirements

Node.js 20 or newer (developed on Node 22).

## Install, build, run

```bash
npm install
npm run app                # build and start the desktop app (Electron)
npm run dev                # browser build with hot reload at http://localhost:5173
npm run e2e                # Playwright end-to-end tests (set CHROME_PATH to use an installed Chrome)
npm run check              # typecheck + all tests + content validation
npm test                   # tests only
npm run validate-content   # validate all packs (add -- --safe-mode or -- --verbose)
npm run demo               # headless demo: positions, pseudo-legal moves, threat maps
npm run perft              # perft suite (worker threads); add -- --max-nodes 1e9 for all depth-5 counts
npm run match -- --bot standard:bot_profile/stockfish:elo=1500 --bot standard:bot_profile/builtin:level=6 --games 10
npm run content:protect    # after intentionally changing content/builtin: update the protected copy
npm run schemas            # regenerate schemas/
npm run req:index          # re-index PROJECT_SPEC.md requirements
npm run progress           # regenerate PROGRESS.md from docs/requirements/status.json
```

## Layout

```text
src/        engine (core, content, expressions, variables, board, state, movement, events,
            conditions, actions, triggers, effects, abilities, rules, control, clocks,
            persistence, session, runtime) + platform adapters + CLI
content/    builtin/standard (protected standard chess), builtin/examples, custom/ (your packs)
schemas/    generated JSON Schemas
tests/      unit, integration (standard chess, King Capture, modularity, systems), architecture
            and requirement-coverage tests
docs/       architecture, requirements, guides
tools/      requirement indexing and progress generation
```
