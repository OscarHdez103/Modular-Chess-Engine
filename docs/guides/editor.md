# The content editor

Main menu → **Open Editor**. Everything a game is made of — pieces, boards, starting positions,
players, rule sets, gamemodes, bots, themes, assets, opening books — can be created and changed
here without writing JSON, and every change can be tried at once with **▶ Test gamemode**.

## Layout

| Area | What it does |
|---|---|
| **Toolbar** (top) | Save (Ctrl+S), Save all (Ctrl+Shift+S), Reload from disk, Undo/Redo (Ctrl+Z / Ctrl+Y), Validate, **▶ Run last test** (F5) with ▾ recent test configurations |
| **Content tree** (left) | Packs → kinds → definitions, with icons. Search by name or id, or with `kind:piece`, `tag:standard`; filter by kind. Hover an entry for *Duplicate*, *Find references*, *Delete*. 🔒 marks built-in packs. ⤒ imports a pack bundle; *Export* on your packs downloads one. |
| **Document** (centre) | Tabs of open definitions. **Visual** (forms) or **JSON** (code editor) — both edit the same document. Each tab keeps its scroll position, cursor and Visual/JSON mode. |
| **Properties** (right) | Identifier (copy; explicit or generated), pack and file, *Rename / move…*, *Change id…*, **Used by** and **Uses** (click to open), documentation of the kind and its fields, diagnostics. |
| **Problems / Log** (bottom) | Errors and warnings of saved content *and unsaved changes* (checked as you type); click one to jump to the place in the JSON. |
| **✨ AI** (right, optional) | The AI assistant for the open pack and file — see [Making packs with AI](ai-authoring.md#1b-the-ai-panel-in-the-content-editor). |

**Hiding panels:** the toolbar's ◧ Files, ◨ Properties, ⬓ Panel and ✨ AI buttons hide and show
each area (each panel also has a small ⟨ ⟩ ⌄ hide button). A hidden panel keeps its contents and
size, and validating or a deep search brings the bottom panel back. Visibility is remembered.

**Exporting a pack:** right-click the pack → Export: *Shareable pack (.mcpack)* for other players
(with the custom packs it needs; Content Packs → Import installs it), *Pack folder (.zip)* for a
copy to edit with other tools, Git or an AI, *JSON bundle (.pack.json)* for the editor's ⤒ import (which also reads `{ "files": { … } }` bundles
such as an AI proposal's download, and keeps definitions with errors so you can fix them),
the AI validator or pasting into a chat. Built-in packs can be copied (zip, JSON) but are not
shared as .mcpack.

**Resizing:** drag the edge between two areas (the content tree, properties, bottom panel and AI
panel) — or focus it and use the arrow keys (Shift = larger steps). Double-click an edge to give
that area its automatic size again; **⊞ Reset layout** in the toolbar restores all of them (and
shows every panel again, AI panel closed). Sizes
are kept between sessions; the document area always keeps room, also in small windows.

## Built-in content

Built-in packs are protected. Open anything to read it; **⧉ Duplicate to edit** copies it into one
of your packs (a pack "My content" is created the first time). The copy gets its own identifier;
references inside it keep pointing to the same definitions, and the packs it uses are declared as
dependencies of your pack automatically.

## Visual editing

Forms are generated from each kind's schema, so every field of every kind is editable:

* **General** (name, description, icon, tags, …), **Settings** (simple values) and one card per
  structured part (movement rules, appearance, players, rule sets, …). *＋ Add field* and
  *＋ section* buttons add optional parts; ✕ removes one (its default applies again). Defaults
  are never written into your files.
* **References** use a searchable picker with icons; 👁 previews what the referenced definition
  does (its summary) without leaving the field, *⧉ Copy & use* copies it into your pack and points
  the field at the copy, ↗ opens it. Lists of references are chips you can reorder.
* **Icons**: an emoji, an image asset, or **a piece** (drawn with that piece's own appearance).
* **Colours** have a colour picker and accept any CSS colour.
* **Cell appearances** (`cell_appearance`) have a preview at full, medium and low intensity; the
  board editor draws the appearances a board lists on its matching cells (terrain, tags, cells).
* **Gamemode parameters** with `options` become selection lists in the play setup (each option may
  have a `description`); `showWhen` offers a parameter only while another has certain values.
* **Primitives** (movement rules, conditions, actions, rule entries, …): the type button opens a
  **searchable, categorised picker** — type what you want ("extra turn", "remove"), browse by
  category, and see for the highlighted type its description, every parameter with its type, an
  example, and **where existing content uses it** (↗ open, ⧉ insert a copy). Read-only content can
  be browsed the same way. Collapsed action lists show each action in words.
* **Expressions** have a visual builder (below); ✕/{ } switch any node to raw JSON and back.
* **Identifiers** are optional: without one, the id is generated from the pack, folder and file
  name (shown in the Properties panel); *＋ Add field → Id* sets an explicit one.
* **Variables** (declarations in variable definitions, gamemodes, rule sets, pieces): key with
  live validation, scope, a **type selector** (integer, number, boolean, string, cell, piece,
  player, pieceType, any, or *list of …*) and a default edited for that type; min/max appear for
  numbers.
* Fields the schema does not know are shown as *kept unchanged* — switching between Visual and
  JSON never drops anything.

### Gamemodes

The overview shows the starting position, players, rule sets, clocks and bots (click to open),
and which engines can play it (✓ full, ≈ approximation, ✕ not compatible, with reasons).
**▶ Test gamemode** starts a game with the current editor state, unsaved changes included;
*Back to editor* returns to where you were.

### Pieces

* **Appearance**: the piece in every player's colours on light and dark squares.
* **Movement test**: the real rules on an empty board (Standard Chess or a gamemode that uses the
  piece): blue dots = legal moves, red rings = captures, orange = attacked squares, ✕ = reachable
  but forbidden. Click the piece, then a square, to move it; click other squares to add a friendly
  pawn, an enemy pawn, then clear.

## Understanding logic

Conditions, actions, expressions, triggers, effects, abilities, rule sets, controls and variables
open with a **📖 What it does** card: a plain-language summary generated from the definition
itself (so it is always accurate), e.g. *When the event "piece.captured" happens, and capturing
piece ≠ nothing: 1. run "Give an extra turn" with $player = acting player*. It also states the
**execution order**: actions run top to bottom; triggers of the same event run by descending
`priority`, then in the order the gamemode and its rule sets list them; rule-set entries with the
same key replace earlier ones (`includes` first). Nested blocks show the same summaries in their
headers when collapsed.

## Expressions and bindings

Every expression field has a **kind** selector: Number, Yes/no, Text/id, **$ Binding**,
**ƒ Operation**, List, Nothing, JSON — each with a suitable editor.

* **Operations** come from the operator catalogue (Math, Logic, Comparison, Lists, Random, Game
  state, Board, Advanced), picked with the searchable picker that explains each operator and
  parameter. Parameters are edited as nested expressions; optional ones are added with *＋ name*.
  Loops (`filter`, `map`, `any`, `count`, …) bind their element (`$item` or the `as` name) and
  `$index` inside their body. Random operations are marked orange (they are only allowed where
  randomness is: actions and initial values).
* **Bindings** autocomplete: type `$` to see every name available *in this field* — the context's
  bindings ($piece, $player, $state, $destination…), the **trigger event's payload**
  ($capturedPiece, $capturingPiece, $cell… marked *event*), loop variables, the definition's own
  **parameters** and an ability's **targets** — each with its type and meaning. After a `.` the
  fields of that type are offered ($piece.moveCount, $player.inCheck…), and the resulting type is
  shown next to the field. A name that is not bound here is flagged; common guesses are mapped to
  the right binding (`$victim` → *use $capturedPiece*).
* **Scopes.** Names a block introduces are visible exactly where they apply, as at run time:
  `forEach` (`as`, default `item`, and `index`) and `repeat` (`index`) inside their actions;
  `requestChoice`'s `storeAs` in `then`; `anyPiece`/`everyPiece` (`as`) inside their condition;
  `let` bindings and `createPiece`/`duplicatePiece` (`as`, default `created`) in the actions that
  follow. Using a name outside its scope is still an error (at the exact field). Typing `$name.`
  offers the fields of the name's type (a loop variable over `pieces` is a piece: `.cell`, `.owner`,
  `.type`, `.moveCount`, `.vars`, …), including declared variables after `.vars.`.
* **Reusable logic**: a `call` action, a condition `ref` and the `call` operator show one row per
  **parameter** of the referenced definition (each becomes `$name` inside it).

## Parameter examples

Every operation, condition, action, rule, trigger, effect and movement type comes with examples:

* In the type picker, each parameter shows an **e.g.** value next to its description, and the
  details panel offers ready-made examples — the type's own (e.g. `pieces`: one player's pawns, by
  tag, by tag match, by role region, by named region), **Only the required parameters** and
  **With every parameter** — each insertable with *Use this example*.
* Optional parameters of an operation are added with *＋ name* chips showing the example value they
  insert; fields show **e.g.** chips (click to insert) from the schema's examples or the type.
* Examples are adapted to where they go: `$player` becomes `$owner` inside a movement rule, real
  definitions of your content are named for references. A test validates the minimal and
  every-parameter examples of every type as real content.

## Turn order and control flow

The **Turns and phases** card of a control definition edits the first player (a player id or an
expression, e.g. a random choice), the **turn sequence** (players may repeat: white, black, black
gives Black two turns in a row; or an expression such as a shuffle), the order mode (fixed,
reverse, random each round), **actions per turn** (an expression evaluated at each turn start —
*1 then 2* sets the Marseillais rule) and whether eliminated players are skipped, with a preview of
the next turns. Phases and their transitions (with conditions) are edited in the diagram below it.
Extra turns, skipped turns and turn-order changes during play are actions run by triggers
(`grantExtraTurn`, `skipTurn`, `setTurnOrder`, `setCurrentPlayer`, `setPhase`, `endTurn`); the
card links ready-made examples.

## Examples to learn from and reuse

The examples pack contains small, composable building blocks, each showing one idea:

| Kind | Examples |
|---|---|
| Conditions | `first_move` (comparison), `in_center` (parameter `$cell`), `gave_check` (`any` over a list) |
| Expressions | `dice_roll` (random), `pieces_left` (`count`), `material` (`map` + `sum`), `range_with_level` |
| Actions | `extra_turn`, `skip_next_turn` (parameters), `explode` (`forEach` over a filtered list), `count_check` (variables + `if`) |
| Triggers | `extra_turn_on_capture` (event binding + `call`), `three_check_counter`, `king_of_the_hill` (condition `ref` with arguments), `explosion`, `shield_capturer` (`applyEffect`) |
| Effects | `shielded` (immune to capture for two turns), `frozen` |
| Controls | `marseillais` (actions per turn as an expression), `random_order` (sequence + order mode) |
| Rule sets / gamemodes | **Three-check**, **King of the Hill**, **Explosive captures** (a gentle Atomic), **Marseillais**, **Capture bonus**, **Random turn order** — each extends Standard Chess and changes only what differs |

They are offered where they fit: in type pickers (*Used in content*), in reference pickers (👁
preview, *Copy & use*), and in the Library.

## JSON editing

A full code editor: syntax highlighting, completion of properties, **reference ids** and
primitive types (Ctrl+Space), schema validation with error markers, Format, search and replace
(Ctrl+F / Ctrl+H) and the usual shortcuts. When the JSON is invalid the visual editor waits until
it is fixed.

## Files, ids and packs

* New definitions are stored as `<kind folder>/<name>.json`; without an `id` the identifier is
  generated from pack, folder and file name (`mypack:piece/dragon`).
* *Rename / move…* takes a path (folders are created as needed). Generated ids change with the
  path — use *Change id…* first to give an explicit id, which can also update every reference in
  your packs.
* Deleting warns when other definitions use the definition.
* Changes are saved to `content/custom/<pack>/` (desktop) or the browser's storage (web).
* **Everything is visual:** values the schema leaves open — patches such as `modifyMovement.set`
  (every field of every movement type can be added, plus custom keys), `let` bindings, variable
  declarations, objects and lists inside expressions, parameter defaults — have editors with a kind
  chooser (text, number, yes/no, nothing, list, object, computed); *JSON* is still one choice away.
  A list parameter can be separate items or one list expression (e.g. a filter).
* **Validation happens all the time:** while you type (problems panel, half a second after you
  stop), before saving, before a test game starts (a gamemode with errors is not started), when
  importing a pack archive and before an online game is sent to guests.
* **Saving a definition that has errors** asks first: *Save anyway* (the definition becomes
  invalid until fixed, and what depends on it stops working) or *Keep as draft* — the changes are
  kept in the pack's `.drafts` folder, the saved version stays in use, and opening the file later
  offers *Open the draft* / *Discard it*. Saving the file normally removes its draft.
* **Packs** (right-click a pack): *Pack settings* opens its manifest in a visual editor: name,
  author, description; the version with *+ fix* / *+ feature* / *+ breaking* buttons; which engine
  versions it works with (presets, checked against this app); the licence (any text, with common
  licences suggested and explained); dependencies (add an installed pack, version range presets
  such as "compatible updates" or "bug fixes only", the installed version checked live, optional
  dependencies, and a one-click fix when your definitions use a pack that is not declared); the
  changelog; preview image and folders to load. **JSON** shows the file itself; *Rename pack…* changes its id and name — every identifier
  `old:…` in the pack (generated and explicit) becomes `new:…`, and references in your other packs
  and their manifest dependencies are updated; *Duplicate pack…* copies any pack (built-in too)
  into a new namespace; *Delete pack…* lists the packs that depend on it first.

## Test mode: inspecting pieces and variables

Selecting a piece (on the board or in the Inspector's list) shows its material value with where it
comes from (type → gamemode `pieceValues` → effects), tags, effects, active modifiers, its legal
moves, its variables (with their declarations) and all its data as JSON. **All variables** lists
every declared variable (any scope or visibility, hidden ones included) with current values, plus
team, piece-type, trigger, cell and effect-instance variables, all editable.

**When a move fails.** A legal move whose execution raises an error (a trigger, action, variable or
expression in the content) is undone as a whole. The player now sees a notice with the error, the
log records it (channel `rules`), triggers name themselves in the message (`Trigger "…" (id) failed in
its actions on move.executed: …`), and test mode's **Why?** tab shows the last failed action and
the failing trigger in its trigger list. Gamemode tests start on the starting board chosen in the
overview.

## Switched-off packs

A pack switched off on the Content Packs screen can still be opened, edited and saved: its files are
listed in the tree and the inspector shows each file's identifier (explicit, or generated from pack,
folder and file name). A banner explains what switching off means — its definitions are not loaded,
so they are not validated against other content, other packs cannot reference them, they are not
offered when starting a game and *Test* is unavailable — with an **Enable pack** button (the same
switch as the Content Packs screen). Standard Chess is required and has no switch at all.

## Specialised editors

| Kind | Visual editor (generic fields stay below, JSON always available) |
|---|---|
| **Piece** | Appearance in every player's colours (custom art, recolouring, per-colour overrides, overlays); **movement editor**: combined preview, presets (step, rook/bishop/queen slides, knight, camel, pawn moves, cannon hopper, sniper), one card per rule with a clickable direction grid, symmetry, distance (min/max/unlimited), behaviour (move & capture / move only / capture only / capture without moving), jumping (pass through own/enemy pieces, hopper screens), "attacks" toggle, *Copy from another piece…*; **movement test** board (legal moves, captures, attacked squares, forbidden destinations; add friendly/enemy pieces) |
| **Board** | Size; tools: Inspect (cell properties), Cells (paint holes and shapes), Region (every named and automatic region highlighted; which players assign it a role and which rules use it, with links; ＋ Row / ＋ Column of the selected cell; *Edit cell by cell* turns any region into a cell list to paint; *Copy as editable* for automatic ones), Terrain, Blocked, Colour, Portal (link two cells); coordinates, zoom (the view scrolls to pan), shape validation (no cells, mask size, isolated cells, separate parts) |
| **Starting board** | Palette of every piece (drag onto the board or click to place) for the chosen player; Move and Remove tools (right-click removes); Clear, Reset, Mirror side, Flip, Rotate 180°, Shuffle; FEN import/export; per-piece variables and colour |
| **Condition** | Visual builder: ALL / ANY / NONE / NOT groups, every condition type in the searchable picker (Logic/Piece/Board/Game), comparisons whose sides are full expressions, reusable condition references with an argument editor; *Evaluate at start position* preview |
| **Trigger** | WHEN (event picker with each event's payload, timing) · IF (condition builder) · THEN (actions); the event's bindings are listed and offered everywhere inside; enable/disable; *Test the trigger* runs it in a fresh game and lists the resulting events |
| **Control** | Turn order editor (first player, turn sequence, order mode, actions per turn, preview); state-machine diagram of phases and transitions (initial and terminal phases marked); add phases, make initial, edit a phase (permits, actions per turn, automatic/entry/exit actions, transitions with conditions) |
| **Player** | **Pieces and colours**: live preview of the six pieces with the drawing choice (Automatic / White-piece drawing / Black-piece drawing, `pieceColors.style`) and a comparison of all three; **Regions (roles)**: each role (`promotion`, `pawnStart`, `home`, custom) with its meaning, the region it maps to on a chosen board (cells listed and highlighted), the rules naming the role, add/remove roles and pick regions from the board |
| **Clock** | Clock faces and a move-by-move simulation of the configured time rules |
| **Bot profile** | Test position (gamemode, FEN, strength) → the engine's ranked moves, the move the bot would choose and *why* |
| **Gamemode** | Overview with board preview, players, rule sets, clocks, bots, engine compatibility and **Test gamemode** |

Any section card has **⧉ from…** to copy that part from another definition of the same kind
(e.g. reuse the movement rules of an example piece, the regions of a board).

## Learning from existing content

**📚 Library** (toolbar) shows every definition by kind with previews (piece art and movement
diagrams, icons). *Inspect* opens it read-only; *Use as template* creates your own copy. The
New-definition dialog can also start from any existing definition.

## Find and replace

**Ctrl+F** finds text in the open definition, **Ctrl+H** also replaces (or 🔍 in the document
bar). In the visual editor matches inside collapsed sections and nested blocks are revealed,
scrolled to and highlighted; ↑/↓ or Enter/Shift+Enter move between them; *Aa* matches case, *ab|*
whole words. Replace changes only editable values: text, and numbers by numbers; property names,
the identifier (use *Change id…*) and built-in content are never changed, and every replacement is
validated like any other edit. In JSON mode the keys open the code editor's own find/replace.

**Find in all files** (bottom panel, **Ctrl+Shift+F**) is a deep search: it finds a text anywhere
inside every definition and pack manifest — keys and values at any depth, unsaved changes included —
so you can track where a variable, an id or a message is used. *Aa* and *ab* work as above. Results
are grouped by file with the path inside it; clicking one opens the definition with its find bar on
that match.

## Hiding packs

Hover a pack in the tree and click 🙈 (or right-click → *Hide pack from the editor*) to hide it: it
is left out of the tree, the deep search and every suggestion (reference pickers, JSON completion,
piece palettes, the library), so you do not depend on it by mistake. Hiding is only an editor view
choice on this device: games and validation still use the pack, and values that already reference
it keep working. "N hidden packs · show" at the bottom of the tree lists them; 👁 shows one again.

## Tabs

Right-click a tab: *Close*, *Close others*, *Close all*, *Close saved tabs*, *Find references*,
*Reveal in file tree* (expands the folders and highlights the file), *Open file location*
(desktop), *Copy identifier*. Drag tabs to reorder them; middle-click closes. Closing tabs with
unsaved changes asks once for all of them (save and close, or discard).

## Files and folders

The tree shows packs, folders and files as stored. Right-click (or ⋯) for: Open, Show in file
explorer (desktop), New definition / New folder here, Duplicate, Rename / move, Cut, Copy, Paste,
Copy identifier, Find references, Delete. Drag files and folders onto a folder or pack to move
them (within your pack) or copy them (from built-in content). Ctrl+X / Ctrl+C / Ctrl+V work on
the selected tree item. Moving keeps identifiers: a generated id that the new path would change is
written into the file, so references stay valid. Pasting a definition at a pack's root puts it in
its kind folder. Built-in packs are read-only (copy, duplicate and inspect only).

## Assets

Image fields and icons open the **asset browser**: every image of every pack with previews and
search; *Import file…* (or drop files on the gallery) copies images into your pack's `assets/`
folder and creates their asset definitions automatically. An asset's `file` is chosen from the
pack's files (or imported) instead of typed.

## Reloading

**Reload** compares the files on disk (or browser storage) with the editor: changes made outside
the editor and your unsaved edits are listed first, and you choose to keep your unsaved edits or
discard them.

## Testing

**▶ Run last test** (or F5) replays the most recent test configuration; its label shows which.
The ▾ menu lists recent configurations, *Test the open gamemode* and *New test configuration…*
(gamemode, starting position, a bot playing one side, a seed for repeatable random choices).
Tests always use the current editor state — **unsaved changes included, nothing is saved or
discarded** — and *Back to editor* returns to your tabs as you left them.

## Test mode

Test games open the **test mode** panel (🛠 in the game toolbar; also
available in any game with Settings → Debug information):

* **Inspector** — current player, phase, turn, ply, last move, result; all pieces (state, tags,
  effects, editable variables); cells; game, turn, player and engine variables (editable); active
  effects; legal actions; rule sets, toggles, clocks, random-number generator state.
* **Events** — the structured event log by ply; click an event to step through its action chain.
* **Why?** — whether a move from/to is permitted, step by step (rule, royal safety, filters,
  blocked paths, missing rules); why the game ended; trigger history (activated or skipped, with
  the reason); engine decisions (why a bot chose its move).
* **Tools** — switch any player between human and bot, pause/step bots, rewind to the viewed
  position (or undo), restart with a seed, run triggers and actions, test conditions, run random
  simulations from the current position.

Variable edits and manual actions mark the game as a **modified sandbox** (shown in the status).

## Changing the built-in packs permanently (developers)

The in-app protection stays on: built-in packs are read-only in the editor and the app always
loads them from the protected copy. To change Standard Chess or the examples in the source:

1. Edit (or add) files under `content/builtin/<pack>/` in the project folder — e.g.
   `content/builtin/examples/triggers/explosion.json`. The editor can help: duplicate the
   definition into your pack, edit it visually, then copy the JSON (JSON tab) into the built-in
   file, keeping its `id`.
2. Run `npm run validate-content` to check it.
3. Run **`npm run content:protect`**. It rewrites `resources/protected/builtin-content.json` (every
   built-in file with its SHA-256) from `content/builtin`. This is what makes the change
   permanent: the renderer bundle and the start-up check both use that protected copy.
4. Rebuild / restart (`npm run build`, `npm run dev` or the desktop app).

What happens if you skip step 3: at the next start (desktop app) or build, the start-up check
compares `content/builtin` with the protected copy, moves your modified or added files to
`content/.recovered/<date-time>/` and restores the originals — nothing is lost, but the change is
undone. To recover it, copy the files back from `content/.recovered/…` and run step 3.
`npm run validate-content` reports any difference ("differs from the protected copy") without
changing files; the test suite also fails until the protected copy matches.
