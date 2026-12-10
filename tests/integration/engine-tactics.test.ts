/** Built-in engine at full strength: tactical regressions (mates before material, no losing exchanges). */
import { expect, it } from "vitest";
import { runtimeWith } from "../helpers.js";
import { GenericEngine } from "../../src/engines/generic.js";
import { botSettings } from "../../src/engines/bots.js";

const CASES: { name: string; fen: string; want?: RegExp; avoid?: RegExp; mate?: boolean }[] = [
  { name: "mate in 1 rather than winning the queen", fen: "6k1/5ppp/8/8/8/8/q7/1B1R2K1 w - - 0 1", want: /:d1:d8:/, mate: true },
  { name: "finds a mate in 2", fen: "7k/8/8/8/8/8/R7/1R4K1 w - - 0 1", mate: true },
  { name: "does not take a pawn defended by a pawn with the queen", fen: "4k3/8/3p4/4p3/8/8/7Q/4K3 w - - 0 1", avoid: /:h2:e5:/ },
  { name: "saves an attacked queen instead of grabbing a pawn", fen: "4k3/p7/8/3p4/2p5/1Q6/8/R3K3 w - - 0 1", avoid: /:a1:a7:|:b3:c4:/ },
  { name: "does not trade a rook for a defended knight", fen: "4k3/8/4p3/3n4/8/8/8/3RK3 w - - 0 1", avoid: /:d1:d5:/ },
];

it("plays sound tactics at full strength", async () => {
  const { runtime, registry } = await runtimeWith({});
  const def = registry.get("standard:engine/generic")!;
  const top = botSettings(def as never, {}, { elo: "max" });
  const eng = new GenericEngine("g", def as never);
  for (const c of CASES) {
    const s = runtime.createSessionFromFen("standard:gamemode/classic", c.fen, { seed: "t", clock: null } as never);
    const r = await eng.analyse({ session: s, player: s.currentPlayer!, limits: top.limits, multiPV: 1, signal: new AbortController().signal });
    const best = r.ranked[0]!;
    if (c.want) expect(best.key, c.name).toMatch(c.want);
    if (c.avoid) expect(best.key, c.name).not.toMatch(c.avoid);
    if (c.mate) expect(best.mate, c.name).toBeGreaterThan(0);
  }
}, 120_000);

it("converts a winning endgame instead of repeating moves into a draw (K+Q vs K, K+R vs K)", async () => {
  const { runtime, registry } = await runtimeWith({});
  const def = registry.get("standard:engine/generic")!;
  const eng = new GenericEngine("g", def as never);
  for (const fen of ["8/8/8/4k3/8/8/8/Q3K3 w - - 0 1", "8/8/3k4/8/8/8/8/R3K3 w - - 0 1"]) {
    const s = runtime.createSessionFromFen("standard:gamemode/classic", fen, { seed: "t", clock: null } as never);
    for (let ply = 0; ply < 120 && !s.state.result; ply++) {
      const p = s.currentPlayer!;
      const r = await eng.analyse({ session: s, player: p, limits: { depth: 4, timeMs: 400 }, multiPV: 1, signal: new AbortController().signal });
      expect(s.submit(r.ranked[0]!.key, { player: p }).ok).toBe(true);
    }
    expect(s.state.result?.status, fen).toBe("won");
    expect(s.state.result?.winners, fen).toEqual(["white"]);
  }
}, 300_000);

it("a low approximate Elo plays clearly worse: it often misses a free queen and makes costly mistakes", async () => {
  const { runtime, registry } = await runtimeWith({});
  const { selectAction } = await import("../../src/engines/bots.js");
  const def = registry.get("standard:engine/generic")! as never;
  const eng = new GenericEngine("g", def);
  const fen = "4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1"; // Rxd5 wins the queen for nothing
  const pick = async (elo: number | "max", seeds: number) => {
    const set = botSettings(def, {}, { elo });
    let took = 0;
    for (let i = 0; i < seeds; i++) {
      const s = runtime.createSessionFromFen("standard:gamemode/classic", fen, { seed: "t", clock: null } as never);
      const r = await eng.analyse({ session: s, player: "white", limits: set.limits, multiPV: set.multiPV, signal: new AbortController().signal, ...(set.evaluation ? { evaluation: set.evaluation } : {}) });
      const key = selectAction(set, r.ranked, s.legalActions("white"), `seed-${i}`);
      if (key && /:d1:d5:/.test(key)) took++;
    }
    return took / seeds;
  };
  expect(await pick("max", 3)).toBe(1);
  expect(await pick(1250, 20)).toBeGreaterThanOrEqual(0.8);
  expect(await pick(100, 30)).toBeLessThan(0.5);
}, 120_000);
