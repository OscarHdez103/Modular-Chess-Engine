# Visuals, fog of war and board interactions

Content packs can show what happens in a game (particles, pop-ups, projectiles, coin flips …),
hide parts of the board (fog of war) and let players use moves and abilities with right-clicks or
long-presses. All of it is data; the examples below are taken from the built-in **challenges** and
**examples** packs.

## 1. Visuals

A visual only *shows* a committed outcome. It never changes the game, never runs while moves are
simulated or searched by engines, and players who may not see its targets (hidden information)
never get it. Visuals are recorded with the move that produced them, so stepping forward through
a game (review, replays) shows them again, and online guests receive the host's visuals for the
moves they can see.

### Styles

| `style` | What it draws | Main fields |
|---|---|---|
| `burst` | particles flying out of each target | `colors`, `count`, `spread`, `shape` (circle, square, star, spark), `asset` (image particles) |
| `highlight` | glowing cells | `color`, `animation` (pulse, appear, fade, spin, bounce, none) |
| `projectile` | something flying from `from` to `to` | `color` or `asset`, `arc`, `durationMs` |
| `image` | a picture on each target (PNG, SVG, animated GIF) | `asset`, `size`, `animation` |
| `text` | short floating text | `text`, `color`, `size` |
| `popup` | a card over the board (title, text, picture); targets are highlighted | `title`, `text`, `asset`, `position` (center, top, bottom), `color` |
| `flip` | a coin (or any token) spinning and landing on `result` | `faces` (`value`, `label`, `color`, `textColor`, `asset`), `result` |
| `ripple` | expanding rings | `color`, `spread` |

Common fields: `durationMs`, `delayMs` (e.g. wait for the move animation), `size` (in cells),
`sound` (a sound-set key such as `capture`, `notify`, or an asset).

### Showing one

The **showVisual** action (from triggers, actions, movement rules' `onExecute`, abilities):

```json
{ "type": "showVisual", "style": "burst", "at": "$cell",
  "colors": ["#ff6f00", "#ffca28", "#e53935"], "count": 30, "spread": 1.6 }
```

* `at`: a piece, a cell, or a list of them (pieces are shown where they stand);
  `from` / `to` for projectiles.
* `text` and `title` are expressions: use **format** to say exactly what happened.
* `result` (coin flips) and `players` (only these players see it) are expressions too.
* `visual`: a **visual definition** (`<pack>/visuals/<name>.json`, kind *Visual* in the editor,
  with a live preview) to reuse a look; the action's own fields override it.

```json
{ "type": "showVisual", "visual": "challenges:visual/event", "at": "$p",
  "title": "Event: transformation",
  "text": { "op": "format", "text": "Piece {p} ({c}) transformed into a {t}",
            "values": { "p": "$p", "c": "$p.cell", "t": "$t" } } }
```

→ *"Piece White Queen (a4) transformed into a Knight"*. `format` describes values for people: a
piece reads "White Queen", a cell "a4", a piece type (or its id) "Knight", a player "White", a list
"a, b"; `{name.field}` reads a field. `describe` turns one value into such text.

Effects and abilities can carry a `visual` (a definition id or the fields written inline): it is
shown on the target when the effect is applied, and on the piece (or first target) when the
ability is used. Examples: `challenges:effect/golden` (sparkle), `challenges:ability/open_horse`.

**Random choices that a visual must describe** (which piece changed, which cell crumbled) are made
once and bound with `forEach` over a one-element list, then used by both the change and the visual:

```json
{ "type": "forEach", "as": "c",
  "list": [ { "op": "choice", "values": { "op": "filter", "list": { "op": "regionCells", "region": "all" }, "as": "c", "where": "$c.empty" } } ],
  "actions": [ { "type": "setCellInaccessible", "cell": "$c", "plies": 8 },
               { "type": "showVisual", "style": "burst", "at": "$c", "shape": "square" } ] }
```

Players choose how much they see in **Settings → Accessibility → Game visuals**: *All*, *Calm*
(no particles or motion: pop-ups and highlights fade in) or *Off* (pop-ups still leave a line in the
messages). *Reduced motion* implies *Calm*.

Examples in the built-in packs: explosive captures (`examples:visual/explosion`), coin toss
(`flip`), expanding board (`challenges:visual/appear`), event chess (pop-ups + highlights),
sniper bishops (`challenges:visual/shot` + `impact`), random transformations, turncoats, swamps.

## 2. Fog of war (`visibility` rule entry)

```json
{ "key": "fog", "type": "visibility", "sight": "$params.fogSight",
  "distance": "$params.fogDistance", "overlay": "$params.fogOverlay" }
```

* `sight`: `"moves"` — each piece sees the cells it could move to or capture on, following its own
  movement rules, the board's shape and obstructions (a rook sees along open lines up to the first
  piece; a pawn its pushes, including a double step when it may make one, and both capture cells);
  `"distance"` — every cell within `distance` king steps. Expressions allowed (gamemode options).
* `overlay`: draw fog over unseen cells (otherwise only the pieces there are hidden); `color`,
  `opacity` and `texture` (an asset) change its look. `players`: who plays in the fog (default all).
* What a player sees is worked out from **their own pieces only**, so the fog never reveals what
  they may not know. Other players' pieces on unseen cells are left out of their view online, in
  saves of their view and on screen; moves of pieces they cannot see read "?" in their move list,
  and visuals on unseen cells are not shown. Spectators see only what every player sees. In
  pass-and-play the fog follows the player to act; finished games and the test mode show all.

The Fog of war challenge uses it with *dark chess* rules (no check, capturing the king wins — so
legal moves reveal nothing) and options for the sight. Visibility *effects* (`visibility` modifier
with `hiddenFrom`) still hide single pieces, and effect definitions' `visibility` (all / owner /
none) hides the effects themselves.

## 3. Board interactions

A movement rule or an ability can say how players choose it on the board (`interaction`):

| `input` | How | Example |
|---|---|---|
| `primary` (default) | ordinary click or drag on the target | — |
| `secondary` | right-click the target (touch: long-press it, or press the hint button and tap) | sniper bishops' shot: `{ "input": "secondary", "label": "Shoot", "icon": "🎯" }` |
| `self` | right-click / long-press the piece itself (abilities without targets) | Trojan knights' *Open the horse* |
| `button` (abilities, default) | the ability bar | — |

* While a piece is selected, its special interactions are listed beside the board with how to use
  them; secondary targets carry a small marker (the `icon`).
* An ordinary click plays the ordinary move to a cell; a cell reachable only through a secondary
  interaction takes an ordinary click too. When several actions remain, the usual choice dialog
  asks which (with their names).
* Right-click annotations keep working: dragging with the right button draws arrows, right-clicks
  with Shift/Ctrl/Alt mark squares, and a plain right-click marks squares wherever no interaction
  applies. Selection, dragging, reserve drops and premoves are unchanged (premoves use ordinary
  moves only).
* The chosen action is an ordinary legal action: legality, engines (they never "click"), online
  validation, saves and replays treat it like any other.

Abilities of pieces come from piece definitions (`abilities`) or from a gamemode's
`abilityGrants` with `pieces`; the control's phase must permit `ability`
(`challenges:control/moves_and_abilities`).

## 4. Cell appearances

A `cell_appearance` definition says how cells look while they match; it follows the game state,
so replays, board previews, the editor's board and online guests all show the same:

```json
{ "schemaVersion": 1, "id": "challenges:cell_appearance/crumbled", "name": "Crumbled cell",
  "match": { "inaccessible": true }, "color": "#3e2723", "opacity": 0.92, "pattern": "rubble",
  "patternColor": "#a1887f", "icon": "⛔", "border": { "color": "#d84315", "width": 0.05, "dashed": true },
  "intensity": { "op": "add", "args": [0.3, { "op": "multiply", "args": [0.7, "$cell.inaccessibleFraction"] }] },
  "label": { "op": "format", "text": "Crumbled: no piece may land on or pass through this cell for {n} more moves", "values": { "n": "$cell.inaccessibleFor" } },
  "transition": { "appearMs": 350, "disappearMs": 1600, "changeMs": 900 }, "priority": 5 }
```

* **Which cells**: `match` — `terrain`, cell `tags`, `effects` on the cell, `inaccessible`
  (setCellInaccessible), `blocked`, `cells` — and/or `when` (a condition; bindings `$cell`,
  `$state`, `$params`, `$viewer`). Effects can also name one with `cellAppearance`.
* **Where it applies**: list it in a gamemode's, ruleset's or board's `cellAppearances`.
* **Look**: `layer` (`base` replaces the square, `overlay` is drawn over it), `color`, `opacity`,
  `pattern` (cracks, rubble, water, reeds, mud, dots, stripes, hatch, grid, ice, lava, glow) and
  `patternColor`, `asset` (image, SVG or animated GIF), `border`, `icon`, a looping `animation`
  (pulse, shimmer, flow), and a `label` shown on hover and read by screen readers.
* **Over time**: `intensity` (0–1, recomputed after every action: fainter, and fewer rubble stones,
  as it falls) and `transition` (fade in, fade out when the cell stops matching, smoothing of
  intensity changes). New cell facts help: `$cell.inaccessible`, `$cell.inaccessibleFor` (plies
  left) and `$cell.inaccessibleFraction` (1 → 0).
* A board's own `cells[].color` is honoured as the square's colour.
* The editor shows a preview (full, medium and low intensity) and draws matching appearances on
  the board editor's cells.

Built-in examples: `challenges:cell_appearance/swamp` (terrain swamp), `…/crumbled` (crumbling
board), `…/portal` (portal cells, labelled with their destination).

## 5. Messages and pop-ups stay readable

* Messages in the game panel stay at least their reading time (about 15 characters a second plus a
  moment to notice), at least the "Messages stay at least" setting, longer when important; a move
  never removes them. When several arrive at once they queue (three on screen, "+N more"), each
  timed from when it appears; each has ✕, and "Dismiss all".
* Pop-ups and coin flips over the board also stay long enough to read; they never block clicks
  and turn see-through while the pointer is over the board; several at one position stack.
* Content: `showMessage` / `notify` take `title`, `importance` (`info` / `important`),
  `durationMs` and `untilDismissed` (both may be computed); visuals take `durationMs` and
  `untilDismissed` (pop-ups and coin flips). Particles, projectiles and other effects keep exactly
  their own `durationMs`.
* Players: Settings → Accessibility → "Messages and pop-ups stay longer" (1–4×) and "Keep messages
  until I close them".

## 6. Related additions

* **`notNull`**: a value known not to be null here (e.g. `$piece.cell` of a piece on the board) —
  removes the "may be null" warning; if it is null after all, the action stops with an error.
  Prefer `coalesce` when null is possible and has a fallback.
* **Notation templates**: a movement rule's `notation` may contain `{piece}`, `{from}` and `{to}`
  (sniper shots read `B*c3`).
* **Piece `startCell`**: the cell a piece was first placed on (its home), e.g. to send pieces home.
* **Engines and draws**: the built-in engine has a *contempt* (default 20 centipawns): it avoids
  repetitions and other draws unless it is behind by more. A gamemode can set engine evaluation
  defaults with `engineEvaluation` (Multiplying pawns uses `{ "contempt": 120 }`, so engines do
  not settle for the capture loop that repeats the position); bot profiles override them.
