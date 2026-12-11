# Playing with friends (private multiplayer)

Multiplayer is private and player-hosted. One player **hosts a lobby** on their own device; friends
join it with **one lobby code**. There is no game server, account, matchmaking or paid service.
Only the host needs the content packs.

## Playing online (the project's own free connection service)

Friends anywhere — other Wi-Fi, mobile data — join your lobby with its code from their copy of
the app. The game is **not** hosted online: it runs in each player's app; only the host needs the
content packs.

A small connection service on a free Cloudflare account
(`https://modular-chess.seccuenta50.workers.dev`, code in `worker/`) helps the two apps find each
other: it passes one connection offer and its answer between them (identified by a hash of the
lobby code, never the code), then forgets them. When the networks need it (often on mobile data),
it hands out short-lived passes for Cloudflare's TURN relay — only for a lobby that has a host
connected right now, with limits per address and per day. Games, chat and content travel directly
between the apps, encrypted end to end (through the relay too). Nothing is stored. On the free
plan, exceeding Cloudflare's limits makes requests fail; it never bills. Turn it off in
Settings → Friends.

The service depends only on the small connection protocol, so game updates do not need it to be
updated. If the service itself changes, double-click `worker/deploy.bat`. Its keys live in
`../Modular Chess - private keys`, outside the Git repository; a Git pre-commit check
(`tools/git-hooks/pre-commit`, installed in `.git/hooks`) refuses commits containing them. To
revoke them: Cloudflare dashboard → My Profile → API Tokens (deploy key), and Realtime → TURN (relay
key).

## Joining with the lobby code

1. **Host:** Main menu → **Play with friends** → **Create lobby**. The lobby shows a code such as
   `K7QM-2XRA`. Share it with everyone (it is reusable; typing is forgiving: case, spaces, O/0, I/1).
2. **Friends:** Main menu → **Play with friends** → type the code → **Join**.

How the code finds the lobby depends on where your friends are:

| Where | What to share | Needs |
|---|---|---|
| **Same network** (home Wi-Fi, LAN) | the code alone | the desktop app on both sides (LAN discovery). Nothing leaves your network. |
| **Direct** (VPN overlay such as Tailscale/ZeroTier, or a forwarded port) | `K7QM-2XRA@address:port` — the lobby's **⋯** menu lists it | the host runs the desktop app; the address must be reachable (VPN address, or your public address with TCP port 47615 forwarded on the host's router) |
| **Anywhere, through a relay** (optional) | the code alone (if both set the same relay) or the relay link from the **⋯** menu | a signalling relay both of you trust (see below) |
| **Fallback** | an invitation code, answered by a reply code (one pair per friend) | nothing — under “Invite with a code pair” in the lobby, and “I have an invitation code pair” when joining |

A browser (web build) cannot listen for connections: it hosts through a relay or with code pairs, and
joins through a relay, a code pair, or `code@address` of a desktop host (from a page served over
`http://`; browsers block `ws://` from `https://` pages).

### The optional signalling relay

A relay only introduces devices to each other: it forwards one WebRTC connection offer and its answer,
then the game runs directly between the players. It never sees moves, chat or content. It does see a
hash of the lobby code (not the code), the players' IP addresses and their connection offers (which
contain network addresses). None is built in or used unless you enter one.

* Run your own anywhere both players can reach: `npm run relay` (port 47617; `PORT=…` to change),
  then enter `ws://that-host:47617` — or `wss://…` behind a TLS proxy — in **Settings → Friends →
  Signalling relay**.
* It needs no database and keeps nothing; it limits join attempts per address.
* Limitation: after the introduction the devices still need to reach each other directly. Without a
  TURN server (Settings → Friends → Connection helpers) roughly 10–25% of network pairs (mobile
  carrier NAT, symmetric NAT, strict firewalls) cannot connect.

## Who can get in

* **Rate limits:** a device that tries 5 wrong codes waits a minute; 30 wrong codes in a minute pause
  new joins for everyone. Codes expire after 24 hours (reconnections keep working).
* **New lobbies start 🔒 Locked with ✋ Ask me on:** people who enter the code knock, and a banner
  lets you **Let in** or **Decline** them. Turn **Ask me** off while locked to refuse everyone new;
  **🔓 Open** with Ask me off lets anyone with the code straight in. Reconnections always work.
* **↻ New code:** the old code stops working immediately.
* **The ⋯ button on each player** opens their profile and statistics. The host also gets:
  * **👑 Make host** — hands the lobby over (you stay as a guest).
  * **Kick** — removes them; they can join again with the code.
  * **Ban** — removes them and refuses their profile identity and reconnection token in this lobby.
  * **Remove from lobby** (disconnected players) — frees their seat and drops them from the list.
* **🧹 Clear** empties the chat — for everyone when the host does it, on your own device otherwise.
  The same button sits next to the chat box inside a game.

## Reconnection and host changes

* A dropped connection is retried automatically with the same code; the player keeps their seat and
  the time already spent on their turn. (Code pairs cannot be redialled: ask for a new invitation.)
* The player marked **next host** keeps a backup of the lobby. If the host leaves or their device
  disappears, the next host takes over after a few seconds and everybody reconnects to them
  automatically — membership, chat, settings, seats, readiness, the game's content and a running
  game (position, clocks, random state, history, pending choices) continue. Only that player can take
  over, and only when no host answers for the code, so two hosts cannot appear.
* **👑 Make host** hands the lobby over on purpose; the old host stays as a guest.
* **Hidden information:** in games that hide something, the next host's backup is encrypted and
  another player keeps the key; the game resumes when both are present. If that is impossible
  (for example only two players were in the lobby), the game cannot continue there: everyone keeps
  their own saved copy (see below), and the original host can resume theirs from Saved games.
* Requirements for automatic host changes: the next host must be able to host (desktop app, or a
  relay), and the others must be able to reach it (same network or the relay). `code@address`
  joins cannot follow a host change.

## The lobby

* **Players:** avatars, names, profile cards (picture, line, statistics), ready and connection
  status, content-sync progress, who is next host.
* **Pastimes** (in the middle), switchable with the tabs (the host any time, others between
  rounds); anyone can join or leave; your own moves show instantly (the host confirms them), so
  guests are not at a disadvantage; they pause while a game is played:
  * **Knight rush** (default): a chess board, one knight each; jump like a knight onto coins;
    landing on another knight sends it away and steals a coin; most coins after 60 s wins.
  * **Territory:** paint cells next to your colour (taking other colours too); ★ paints a 3×3 burst
    (stars caught in a burst burst too); biggest territory after 60 s wins.
* **Next game:** preview and summary for everyone. The host's **⚙ Set up the game** uses the same
  gamemode browser, starting positions, time controls, rules and game options as local games.
* **Seats:** everyone (host included) can **Take** a free seat or **Leave**. The host also assigns
  players or bots, **🔒 locks** seats, **🎲 Shuffle** (seated players) or **🎲 Everyone** (extra
  people watch), **⇄ Swap**, **🤖 Fill** empty seats, and chooses what happens to empty seats at
  the start: wait, a chosen bot with a strength, or random compatible bots. **🎲 every game**
  shuffles before each game. Players nobody controls (neutral or hidden “players” of a gamemode)
  never get a seat and are never shuffled, swapped or filled.
* **Rematch:** sides swapped (⇄) or seats shuffled (🎲), without reconnecting; the host can change
  the gamemode between games.
* **Chat** in the lobby and beside the board. **🧹 Clear** empties it for everyone (host) or on
  your device (guests).

## Clocks

Each player's own device measures their thinking time and stops it the moment they move, so
network delay is never charged; the host applies increments and delays and times out a player who
stops answering. Every device shows the running clock ticking from when the turn began there.

## Game options

Premoves (and their clock cost, default 0.5 s), takebacks and training aids belong to the game, not
to each player: the host chooses them in the setup, everyone gets the same, they are saved with the
game and cannot change during it. Takebacks are never available online. The host's last choices are
remembered.

Engine help online: training aids for the players follow the game options. **👁 Evaluation for
spectators** (on by default) gives people who are watching the evaluation bar, engine lines and move
marks while the game runs. After a game everyone can review it with the engine. The engine runs on
each device (nothing is sent to anyone); games with hidden information are analysed only once over. Personal settings (theme, sounds, board look, whether *you* use premoves) stay personal.

## Saves and profiles

Every online game is saved automatically for each player (Saved games & replays, tagged 👥), once
per lobby game even across reconnections and host changes, and finished games count once in the
profile's statistics. In games with hidden information each player's save holds only what they saw
(review only). Others can be reviewed, analysed, exported and continued locally.

**Profile** (main menu or the lobby's “My profile”): name, picture (emoji or an image, reduced to
128×128), colour, a short public line, statistics by gamemode and opponent, recent games. Lobbies see
the public part; players are told apart by a random profile identity, not by name.

## Limitations

* No relay or TURN server is provided; some networks cannot connect directly.
* Clock times are measured on each player's device and trusted by the host (as between friends).
* Host changes need the next host to be reachable by the others (same network or relay).
* Hidden *variables* that are part of the shared state are visible to a determined guest; hidden
  pieces are removed from guests' views. The next host and the key holder together could read a
  protected backup.
* A browser cannot host by code without a relay, and cannot be reached by `code@address`.
