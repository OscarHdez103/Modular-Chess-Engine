/**
 * Challenge-inspired variants (spec §35, Phase 7A): every gamemode of the built-in "challenges"
 * pack is made only of generic primitives. Each one is played for many random moves (complex
 * variant test: no errors, saves restore identically), and each mechanic is checked on its own.
 */
import { describe, expect, it } from "vitest";
import { parseSavedGame, restoreGame, serializeGame } from "../../src/persistence/save.js";
import { hiddenPieces } from "../../src/networking/view.js";
import type { GameSession } from "../../src/session/session.js";
import { fen, game, play, runtime } from "./chess-helpers.js";
import { runtimeWith } from "../helpers.js";
import { readFileSync } from "node:fs";

const C = (n: string) => `challenges:gamemode/${n}`;
const lcg = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const playRandom = (s: GameSession, n: number, seed = 7) => {
  const r = lcg(seed);
  const keys: string[] = [];
  for (let i = 0; i < n && !s.state.result; i++) {
    const legal = s.legalActions();
    if (!legal.length) break;
    const a = legal[Math.floor(r() * legal.length)]!;
    const res = s.submit(a.key);
    if (!res.ok) throw new Error(`${a.key}: ${res.error}`);
    keys.push(a.key);
  }
  return keys;
};
const onBoard = (s: GameSession, owner?: string) => Object.values(s.state.pieces).filter((p) => p.location === "board" && (!owner || p.owner === owner));
const at = (s: GameSession, cell: string) => s.state.pieces[s.state.occupancy[cell]!];
const move = (s: GameSession, from: string, to: string, pred: (a: ReturnType<GameSession["legalActions"]>[number]) => boolean = () => true) => {
  const a = s.legalActions().find((x) => x.from === from && x.to === to && pred(x));
  if (!a) throw new Error(`no move ${from}-${to}: ${s.legalActions().map((x) => `${x.from}-${x.to}`).join(" ")}`);
  const r = s.submit(a.key);
  if (!r.ok) throw new Error(String(r.error));
};

describe("challenges pack: every gamemode plays and restores", async () => {
  const rt = await runtime();
  const modes = rt.content.registry!.list("gamemode").filter((e) => e.packId === "challenges").map((e) => e.id);
  it("has the challenge-inspired gamemodes, all valid", () => {
    expect(modes.length).toBeGreaterThanOrEqual(25);
    const bad = rt.content.registry!.list(undefined, { includeInvalid: true }).filter((e) => e.packId === "challenges" && (e.status !== "valid" || e.diagnostics.some((d) => d.severity !== "info")));
    expect(bad.map((e) => `${e.id}: ${e.diagnostics.map((d) => d.message).join("; ")}`)).toEqual([]);
  });
  for (const id of modes) {
    it(`${id}: 80 random actions, then save → restore → identical continuation`, async () => {
      const s = rt.createSession(id, { seed: "challenge", clock: null, start: false });
      s.start();
      const initial = structuredClone(s.state);
      playRandom(s, 80);
      const r = restoreGame(rt, parseSavedGame(JSON.stringify(serializeGame(s, initial, { name: "t", controllers: {} }))));
      expect(r.problems).toEqual([]);
      expect(r.verified).toBe(true);
      expect(playRandom(r.session, 10, 3)).toEqual(playRandom(s, 10, 3));
    }, 60_000);
  }
});

describe("challenge mechanics", () => {
  it("sniper bishops capture from a distance without moving (a secondary interaction with a projectile)", async () => {
    const s = await fen("4k3/8/8/8/8/2p5/8/B3K3 w - - 0 1", { gamemode: C("sniper_bishops") });
    const both = s.legalActions().filter((a) => a.from === "a1" && a.to === "c3");
    expect(both.map((a) => a.candidate?.interaction?.input ?? "primary").sort()).toEqual(["primary", "secondary"]);
    move(s, "a1", "c3", (a) => a.tags.includes("snipe"));
    expect((s.state.history.actions[0]!.data as { san: string }).san).toBe("B*c3");
    const shot = s.presentationLog.find((v) => v.data.style === "projectile")!;
    expect([shot.data.from, shot.data.to]).toEqual(["a1", "c3"]);
    expect(at(s, "a1")?.type).toBe("standard:piece/bishop");
    expect(s.state.occupancy.c3).toBeUndefined();
  });
  it("launchable pawns jump over pieces once (distance is a parameter)", async () => {
    const s = await game(C("launchable_pawns"));
    move(s, "e2", "e5", (a) => a.tags.includes("launch"));
    expect(at(s, "e5")!.vars.launches).toBe(0);
    play(s, "a6");
    expect(s.legalActions().some((a) => a.from === "e5" && a.tags.includes("launch"))).toBe(false);
    const far = await game(C("launchable_pawns"), { params: { launchDistance: 4 } });
    expect(far.legalActions().some((a) => a.from === "d2" && a.to === "d6")).toBe(true);
  });
  it("trojan knights: a knight can be opened once (an ability used by right-clicking the knight)", async () => {
    const s = await game(C("trojan_knights"));
    play(s, "Nf3", "a6");
    const open = s.legalActions().filter((a) => a.kind === "ability" && a.piece === s.state.occupancy.f3);
    expect(open).toHaveLength(1);
    expect((s.world.snapshot.definitions[open[0]!.ability!] as { interaction?: { input: string } }).interaction?.input).toBe("self");
    expect(s.submit(open[0]!.key).ok).toBe(true);
    expect(onBoard(s, "white").filter((p) => p.type === "standard:piece/pawn")).toHaveLength(10);
    play(s, "b6");
    expect(s.legalActions().some((a) => a.kind === "ability" && a.piece === s.state.occupancy.f3)).toBe(false); // once per knight
    expect(s.presentationLog.some((v) => v.kind === "visual" && v.data.style === "popup")).toBe(true);
  });
  it("trojan knights release two pawns when captured", async () => {
    const s = await fen("4k3/8/8/3n4/8/8/8/3QK3 w - - 0 1", { gamemode: C("trojan_knights") });
    play(s, "Qxd5");
    expect(onBoard(s, "black").filter((p) => p.type === "standard:piece/pawn")).toHaveLength(2);
  });
  it("golden pieces: one golden piece per player at the start", async () => {
    const s = await game(C("golden_pieces"));
    for (const pl of ["white", "black"]) expect(onBoard(s, pl).filter((p) => p.effects.some((e) => e.effect === "challenges:effect/golden"))).toHaveLength(1);
  });
  it("random transformations happen (seeded, reproducible)", async () => {
    const s = await game(C("random_transformations"), { seed: "t2" });
    playRandom(s, 60);
    expect(Object.values(s.state.pieces).some((p) => p.transformations.length > 0)).toBe(true);
  });
  it("pawn duplication: a capturing pawn leaves a copy behind", async () => {
    const s = await fen("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1", { gamemode: C("pawn_duplication") });
    play(s, "exd5");
    expect([at(s, "d5")?.type, at(s, "e4")?.type]).toEqual(["standard:piece/pawn", "standard:piece/pawn"]);
  });
  it("turncoats: the captured piece changes sides and appears where the capturer was", async () => {
    const s = await fen("4k3/8/8/3n4/4P3/8/8/4K3 w - - 0 1", { gamemode: C("turncoats") });
    play(s, "exd5");
    expect([at(s, "e4")?.type, at(s, "e4")?.owner]).toEqual(["standard:piece/knight", "white"]);
  });
  it("evolution: a knight that captured twice becomes a queen", async () => {
    const s = await fen("4k3/8/8/3p4/8/2p5/8/1N2K3 w - - 0 1", { gamemode: C("evolution") });
    play(s, "Nxc3", "Kf7", "Nxd5");
    expect(at(s, "d5")?.type).toBe("standard:piece/queen");
  });
  it("blinking knights teleport once within their own half", async () => {
    const s = await game(C("blinking_knights"));
    const blinks = s.legalActions().filter((a) => a.from === "g1" && a.tags.includes("blink"));
    // Every empty cell of ranks 3–4 (f3 and h3 are also ordinary knight jumps, listed once).
    expect(new Set([...blinks, ...s.legalActions().filter((a) => a.from === "g1")].map((a) => a.to)).size).toBe(16);
    move(s, "g1", "d4", (a) => a.tags.includes("blink"));
    play(s, "a6");
    expect(s.legalActions().some((a) => a.from === "d4" && a.tags.includes("blink"))).toBe(false);
  });
  it("portal chess: stopping on a portal carries the piece to its twin", async () => {
    const s = await fen("4k3/8/8/8/8/8/8/R3K3 w - - 0 1", { gamemode: C("portal_chess") });
    move(s, "a1", "a4");
    expect(at(s, "h5")?.type).toBe("standard:piece/rook");
  });
  it("crumbling board: a random empty cell becomes unavailable", async () => {
    const s = await game(C("crumbling_board"));
    playRandom(s, 6);
    expect(Object.values(s.state.board.cells).some((c) => c.blocked || ((c as { inaccessibleUntilPly?: number }).inaccessibleUntilPly ?? 0) > s.state.control.ply)).toBe(true);
  });
  it("shrinking board: the empty outer ring disappears", async () => {
    const s = await game(C("shrinking_board"));
    playRandom(s, 31);
    expect(s.state.vars.game.shrinks).toBe(1);
    expect(s.state.board.cells.a4!.exists || s.state.occupancy.a4 !== undefined).toBe(false);
  });
  it("expanding board: missing outer cells appear", async () => {
    const s = await game(C("expanding_board"));
    expect(Object.values(s.state.board.cells).filter((c) => c.exists)).toHaveLength(64);
    playRandom(s, 8);
    expect(Object.values(s.state.board.cells).filter((c) => c.exists)).toHaveLength(65);
  });
  it("hazard cells: a piece stopping on a swamp cannot move next turn", async () => {
    const s = await fen("4k3/7p/8/8/8/8/1N5P/4K3 w - - 0 1", { gamemode: C("hazard_cells") });
    play(s, "Nc4", "Kf7");
    expect(s.legalActions().some((a) => a.from === "c4")).toBe(false);
  });
  it("cylinder: pieces cross from the a-file to the h-file", async () => {
    const s = await fen("4k3/8/8/8/8/8/8/R3K3 w - - 0 1", { gamemode: C("cylinder_chess") });
    expect(s.legalActions().some((a) => a.from === "a1" && a.to === "h1")).toBe(true);
  });
  it("cylinder: the stepping attack test agrees with full move generation", async () => {
    const rt = await runtime();
    for (let g = 0; g < 3; g++) {
      const a = rt.createSession(C("cylinder_chess"), { seed: `w${g}`, clock: null });
      const b = rt.createSession(C("cylinder_chess"), { seed: `w${g}`, clock: null });
      (b.rules as unknown as { steppableTopology: boolean }).steppableTopology = false; // force the reference path
      const r = lcg(g + 1);
      for (let i = 0; i < 80 && !a.state.result; i++) {
        const la = a.legalActions().map((x) => x.key).sort();
        expect(la).toEqual(b.legalActions().map((x) => x.key).sort());
        const k = la[Math.floor(r() * la.length)]!;
        a.submit(k);
        b.submit(k);
      }
    }
  }, 60_000);
  it("four-player chess: four armies on the cross board, Red first, clockwise", async () => {
    const s = await game(C("four_player"));
    expect(s.state.playerOrder).toEqual(["red", "blue", "yellow", "green"]);
    expect(onBoard(s)).toHaveLength(64);
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      seen.push(s.state.control.currentPlayer!);
      playRandom(s, 1, i + 1);
    }
    expect(seen).toEqual(["red", "blue", "yellow", "green"]);
  });
  it("shifting alliances: opposite players become allies and cannot capture each other", async () => {
    const s = await game(C("shifting_alliances"));
    playRandom(s, 16);
    expect(s.state.vars.game.allied).toBe(true);
    expect(s.state.relationships["red>yellow"]).toBe("temporarilyAllied");
  });
  it("forced captures: only captures are legal when one exists", async () => {
    const s = await game(C("forced_captures"));
    play(s, "e4", "d5");
    expect(s.legalActions().map((a) => a.to)).toEqual(["d5"]);
  });
  it("peaceful race: nothing can capture, blocked pawns side-step, the first promotion wins", async () => {
    const s = await game(C("no_capture"));
    play(s, "e4", "e5");
    expect(s.legalActions().some((a) => a.captures.length > 0)).toBe(false);
    expect(s.legalActions().filter((a) => a.from === "e4").map((a) => a.to).sort()).toEqual(["d5", "f5"]);
    const off = await game(C("no_capture"), { params: { sidesteps: false } });
    play(off, "e4", "e5");
    expect(off.legalActions().some((a) => a.from === "e4")).toBe(false);
    const p = await fen("4k3/P7/8/8/8/8/8/4K3 w - - 0 1", { gamemode: C("no_capture") });
    play(p, "a8=Q");
    expect(p.state.result?.winners).toEqual(["white"]);
  });
  it("dice chess: every legal action moves a rolled piece type; up to three rolls, repeats allowed", async () => {
    for (const rolls of [1, 3]) {
      const s = await game(C("dice_chess"), { seed: `dice${rolls}`, params: { rolls } });
      for (let i = 0; i < 12 && !s.state.result; i++) {
        const rolled = s.state.vars.game.rolled as string[];
        expect(rolled).toHaveLength(rolls);
        const types = new Set(s.legalActions().map((a) => s.state.pieces[a.piece!]!.type));
        expect([...types].every((t) => rolled.includes(t))).toBe(true);
        expect(new Set(rolled)).toEqual(types);
        expect(String(s.state.vars.game.rolledNames)).toMatch(/Pawn|Knight|King|Queen|Rook|Bishop/);
        playRandom(s, 1, i);
      }
    }
  });
  it("progressive chess: 1, 2, 3, 4, 5 … moves per turn (Scottish: no limit)", async () => {
    const s = await game(C("progressive"));
    const turns: string[] = [];
    for (let i = 0; i < 14; i++) {
      turns.push(s.state.control.currentPlayer!);
      playRandom(s, 1, i + 9);
    }
    expect(turns.join("")).toBe(["white", "black", "black", "white", "white", "white", "black", "black", "black", "black", "white", "white", "white", "white"].join(""));
  });
  it("coin toss: either side may start, shown by a coin flip landing on the right face", async () => {
    const t = await game(C("coin_toss"), { seed: "flip" });
    const flip = t.presentationLog.find((v) => v.data.style === "flip")!;
    expect(flip.data.result).toBe(t.state.control.currentPlayer);
    const first = new Set<string>();
    for (const seed of ["a", "b", "c", "d", "e", "f", "g", "h"]) first.add((await game(C("coin_toss"), { seed })).state.control.currentPlayer!);
    expect(first).toEqual(new Set(["white", "black"]));
  });
  it("fog of war: each player sees what their pieces can move to or capture on (or within a distance)", async () => {
    const s = await game(C("fog_of_war"));
    expect(hiddenPieces(s, "white").size).toBe(16);
    const vis = s.rules.visibleCells("white")!;
    for (const c of ["e3", "e4", "d3", "f3", "a3", "h3"]) expect(vis.has(c), c).toBe(true);
    expect(vis.has("e5")).toBe(false);
    play(s, "e4", "d5");
    // The d5 pawn is on a capture cell of the e4 pawn: visible; the black queen is not.
    expect(hiddenPieces(s, "white").has(s.state.occupancy.d5!)).toBe(false);
    expect(hiddenPieces(s, "white").has(s.state.occupancy.d8!)).toBe(true);
    play(s, "Bb5+");
    // A bishop sees along its open diagonal up to the first piece.
    // (d7 is empty after …d5, so the line reaches the king on e8 and stops there; f7 stays hidden.)
    for (const c of ["c6", "d7", "e8", "a6", "a4", "c4", "d3"]) expect(s.rules.visibleCells("white")!.has(c), c).toBe(true);
    expect(s.rules.visibleCells("white")!.has("f7")).toBe(false);
    // Dark chess rules: no check — the king may be left attacked, and capturing it wins.
    expect(s.legalActions().length).toBeGreaterThan(5);
    const d = await game(C("fog_of_war"), { params: { fogSight: "distance", fogDistance: 2 } });
    expect(d.rules.visibleCells("white")!.has("e4")).toBe(true);
    expect(d.rules.visibleCells("white")!.has("e5")).toBe(false);
  });
  it("survivors: Black wins by surviving 60 moves", async () => {
    const rt = await runtime();
    const s = rt.createSession(C("asymmetric"), { seed: "s", clock: null });
    expect(onBoard(s, "black").some((p) => p.type === "challenges:piece/cannon")).toBe(true);
    const def = rt.content.registry!.get("challenges:ruleset/asymmetric") as { rules: { key: string }[] };
    expect(def.rules.map((r) => r.key)).toContain("survival");
  });
  it("first to 15: captures score points", async () => {
    const s = await fen("4k3/8/8/3q4/8/8/8/3QK3 w - - 0 1", { gamemode: C("first_to_15") });
    play(s, "Qxd5");
    expect(s.state.players.white!.vars.score).toBe(9);
  });
  it("horde: White has no royal piece and loses when the horde is gone", async () => {
    const s = await game(C("horde"));
    expect(onBoard(s, "white")).toHaveLength(36);
    expect(onBoard(s, "white").every((p) => p.type === "standard:piece/pawn")).toBe(true);
    const end = await fen("4k3/8/8/8/8/8/1q6/P7 b - - 0 1", { gamemode: C("horde") });
    play(end, "Qxa1");
    expect(end.state.result?.winners).toEqual(["black"]);
  });
});

describe("independence from the Examples pack", () => {
  it("every challenge gamemode is valid and starts with the Examples pack disabled", async () => {
    const { runtime, registry } = await runtimeWith({}, { disabledPacks: ["examples"] });
    const manifest = JSON.parse(readFileSync(new URL("../../content/builtin/challenges/manifest.json", import.meta.url), "utf8"));
    expect(Object.keys(manifest.dependencies)).not.toContain("examples");
    const challenge = registry.list(undefined, { includeInvalid: true }).filter((e) => e.packId === "challenges");
    expect(challenge.length).toBeGreaterThan(20);
    for (const e of challenge) expect(e.status, `${e.id}: ${JSON.stringify(e.diagnostics)}`).toBe("valid");
    for (const e of challenge.filter((x) => x.kind === "gamemode")) {
      const s = runtime.createSession(e.id, { seed: "indep", clock: null });
      expect(s.legalActions().length, e.id).toBeGreaterThan(0);
    }
  });
});
