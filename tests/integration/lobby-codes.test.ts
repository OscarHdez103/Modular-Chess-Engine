/**
 * Lobby codes, automatic reconnection, host migration, seat tools, shared settings, the lobby
 * activity and hidden nobody-controlled players (spec §28), over a simulated network.
 */
import { afterEach, describe, expect, it } from "vitest";
import { Runtime } from "../../src/runtime/bootstrap.js";
import { LobbyPeer, type PeerOptions } from "../../src/networking/lobby.js";
import { MemoryNetwork } from "../../src/networking/rendezvous.js";
import { LobbyGuest } from "../../src/networking/guest.js";
import { normaliseCode, parseJoinInput, formatJoin } from "../../src/networking/codes.js";
import { unpack } from "../../src/networking/codec.js";
import { knightTargets } from "../../src/networking/activity.js";
import type { GameSession } from "../../src/session/session.js";
import { manifest, runtimeWith } from "../helpers.js";

const until = async (fn: () => boolean, ms = 20000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 5));
  }
};
const card = (name: string) => ({ id: `id-${name}`, name, avatar: "♞" });
const peers: LobbyPeer[] = [];
afterEach(() => {
  for (const p of peers.splice(0)) p.vanish();
});

const FAST = { retryDelaysMs: [50, 100, 200], deputyGraceMs: 400, giveUpAfterMs: 8000 };

async function world(files: Record<string, unknown> = {}) {
  const net = new MemoryNetwork();
  net.latencyMs = 10;
  net.jitterMs = 5;
  const { runtime, registry } = await runtimeWith(files);
  const opts = (name: string, withContent = false): PeerOptions => ({ runtime: withContent ? runtime : new Runtime({ sources: [] }), registry: withContent ? registry : null, profile: card(name), rendezvous: net.device(name), ...FAST, hostOptions: { graceMs: 400, access: { locked: false, approval: false } } });
  const host = await LobbyPeer.host(opts("Host", true));
  peers.push(host);
  const join = async (name: string, code = host.host!.code) => {
    const p = await LobbyPeer.join(opts(name), { code });
    peers.push(p);
    await until(() => (!!p.guest?.you && p.guest.connected) || p.status === "ended");
    if (p.status === "ended") throw new Error(p.endReason ?? "ended");
    return p;
  };
  return { net, host, join, runtime, registry, opts };
}

describe("lobby codes", () => {
  it("parses codes, code@address and links; forgives case and look-alike letters", () => {
    expect(normaliseCode("k7qm 2xra")).toBe("K7QM-2XRA");
    expect(normaliseCode("K7QM-2XRO")).toBe("K7QM-2XR0");
    expect(normaliseCode("hello")).toBeNull();
    expect(parseJoinInput("k7qm-2xra@192.168.1.20:47615")).toEqual({ code: "K7QM-2XRA", address: "192.168.1.20:47615" });
    expect(parseJoinInput("K7QM2XRA@10.0.0.5")).toEqual({ code: "K7QM-2XRA", address: "10.0.0.5:47615" });
    const link = formatJoin({ code: "K7QM-2XRA", relay: "wss://relay.example/x" });
    expect(parseJoinInput(link)).toEqual({ code: "K7QM-2XRA", relay: "wss://relay.example/x" });
  });

  it("several friends join with the same code; a new code locks the old one out; locking and approval work", async () => {
    const w = await world();
    const a = await w.join("Ann");
    const b = await w.join("Bo");
    const h = w.host.host!;
    expect([...h.participants.values()].map((p) => p.profile.name).sort()).toEqual(["Ann", "Bo", "Host"]);
    expect(a.guest!.lobby!.code).toBe(h.code);
    const old = h.code;
    h.regenerateCode();
    await until(() => a.guest!.lobby!.code === h.code);
    await expect(w.join("Cy", old)).rejects.toThrow();
    const c = await w.join("Cy", h.code);
    expect(c.guest!.connected).toBe(true);
    h.setLocked(true);
    await expect(LobbyPeer.join(w.opts("Dee"), { code: h.code }).then(async (p) => {
      peers.push(p);
      await until(() => p.status === "ended");
      return p.endReason;
    })).resolves.toMatch(/locked/);
    h.setLocked(false);
    h.setApproval(true);
    const e = await LobbyPeer.join(w.opts("Eve"), { code: h.code });
    peers.push(e);
    await until(() => e.status === "pending");
    const pendingId = [...h.participants.values()].find((p) => p.profile.name === "Eve")!.id;
    expect(b.guest!.lobby!.participants.some((p) => p.profile.name === "Eve")).toBe(false);
    h.admit(pendingId);
    await until(() => e.status === "connected" && !!e.guest!.you);
  });

  it("wrong codes reaching the host (e.g. a direct address) are rate-limited per device", async () => {
    const w = await world();
    const h = w.host.host!;
    const attempt = async (code: string) => {
      const g = new LobbyGuest({ runtime: new Runtime({ sources: [] }), profile: card("Mallory"), code });
      g.connect(await w.net.device("Mallory").dial({ code: h.code }));
      await until(() => g.goodbye !== null || g.connected);
      return g;
    };
    for (let i = 0; i < 5; i++) expect((await attempt(`AAAA-AAA${i}`)).goodbye!.reason).toMatch(/Wrong lobby code/);
    expect((await attempt(h.code)).goodbye!.reason).toMatch(/Too many attempts/);
    // Another device is not affected.
    expect((await w.join("Ann")).guest!.connected).toBe(true);
  });

  it("reconnects automatically after a dropped connection; kicked players cannot come back", async () => {
    const w = await world();
    const a = await w.join("Ann");
    const id = a.guest!.you!;
    w.net.disconnect("Ann");
    await until(() => a.status === "reconnecting");
    w.net.restore("Ann");
    await until(() => a.status === "connected" && !!w.host.host!.participants.get(id)?.transport?.open);
    expect(a.guest!.you).toBe(id);
    w.host.host!.kick(id);
    await until(() => a.status === "ended");
    expect(a.endReason).toMatch(/Removed/);
    // The old token and identity are refused, even with the current code.
    const again = new LobbyGuest({ runtime: new Runtime({ sources: [] }), profile: card("Ann"), code: w.host.host!.code, token: a.guest!.token! });
    again.connect(await w.net.device("Ann2").dial({ code: w.host.host!.code }));
    await until(() => again.goodbye !== null);
    expect(again.goodbye!.code).toBe("kicked");
  });

  it("a kick without a ban lets the player join again; offline players can be removed", async () => {
    const w = await world();
    const a = await w.join("Ann");
    w.host.host!.kick(a.guest!.you!, false);
    await until(() => a.status === "ended");
    const back = new LobbyGuest({ runtime: new Runtime({ sources: [] }), profile: card("Ann"), code: w.host.host!.code, token: a.guest!.token! });
    back.connect(await w.net.device("Ann2").dial({ code: w.host.host!.code }));
    await until(() => back.connected);
    expect(back.goodbye).toBeNull();
    // A disconnected player stays listed until the host removes them.
    const b = await w.join("Bo");
    const bid = b.guest!.you!;
    w.net.disconnect("Bo");
    await until(() => w.host.host!.participants.get(bid)?.transport?.open !== true);
    w.host.host!.kick(bid, false);
    expect(w.host.host!.participants.has(bid)).toBe(false);
  });
});

describe("host migration", () => {
  it("the deputy takes over when the host vanishes; lobby, chat, seats and the game (clocks, history, random state) continue", async () => {
    const w = await world();
    const a = await w.join("Ann");
    const b = await w.join("Bo");
    const h = w.host.host!;
    h.configure({ clock: "standard:clock/blitz_5_3" });
    a.guest!.takeSeat("white");
    b.guest!.takeSeat("black");
    a.guest!.chat("hi all");
    await until(() => h.seats.every((s) => s.occupant));
    a.guest!.setReady(true);
    b.guest!.setReady(true);
    await until(() => h.startProblems().length === 0);
    h.startGame({ seed: "mig" });
    await until(() => !!a.guest!.game && !!b.guest!.game);
    expect(a.guest!.game!.session.submit("e4").ok).toBe(true);
    await until(() => b.guest!.game!.session.state.history.actions.length === 1);
    expect(b.guest!.game!.session.submit("c5").ok).toBe(true);
    expect(a.guest!.lobby!.succession[0]).toBe(a.guest!.you);
    await until(() => h.session!.state.history.actions.length === 2 && !!a.guest!.backup?.game?.state && unpack<{ history: { actions: unknown[] } }>(a.guest!.backup.game.state).history.actions.length === 2);
    const before = { rng: h.session!.state.rng, clocks: JSON.stringify(h.session!.state.clocks), history: h.session!.state.history.actions.map((x) => x.data.key), gameId: h.gameId, lobbyId: h.lobbyId };
    // The host's device disappears.
    w.host.vanish();
    w.net.disconnect("Host");
    await until(() => a.role === "host" && !!a.host);
    const nh = a.host!;
    await until(() => !!nh.participants.get(b.guest!.you!)?.transport?.open);
    expect(nh.lobbyId).toBe(before.lobbyId);
    expect(nh.gameId).toBe(before.gameId);
    expect(nh.session!.state.history.actions.map((x) => x.data.key)).toEqual(before.history);
    expect(nh.session!.state.rng).toEqual(before.rng);
    expect(nh.chat.some((l) => l.text === "hi all")).toBe(true);
    expect(nh.seats.map((s) => (s.occupant as { participant: string }).participant)).toEqual([a.host!.me, b.guest!.you]);
    await until(() => b.status === "connected");
    // Play continues: the new host moves, Bo answers.
    expect(nh.session!.submit("Nf3", { player: "white" }).ok).toBe(true);
    await until(() => b.guest!.game!.session.state.history.actions.length === 3);
    expect(b.guest!.game!.session.submit("d6").ok).toBe(true);
    await until(() => nh.session!.state.history.actions.length === 4);
    expect(nh.epoch).toBe(2);
  });

  it("an intentional hand-over moves the lobby; the old host stays as a guest", async () => {
    const w = await world();
    const a = await w.join("Ann");
    const h = w.host.host!;
    h.say("before");
    await until(() => !!a.guest!.backup);
    await w.host.handOver(a.guest!.you!);
    await until(() => a.role === "host" && w.host.role === "guest" && w.host.status === "connected");
    expect(a.host!.chat.some((l) => l.text === "before")).toBe(true);
    expect(a.host!.participants.size).toBe(2);
    expect(w.host.guest!.lobby!.hostId).toBe(a.host!.me);
  });

  it("with hidden information the deputy's copy is sealed; the key holder unlocks it after the host leaves", async () => {
    const w = await world({
      "h/manifest.json": manifest("h", { standard: "^1.0.0", examples: "^1.0.0" }),
      "h/effects/ghost.json": { schemaVersion: 1, id: "h:effect/ghost", name: "Ghost", target: "piece", duration: { unit: "permanent" }, modifiers: [{ type: "visibility", hiddenFrom: "opponents" }] },
      "h/gamemodes/g.json": { schemaVersion: 1, id: "h:gamemode/g", name: "Ghost knights", extends: "standard:gamemode/classic", startingBoards: ["h:starting_board/s"] },
      "h/starting_boards/s.json": {
        schemaVersion: 1, id: "h:starting_board/s", name: "Ghosts", board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"],
        pieces: [
          { type: "standard:piece/king", owner: "white", cell: "e1" }, { type: "standard:piece/king", owner: "black", cell: "e8" },
          { type: "standard:piece/rook", owner: "white", cell: "a1" }, { type: "standard:piece/rook", owner: "black", cell: "a8" },
          { type: "standard:piece/knight", owner: "white", cell: "b1", effects: ["h:effect/ghost"] },
        ],
      },
    });
    const h = w.host.host!;
    h.configure({ gamemode: "h:gamemode/g", clock: null });
    const a = await w.join("Ann");
    const b = await w.join("Bo");
    h.claimSeat(h.me, "white");
    b.guest!.takeSeat("black");
    await until(() => h.seats.every((s) => s.occupant));
    b.guest!.setReady(true);
    await until(() => h.startProblems().length === 0);
    h.startGame({ seed: "ghost" });
    await until(() => !!b.guest!.game);
    expect(h.session!.submit("Nc3", { player: "white" }).ok).toBe(true);
    // seq 2 = the position after Nc3 (seq 1 was the start).
    await until(() => !!a.guest!.backup?.game?.sealed && a.guest!.backup.game.seq >= 2 && b.guest!.keys.size === 1);
    // The deputy (Ann) alone cannot read the game: no plain state, only a sealed one.
    expect(a.guest!.backup!.game!.state).toBeUndefined();
    expect(a.guest!.keys.size).toBe(0);
    const historyBefore = h.session!.state.history.actions.length;
    w.host.vanish();
    w.net.disconnect("Host");
    await until(() => a.role === "host" && !!a.host?.session);
    expect(a.host!.session!.state.history.actions.length).toBe(historyBefore);
    // Bo (black) still does not see the hidden knight.
    await until(() => b.guest!.game!.session.state.history.actions.length === historyBefore);
    expect(Object.values(b.guest!.game!.session.state.pieces).some((p) => p.type === "standard:piece/knight")).toBe(false);
  });
});

describe("seats and shared settings", () => {
  it("random seats keep locked seats, leave extra people as spectators and fill empty seats with bots", async () => {
    const w = await world();
    const h = w.host.host!;
    (h as unknown as { o: { botOffers: unknown } }).o.botOffers = () => [{ profile: "standard:bot_profile/random", label: "Random", eloMin: 400, eloMax: 800 }];
    const a = await w.join("Ann");
    const b = await w.join("Bo");
    // Three people, two seats: white locked for the host.
    h.claimSeat(h.me, "white");
    h.lockSeat("white", true);
    for (let i = 0; i < 6; i++) {
      h.shuffleSeats("everyone");
      expect(h.seatsOf(h.me)).toEqual(["white"]);
      const black = h.seats.find((s) => s.player === "black")!.occupant as { participant: string };
      expect([a.guest!.you, b.guest!.you]).toContain(black.participant);
    }
    // Fewer people than seats: autofill puts a bot in.
    h.lockSeat("white", false);
    h.claimSeat(a.guest!.you!, null);
    h.claimSeat(b.guest!.you!, null);
    h.configure({ autofill: { mode: "random", eloMin: 400, eloMax: 800 } });
    expect(h.startProblems()).toEqual([]);
    h.startGame({ seed: "bots" });
    const bots = h.seats.filter((s) => s.occupant?.kind === "bot");
    expect(bots).toHaveLength(1);
    const elo = (bots[0]!.occupant as { elo?: number }).elo!;
    expect(elo).toBeGreaterThanOrEqual(400);
    expect(elo).toBeLessThanOrEqual(800);
  });

  it("game options are shared: premove cost and premove permission travel with the game; takebacks are off online", async () => {
    const w = await world();
    const h = w.host.host!;
    h.configure({ options: { premoves: true, premoveCostMs: 700 }, clock: "standard:clock/rapid_10_0" });
    const a = await w.join("Ann");
    await until(() => a.guest!.lobby!.settings.options.premoveCostMs === 700);
    expect(a.guest!.lobby!.settings.options.takebacks).toBe(false);
    a.guest!.takeSeat("white");
    h.claimSeat(h.me, "black");
    a.guest!.setReady(true);
    await until(() => h.startProblems().length === 0);
    h.startGame({ seed: "opt" });
    await until(() => !!a.guest!.game);
    expect(a.guest!.game!.session.state.options).toEqual({ premoves: true, premoveCostMs: 700, takebacks: false, assistance: null, spectatorAids: { evaluation: true, moveQuality: true, suggestions: true } });
    expect(a.guest!.game!.session.submit("e4").ok).toBe(true);
    await until(() => h.session!.state.history.actions.length === 1);
    expect(h.session!.submit("e5", { player: "black" }).ok).toBe(true);
    await until(() => a.guest!.game!.session.state.history.actions.length === 2);
    const before = h.session!.clocks.entry("white")!.remainingMs;
    // A premove: the host charges the game's premove cost.
    expect(a.guest!.game!.session.submit("Nf3", { premove: true }).ok).toBe(true);
    await until(() => h.session!.state.history.actions.length === 3);
    expect(before - h.session!.clocks.entry("white")!.remainingMs).toBeGreaterThanOrEqual(700);
  });

  it("nobody-controlled hidden players get no seat and are skipped by swapping, shuffling and autofill", async () => {
    const w = await world({
      "f/manifest.json": manifest("f", { standard: "^1.0.0", examples: "^1.0.0" }),
      "f/players/none.json": { schemaVersion: 1, id: "f:player/none", name: "None", playerId: "none", color: "#888", orientation: "north", controller: "automation", display: { hidden: true } },
      "f/starting_boards/s.json": { schemaVersion: 1, id: "f:starting_board/s", name: "Four plus none", board: "examples:board/four_player_cross", players: ["f:player/none", "examples:player/red", "examples:player/blue", "examples:player/yellow", "examples:player/green"], pieces: [] },
      "f/gamemodes/g.json": { schemaVersion: 1, id: "f:gamemode/g", name: "Four players", extends: "standard:gamemode/classic", players: ["f:player/none", "examples:player/red", "examples:player/blue", "examples:player/yellow", "examples:player/green"], startingBoards: ["f:starting_board/s"] },
    });
    const h = w.host.host!;
    h.configure({ gamemode: "f:gamemode/g" });
    expect(h.seats.map((s) => s.player)).toEqual(["red", "blue", "yellow", "green"]);
    expect(h.seatRules.find((r) => r.player === "none")).toMatchObject({ required: false, human: false, bot: false, hidden: true });
    expect(() => h.assignSeat("none", { kind: "human", participant: h.me })).toThrow();
    const a = await w.join("Ann");
    await w.join("Bo");
    h.shuffleSeats("everyone");
    expect(h.seats.filter((s) => s.occupant).length).toBe(3);
    h.rotateSeats();
    expect(h.seats.map((s) => s.player)).not.toContain("none");
    (h as unknown as { o: { botOffers: unknown } }).o.botOffers = () => [{ profile: "standard:bot_profile/random", label: "Random" }];
    expect(h.fillBots()).toBe(1);
    expect(h.startProblems().filter((p) => p.includes("None"))).toEqual([]);
    void a;
  });
});

describe("defaults, shuffling at the start, chat and running clocks", () => {
  it("a new lobby is locked and asks the host; shuffle-every-game keeps players ready and starts", async () => {
    const w = await world();
    const { runtime, registry } = await runtimeWith({});
    const strict = await LobbyPeer.host({ runtime, registry, profile: card("Strict"), rendezvous: w.net.device("Strict") });
    peers.push(strict);
    expect(strict.host!.locked).toBe(true);
    expect(strict.host!.approval).toBe(true);
    const knock = await LobbyPeer.join(w.opts("Kim"), { code: strict.host!.code });
    peers.push(knock);
    await until(() => knock.status === "pending");
    // Shuffle every game: seated, ready players stay ready and the game starts.
    const h = w.host.host!;
    const a = await w.join("Ann");
    a.guest!.takeSeat("white");
    h.claimSeat(h.me, "black");
    a.guest!.setReady(true);
    await until(() => h.startProblems().length === 0);
    h.configure({ shuffleEachGame: true });
    a.guest!.setReady(true);
    await until(() => h.startProblems().length === 0);
    for (let i = 0; i < 3; i++) {
      h.startGame();
      expect(h.phase).toBe("game");
      expect(h.seats.every((x) => x.occupant?.kind === "human")).toBe(true);
      h.backToLobby();
      a.guest!.setReady(true);
      await until(() => h.startProblems().length === 0);
    }
    // Clearing the chat reaches everyone.
    a.guest!.chat("spam");
    await until(() => h.chat.some((l) => l.text === "spam"));
    h.clearChat();
    await until(() => !a.guest!.lobby!.chat.some((l) => l.text === "spam"));
  });

  it("every device shows the running clock ticking, whoever measures it", async () => {
    const w = await world();
    const h = w.host.host!;
    h.configure({ clock: "standard:clock/rapid_10_0" });
    const a = await w.join("Ann");
    a.guest!.takeSeat("white");
    h.claimSeat(h.me, "black");
    a.guest!.setReady(true);
    await until(() => h.startProblems().length === 0);
    h.startGame({ seed: "clk" });
    await until(() => !!a.guest!.game);
    const g = a.guest!.game!.session;
    // Clocks start after each side's first move; then measure.
    expect(g.submit("e4").ok).toBe(true);
    await until(() => h.session!.state.history.actions.length === 1);
    expect(h.session!.submit("e5", { player: "black" }).ok).toBe(true);
    await until(() => g.state.history.actions.length === 2);
    expect(g.submit("Nf3").ok).toBe(true);
    await until(() => h.session!.state.history.actions.length === 3 && g.state.history.actions.length === 3 && a.guest!.game!.seq >= 4);
    // Black (the host) is thinking: Ann's device shows black's clock running.
    const t0 = g.clocks.remaining("black")!;
    await new Promise((r) => setTimeout(r, 300));
    expect(t0 - g.clocks.remaining("black")!).toBeGreaterThanOrEqual(200);
    expect(h.session!.submit("Nc6", { player: "black" }).ok).toBe(true);
    await until(() => g.state.history.actions.length === 4);
    // Ann (remote) is thinking: the host's device shows her clock running, and so does hers.
    const r0 = h.session!.clocks.remaining("white")!;
    const g0 = g.clocks.remaining("white")!;
    await new Promise((r) => setTimeout(r, 300));
    expect(r0 - h.session!.clocks.remaining("white")!).toBeGreaterThanOrEqual(200);
    expect(g0 - g.clocks.remaining("white")!).toBeGreaterThanOrEqual(200);
    // Her move: the time she spent is what the host charges (no latency charged).
    expect(g.submit("Bc4").ok).toBe(true);
    await until(() => h.session!.state.history.actions.length === 5);
    expect(Math.abs(h.session!.clocks.entry("white")!.remainingMs - g.clocks.entry("white")!.remainingMs)).toBeLessThan(150);
  });
});

describe("lobby activity", () => {
  it("knight rush (the default): a guest's quick moves all count despite network jitter; coins and leaving work", async () => {
    const w = await world();
    w.net.latencyMs = 40;
    w.net.jitterMs = 35;
    const a = await w.join("Ann");
    const h = w.host.host!;
    expect(h.activity.view().kind).toBe("knights");
    a.guest!.play({ op: "join" });
    await until(() => a.guest!.lobby!.activity.knights?.[a.guest!.you!] !== undefined);
    let pos = a.guest!.lobby!.activity.knights![a.guest!.you!]!;
    for (let i = 0; i < 8; i++) {
      pos = knightTargets(pos)[i % 2]!;
      a.guest!.play({ op: "paint", cell: pos });
      await new Promise((r) => setTimeout(r, 200)); // the client's own pace
    }
    await until(() => h.activity.view().knights![a.guest!.you!] === pos);
    // Every answered move is acknowledged by number, refused ones too, so predictions end in order.
    a.guest!.play({ op: "paint", cell: pos, seq: 41 }); // not a knight move: refused
    await until(() => a.guest!.lobby!.activity.acks?.[a.guest!.you!] === 41);
    expect(h.activity.view().knights![a.guest!.you!]).toBe(pos);
    // Leaving mid-round is immediate.
    a.guest!.play({ op: "leave" });
    await until(() => a.guest!.lobby!.activity.players.length === 0, 2000);
  });

  it("everyone sees the same board; joining, painting and leaving are synchronised; games pause it", async () => {
    const w = await world();
    const a = await w.join("Ann");
    const b = await w.join("Bo");
    const h = w.host.host!;
    h.play({ op: "switch", kind: "territory" });
    a.guest!.play({ op: "join" });
    b.guest!.play({ op: "join" });
    await until(() => (a.guest!.lobby!.activity.players.length === 2 && b.guest!.lobby!.activity.players.length === 2), 3000).catch((e) => {
      console.log("DBG", JSON.stringify(h.activity.view().players), JSON.stringify(a.guest!.lobby!.activity.players));
      throw e;
    });
    expect(a.guest!.lobby!.activity.phase).toBe("playing");
    const grid = h.activity.view().grid!;
    const letter = String.fromCharCode(97 + h.activity.view().players.findIndex((p) => p.id === a.guest!.you));
    const mine = grid.indexOf(letter);
    const n = 12;
    const next = [mine + 1, mine - 1, mine + n, mine - n].find((c) => c >= 0 && c < n * n && grid[c] === "." && Math.abs((c % n) - (mine % n)) <= 1)!;
    await new Promise((r) => setTimeout(r, 150)); // host-side cooldown after joining
    a.guest!.play({ op: "paint", cell: next });
    await until(() => b.guest!.lobby!.activity.grid![next] === letter);
    expect(b.guest!.lobby!.activity.players.find((p) => p.id === a.guest!.you)!.score).toBeGreaterThanOrEqual(2);
    b.guest!.play({ op: "leave" });
    await until(() => a.guest!.lobby!.activity.players.length === 1);
    // A game pauses it.
    a.guest!.takeSeat("white");
    h.claimSeat(h.me, "black");
    a.guest!.setReady(true);
    await until(() => h.startProblems().length === 0);
    h.startGame();
    await until(() => a.guest!.lobby!.activity.phase === "paused");
    h.backToLobby();
    await until(() => a.guest!.lobby!.activity.phase === "playing");
  });
});

export type { GameSession };
