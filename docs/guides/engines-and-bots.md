# Engines and bots

This guide covers playing against the computer, the bundled engines, writing bot profiles
(strength as an approximate Elo, move-selection strategies, dynamic strength), engine-aware rules, and automated
engine matches.

## 1. Bundled engines

| Engine | Plays | How |
|---|---|---|
| **Stockfish 19** (`standard:engine/stockfish`) | Standard chess rules on the 8×8 board with the six standard pieces (Chess960 included) | Stockfish 19 lite, WebAssembly, in a Web Worker (a worker thread in Node). Position sent as FEN. |
| **Fairy-Stockfish** (`standard:engine/fairy_stockfish`) | Gamemodes whose JSON translates into a Fairy-Stockfish variant: rectangular boards up to 12×10, custom leaping/riding/hopping pieces, castling with tag-selected partners, promotion options, King Capture, drops | Multi-threaded WebAssembly. Each game is translated into a `variants.ini` section (see §4). Needs cross-origin isolation in a browser (the app and the bundled web server provide it). |
| **Built-in engine** (`standard:engine/generic`) | Every gamemode, including abilities, triggers, effects and pieces no other engine understands | Searches the game's own legal actions on a copy of the game (iterative-deepening alpha-beta, capture quiescence, move ordering). Runs in a worker in the app. Weaker than Stockfish. |

Existing engines were evaluated before writing search code: Stockfish and Fairy-Stockfish are
used wherever the rules can be expressed for them; general game-playing systems (Ludii, GGP
players) cannot run in the app or read this content model, so the built-in engine remains the
fallback for everything else.

**Compatibility levels.** *Full*: the engine knows every rule. *Partial* (Fairy-Stockfish): it
plays and evaluates an approximation — e.g. abilities or the gamemode's own triggers ignored,
pass-through pieces treated as blocked — listed in the setup screen and in the evaluation bar's
tooltip (shown as ≈). Its suggestions are always validated by the rules engine; illegal ones are
discarded and the built-in engine answers when nothing usable remains. *Unsupported*: disabled
with the reasons. Gamemodes control this with `"engineCompatibility": { "allowPartial": false }`
(never approximate) and `"pieceApproximations": { "<piece id>": "<Betza>" }`; pieces can declare
`"engine": { "betza": "mRcpR", "exact": true }` (exact → full compatibility).

Engines are otherwise **never** fed games they do not understand. Compatibility is decided from data
(`compatibility` in the engine definition) against the actual game: the gamemode's rulesets,
board, pieces, control and any extra triggers or abilities. Incompatible bots are disabled in the
setup screen with the reason shown; every engine move is mapped back onto the rules engine's
own legal actions, and a move that is not legal is rejected, never played.

## 2. Playing

**New game → Players:** choose 👤 Human or a bot for each side. Engines (Stockfish,
Fairy-Stockfish, Built-in engine), challenge bots and casual bots are grouped in the list.
🎲 **Random sides** draws who plays which side when the game starts. When a game is over,
**Rematch** starts the same game again (with random sides, drawn again) and **New game…** returns
to the setup with every choice kept, random sides included.

* **Stockfish / Fairy-Stockfish:** a **target Elo** from 0 up to the engine's own top rating
  (Stockfish 3190, Fairy-Stockfish 2850; slider in steps of 10, or type an exact value) and a
  **Max** switch: the engine with no strength limit at all (its full strength, which has no number
  of its own — far above the top rating). Ratings are labelled by how they are realised:
  * **native** — inside the engine's own range (Stockfish 1320–3190, Fairy-Stockfish 500–2850)
    the engine limits itself (`UCI_LimitStrength` / `UCI_Elo`) and the bot plays the engine's own
    `bestmove` (the weakened choice), never simply the top line of its analysis;
  * **calibrated (≈)** — outside the native range but inside `strength.calibrated`, i.e. backed by
    the benchmark below;
  * **estimated (≈)** — below that range the engine plays at its minimum while weaker play is
    simulated by move selection: an evaluation-weighted choice among its ranked moves (temperature
    growing towards 0 Elo) plus deliberate random moves (up to 50 % / 35 % at 0 Elo). There are no
    levels above the engine's own range: ratings there would be made up, so the next step is Max;
  * **Maximum** — full strength with the profile's limits.
  The policy is engine data (`strength.offered`, `strength.below`, `strength.above`,
  `strength.calibrated`). Estimated values are not measured ratings.
* **Built-in engine:** a **target Elo** from 100 to 1800 (there are no levels). Its Elo model
  (`strength.model`) gives, at anchor Elo values, the search depth and time, the capture search at
  the horizon (`quiescence`; 0 means hanging pieces are not seen) and the rate and size of
  deliberate mistakes; values in between are interpolated. Low settings play like beginners: at
  ≈100 Elo most moves are deliberate, often costly mistakes (it leaves pieces hanging and misses
  free material), at ≈600 it still blunders pieces regularly, from ≈1250 it rarely errs.

**Measured strength** (`npx tsx tools/elo-bench.ts`, Standard Chess, Stockfish 19 lite WASM,
opening book on, ~700 ms per move, games adjudicated at ±7 pawns for 4 plies). Small samples:
the 95 % intervals are wide, so treat these as sanity checks, not ratings.

| Pairing | Games | Score | Measured Δ (95 % CI) | Nominal Δ |
|---|---|---|---|---|
| SF 1320 (native) vs SF 1600 (native) | 16 | 6 % | −470 (−920…−262) | −280 |
| SF 1500 (native) vs SF 1900 (native) | 16 | 16 % | −293 (−920…−120) | −400 |
| SF ≈1000 (below native) vs SF 1320 (native) | 12 | 8 % | −417 (−920…−201) | −320 |
| SF ≈700 vs SF ≈1000 | 12 | 42 % | −58 (−319…144) | −300 |
| SF ≈400 vs random mover | 12 | 100 % | > +614 | — |
| Built-in (depth 2, 10 % mistakes) vs SF 1320 | 10 | 40 % | −70 (−389…150) | → anchor 1250 |
| Built-in (depth 4, 1.5 s) vs SF 1400 | 10 | 65 % | +108 (−104…496) | → anchor 1500 |
| Built-in ≈600 (old weakest setting) vs built-in ≈1000 | 6 | 8 % | ≈ −400 | → 400 apart |
| Built-in ≈600 vs random mover | 6 | 100 % | — | random mover ≲ 200 |

Every pairing went the expected way except that 700 vs 1000 was nearly even in 12 games (inside
the interval). Ratings below 1000 are therefore labelled *estimated*; Stockfish
1000–1319 and the built-in engine's 1250–1500 are *calibrated* (the built-in measurements were
repeated on 2026-12-10 after its search improvements; the anchors outside that range are
extrapolated). Reproduce or extend:

```bash
npx tsx tools/elo-bench.ts --games 16 --pair stockfish:elo=1000,stockfish:elo=1320 --pair builtin:elo=1250,stockfish:elo=1320
```

*Below the native minimum* the engine still plays at its minimum (its own weakened `bestmove`);
with a probability growing as `maxMistakeRate · lin^exponent` (lin = distance below the minimum
over the offered range) the bot instead plays a deliberate mistake — an evaluation-weighted move
that is always **worse** than the engine's own choice (temperature `below.temperature`, pawns).
An earlier version picked among the engine's top lines by evaluation, which made "weaker"
settings *stronger* than native 1320 (measured: ≈1000 scored 90 % vs 1320); this is why mistakes
are now strictly worse than the engine's choice. Native levels earlier also played at full
strength because bots used the top analysis line instead of the engine's `bestmove`; fixed.
* Names: a player's name follows the chosen controller ("Stockfish · 1800 Elo (target)") until
  you type your own, which is then kept.
* **⇅ Swap sides** and **🎲 Random sides**.

**In the game:** the bot's icon and current strength appear in its player bar, with "thinking"
while it searches. With bots playing each other: ⏸ pause / ▶ resume, ⏯ step (one move while
paused) and a speed selector. Premoves (also several in a row) work against bots.

**Analysis and assistance.** An evaluation bar (left of the board, oriented with it),
move-quality icons (on the moved piece and in the move list) and **best-move arrows** (the
engine's top 1–3 moves, best thickest; Settings → Moves → *Best-move arrows*, 0 = off) are
external help, so:

* **Live games:** shown only if the gamemode permits them — `"assistance": { "evaluation": true,
  "moveQuality": true, "suggestions": true }` in the gamemode JSON. Standard Chess and the other bundled gamemodes
  keep them off (Cannons & Horses allows them as a training example). Absent = off.
* **Analysis mode** (after the game, or 🔍 Analyse game): always permitted. The displayed position
  is evaluated first — navigating the move list cancels outdated requests — and the remaining
  positions are analysed in the background so every move gets its quality.
* Your settings always apply (Settings → Moves): *Engine analysis* (background evaluation),
  *Evaluation bar*, *Move-quality marks*.

**Evaluation chart.** Under the move list, the review shows how the advantage moved through the
game: the light area is the first player's (e.g. White's) side, the dark area the second's, the
dashed line equality; mates reach the top or bottom. It fills in as positions are analysed (the
header says *analysing 12/34*) and uses the same numbers as the evaluation bar and engine lines — no
extra analysis. Only the moments that matter are marked — brilliant and great moves, blunders, clear
mistakes and ◆ the moment the game was decided — at most a handful, never crowded together. Click
or tap anywhere to go to that position (arrow keys, Home and End work when the chart has focus);
hover to see the move, evaluation and its mark. The green line is the position shown; while you
explore a variation it stays where the variation starts, and the game's curve is not changed by
it. Positions without an evaluation stay blank. With more than two players, each player has a
line of their own, drawn where they are to act (the engine scores the player to act). ▾ Evaluation
hides or shows the chart (remembered).

**Game review.** After a game (or with *Analyse game*), click any move: the board shows that
position and the panel under the move list shows the analysis engine's **three best lines** with
their evaluations and predicted continuations. Lines appear quickly and deepen progressively
(depth shown, spinner while searching). A solid arrow marks the best move only when the engine
clearly prefers it (reliable depth and ≥ 5 % more winning chances than the second line);
otherwise the candidates are dashed. **Move a piece** — or click a move of a line — to explore a
variation: it appears in brackets under the move it starts from, the game itself is unchanged,
arrow keys step through it, ✕ / *Back to game* / Esc returns. Every mark comes with an
explanation built from the same numbers (e.g. "Mistake: g4 changes the evaluation from +0.40 to
−1.50 (−12 % winning chances); best was Nf3 · depth 14"). Inaccuracies, mistakes and blunders
also name their **concrete consequences**, found by playing out the engine's lines on a copy of
the game — only what those lines show: the moved piece can simply be taken, a reply wins a piece
or material, a fork, mate, or the win that was missed ("It missed the fork Qe5, attacking the rook
and king"). All positions are classified at the same search depth, so marks are comparable; the
displayed position may be searched deeper. Each continuation stays on one line (… when long).

A position the engine could not analyse is shown as **no evaluation** (never as 0.00) and no move
is classified from it; a position where the game is over by the rules shows *the game is over
(checkmate)*. A game ended by resignation, time or agreement is still analysed in its final
position. Bots whose chosen action the rules reject never submit it again in that position: they
choose another (bounded) and stop with a message rather than retry endlessly.

**Book moves** (📖) are moves of a recognised opening-book line from the start of the game;
they are not judged unless the engine finds a clear error.

**Debug information** (Settings → Debug) shows a log of engine, analysis and bot decisions
(why a bot chose its move, skipped engine lines, analysis depths) under the move list; normal
play stays uncluttered.

**Move quality** is judged on *winning chances* (expected points, a logistic of the evaluation),
not raw centipawns, so a 3-pawn drop in a won position is not a blunder while losing a balanced
game is:

| Class | Mark | Rule (expected-points loss for the mover) |
|---|---|---|
| Book | 📖 | follows an opening-book line (unless a clear error) |
| Brilliant | !! | best or near-best move that sacrifices material (the piece left en prise / given up), position not lost afterwards, reliable search |
| Great | ! | the only good move: second-best is ≥ 0.20 worse, reliable search |
| Best | ★ | the engine's top move |
| Excellent / Good | ✓ | loss < 0.02 / < 0.05 |
| Inaccuracy | ?! | < 0.10 |
| Mistake | ? | < 0.20 |
| Blunder | ?? | ≥ 0.20 |
| Forced | □ | the only legal action — never judged |

Errors are softened when the position stays decided (still winning or already lost), mate scores
map to 0/1, and shallow or approximate searches (built-in depth < 3, UCI depth < 10, partial
compatibility) cannot produce Blunder, Great or Brilliant. Rules live in `src/engines/quality.ts`.

**Consistency of the marks (2026-12-22).** A move is classified from the *lines shown for the
position before it*: the deeper search of that position once it has finished, otherwise the
classification search — same engine, same side's view. The move the lines rank first is Best
(never an error). When the played move is among the ranked lines, its own score from that search
is compared with the best line's; otherwise the evaluation of the next position is used, and an
error found that way (two different searches) is **provisional** ("checking…" in the panel)
until a deeper search of both positions confirms or corrects it. Whenever better evidence arrives
(a finished deeper search of either position), the move is classified again, so the mark, the
explanation and the lines agree. Positions that could not be analysed (failed, unavailable,
approximate where it matters) never produce a classification.

**Explanations.** Each analysed move gets one or two short sentences — what it does or, for an
error, what goes wrong and the better move — without move sequences in the text. *Best: …* plays
the better move on the board; *▶ Show on the board* plays the line that shows the point as a
variation (step through it with the arrow keys). *More details* lists the findings
(`src/engines/insight/`); pointing at one highlights its squares and draws its arrows. The better
move is explained only when it was a miss or a big threat (a mate, material, a fork…). Findings
name the concept: fork, pin, skewer, x-ray (batteries and x-ray defence), discovered attack or
check, double check, removing the defender, deflection, decoy, clearance, interference,
overloaded or trapped pieces, in-between moves, desperado pieces, forcing sequences,
sacrifices, promotions and underpromotions, hanging pieces, recaptures, material lost at once or a
few moves later, missed wins and mates, faster mates, mates allowed, mate threats, prophylaxis
(a move that takes away the opponent's threat), back-rank and smothered mates, stalemate tricks,
repetition and perpetual check; development, the centre, castling, king cover and escape
squares, pawn breaks, isolated/doubled/passed/protected/connected pawns, open and half-open
files, connected rooks, outposts, the bishop pair, piece and king activity, simplification when
ahead; the rule of the square, the opposition, zugzwang, rooks behind passed pawns; winning
positions thrown away, lost positions saved and draws missed. Mate threats, prophylaxis and
zugzwang are found by the rules themselves ("what could this side do if it were its turn?"), so
they need no engine line; they apply to two-player games with one action per turn. Only what the
position or the engine's lines show is claimed. Concepts need features of the game (royal pieces,
pawns, a grid board, two players) and are skipped where they do not apply; a gamemode can switch
concepts off and add its own explanations:

```json
"review": {
  "disable": ["castling", "opposition"],
  "concepts": ["mypack:review_concept/freeze"]
}
```

A `review_concept` definition says when it applies (`when`: `actionTags`, `abilities`,
`pieceTypes`, `pieceTags`, `captures`, `check` — all given criteria must hold) and its `text`
(`{piece}`, `{san}`, `{from}`, `{to}`, `{ability}` are filled in), with a `category` and a
`weight` (importance). A pack's own explanation of an ability replaces the generic "uses the
ability" sentence. Built-in example: `examples:review_concept/freeze` (Reserve Freeze).

**Browsing is instant.** ← and → step through the moves (holding them repeats), ↑ and ↓ jump to
the first and last position; the arrows never move a cursor on the board. The engine, the move
marks' explanations and other background work wait until you stop stepping; the board always
follows the keys at once.

**Opening book in the review.** With a book for the game, the *Opening* panel names the opening
and variation (the most specific name of the book lines; branches by their common part), says
whether the shown move is a book move and where the game left the book, lists the book's
continuations from the shown position (share of the book's own weights, names, the engine's score
when the move is among its lines), the book alternatives to the move played, and can draw the
book moves as arrows (brown; toggle in the panel). Book lines may carry `eco` and `ideas`; ideas
are shown only where a line has them.

## 2b. Analysis board (playground)

**Main menu → Analysis board.** Choose a gamemode and starting board, a position (the start, a
FEN / the gamemode's position text, or a saved game or study), extensions, and optionally an
engine for some players. On the board every side is moved by you (except the engine's players);
moves at an earlier position start a new line — the move list is the study tree with every line
(variations in parentheses; click a move to go there, *Main line*, *Delete from here*, a comment
per move). The
engine evaluates as you go: evaluation bar and chart, several lines, best-move arrows, move marks
and explanations, book moves. The tools card: *Edit position* (a dialog: place, move, remove pieces,
choose who moves; *Analyse this position* starts a new study there), *Start*, *FEN* (copy),
search depth (fast / normal / deep), number of lines, which players the engine plays, and *Save
study*, which stores the tree, comments and the current line; studies
appear in *Saved games* (filter *Studies*) and reopen on the line they were saved with. There are
no clocks, no resignation or draw offers and nothing counts for statistics; when a line ends the
game (mate, stalemate…), go back and try other moves. The developer *Test gamemode* (editor) is a
different tool for checking rules.

**Opening explorer** (playground): the opening panel adds search by name (click a result to play
its line), and *Practice the book as …*: the book answers for the other side (weighted by the
book) until you leave the book; the panel then says which moves the book plays there.

**The analysis panel.** In the review and the analysis board the side panel has few cards: moves
(with the evaluation chart under them), the engine (engine choice, the shown move's explanation,
the lines), the opening, and on the analysis board its tools (edit position, start, FEN, depth,
lines, which sides the engine plays, save study). On wide screens the panel takes the free space
and shows two columns. Drag its left edge to change its width — it grows to the left and its right
edge stays put; double-click the edge (or ⟲ *Reset panel layout* in the toolbar) for the automatic
width. Folded cards and the width are remembered separately for the review and the analysis
board.

**Openings.** Bots vary their openings: they follow weighted **opening books** (definition kind
`opening_book`, SAN lines, chosen with the game's seeded randomness — same seed, same game) and,
for the first plies, pick at random among moves within a tolerance of the best at full strength.
Books apply to the gamemodes they list, to gamemodes listing them in `openingBooks`, and to
gamemodes with the same starting boards and rule sets (so a copy of Standard Chess uses the
classical book). Book moves are checked against legal actions; out of book the engine takes over.
Profiles tune it with `"openings": { "plies": 8, "tolerance": 25, "useBooks": true, "books": [ids] }`
or turn it off with `"openings": false`.

**Choosing the book.** The built-in gamemodes list the extended classical book first (default)
and the original classical book second; both are unchanged files. In *Play → Advanced* pick
"Gamemode default", any listed book or "No opening book" for the game's bots. Books apply to the
"best move" strategy and to profiles that name books.

**Turn-order variants.** Gamemodes whose rules are an engine's own but where a player may move
twice (Marseillais) or the order changes (random order) are played by Stockfish and Fairy-Stockfish
as an *approximation*, move by move: each position is sent with the player to move, so the engine
plans each move as if the turn ended after it. A position no engine accepts (the waiting player in
check) is answered by the built-in engine.

Analysis uses the strongest compatible engine at full strength (Stockfish → Fairy-Stockfish →
built-in) by default, independently of any bot's level. The engine name above the engine lines is a
menu: pick any engine that can analyse the game ("approximate" when it only partly understands the
rules) or *Auto* again; the choice is remembered. Games whose rules ask the engine for evaluations
(§5) keep the automatic engine, and those rules still get them.

**Player bars** show the side (colour), then who plays it: a square picture (your profile picture,
or the bot's icon — give a bot profile an image by setting its icon to an image asset in the
editor), the name and, for bots, the Elo in brackets: `(1500)` native, `(≈800)` estimated,
`(3190+)` full strength (the engine's top rating, "+": full strength has no measured rating).

**Engine matches** (main menu): pick a gamemode, two bots with strengths, the number of games and
a move limit; sides alternate; results, scores, wins as first player, endings and average length
are shown and can be exported as JSON. **👁 Watch the games** opens the running game in the full
game view and follows the match from game to game; *Pace* adds a pause between moves (0.3 s, 1 s
or 2.5 s, changeable while the match runs; "as fast as possible" is the default). *Results* goes
back. Every finished game has a **review** link: step through it, export it, and analyse it with
the engine (evaluation, lines, move marks, trying other moves). From the command line:

```bash
npm run match -- --gamemode standard:gamemode/classic --games 10 \
  --bot standard:bot_profile/stockfish:elo=1500 --bot standard:bot_profile/builtin:elo=1300 --json out.json
```

**Resources:** Settings → System → Engine threads / Engine memory (hash) apply to the
multi-threaded engine. Searches are bounded by their time/depth/node limits, cancelled when the
position changes or the game ends, and time out with a legal fallback move.

## 3. Bot profiles (tutorial)

A bot profile says *how* a bot uses an engine. Minimal profile (the id may be omitted; see the
content guide):

```json
{ "schemaVersion": 1, "name": "Club player", "icon": "🎓", "engine": "standard:engine/stockfish",
  "targetElo": 1600, "description": "A solid club player." }
```

Fields: `engine`, `icon`, `category` (`engine`, `challenge`, `casual`), `targetElo` / `maxStrength`
(every engine), `adjustable` (setup may change the strength),
`limits` (`depth`, `timeMs`, `nodes`), `selection`, `randomness` (deliberate-mistake chance),
`evaluation` (built-in engine weights), `dynamic`, `candidateGroups`, `personality.thinkDelayMs`,
`compatibleGamemodes`.

### Move-selection strategies (`selection.strategy`)

| Strategy | Plays | Options |
|---|---|---|
| `best` | The best move | `mistake`: what a deliberate mistake plays (`random`, `worst`, `secondBest`) |
| `nthBest` | The n-th best (`n: 2` = second best) | `n` |
| `random` | Any legal action | |
| `randomTopN` / `randomWorstN` | A random one of the best / worst n | `n` |
| `weightedRank` | Random, weighted by rank | `temperature` |
| `weightedEval` | Random, weighted by evaluation (softmax) | `temperature` (pawns) |
| `targetEval` | The move whose evaluation is closest to a target (0 = equalizer) | `target` (centipawns, bot's view) |
| `matchQuality` | A move losing as much as the opponent's last move did (imitation) | |
| `captureHighest` | The capture of the most valuable piece (else the best move) | |
| `preference` | Best by evaluation + `preferenceWeight` × an expression | `preference`, `preferenceWeight` |
| `condition` | The best move satisfying a condition (else the best move) | `condition` |

Strategies that need every move ranked ask the engine for all of them (MultiPV). If fewer moves
exist than a strategy asks for, the last available one is used; with no ranking at all the first
legal action is played (deterministic fallbacks). Random choices use a seeded generator.

### Dynamic strength

`dynamic` expressions are evaluated before each of the bot's moves. Bindings: `$player` (the bot),
`$opponent`, `$evaluation` (the bot's last score, centipawns), `$state`, `$params`. Player fields
such as `$player.movesMade`, `$opponent.lastMoveQuality` and `$player.evaluation` are available.

```json
"dynamic": { "targetElo": { "op": "clamp", "min": 400, "max": 3190,
  "value": { "op": "subtract", "args": [3000, { "op": "multiply", "args": [50, "$player.movesMade"] }] } } }
```

`targetElo` may also be `"max"`. Other keys: `randomness`, `depth`, `timeMs`, `nodes`.
Rules can change a bot too: the bot's strength is stored in the player's engine variables
(`targetElo`, `depth`, `timeMs`, `nodes`, `randomness`), which the
`setEngineSettings` action sets — e.g. a trigger that lowers a bot's Elo by 300 whenever it is
checked.

Piece-specific settings search the actions of matching pieces with their own limits:

```json
"candidateGroups": [{ "pieces": { "tags": ["pawn"] }, "limits": { "depth": 1 } }]
```

The examples pack contains challenge bots built this way: Second-best, Equalizer, Weakening
Stockfish, Warming up, Jekyll & Hyde, Mercy, Occasional blunderer, Mirror, Capture hunter,
Careless pawns, Light-square lover.

## 4. Engine definitions (integration guide)

```json
{ "schemaVersion": 1, "name": "My UCI engine", "provider": "uci",
  "uci": { "binary": "stockfish-lite", "eloOptions": { "limit": "UCI_LimitStrength", "elo": "UCI_Elo", "min": 1320, "max": 3190 } },
  "capabilities": { "evaluate": true, "multiPV": 500, "limits": ["depth", "timeMs", "nodes"], "nonMovementActions": false },
  "compatibility": { "rulesets": ["standard:ruleset/core", "…"], "boards": ["standard:board/classic"], "pieceTypes": ["standard:piece/king", "…"], "requiresFen": true },
  "defaultLimits": { "timeMs": 700 } }
```

* `provider`: `uci` (external engine through a platform transport) or `generic` (built-in).
* `uci.binary`: a bundled build (`stockfish-lite`, `fairy-stockfish`); `uci.variants: "fairy"`
  translates gamemodes for Fairy-Stockfish; `uci.options` sets UCI options once.
* `strength.offered` / `below` / `above` / `calibrated`: the Elo approximation policy outside a
  native Elo range. `strength.model`: engines without native Elo limiting — anchors
  `{ elo, depth, timeMs, quiescence, mistakeRate, mistakeTemperature }`, interpolated.
* `compatibility`: `anyGamemode`, `gamemodes`, `rulesets` (exact set), `boards`, `pieceTypes`,
  `requiresFen`, or `translator: "fairy"`.
* `heuristics` (built-in engine): `material`, `centrality`, `mobility`, `threats`, `safety`,
  `quiescence`, `tagWeights` (material multipliers by tag), `objective` (an expression adding
  centipawns for the player to move — e.g. reward reaching a goal region).

**How the built-in engine decides.** It searches the game's own legal actions (iterative deepening
alpha-beta with a position table, late-move reductions and a capture search at the horizon that
also answers checks), and scores positions by material (each piece's `materialValue` × 100,
adjusted by `tagWeights`), centralisation and the optional weights above plus `objective`. Game
ends come only from the gamemode's own end conditions. When the gamemode draws by repetition, a
position that already occurred counts as a draw inside the search, so the side that is ahead
avoids repeating moves; with a lead of 4 pawns or more it is also rewarded for driving the weaker
side's royal piece to the edge and approaching it, so won endgames are finished instead of drawn.

In code, an engine is an `EngineProvider` (`src/engines/types.ts`): `analyse(request)` returns
actions ranked from the requesting player's view (centipawns; mate scores kept distinct), and must
honour `limits`, `multiPV`, `restrictTo` and the abort signal. Platforms provide UCI transports
(`src/platform/web/uci-worker.ts`, `src/platform/node-uci.ts`).

**Fairy-Stockfish translation** (`src/engines/fairy.ts`): standard pieces map to their letters;
custom pieces become Betza notation — leaps (`W F D N A H C Z G` atoms with directional subsets of
orthogonal/diagonal atoms), rays (`R`, `B`, limited `W3`), move-only `m` / capture-only `c`,
cannon hops (`mRcpR`) and lame leapers (`nN` from a xiangqi-style path) — or use the piece's
`engine.betza`. Exactly translatable rule entries: check rules, castling, en passant, promotion,
draw rules, King Capture extinction, drops. In partial mode the translator simplifies the rest
(triggers, abilities, effects, unknown rule entries and movement options are ignored; computed
ranges become unlimited; restricted drops become unrestricted). Hard limits (unsupported): more
than two players, non-grid or wrapping boards, holes, boards over 12×10, custom royal pieces,
turn orders other than one action per turn.

## 5. Engine-aware rules

* **Evaluations**: `$player.evaluation` (centipawns from that player's view, null until
  analysed); event `engine.evaluation_updated`.
* **Move quality**: `$player.lastMoveQuality` (`best` … `blunder`), `$player.lastMoveLoss`;
  `$state.lastMove.analysis`; event `engine.move_quality`.
* Assistance shown to players is governed by the gamemode's `assistance` (§2).
* **Engine requests** (actions): `requestEvaluation`, `requestRankedMoves`, `requestBotMove`
  (`storeIn` a variable; `requestBotMove` plays the engine's move — engine-controlled phases),
  `setEngineSettings`. The analysis engine answers them asynchronously; results arrive with
  `engine.analysis_completed`. A gamemode may name its `analysisEngine`.

Example — a gamemode trigger that stores the evaluation at the start of each turn:

```json
{ "schemaVersion": 1, "name": "Ask the engine", "event": "turn.started",
  "actions": [{ "type": "requestEvaluation", "storeIn": { "scope": "game", "key": "eval" } }] }
```

## 6. Positions without legal actions

If the player to act has no legal action and no ruleset end condition decided the game, the
gamemode's `noLegalActions` policy applies: `{ "result": "draw" }` (default), `"loss"`, `"pass"`
(the turn passes) or `"none"`. Engines never search such positions, so a bot can never "think
forever".

## 7. Replaying moves with choices (promotion) and unresponsive engines

A move that needs a choice (promotion piece, a `requestChoice`) is recorded with its **canonical
key** (`e7e8=standard:piece/knight`) and the answers in order (`choiceSequence`). Analysis, branches,
reloading and takebacks replay records through `replayRecord`, which submits the key and answers any
pending choice from the record, so review, engine evaluation and exploring after a promotion (queen
or under-promotion) work in every gamemode. Exploring a branch with a promotion uses the promotion
dialog's answer (queen when played by the engine without one).

If an engine does not answer `stop` with a `bestmove` within 3 s (some WebAssembly builds cannot
interrupt a long search), the adapter logs it, terminates that engine process and starts a fresh
one for the next request instead of waiting on the stuck one.

**Browsing a review never waits for the engine.** Showing another position only records it; the
position is rebuilt and searched shortly after you stop stepping (120 ms), and evaluations and
lines appear when ready. Replays keep a saved position every 8 moves, so going back (or sweeping the
game backwards) replays at most a few moves instead of the whole game.
