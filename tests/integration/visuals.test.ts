/**
 * Visual feedback from content (Phase 7A fixes): showVisual / effect / ability visuals are
 * presentation only — produced by committed actions, never during simulations or engine search,
 * recorded per ply for replays, filtered by hidden information and forwarded to online guests.
 */
import { afterEach, describe, expect, it } from "vitest";
import { Runtime } from "../../src/runtime/bootstrap.js";
import { LobbyHost } from "../../src/networking/host.js";
import { LobbyGuest } from "../../src/networking/guest.js";
import { MemoryTransport } from "../../src/networking/transport.js";
import { visualVisibleTo } from "../../src/networking/view.js";
import { makeRef } from "../../src/expressions/values.js";
import { runtimeWith } from "../helpers.js";
import { fen, game, play } from "./chess-helpers.js";

const EXPLOSIVE = "examples:gamemode/explosive";

describe("visuals", () => {
  it("a committed capture shows its explosion; simulations and engine searches show nothing", async () => {
    const s = await fen("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1", { gamemode: EXPLOSIVE });
    // Search-style simulation of the same capture.
    const a = s.legalActions().find((x) => x.from === "e4" && x.to === "d5")!;
    const mark = s.writer.beginSimulation();
    s.applyForSearch(a);
    s.writer.endSimulation(mark);
    expect(s.presentationLog.filter((v) => v.kind === "visual")).toHaveLength(0);
    play(s, "exd5");
    const vis = s.presentationLog.filter((v) => v.kind === "visual");
    expect(vis.map((v) => v.data.style)).toContain("burst");
    expect(vis.find((v) => v.data.style === "burst")!.data.cells).toEqual(["d5"]);
    expect(vis.every((v) => v.ply === 0)).toBe(true); // recorded with the ply of the move (replays show them again)
  });

  it("format describes pieces, cells, piece types and players for people", async () => {
    const s = await game("standard:gamemode/classic");
    const q = Object.values(s.state.pieces).find((p) => p.type === "standard:piece/queen" && p.owner === "white")!;
    const ev = s.world.evaluator(s.state, { purity: "pure" });
    const text = ev.evaluate({ op: "format", text: "Piece {p} ({c}) transformed into a {t}; {who} to move", values: { p: "$p", c: "$p.cell", t: "standard:piece/knight", who: "$state.currentPlayer" } }, { p: makeRef("piece", q.id), state: makeRef("state", "state") });
    expect(text).toBe("Piece White Queen (d1) transformed into a Knight; White to move");
  });

  it("visuals touching cells a player cannot see are not shown to them (fog of war)", async () => {
    const s = await game("challenges:gamemode/fog_of_war");
    expect(visualVisibleTo(s, { cells: ["e3"] }, "white")).toBe(true);
    expect(visualVisibleTo(s, { cells: ["e6"] }, "white")).toBe(false);
    expect(visualVisibleTo(s, { cells: ["e6"] }, "black")).toBe(true);
    expect(visualVisibleTo(s, { from: "e2", to: "e7" }, "white")).toBe(false);
    expect(visualVisibleTo(s, { cells: ["e3"], players: ["black"] }, "white")).toBe(false);
  });
});

describe("visuals online", () => {
  const hosts: LobbyHost[] = [];
  afterEach(() => hosts.splice(0).forEach((h) => h.close()));
  const until = async (fn: () => boolean, ms = 15000) => {
    const t0 = Date.now();
    while (!fn()) {
      if (Date.now() - t0 > ms) throw new Error("timed out waiting");
      await new Promise((r) => setTimeout(r, 5));
    }
  };
  it("guests receive the host's visuals for the moves they see", async () => {
    const { runtime, registry } = await runtimeWith({});
    const host = new LobbyHost({ runtime, registry, profile: { name: "Host", avatar: "♞", stats: { games: 0, wins: 0, losses: 0, draws: 0 } }, graceMs: 400, access: { locked: false, approval: false } });
    hosts.push(host);
    host.configure({ gamemode: EXPLOSIVE, clock: null });
    const guests: LobbyGuest[] = [];
    for (const name of ["Ann", "Bo"]) {
      const g: LobbyGuest = new LobbyGuest({ runtime: new Runtime({ sources: [] }), profile: { name, avatar: "♞", stats: { games: 0, wins: 0, losses: 0, draws: 0 } }, code: host.code, now: () => 1000 });
      const [a, b] = MemoryTransport.pair(5, 0);
      host.accept(a);
      g.connect(b);
      await until(() => g.you !== null && g.connected && g.content.has(host.settings.contentHash!));
      guests.push(g);
    }
    guests[0]!.takeSeat("white");
    guests[1]!.takeSeat("black");
    guests.forEach((g) => g.setReady(true));
    await until(() => host.startProblems().length === 0);
    host.startGame({ seed: "v" });
    await until(() => guests.every((g) => g.game !== null));
    const [ann, bo] = guests as [LobbyGuest, LobbyGuest];
    for (const [g, san] of [[ann, "e4"], [bo, "d5"], [ann, "exd5"]] as const) {
      const n = host.session!.state.history.actions.length;
      expect(g.game!.session.submit(san).ok).toBe(true);
      await until(() => guests.every((x) => x.game!.session.state.history.actions.length === n + 1));
    }
    await until(() => bo.game!.session.outputs.some((o) => o.kind === "visual" && o.data.style === "burst"));
    expect(bo.game!.session.outputs.find((o) => o.data.style === "burst")!.data.cells).toEqual(["d5"]);
  });
});
