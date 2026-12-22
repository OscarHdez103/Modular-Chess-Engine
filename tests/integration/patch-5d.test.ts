/** Phase 5 patch: analysis of historical positions, engine recovery, elimination, packs, ids, assets. */
import { afterAll, describe, expect, it } from "vitest";
import { UciEngine } from "../../src/engines/uci.js";
import { nodeUciTransport } from "../../src/platform/node-uci.js";
import { GameController } from "../../src/ui/controller.js";
import { BotRunner, type BotSeat } from "../../src/engines/runner.js";
import { explainQuality } from "../../src/engines/quality.js";
import { generateId } from "../../src/content/loader.js";
import { OverlayFileSystem } from "../../src/content/fs.js";
import { MemoryFileSystem } from "../../src/platform/memory-fs.js";
import { CLASSIC, game, runtime } from "./chess-helpers.js";
import { manifest, runtimeWith } from "../helpers.js";

let sf: UciEngine | null = null;
afterAll(() => sf?.dispose());
const stockfish = async () => (sf ??= new UciEngine("standard:engine/stockfish", (await runtime()).content.registry!.get("standard:engine/stockfish")!, nodeUciTransport));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 15000) {
  const t = Date.now();
  while (!f() && Date.now() - t < ms) await wait(50);
  return f();
}

describe("review analysis of historical positions", () => {
  it("analyses every position of a finished game with a promotion; resignation is not shown as the evaluation", async () => {
    const r = await runtime();
    const F = "8/4P3/8/8/8/1k6/8/K7 w - - 0 1";
    const mk = () => r.createSessionFromFen(CLASSIC, F, { seed: "t", clock: null } as never);
    const s = mk();
    const ctl = new GameController(s, { humanPlayers: ["white", "black"], premovesEnabled: false, autoQueen: true, lowTimeMs: 0 });
    for (const m of ["e8=Q", "Kc3", "Qe3+", "Kb4", "Kb2"]) expect(ctl.play(m).ok).toBe(true);
    ctl.resign("black");
    ctl.attachAnalysis(await stockfish(), { limits: { depth: 8 }, deepLimits: { depth: 9 }, replay: mk, wanted: true, info: { engine: "sf", level: "full", approximations: [] } });
    ctl.view(1); // the position after the promotion, while the rest of the game is swept
    expect(await until(() => s.state.history.actions.every((a) => a.analysis))).toBe(true);
    const promo = s.state.history.actions[0]!.analysis!;
    expect(promo.quality).toBe("best");
    const a = ctl.activeAnalysis!;
    for (let i = 0; i <= 5; i++) {
      const l = a.linesAt(i);
      expect(l?.lines.length, `position ${i}`).toBeGreaterThan(0); // incl. the final one: resignation is not a result of the position
      expect(l?.depth).toBeGreaterThan(0);
    }
    ctl.dispose();
  }, 40000);

  it("a game ending in checkmate: the final position needs no search and every move is classified", async () => {
    const r = await runtime();
    const mk = () => r.createSession(CLASSIC, { seed: "t", clock: null } as never);
    const s = mk();
    const ctl = new GameController(s, { humanPlayers: ["white", "black"], premovesEnabled: false, autoQueen: true, lowTimeMs: 0 });
    for (const m of ["f3", "e5", "g4", "Qh4"]) expect(ctl.play(m).ok).toBe(true);
    ctl.attachAnalysis(await stockfish(), { limits: { depth: 12 }, deepLimits: { depth: 13 }, replay: mk, wanted: true, info: { engine: "sf", level: "full", approximations: [] } });
    expect(await until(() => s.state.history.actions.every((a) => a.analysis))).toBe(true);
    expect(s.state.history.actions[2]!.analysis!.quality).toBe("blunder");
    expect(await until(() => !!s.state.history.actions[2]!.analysis?.notes)).toBe(true);
    expect(s.state.history.actions[2]!.analysis!.notes?.join()).toMatch(/allows mate in one/);
    expect(ctl.activeAnalysis!.linesAt(4)!.terminal).toBe("checkmate");
    ctl.dispose();
  }, 30000);

  it("a position that cannot be rebuilt is 'no evaluation', never 0.00, and classifies nothing", async () => {
    const r = await runtime();
    const s = r.createSession(CLASSIC, { clock: null } as never);
    const ctl = new GameController(s, { humanPlayers: ["white", "black"], premovesEnabled: false, autoQueen: true, lowTimeMs: 0 });
    for (const m of ["e4", "e5", "Nf3"]) ctl.play(m);
    ctl.resign("black");
    // A replay that diverges from the game (another opening): positions after it cannot be rebuilt.
    const wrong = () => r.createSessionFromFen(CLASSIC, "4k3/8/8/8/8/8/8/4K2R w K - 0 1", { clock: null } as never);
    ctl.attachAnalysis(await stockfish(), { limits: { depth: 6 }, replay: wrong, wanted: true, info: { engine: "sf", level: "full", approximations: [] } });
    ctl.view(2);
    const a = ctl.activeAnalysis!;
    expect(await until(() => !!a.linesAt(2))).toBe(true);
    expect(a.linesAt(2)!.unavailable).toBeTruthy();
    expect(a.evaluationAt(2, "white")).toBeNull();
    await wait(300);
    expect(s.state.history.actions[1]!.analysis).toBeUndefined();
    ctl.dispose();
  }, 30000);

  it("explanations name concrete consequences shown by the engine lines", async () => {
    const r = await runtime();
    const F = "4k3/8/4p3/8/8/8/8/3QK3 w - - 0 1";
    const mk = () => r.createSessionFromFen(CLASSIC, F, { seed: "t", clock: null } as never);
    const s = mk();
    const ctl = new GameController(s, { humanPlayers: ["white", "black"], premovesEnabled: false, autoQueen: true, lowTimeMs: 0 });
    ctl.play("Qd5");
    ctl.play("exd5");
    ctl.resign("white");
    ctl.attachAnalysis(await stockfish(), { limits: { depth: 10 }, replay: mk, wanted: true, info: { engine: "sf", level: "full", approximations: [] } });
    // The explanation follows the mark (made when nobody is stepping through positions).
    expect(await until(() => !!s.state.history.actions[0]!.analysis?.summary)).toBe(true);
    const an = s.state.history.actions[0]!.analysis!;
    expect(an.quality).toBe("blunder");
    expect(explainQuality(an, "Qd5")).toMatch(/the queen can simply be taken/);
    ctl.dispose();
  }, 30000);
});

describe("engine recovery after rejected actions", () => {
  it("a rejected action is never submitted again; another legal action is chosen (bounded)", async () => {
    const s = await game();
    const tried: string[] = [];
    const errors: string[] = [];
    let rejectFirst = 2;
    const def = (await runtime()).content.registry!.get("standard:engine/generic")!;
    const { GenericEngine } = await import("../../src/engines/generic.js");
    const seat = { player: "white", engine: def, profile: { selection: { strategy: "best" }, limits: { depth: 1 }, openings: false }, strength: {}, provider: new GenericEngine("g", def), settings: undefined } as unknown as BotSeat;
    const { botSettings } = await import("../../src/engines/bots.js");
    (seat as { settings: unknown }).settings = botSettings(def, seat.profile, {});
    const runner = new BotRunner(s, new Map([["white", seat]]), {
      play: (k, p) => {
        tried.push(k);
        if (rejectFirst-- > 0) return false; // the rules reject the first two choices
        return s.submit(k, { player: p }).ok;
      },
      choose: () => undefined,
      onError: (_p, m) => errors.push(m),
    });
    runner.poke();
    expect(await until(() => s.state.history.actions.length === 1, 10000)).toBe(true);
    expect(new Set(tried).size).toBe(tried.length); // no key submitted twice
    expect(tried.length).toBe(3);
    expect(errors.filter((e) => /rejected/.test(e)).length).toBe(2);
  });

  it("Explosive captures: a capture that destroys the capturing piece is completed, not rejected", async () => {
    const { runtime: rt } = await runtimeWith({
      "boom/manifest.json": manifest("boom", { standard: "^1.0.0", examples: "^1.0.0" }),
      "boom/triggers/blast.json": { schemaVersion: 1, name: "Blast", event: "piece.captured", actions: [{ type: "removePiece", piece: "$capturingPiece" }] },
      "boom/rulesets/blast.json": { schemaVersion: 1, name: "Blast", rules: [{ key: "blast", type: "triggers", triggers: ["boom:trigger/blast"] }] },
      "boom/gamemodes/blast.json": { schemaVersion: 1, name: "Blast", extends: "standard:gamemode/classic", rulesets: ["standard:ruleset/core", "standard:ruleset/special_moves", "standard:ruleset/royal_safety", "standard:ruleset/victory", "standard:ruleset/draws", "boom:ruleset/blast"] },
    });
    const s = rt.createSessionFromFen("boom:gamemode/blast", "4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1", { clock: null } as never);
    const r = s.submit("exd5", { player: "white" });
    expect(r.ok).toBe(true);
    expect(Object.values(s.state.pieces).filter((p) => p.location === "board").length).toBe(2); // both pawns gone
    expect(s.state.control.currentPlayer).toBe("black");
  });
});

describe("multiplayer elimination", () => {
  it("an eliminated player whose turn it is hands the turn on; later rounds skip them", async () => {
    const { runtime: rt, registry } = await runtimeWith({
      "four/manifest.json": manifest("four", { standard: "^1.0.0", examples: "^1.0.0" }),
      "four/control/order.json": { schemaVersion: 1, name: "Order", turnOrder: ["red", "blue", "yellow", "green"], initialPlayer: "red" },
      "four/rulesets/out.json": { schemaVersion: 1, name: "Out", rules: [{ key: "out", type: "endCondition", condition: { type: "currentPlayer", player: "blue" }, outcome: { result: "eliminate", players: "$player" }, reason: "test" }] },
      "four/gamemodes/four.json": {
        schemaVersion: 1, name: "Four", extends: "standard:gamemode/classic",
        players: ["examples:player/red", "examples:player/blue", "examples:player/yellow", "examples:player/green"],
        startingBoards: ["examples:starting_board/four_player_demo"],
        rulesets: ["standard:ruleset/core", "standard:ruleset/royal_safety", "four:ruleset/out"],
        control: "four:control/order",
      },
    });
    expect(registry.entry("four:gamemode/four")?.status).toBe("valid");
    const s = rt.createSession("four:gamemode/four", { clock: null } as never);
    const movers: string[] = [];
    for (let i = 0; i < 7; i++) {
      const p = s.actingPlayers()[0]!;
      movers.push(p);
      expect(s.submit(s.legalActions(p).find((a) => a.kind === "move")!, { player: p }).ok).toBe(true);
    }
    expect(s.state.players.blue!.status).toBe("eliminated");
    expect(movers).toEqual(["red", "yellow", "green", "red", "yellow", "green", "red"]);
  });

  it("end-condition outcomes must name players (a common mistake is reported)", async () => {
    const { registry } = await runtimeWith({
      "bad/manifest.json": manifest("bad"),
      "bad/rulesets/r.json": { schemaVersion: 1, name: "R", rules: [{ key: "m", type: "endCondition", condition: { type: "checkmate" }, outcome: { result: "eliminate", players: "$state" }, reason: "checkmate" }] },
    });
    const e = registry.entry("bad:ruleset/r")!;
    expect(e.status).toBe("invalid");
    expect(e.diagnostics.map((d) => d.message).join()).toMatch(/player\|list<player>/);
  });
});

describe("content packs, ids and draft assets", () => {
  it("any pack but the required Standard Chess can be disabled; dependants follow, without errors", async () => {
    const { registry } = await runtimeWith({ "mine/manifest.json": manifest("mine", { standard: "^1.0.0", examples: "^1.0.0" }) }, { disabledPacks: ["examples", "standard"] });
    expect(registry.packs.get("examples")!.status).toBe("disabled");
    expect(registry.packs.get("standard")!.status).toBe("loaded");
    expect(registry.packs.get("mine")!.status).toBe("disabled");
    expect(registry.packs.get("mine")!.reason).toMatch(/needs pack "examples"/);
    expect(registry.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("ids are generated from any file name; explicit ids still win", async () => {
    expect(generateId("p4", "gamemodes/4 Player Chess.json")).toEqual({ id: "p4:gamemode/4_player_chess" });
    expect(generateId("p4", "control/_4_player_moves.json")).toEqual({ id: "p4:control/_4_player_moves" });
    const { registry } = await runtimeWith({
      "p4/manifest.json": manifest("p4"),
      "p4/players/Grey Player.json": { schemaVersion: 1, name: "Grey", playerId: "grey", color: "#888888", orientation: "north" },
      "p4/players/other.json": { schemaVersion: 1, id: "p4:player/explicit", name: "X", playerId: "x", color: "#888888", orientation: "south" },
    });
    expect(registry.entry("p4:player/grey_player")?.status).toBe("valid");
    expect(registry.entry("p4:player/explicit")?.status).toBe("valid");
  });

  it("draft validation (unsaved edits) still finds binary assets of memory file systems", async () => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const inner = new MemoryFileSystem("custom", {});
    await inner.writeText("guns/manifest.json", JSON.stringify(manifest("guns")));
    await inner.writeText("guns/assets/gun.png", png);
    await inner.writeText("guns/assets/gun.json", JSON.stringify({ schemaVersion: 1, name: "Gun", type: "image", file: "gun.png" }));
    const overlay = new OverlayFileSystem(inner, { "guns/players/p.json": JSON.stringify({ schemaVersion: 1, name: "P", playerId: "p", color: "#123456", orientation: "north" }) });
    const { Runtime } = await import("../../src/runtime/bootstrap.js");
    const { builtinSource } = await import("../helpers.js");
    const reg = await new Runtime({ sources: [builtinSource(), { fs: overlay, builtin: false }] }).content.reload();
    const asset = reg.entry("guns:asset/gun")!;
    expect(asset.diagnostics.filter((d) => d.severity !== "info").map((d) => d.message)).toEqual([]);
    expect(asset.status).toBe("valid");
  });
});
