/**
 * Private multiplayer (Phase 6B): several guests on simulated connections (latency, jitter,
 * outages), content transfer to guests without packs, locally timed clocks, reconnection,
 * consecutive games, custom gamemodes, hidden information and untrusted input.
 */
import { afterEach, describe, expect, it } from "vitest";
import { Runtime } from "../../src/runtime/bootstrap.js";
import { LobbyHost } from "../../src/networking/host.js";
import { LobbyGuest } from "../../src/networking/guest.js";
import { MemoryTransport } from "../../src/networking/transport.js";
import { pack, unpack } from "../../src/networking/codec.js";
import type { GameSession } from "../../src/session/session.js";
import { manifest, runtimeWith } from "../helpers.js";

const until = async (fn: () => boolean, ms = 15000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 5));
  }
};
const profile = (name: string) => ({ name, avatar: "♞", stats: { games: 3, wins: 2, losses: 1, draws: 0 } });
const strip = (s: GameSession) => {
  const c = structuredClone(s.state) as unknown as Record<string, unknown> & { clocks: unknown; history: { actions: { analysis?: unknown }[] } };
  delete c.clocks;
  delete (c as { counters?: unknown }).counters;
  c.history.actions.forEach((a) => delete a.analysis);
  return JSON.stringify(c);
};

const hosts: LobbyHost[] = [];
afterEach(() => {
  for (const h of hosts.splice(0)) h.close();
});

/** A guest device: its own runtime without any content packs, a fake monotonic clock. */
function device(name: string) {
  const clock = { t: 1000 };
  const runtime = new Runtime({ sources: [] });
  return { clock, runtime, name };
}

async function lobby(files: Record<string, unknown> = {}, latency = 25, jitter = 15) {
  const { runtime, registry } = await runtimeWith(files);
  const host = new LobbyHost({ runtime, registry, profile: profile("Host"), graceMs: 400, access: { locked: false, approval: false } });
  hosts.push(host);
  const join = async (name: string, token?: string, guestObj?: LobbyGuest) => {
    const d = device(name);
    const g: LobbyGuest = guestObj ?? new LobbyGuest({ runtime: d.runtime, profile: profile(name), code: host.code, ...(token ? { token } : {}), now: (): number => (g as unknown as { _t: number })._t ?? 0 });
    (g as unknown as { _t: number })._t ??= 1000;
    const [a, b] = MemoryTransport.pair(latency, jitter);
    host.accept(a);
    g.connect(b);
    await until(() => g.you !== null && g.connected);
    return { g, link: b };
  };
  return { host, runtime, registry, join };
}

describe("private lobby", () => {
  it("guests join, receive the rules without packs, take seats and play; host state is authoritative", async () => {
    const { host, join } = await lobby();
    host.configure({ gamemode: "standard:gamemode/classic", clock: "standard:clock/blitz_3_2" });
    const { g: ann } = await join("Ann");
    const { g: bo } = await join("Bo");
    const { g: cy } = await join("Cy"); // spectator
    await until(() => [ann, bo, cy].every((g) => g.content.has(host.settings.contentHash!)));
    expect(host.view().participants.map((p) => p.profile.name)).toEqual(["Host", "Ann", "Bo", "Cy"]);
    ann.takeSeat("white");
    bo.takeSeat("black");
    await until(() => host.seats.every((s) => s.occupant));
    expect(() => host.startGame()).toThrow(/not ready/);
    ann.setReady(true);
    bo.setReady(true);
    await until(() => host.startProblems().length === 0);
    host.startGame({ seed: "s1" });
    await until(() => [ann, bo, cy].every((g) => g.game !== null));
    const play = async (g: LobbyGuest, san: string, thinkMs: number) => {
      (g as unknown as { _t: number })._t += thinkMs;
      const n = host.session!.state.history.actions.length;
      expect(g.game!.session.submit(san).ok).toBe(true);
      await until(() => host.session!.state.history.actions.length === n + 1);
      await until(() => [ann, bo, cy].every((x) => x.game!.session.state.history.actions.length === n + 1));
    };
    await play(ann, "e4", 1500); // the clocks start with the first move (clock rule)
    const white = host.session!.clocks.entry("white")!.remainingMs;
    await play(bo, "e5", 4000);
    // The clock charged exactly the thinking time measured on Bo's device (+2 s increment), not latency.
    expect(host.session!.clocks.entry("black")!.remainingMs).toBe(180_000 - 4000 + 2000);
    // A guest cannot move for the other seat.
    expect(ann.game!.session.submit("Nf6", { player: "black" }).ok).toBe(false);
    await play(ann, "Nf3", 700);
    expect(host.session!.clocks.entry("white")!.remainingMs).toBe(white - 700 + 2000);
    // The board UI submits action objects (not text); they travel as action keys. The host view refreshes.
    let refreshed = 0;
    host.remoteApplied = () => refreshed++;
    const nc6 = bo.game!.session.legalActions().find((a) => a.from === "b8" && a.to === "c6");
    (bo as unknown as { _t: number })._t += 900;
    expect(bo.game!.session.submit(nc6!).ok).toBe(true);
    await until(() => [ann, bo, cy].every((x) => x.game!.session.state.history.actions.length === 4) && host.session!.state.history.actions.length === 4);
    expect(refreshed).toBe(1);
    for (const g of [ann, bo, cy]) expect(strip(g.game!.session)).toBe(strip(host.session!));
    expect(ann.game!.session.state.history.actions.map((a) => (a.data as { san: string }).san)).toEqual(["e4", "e5", "Nf3", "Nc6"]);
  });

  it("draw offers, acceptances and resignations travel between guests through the host", async () => {
    const { host, join } = await lobby();
    host.configure({ gamemode: "standard:gamemode/classic", clock: null });
    const { g: ann } = await join("Ann");
    const { g: bo } = await join("Bo");
    ann.takeSeat("white");
    bo.takeSeat("black");
    ann.setReady(true);
    bo.setReady(true);
    await until(() => host.startProblems().length === 0);
    host.startGame({ seed: "p" });
    await until(() => ann.game !== null && bo.game !== null);
    // Draw offer by Ann, declined then accepted by Bo.
    expect(ann.game!.session.submit("e4").ok).toBe(true);
    await until(() => bo.game!.session.state.history.actions.length === 1);
    expect(bo.game!.session.submit("e5").ok).toBe(true);
    await until(() => ann.game!.session.state.history.actions.length === 2);
    ann.game!.session.offerDraw("white");
    const offer = (s: GameSession) => (s.state.control.machine as { drawOffer?: { by: string } | null }).drawOffer?.by;
    await until(() => offer(host.session!) === "white" && offer(bo.game!.session) === "white");
    bo.game!.session.respondToDraw("black", true);
    await until(() => !!host.session!.state.result);
    await until(() => !!ann.game!.session.state.result && !!bo.game!.session.state.result);
    expect(host.session!.state.result).toEqual(ann.game!.session.state.result);
    // Next game (seats swapped): a promotion with a choice, then a resignation.
    await until(() => host.phase === "lobby");
    host.rematch(true);
    await until(() => ann.game?.gameId === host.gameId && bo.game?.gameId === host.gameId);
    expect(host.seatsOf(ann.you!)).toEqual(["black"]);
    bo.game!.session.resign("white");
    await until(() => !!host.session!.state.result && !!ann.game!.session.state.result);
    expect(JSON.stringify(host.session!.state.result)).toContain("black");
  });

  it("a stale or illegal request is refused and the guest is re-synchronised", async () => {
    const { host, join } = await lobby();
    host.configure({ gamemode: "standard:gamemode/classic", clock: null });
    const { g: ann } = await join("Ann");
    ann.takeSeat("white");
    await until(() => host.seats[0]!.occupant !== null);
    host.assignSeat("black", { kind: "human", participant: host.me });
    ann.setReady(true);
    await until(() => host.startProblems().length === 0);
    host.startGame({ seed: "s" });
    await until(() => ann.game !== null);
    const notes: string[] = [];
    ann.on("notice", (t) => notes.push(t));
    // Forge a request for an old position directly on the wire.
    (ann as unknown as { send(m: unknown): void }).send({ type: "submit", gameId: ann.game!.gameId, ply: 5, input: "e4", thinkMs: 10 });
    await until(() => notes.some((n) => /position changed/.test(n)));
    expect(host.session!.state.history.actions).toHaveLength(0);
  });

  it("reconnection keeps the seat and the turn time already spent; disconnection pauses per clock rules", async () => {
    const { host, join } = await lobby();
    host.configure({ gamemode: "standard:gamemode/classic", clock: "standard:clock/blitz_3_2" });
    const a = await join("Ann");
    const b = await join("Bo");
    a.g.takeSeat("white");
    b.g.takeSeat("black");
    a.g.setReady(true);
    b.g.setReady(true);
    await until(() => host.startProblems().length === 0);
    host.startGame({ seed: "r" });
    await until(() => a.g.game !== null && b.g.game !== null);
    (a.g as unknown as { _t: number })._t += 1000;
    a.g.game!.session.submit("d4");
    await until(() => host.session!.state.history.actions.length === 1 && b.g.game!.session.state.history.actions.length === 1);
    // Bo's connection drops.
    b.link.drop();
    await until(() => !host.view().participants.find((p) => p.profile.name === "Bo")!.connected);
    await new Promise((r) => setTimeout(r, 120));
    // Bo comes back on a new connection with his token: same seat, the running game is resent.
    const token = b.g.token!;
    const [x, y] = MemoryTransport.pair(30, 10);
    host.accept(x);
    b.g.connect(y);
    await until(() => host.view().participants.find((p) => p.profile.name === "Bo")!.connected);
    expect(host.view().participants.filter((p) => p.profile.name === "Bo")).toHaveLength(1);
    expect(b.g.token).toBe(token);
    let resent = false;
    b.g.on("game", () => (resent = true));
    await until(() => resent);
    expect(b.g.thinkMs()).toBeGreaterThan(0); // time already spent on this turn was kept
    (b.g as unknown as { _t: number })._t += 500;
    expect(b.g.game!.session.submit("d5").ok).toBe(true);
    await until(() => host.session!.state.history.actions.length === 2);
    expect(strip(b.g.game!.session)).toBe(strip(host.session!));
  });

  it("clocks: a guest's own flag fall ends the game; a silent player is timed out by the host", async () => {
    const { host, join } = await lobby({
      "t/manifest.json": manifest("t", { standard: "^1.0.0" }),
      "t/clocks/c.json": { schemaVersion: 1, id: "t:clock/c", name: "1 second", type: "countdown", initialSeconds: 1 },
      "t/gamemodes/g.json": { schemaVersion: 1, id: "t:gamemode/g", name: "G", extends: "standard:gamemode/classic", clocks: ["t:clock/c"], defaultClock: "t:clock/c" },
    });
    host.configure({ gamemode: "t:gamemode/g" });
    const a = await join("Ann");
    const b = await join("Bo");
    a.g.takeSeat("white");
    b.g.takeSeat("black");
    a.g.setReady(true);
    b.g.setReady(true);
    await until(() => host.startProblems().length === 0);
    host.startGame({ seed: "f" });
    await until(() => a.g.game !== null);
    // Ann's device: 1.2 s pass; her local tick reports the flag.
    (a.g as unknown as { _t: number })._t += 1200;
    (a.g.game!.session.clocks as unknown as { now: () => number }).now = () => Date.now() + 1200;
    a.g.game!.session.tick();
    await until(() => host.session!.state.result !== null);
    expect(host.session!.state.result!.winners).toEqual(["black"]);
    expect(host.session!.state.result!.reason).toMatch(/time/);
    // Next game: Bo (white after the swap) never answers; the host runs his clock out after the grace period.
    b.link.drop();
    host.rematch(true);
    expect(host.seats.find((s) => s.player === "white")!.occupant).toEqual({ kind: "human", participant: host.view().participants.find((p) => p.profile.name === "Bo")!.id });
    await until(() => host.session!.state.result !== null, 6000);
    expect(host.session!.state.result!.winners).toEqual(["black"]);
    expect(host.log.some((l) => /no answer/.test(l))).toBe(true);
  });

  it("consecutive games and gamemode switches in one lobby, with a bot seat and a custom gamemode only the host has", async () => {
    const { host, join } = await lobby({
      "c/manifest.json": manifest("c", { standard: "^1.0.0", examples: "^1.0.0" }),
      "c/gamemodes/g.json": { schemaVersion: 1, id: "c:gamemode/g", name: "Hurdlers", extends: "standard:gamemode/classic", startingBoards: ["c:starting_board/s"] },
      "c/starting_boards/s.json": {
        schemaVersion: 1, id: "c:starting_board/s", name: "Hurdle start", board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"],
        pieces: [
          { type: "standard:piece/king", owner: "white", cell: "e1" }, { type: "standard:piece/king", owner: "black", cell: "e8" },
          { type: "examples:piece/hurdler", owner: "white", cell: "a1" }, { type: "standard:piece/pawn", owner: "white", cell: "a2" },
        ],
      },
    });
    let botMoves = 0;
    (host as unknown as { o: { attachBots: unknown } }).o.attachBots = (s: GameSession, bots: Record<string, unknown>) => {
      const timer = setInterval(() => {
        const p = s.state.control.currentPlayer;
        if (s.state.result || !p || !bots[p]) return;
        const a = s.legalActions(p)[0];
        if (a && s.submit(a.key, { player: p }).ok) botMoves++;
      }, 10);
      return () => clearInterval(timer);
    };
    const a = await join("Ann");
    a.g.takeSeat("white");
    await until(() => host.seats[0]!.occupant !== null);
    host.assignSeat("black", { kind: "bot", profile: "standard:bot_profile/random", label: "Random" });
    a.g.setReady(true);
    await until(() => host.startProblems().length === 0);
    host.startGame({ seed: "g1" });
    await until(() => a.g.game !== null);
    a.g.game!.session.submit("e4");
    await until(() => botMoves === 1 && a.g.game!.session.state.history.actions.length === 2);
    const first = a.g.game!.gameId;
    host.backToLobby();
    // Switch to the custom gamemode: its content (including the examples piece) travels to Ann.
    host.configure({ gamemode: "c:gamemode/g" });
    await until(() => a.g.content.has(host.settings.contentHash!));
    expect(host.seats.map((s) => s.occupant?.kind)).toEqual(["human", "bot"]);
    a.g.setReady(true);
    await until(() => host.startProblems().length === 0);
    host.startGame({ seed: "g2" });
    await until(() => a.g.game !== null && a.g.game.gameId !== first);
    expect(a.g.game!.session.legalActions("white").some((x) => x.from === "a1" && x.to === "a8")).toBe(true);
    expect(a.g.game!.session.submit({ from: "a1", to: "a5" }).ok).toBe(true);
    await until(() => host.session!.state.history.actions.length >= 2);
    expect(host.results.length).toBe(1);
    expect(host.gamesPlayed).toBe(2);
  });

  it("hidden pieces are not sent to players who must not see them", async () => {
    const { host, join } = await lobby({
      "h/manifest.json": manifest("h", { standard: "^1.0.0", examples: "^1.0.0" }),
      "h/effects/cloak.json": { schemaVersion: 1, id: "h:effect/cloak", name: "Cloak", target: "piece", duration: { unit: "permanent" }, modifiers: [{ type: "visibility", hiddenFrom: "opponents" }] },
      "h/gamemodes/g.json": { schemaVersion: 1, id: "h:gamemode/g", name: "Fog", extends: "standard:gamemode/classic", startingBoards: ["h:starting_board/s"] },
      "h/starting_boards/s.json": {
        schemaVersion: 1, id: "h:starting_board/s", name: "Fog start", board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"],
        pieces: [
          { type: "standard:piece/king", owner: "white", cell: "e1" }, { type: "standard:piece/king", owner: "black", cell: "e8" },
          { type: "standard:piece/knight", owner: "white", cell: "b1", effects: ["h:effect/cloak"] },
          { type: "standard:piece/rook", owner: "white", cell: "h1" }, { type: "standard:piece/rook", owner: "black", cell: "a8" },
        ],
      },
    });
    host.configure({ gamemode: "h:gamemode/g" });
    const a = await join("Ann");
    const b = await join("Bo");
    const notes: string[] = [];
    for (const g of [a.g, b.g]) g.on("notice", (t) => notes.push(t));
    a.g.takeSeat("white");
    b.g.takeSeat("black");
    a.g.setReady(true);
    b.g.setReady(true);
    await until(() => host.startProblems().length === 0).catch(() => {
      throw new Error(`start problems: ${host.startProblems().join("; ")} / ${notes.join("; ")}`);
    });
    host.startGame({ seed: "h" });
    await until(() => (a.g.game !== null && b.g.game !== null) || notes.length > 0);
    expect(notes).toEqual([]);
    const knight = (s: GameSession) => Object.values(s.state.pieces).find((p) => p.type === "standard:piece/knight");
    expect(knight(a.g.game!.session)?.cell).toBe("b1");
    expect(knight(b.g.game!.session)).toBeUndefined();
    expect(b.g.game!.session.state.rng.seed).not.toBe(host.session!.state.rng.seed);
    const r = a.g.game!.session.submit("Nc3");
    expect(r.ok, JSON.stringify(r)).toBe(true);
    await until(() => b.g.game!.session.state.history.actions.length === 1).catch(() => {
      throw new Error(`host ${host.session!.state.history.actions.length} notes ${notes.join("; ")}`);
    });
    expect((b.g.game!.session.state.history.actions[0]!.data as { san: string }).san).toBe("?");
    expect(knight(b.g.game!.session)).toBeUndefined();
  });

  it("refuses wrong invitations and ignores malformed or flooding messages", async () => {
    const { host } = await lobby();
    const [a, b] = MemoryTransport.pair();
    host.accept(a);
    const got: string[] = [];
    b.onMessage((t) => got.push(t));
    b.send(JSON.stringify({ type: "hello", v: 2, code: "AAAA-AAAA", profile: profile("X") }));
    await until(() => !b.open);
    expect(got.join()).toMatch(/Wrong lobby code/);
    const [c, d] = MemoryTransport.pair();
    host.accept(c);
    for (const junk of ["{", "null", JSON.stringify({ type: "submit", gameId: "x" }), JSON.stringify({ type: "hello", v: 1, code: host.code, profile: { name: "x".repeat(500), avatar: "a" } })]) d.send(junk);
    d.send(JSON.stringify({ type: "hello", v: 2, code: host.code, profile: profile("Ok") }));
    await until(() => host.view().participants.length === 2);
    for (let i = 0; i < 200; i++) d.send(JSON.stringify({ type: "chat", text: `spam ${i}` }));
    await new Promise((r) => setTimeout(r, 100));
    expect(host.chat.filter((l) => l.text.startsWith("spam")).length).toBeLessThanOrEqual(60);
    expect(unpack(pack({ a: 1 }))).toEqual({ a: 1 });
  });
});
