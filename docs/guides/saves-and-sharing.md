# Saves, replays, profiles and sharing

Phase 6A. Everything here works offline and without an account.

## Saving and continuing

* **Autosave** (Settings → Autosave games, on by default): every move of a local game is saved to
  its autosave slot. The ten most recent unfinished autosaves are kept. Finished games move to
  the history automatically. **Continue** on the main menu resumes the most recent unfinished
  game. Editor test games are never saved.
* **Named saves**: 💾 **Save** in the game panel stores a copy under a name you choose; it does
  not change later. Saves are kept until you delete them.
* **Saved games & replays** (main menu): every saved, autosaved, finished and imported game, with
  filters, search, a board preview, players, result and date. **Continue** resumes an unfinished
  game (as itself, or *Continue as a copy* from the ⋯ menu); **Replay** opens a finished game in
  review. The ⋯ menu renames, exports (game file or PGN), copies the FEN or deletes.

A saved game contains its own copy of the rules (a *rule snapshot*): it loads and plays the same
way after the packs it used are edited, switched off or deleted.

## Undo, redo and comments

* **↶ Undo / ↷ Redo** (local and editor test games): undo takes back your last move — with
  bots, their replies too — restoring the complete earlier state (variables, effects, clocks,
  pending choices, random generator). Redo replays exactly what was taken back, including random
  outcomes. Playing a new move clears redo. Online games (Phase 6B) will not offer undo.
* **Reviewing** earlier positions (move list, ◀ ▶, arrow keys) never changes the live game;
  ✎ explores a sandbox branch from the shown position.
* **💬 Comment** attaches a note to the shown position. Comments are saved with the game, shown in
  the move list (💬) and exported to PGN as `{comments}`.

## Import and export

| What | Export | Import |
|---|---|---|
| Game file (`.mcgame.json`, any gamemode) | ⤓ Export in the game; ⋯ → Export game file | Saved games → Import file |
| PGN (gamemodes with chess notation) | ⤓ PGN in the game; ⋯ → Export PGN | Import file or Paste PGN / FEN |
| FEN (position) | ⋯ → Copy FEN | Paste PGN / FEN (starts a game from it) |
| Content packs (`.mcpack`) | Content packs → ⤓ Export | Content packs → Import pack archive |

PGN import plays the main line through the gamemode's own move validation (the `Variant` tag
selects a gamemode by id; standard chess otherwise). Comments become annotations; variations and
NAGs are dropped. If a move cannot be played, the game is imported up to it and the problem is
shown. Imported game files always get a new id, so they never overwrite your saves.

### The extended game format (`modular-chess/game`, version 1)

A JSON object:

```json
{
  "format": "modular-chess/game", "version": 1,
  "meta": { "id": "g…", "name": "…", "kind": "manual|autosave|finished|imported",
            "createdAt": 0, "updatedAt": 0, "gamemode": "standard:gamemode/classic",
            "gamemodeName": "Standard Chess", "startingBoard": "…",
            "players": [{ "id": "white", "name": "White", "color": "#fff", "controller": "human|bot:<profile>|automation" }],
            "result": "Black won (checkmate)" , "plies": 4, "preview": "<FEN>" },
  "content": { "snapshot": { "…": "every resolved definition used, assets inlined" },
               "gamemode": "…", "startingBoard": "…" },
  "initial": { "…": "game state right after the start" },
  "state":   { "…": "game state when saved (clocks frozen)" },
  "setup":   { "controllers": { "black": { "profile": "…" } }, "seed": "…", "params": {}, "clock": null, "fen": null },
  "annotations": { "0": "comment before the first move", "3": "comment after the third action" }
}
```

The state includes pieces, variables (game, player, piece, cell), active effects, turn order and
phase, clocks, rule state (castling, en passant…), position history, pending choices, trigger
state, the random generator state, the result and every action record. Each record keeps the
action key, the choices made (in order), random outcomes and whether an engine chose it.

**Loading is verified**: the game is rebuilt from `initial` by replaying the records under the
snapshot's rules and compared with `state`. A file whose state was edited by hand loads as the
replayed game, with a notice. Files are checked for size (32 MB), definition count, action count,
piece and player counts and identifier syntax before anything is replayed.

## Content-pack archives

**Content packs → ⤓ Export** writes a `.mcpack` file (a zip) with the pack, the custom packs it
depends on (built-in dependencies are referenced, not copied) and their asset files.
**Import pack archive** installs the packs it contains into your custom content:

* archives are untrusted: entry count, file sizes (checked after decompression), total size and
  compression ratio are limited; paths are normalised and must stay inside a listed pack; only
  content and asset file types are accepted; no code is ever run;
* built-in packs are never written; a custom pack with the same id is replaced only when
  *Replace custom packs with the same id* is ticked;
* problems in the imported definitions are reported and can be fixed in the editor.

## Profiles and statistics

Saved games shows the active **profile** (name and avatar: an emoji or a PNG/JPEG/GIF/WebP image
up to 200 KB). **+ Profile** adds one and the selector switches between them. Statistics count
finished games with one local human seat (against bots, or against a human sharing the device
counted as "human"): wins, losses, draws, per gamemode and per opponent. Each game counts once.

Profiles and games are stored on this device only: in the desktop app under the app's data
folder (`data/`), in the browser in IndexedDB.


**Saves belong to profiles (Phase 7B).** Saved games, autosaves, the history of finished games
and **Continue** belong to the active profile; switching profiles shows that profile's games.
Saves made before this existed are adopted once by the profile active at the first start.
**Profile → Recent games → 🗑 Delete all saved games** (or the same button in Saved games) deletes
that profile's saves after a confirmation; its statistics and the other profiles are untouched.
Deleting a profile deletes its saves too (after a confirmation).

**Detailed statistics** appear under the totals: winning streaks, time played (pauses of more than
five minutes between moves are not counted), moves, captures and promotions (or other piece changes
chosen with a move), the most played gamemode, the strongest bot beaten (by Elo when known), results
against bots, on this device and online, and results per gamemode by opponent type. A game counts
once (by its id): reconnecting, reviewing, reopening or replaying it never counts again. Games
finished before these statistics existed count only in the totals.

## Multiplayer (Phase 6B — direction)

Multiplayer will be private and player-hosted: one player hosts, friends join with an invitation
code, and the host's game checks every move. There are no project servers, accounts or
matchmaking; only the host needs the content packs (guests receive the game's rules for that
session without installing anything). Connections are direct (WebRTC with invitation codes, or a
direct connection on the same network, through port forwarding or a VPN the players already
use). Direct connections do not work on every network — some mobile and corporate networks block
them; the app will explain this and offer these alternatives rather than a relay service.
See `docs/ARCHITECTURE.md` §12b.
