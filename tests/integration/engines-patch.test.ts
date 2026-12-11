/** Phase 4 patch: engine-choice selection (native Elo), Elo kinds, level→Elo tables, move quality, opening books/variety. */
import { afterAll, describe, expect, it } from "vitest";
import { botSettings, selectAction, strengthLabel } from "../../src/engines/bots.js";
import { classifyMove, expectedPoints } from "../../src/engines/quality.js";
import { bookMove, openingConfig } from "../../src/engines/runner.js";
import { UciEngine } from "../../src/engines/uci.js";
import { nodeUciTransport } from "../../src/platform/node-uci.js";
import { game, play, runtime } from "./chess-helpers.js";

const def = async (id: string) => (await runtime()).content.registry!.get(id)!;
let stockfish: UciEngine | null = null;
afterAll(() => stockfish?.dispose());

describe("native Elo limiting", () => {
  it("the engine's own (weakened) bestmove is reported and played by 'best' bots", async () => {
    const s = await game();
    stockfish = new UciEngine("standard:engine/stockfish", await def("standard:engine/stockfish"), nodeUciTransport);
    const res = await stockfish.analyse({ session: s, player: s.currentPlayer!, limits: { timeMs: 100 }, multiPV: 3, targetElo: 1320, signal: new AbortController().signal });
    expect(res.best).toBeDefined();
    expect(s.legalActions().some((a) => a.key === res.best)).toBe(true);
    const ranked = [{ key: "a", score: 50 }, { key: "b", score: 10 }];
    const legal = [{ key: "a" }, { key: "b" }] as never;
    expect(selectAction({ strategy: "best", multiPV: 2 } as never, ranked, legal, "s", { engineChoice: "b" })).toBe("b");
  });

  it("labels distinguish native, calibrated, estimated and maximum strength", async () => {
    const sfDef = await def("standard:engine/stockfish");
    const prof = { engine: "standard:engine/stockfish" };
    expect(strengthLabel(botSettings(sfDef, prof, { elo: 1800 }))).toMatch(/1800 Elo \(native\)/);
    expect(strengthLabel(botSettings(sfDef, prof, { elo: 600 }))).toMatch(/≈ 600 Elo \((calibrated|estimated)\)/);
    expect(strengthLabel(botSettings(sfDef, prof, { elo: "max" }))).toBe("Maximum strength");
    const gen = await def("standard:engine/generic");
    const lo = botSettings(gen, { engine: "standard:engine/generic" }, { elo: 600 });
    const hi = botSettings(gen, { engine: "standard:engine/generic" }, { elo: 2000 });
    expect(lo.eloKind).toMatch(/calibrated|estimated/);
    expect(lo.limits.depth!).toBeLessThan(hi.limits.depth!);
    expect(lo.randomness).toBeGreaterThan(hi.randomness);
  });
});

describe("move quality", () => {
  const base = { playedKey: "x", bestKey: "y", legalCount: 20, reliable: true };
  it("uses winning chances: big drops in decided positions are softened, blunders need severe loss", () => {
    expect(classifyMove({ ...base, before: 0, after: -350 }).quality).toBe("blunder");
    expect(classifyMove({ ...base, before: 0, after: -60 }).quality).toBe("inaccuracy");
    expect(classifyMove({ ...base, before: 900, after: 600 }).quality).not.toBe("blunder");
    expect(classifyMove({ ...base, before: 0, after: -350, reliable: false }).quality).toBe("mistake");
    expect(classifyMove({ ...base, before: 30, after: 30, legalCount: 1 }).quality).toBe("forced");
    expect(expectedPoints(0)).toBeCloseTo(0.5);
  });
  it("great = only good move; brilliant = sound sacrifice; both rare", () => {
    const best = { ...base, playedKey: "y", before: 100, after: 100 };
    expect(classifyMove(best).quality).toBe("best");
    expect(classifyMove({ ...best, secondBest: -250 }).quality).toBe("great");
    expect(classifyMove({ ...best, sacrifice: true }).quality).toBe("brilliant");
    expect(classifyMove({ ...best, sacrifice: true, before: -600, after: -600 }).quality).not.toBe("brilliant");
  });
});

describe("opening books and variety", () => {
  it("weighted, seeded book moves for the gamemode; deterministic per seed, varied across seeds", async () => {
    const s = await game();
    const seen = new Set<string>();
    const B = ["standard:opening_book/classical"];
    for (let i = 0; i < 40; i++) seen.add(s.sanOf(s.legalActions().find((a) => a.key === bookMove(s, B, `seed${i}`))!));
    expect(seen.size).toBeGreaterThan(2);
    expect([...seen].every((m) => ["e4", "d4", "c4", "Nf3"].includes(m))).toBe(true);
    expect(bookMove(s, B, "same")).toBe(bookMove(s, B, "same"));
    // Without a choice, the gamemode's default (extended) book is used.
    expect(s.legalActions().some((a) => a.key === bookMove(s, [], "d"))).toBe(true);
    play(s, "e4", "c5");
    const reply = s.sanOf(s.legalActions().find((a) => a.key === bookMove(s, B, "k"))!);
    expect(["Nf3", "Nc3"]).toContain(reply);
    play(s, "a3");
    expect(bookMove(s, B, "k")).toBeNull(); // out of book
    expect(bookMove(s, [], "k")).toBeNull();
  });
  it("profiles can disable openings or tune the variety window", () => {
    expect(openingConfig({ openings: false })).toBeNull();
    expect(openingConfig({})).toEqual({ books: [], plies: 8, tolerance: 25 });
    expect(openingConfig({ openings: { useBooks: false, plies: 4 } } as never)).toEqual({ books: [], plies: 4, tolerance: 25 });
  });
  it("full-strength variety picks among near-best moves only", () => {
    const ranked = [{ key: "a", score: 40 }, { key: "b", score: 30 }, { key: "c", score: -100 }];
    const picks = new Set<string>();
    const legal = [{ key: "a" }, { key: "b" }, { key: "c" }] as never;
    for (let i = 0; i < 60; i++) picks.add(selectAction({ strategy: "best", multiPV: 3, openingTolerance: 25 } as never, ranked, legal, `s${i}`)!);
    expect(picks).toEqual(new Set(["a", "b"]));
  });
});

describe("opening books for equivalent gamemodes; example content", () => {
  it("a copy of Standard Chess (same boards and rule sets) uses the classical book; other gamemodes do not", async () => {
    const { applicableBooks } = await import("../../src/ui/bots.js");
    const { load, gamemode } = await import("./pack-helpers.js");
    const { runtime, registry } = await load({ "m/gamemodes/g.json": gamemode() });
    const s = runtime.createSession("m:gamemode/g", { seed: "b" });
    expect(applicableBooks(registry, s).map((b) => b.id)).toEqual(["standard:opening_book/classical_extended"]);
    const ch = runtime.createSession("examples:gamemode/cannons_horses", { seed: "b" });
    expect(applicableBooks(registry, ch).map((b) => b.id)).toEqual(["examples:opening_book/cannons_horses"]);
    const key = bookMove(ch, applicableBooks(registry, ch), "x");
    expect(ch.legalActions().some((a) => a.key === key)).toBe(true);
    const gr = runtime.createSession("examples:gamemode/ghost_rooks", { seed: "b" });
    expect(applicableBooks(registry, gr)).toEqual([]);
  });
});

it("the extended classical book is the default for classic chess; both books stay selectable", async () => {
  const { runtime, registry } = await (await import("../helpers.js")).runtimeWith({});
  const { applicableBooks, availableBooks } = await import("../../src/ui/bots.js");
  for (const gm of ["standard:gamemode/classic", ...registry.list("gamemode").map((e) => e.id).filter((id) => id.startsWith("standard:") && (registry.get(id) as { openingBooks?: string[] }).openingBooks?.includes("standard:opening_book/classical"))]) {
    const s = runtime.createSession(gm, { seed: "b" });
    expect(availableBooks(registry, s.world.gamemode as never).map((b) => b.id).slice(0, 2), gm).toEqual(["standard:opening_book/classical_extended", "standard:opening_book/classical"]);
    expect(applicableBooks(registry, s).map((b) => b.id)).toEqual(["standard:opening_book/classical_extended"]);
    expect(applicableBooks(registry, s, "standard:opening_book/classical").map((b) => b.id)).toEqual(["standard:opening_book/classical"]);
    expect(applicableBooks(registry, s, "none")).toEqual([]);
  }
});
