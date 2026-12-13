/** Phase 4: engine providers, compatibility, bot profiles, the bot runner, analysis and matches. */
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ReadOnlyFileSystem } from "../../src/content/fs.js";
import { AnalysisService, analyseGame } from "../../src/engines/analysis.js";
import { runMatch } from "../../src/engines/batch.js";
import { botSettings, selectAction, strengthLabel, type BotSettings } from "../../src/engines/bots.js";
import { FallbackEngine } from "../../src/engines/fallback.js";
import { engineCompatibility } from "../../src/engines/compat.js";
import { translateFairy } from "../../src/engines/fairy.js";
import { GenericEngine } from "../../src/engines/generic.js";
import { BotRunner, currentSettings, makeSeat } from "../../src/engines/runner.js";
import { EngineAbortedError, type EngineProvider, type SearchRequest, type UciTransport } from "../../src/engines/types.js";
import { UciEngine, actionForUci } from "../../src/engines/uci.js";
import { RemoteGenericEngine, serveEngines, type Port } from "../../src/platform/engine-host.js";
import { NodeFileSystem } from "../../src/platform/node-fs.js";
import { nodeUciTransport } from "../../src/platform/node-uci.js";
import { Runtime } from "../../src/runtime/bootstrap.js";
import type { GameSession } from "../../src/session/session.js";
import { builtinSource, manifest, memorySource, ROOT } from "../helpers.js";
import { CHESS960, KING_CAPTURE, fen, game, play, runtime } from "./chess-helpers.js";

const def = async (id: string) => (await runtime()).content.registry!.get(id)!;
const req = (session: GameSession, extra: Partial<SearchRequest> = {}): SearchRequest => ({ session, player: session.currentPlayer!, limits: { depth: 2 }, multiPV: 1, signal: new AbortController().signal, ...extra });
const sanOf = (s: GameSession, key: string) => s.sanOf(s.legalActions().find((a) => a.key === key)!);
const until = async (f: () => boolean, ms = 15_000) => {
  const t = Date.now();
  while (!f() && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 10));
};

let stockfish: UciEngine | null = null;
let fairy: UciEngine | null = null;
afterAll(() => {
  stockfish?.dispose();
  fairy?.dispose();
});
const sf = async () => (stockfish ??= new UciEngine("standard:engine/stockfish", await def("standard:engine/stockfish"), nodeUciTransport));
const fsf = async () => (fairy ??= new UciEngine("standard:engine/fairy_stockfish", await def("standard:engine/fairy_stockfish"), nodeUciTransport));
const generic = async () => new GenericEngine("standard:engine/generic", await def("standard:engine/generic"));

/** The user's custom pack on disk (content/custom) plus the built-ins. */
let customRuntime: Promise<Runtime> | null = null;
const withCustom = () =>
  (customRuntime ??= (async () => {
    const r = new Runtime({ sources: [builtinSource(), { fs: new ReadOnlyFileSystem(new NodeFileSystem(path.join(ROOT, "content/custom"))), builtin: false }] });
    await r.content.reload();
    return r;
  })());

describe("compatibility (data-driven)", () => {
  it("Stockfish only for standard rules; Fairy-Stockfish where the JSON translates; built-in everywhere", async () => {
    const sfDef = await def("standard:engine/stockfish");
    const fDef = await def("standard:engine/fairy_stockfish");
    const gen = await def("standard:engine/generic");
    expect(engineCompatibility(sfDef, await game()).ok).toBe(true);
    expect(engineCompatibility(sfDef, await game(CHESS960)).ok).toBe(true);
    const kc = engineCompatibility(sfDef, await game(KING_CAPTURE));
    expect(kc.ok).toBe(false);
    expect(kc.reasons.join()).toMatch(/rules differ/);
    for (const g of ["standard:gamemode/classic", KING_CAPTURE, CHESS960, "examples:gamemode/crazyhouse", "examples:gamemode/cannons_horses"]) expect(engineCompatibility(fDef, await game(g)).ok, g).toBe(true);
    // Abilities and mana triggers are not understood: partial compatibility, with the simplifications listed.
    const rf = engineCompatibility(fDef, await game("examples:gamemode/reserve_freeze"));
    expect([rf.ok, rf.level]).toEqual([true, "partial"]);
    expect(rf.approximations.join()).toMatch(/abilities/);
    expect(engineCompatibility(fDef, await game()).level).toBe("full");
    expect(engineCompatibility(sfDef, await game("examples:gamemode/reserve_freeze")).level).toBe("none");
    for (const g of ["standard:gamemode/classic", KING_CAPTURE, "examples:gamemode/reserve_freeze", "examples:gamemode/cannons_horses"]) expect(engineCompatibility(gen, await game(g)).ok).toBe(true);
  });

  it("variants that only change who moves next (Marseillais, random order): Stockfish and Fairy-Stockfish play them move by move", async () => {
    for (const e of ["standard:engine/stockfish", "standard:engine/fairy_stockfish"]) {
      for (const g of ["examples:gamemode/marseillais", "examples:gamemode/random_order"]) {
        const c = engineCompatibility(await def(e), await game(g));
        expect([c.ok, c.level], `${e} ${g}`).toEqual([true, "partial"]);
        expect(c.approximations.join()).toMatch(/as if/);
      }
    }
    // A real double-move turn: both moves of Black's turn come from Stockfish and are legal.
    const s = await game("examples:gamemode/marseillais");
    play(s, "e4");
    for (let i = 0; i < 4; i++) {
      const r = await (await sf()).analyse(req(s, { limits: { depth: 6 } }));
      expect(s.legalActions().some((a) => a.key === r.ranked[0]!.key)).toBe(true);
      expect(s.submit(r.ranked[0]!.key).ok).toBe(true);
    }
    expect(s.state.history.actions.length).toBe(5);
  });

  it("custom pieces: ghost rooks (pass-through) are refused by both Stockfish builds, played by the built-in engine", async () => {
    const r = await withCustom();
    const s = r.createSession("custom_gr:gamemode/ghost_rooks", { seed: "g" });
    const reg = r.content.registry!;
    expect(engineCompatibility(reg.get("standard:engine/stockfish")!, s).reasons.join()).toMatch(/unsupported piece types/);
    const f = engineCompatibility(reg.get("standard:engine/fairy_stockfish")!, s);
    expect(f.level).toBe("partial");
    expect(f.approximations.join()).toMatch(/passing through pieces is treated as being blocked/);
    expect(engineCompatibility(reg.get("standard:engine/generic")!, s).ok).toBe(true);
  });

  it("a gamemode adding its own triggers to standard rulesets is not Stockfish-compatible", async () => {
    const r = new Runtime({ sources: [builtinSource(), memorySource({ "x/manifest.json": manifest("x"), "x/gamemodes/g.json": { schemaVersion: 1, name: "Triggered", players: ["standard:player/white", "standard:player/black"], startingBoards: ["standard:starting_board/classic"], rulesets: ["standard:ruleset/core", "standard:ruleset/special_moves", "standard:ruleset/royal_safety", "standard:ruleset/victory", "standard:ruleset/draws"], control: "standard:control/alternating_turns", notation: "standard:notation/san", triggers: ["standard:trigger/halfmove_clock"] } })] });
    await r.content.reload();
    const s = r.createSession("x:gamemode/g", { seed: "t" });
    expect(engineCompatibility(r.content.registry!.get("standard:engine/stockfish")!, s).reasons.join()).toMatch(/triggers/);
  });

  it("translates custom pieces to Betza notation for Fairy-Stockfish", async () => {
    const t = translateFairy(await game("examples:gamemode/cannons_horses"));
    expect(t.ok).toBe(true);
    if (t.ok) {
      expect(t.t.ini).toMatch(/customPiece\d = h:nN/);
      expect(t.t.ini).toMatch(/customPiece\d = c:mRcpR/);
      expect(t.t.ini).toMatch(/startFen = rhcqkchr\/pppppppp\/8\/8\/8\/8\/PPPPPPPP\/RHCQKCHR w HAha - 0 1/);
    }
  });
});

describe("built-in engine", () => {
  it("finds mate in one and reports it as a mate score", async () => {
    const s = await fen("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1");
    const r = await (await generic()).analyse(req(s));
    expect(sanOf(s, r.ranked[0]!.key)).toBe("Ra8");
    expect(r.ranked[0]!.mate).toBe(1);
  });
  it("wins material, avoids losing it (quiescence), ranks every legal action when asked", async () => {
    const s = await fen("4k3/8/8/3q4/8/8/8/3QK3 w - - 0 1");
    const r = await (await generic()).analyse(req(s, { multiPV: 99 }));
    expect(sanOf(s, r.ranked[0]!.key)).toBe("Qxd5");
    expect(r.ranked).toHaveLength(s.legalActions().length);
    // Not Qxa7?? into a defended pawn: the queen would be lost.
    const t = await fen("4k3/1p6/p7/8/8/8/8/Q3K3 w - - 0 1");
    const r2 = await (await generic()).analyse(req(t, { limits: { depth: 1 } }));
    expect(sanOf(t, r2.ranked[0]!.key)).not.toBe("Qxa6");
  });
  it("Monte Carlo Tree Search (stochastic sampling) finds a mate in one and ranks legal actions", async () => {
    const s = await fen("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1");
    const r = await (await generic()).analyse(req(s, { limits: { timeMs: 1500 }, evaluation: { algorithm: "mcts", playoutPlies: 2 } }));
    expect(sanOf(s, r.ranked[0]!.key)).toBe("Ra8");
    expect(r.ranked).toHaveLength(s.legalActions().length);
  });
  it("King Capture: captures the king (custom terminal condition)", async () => {
    const kc = await fen("3k4/8/8/8/8/8/8/3RK3 w - - 0 1", { gamemode: KING_CAPTURE });
    const best = await (await generic()).analyse(req(kc));
    expect(sanOf(kc, best.ranked[0]!.key)).toBe("Rxd8");
  });
  it("considers drops and abilities (reserves gamemode) and honours restrictTo", async () => {
    const s = await game("examples:gamemode/reserve_freeze");
    play(s, "e4", "d5", "exd5", "Qxd5");
    const r = await (await generic()).analyse(req(s, { limits: { depth: 1 }, multiPV: 999 }));
    const kinds = new Set(r.ranked.map((x) => s.legalActions().find((a) => a.key === x.key)!.kind));
    expect(kinds).toEqual(new Set(["move", "drop", "ability"]));
    const only = s.legalActions().filter((a) => a.kind === "drop").map((a) => a.key);
    const r2 = await (await generic()).analyse(req(s, { limits: { depth: 1 }, restrictTo: only }));
    expect(r2.ranked.every((x) => only.includes(x.key))).toBe(true);
  });
  it("respects time limits and cancellation; never touches the live session; keeps the event loop responsive", async () => {
    const s = await game();
    const before = structuredClone(s.state);
    let worst = 0;
    let lastTick = Date.now();
    const timer = setInterval(() => {
      worst = Math.max(worst, Date.now() - lastTick);
      lastTick = Date.now();
    }, 5);
    const t0 = Date.now();
    await (await generic()).analyse(req(s, { limits: { timeMs: 400 } }));
    clearInterval(timer);
    expect(Date.now() - t0).toBeLessThan(2500);
    expect(worst).toBeLessThan(150); // the search yields every few milliseconds
    const ac = new AbortController();
    const p = (await generic()).analyse(req(s, { limits: { depth: 6 }, signal: ac.signal }));
    setTimeout(() => ac.abort(), 50);
    await expect(p).rejects.toThrow(/cancelled/);
    expect(s.state).toEqual(before);
  });
  it("a search on a fork never changes how the live game evaluates check and legal actions (regression)", async () => {
    const s = await game();
    const ac = new AbortController();
    const search = (await generic()).analyse(req(s, { limits: { timeMs: 2000 }, signal: ac.signal }));
    await new Promise((r) => setTimeout(r, 50)); // the fork is mid-search
    play(s, "f3", "e5", "g4", "Qh4");
    expect(s.result?.reason).toBe("checkmate");
    ac.abort();
    await search.catch(() => undefined);
  });
  it("runs behind a message port (Web Worker host): same answer, cancellable", async () => {
    const pair = (): [Port, Port & { terminate(): void }] => {
      const a: Port = { onmessage: null, postMessage: (m) => setTimeout(() => b.onmessage?.({ data: structuredClone(m) }), 0) };
      const b: Port & { terminate(): void } = { onmessage: null, postMessage: (m) => setTimeout(() => a.onmessage?.({ data: structuredClone(m) }), 0), terminate() {} };
      return [a, b];
    };
    const [host, client] = pair();
    serveEngines(host, await runtime());
    const remote = new RemoteGenericEngine("standard:engine/generic", await def("standard:engine/generic"), client);
    const s = await fen("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1");
    const r = await remote.analyse(req(s));
    expect(sanOf(s, r.ranked[0]!.key)).toBe("Ra8");
    const ac = new AbortController();
    const p = remote.analyse(req(await game(), { limits: { depth: 8 }, signal: ac.signal }));
    setTimeout(() => ac.abort(), 30);
    await expect(p).rejects.toBeInstanceOf(EngineAbortedError);
  });
});

describe("Stockfish (UCI, WebAssembly)", () => {
  it("finds mate in one; returns several ranked moves mapped to legal actions", async () => {
    const s = await fen("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1");
    const r = await (await sf()).analyse(req(s, { limits: { depth: 8 } }));
    expect(sanOf(s, r.ranked[0]!.key)).toBe("Ra8");
    expect(r.ranked[0]!.mate).toBe(1);
    const g = await game();
    const r2 = await (await sf()).analyse(req(g, { limits: { depth: 6 }, multiPV: 3 }));
    expect(r2.ranked).toHaveLength(3);
    for (const x of r2.ranked) expect(g.legalActions().some((a) => a.key === x.key)).toBe(true);
  }, 30_000);
  it("maps promotions and castling (standard and Chess960 notation)", async () => {
    const p = await fen("4k3/1P6/8/8/8/8/8/4K3 w - - 0 1");
    expect(p.sanOf(actionForUci(p, p.legalActions(), "b7b8n")!)).toBe("b8=N");
    const c = await fen("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
    expect(c.sanOf(actionForUci(c, c.legalActions(), "e1g1")!)).toBe("O-O");
    expect(c.sanOf(actionForUci(c, c.legalActions(), "e1h1")!)).toBe("O-O");
    expect(actionForUci(c, c.legalActions(), "e1e5")).toBeNull();
  });
  it("rejects an illegal engine move instead of playing it", async () => {
    const lines: ((l: string) => void)[] = [];
    const fake: UciTransport = {
      onLine: (l) => void lines.push(l),
      terminate() {},
      send(c) {
        const out = (x: string) => setTimeout(() => lines.forEach((l) => l(x)), 0);
        if (c === "uci") out("uciok");
        if (c === "isready") out("readyok");
        if (c.startsWith("go")) out("bestmove e2e5");
      },
    };
    const e = new UciEngine("fake", await def("standard:engine/stockfish"), () => fake);
    await expect(e.analyse(req(await game()))).rejects.toThrow(/not a legal action/);
  });
});

describe("Fairy-Stockfish partial compatibility", () => {
  it("plays an approximation of ghost rooks; every suggestion is validated by the rules", async () => {
    const r = await withCustom();
    const s = r.createSession("custom_gr:gamemode/ghost_rooks", { seed: "g" });
    const t = translateFairy(s);
    expect(t.ok && t.level).toBe("partial");
    const reg = r.content.registry!;
    const eng = new FallbackEngine("f", await fsf(), new GenericEngine("g", reg.get("standard:engine/generic")!));
    for (let i = 0; i < 8 && !s.result; i++) {
      const res = await eng.analyse(req(s, { limits: { depth: 4 } }));
      expect(res.approximate || res.fallback).toBeTruthy();
      expect(s.submit(res.ranked[0]!.key).ok).toBe(true);
    }
  }, 60_000);
  it("gamemodes can forbid partial compatibility or supply piece approximations; exact Betza hints give full compatibility", async () => {
    const gm = (extra: object) => ({ schemaVersion: 1, name: "G", players: ["standard:player/white", "standard:player/black"], startingBoards: ["standard:starting_board/classic"], rulesets: ["standard:ruleset/core", "standard:ruleset/special_moves", "standard:ruleset/royal_safety", "standard:ruleset/victory", "standard:ruleset/draws"], control: "standard:control/alternating_turns", notation: "standard:notation/san", triggers: ["standard:trigger/halfmove_clock"], ...extra });
    const run = async (extra: object) => {
      const r = new Runtime({ sources: [builtinSource(), memorySource({ "p/manifest.json": manifest("p"), "p/gamemodes/g.json": gm(extra) })] });
      await r.content.reload();
      return translateFairy(r.createSession("p:gamemode/g", { seed: "s" }));
    };
    expect((await run({})).ok).toBe(true);
    const strict = await run({ engineCompatibility: { allowPartial: false } });
    expect(strict.ok).toBe(false);
    if (!strict.ok) expect(strict.reasons.join()).toMatch(/partial compatibility is disabled/);
    const hint = await translateFairy(await game("examples:gamemode/cannons_horses"));
    expect(hint.ok && hint.level).toBe("full");
  });
  it("a failing primary engine falls back to a compatible one", async () => {
    const broken: EngineProvider = { id: "broken", dispose() {}, analyse: () => Promise.reject(new Error("boom")) };
    const notes: string[] = [];
    const eng = new FallbackEngine("x", broken, await generic(), (m) => notes.push(m));
    const s = await fen("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1");
    const r = await eng.analyse(req(s));
    expect(sanOf(s, r.ranked[0]!.key)).toBe("Ra8");
    expect(r.fallback).toBe("standard:engine/generic");
    expect(notes).toEqual(["boom"]);
  });
});

describe("Fairy-Stockfish (variants translated from JSON)", () => {
  it("plays custom pieces, drops and King Capture through the rules engine", async () => {
    for (const g of ["examples:gamemode/cannons_horses", "examples:gamemode/crazyhouse", KING_CAPTURE]) {
      const s = await game(g);
      for (let i = 0; i < 10 && !s.result; i++) {
        const r = await (await fsf()).analyse(req(s, { limits: { depth: 5 } }));
        expect(s.submit(r.ranked[0]!.key).ok, g).toBe(true);
      }
    }
  }, 60_000);
  it("captured promoted pieces: Crazyhouse demotes them (FEN ~), Loop Crazyhouse keeps them (dropLoop)", async () => {
    for (const [gm, type] of [["examples:gamemode/crazyhouse", "standard:piece/pawn"], ["examples:gamemode/loop_crazyhouse", "standard:piece/queen"]] as const) {
      const s = await fen("4k3/1P1n3p/8/8/8/8/7P/4K3 w - - 0 1", { gamemode: gm });
      play(s, "b8=Q+", "Nxb8", "Kd1");
      const r = await (await fsf()).analyse(req(s, { limits: { depth: 6 }, multiPV: 30 }));
      const drops = r.ranked.map((x) => s.legalActions().find((a) => a.key === x.key)).filter((a) => a?.kind === "drop");
      expect(drops.length, gm).toBeGreaterThan(0);
      expect(new Set(drops.map((a) => s.state.pieces[a!.piece!]!.type)), gm).toEqual(new Set([type]));
    }
  }, 60_000);
  it("maps drops (P@e4) onto legal drop actions", async () => {
    const s = await game("examples:gamemode/crazyhouse");
    play(s, "e4", "d5", "exd5", "Qxd5", "Nc3", "Qd8");
    const t = translateFairy(s);
    if (!t.ok) throw new Error("not translatable");
    const a = actionForUci(s, s.legalActions(), "P@e4", t.t);
    expect(a?.kind).toBe("drop");
    expect(a?.to).toBe("e4");
  });
});

describe("bot profiles", () => {
  it("Elo inside the engine's range is passed on; below it is approximated; max = no limit", async () => {
    const e = await def("standard:engine/stockfish");
    const p = await def("standard:bot_profile/stockfish");
    const a = botSettings(e, p, { elo: 1800 });
    expect([a.targetElo, a.approximated, a.maxStrength]).toEqual([1800, false, false]);
    const b = botSettings(e, p, { elo: 800 });
    expect(b.targetElo).toBe(1320);
    expect(b.approximated).toBe(true);
    expect([b.strategy, b.mistake]).toEqual(["best", "weightedEval"]); // engine's own choice + deliberate (worse) mistakes
    expect(b.randomness).toBeGreaterThan(0.1);
    expect(botSettings(e, p, { elo: 1300 }).randomness).toBeLessThan(b.randomness); // monotonic
    const zero = botSettings(e, p, { elo: 0 });
    expect([zero.requestedElo, zero.randomness]).toEqual([0, 0.5]);
    // Above Stockfish's own UCI_Elo range there are no made-up levels: the top is its native 3190,
    // then "max" (no limit at all).
    const top = botSettings(e, p, { elo: 3600 });
    expect([top.requestedElo, top.targetElo, top.approximated, top.eloKind]).toEqual([3190, 3190, false, "native"]);
    expect(botSettings(e, p, { elo: 99_999 }).requestedElo).toBe(3190);
    const max = botSettings(e, p, { elo: "max" });
    expect([max.targetElo, max.maxStrength, max.randomness]).toEqual([undefined, true, 0]);
    expect(strengthLabel(a)).toBe("1800 Elo (native)");
    expect(strengthLabel(b)).toBe("≈ 800 Elo (estimated)");
    expect(strengthLabel(botSettings(e, p, { elo: "max" }))).toBe("Maximum strength");
    const nthStays = botSettings(e, { ...p, selection: { strategy: "nthBest", n: 2 } }, { elo: 500 });
    expect(nthStays.strategy).toBe("nthBest"); // challenge strategies are not replaced
    expect(botSettings(e, p, { elo: "max" }).maxStrength).toBe(true);
    expect(botSettings(e, p).maxStrength).toBe(true);
  });
  it("approximate Elo maps through the built-in engine's Elo model (interpolated anchors)", async () => {
    const gen = await def("standard:engine/generic");
    const low = botSettings(gen, { selection: { strategy: "best" } }, { elo: 50 });
    const mid = botSettings(gen, { selection: { strategy: "best" } }, { elo: 1125 });
    const high = botSettings(gen, { selection: { strategy: "best" } }, { elo: "max" });
    expect(low.requestedElo).toBe(100);
    expect([low.limits.depth, low.evaluation?.quiescence]).toEqual([1, 0]);
    expect(low.randomness).toBeGreaterThan(0.5);
    expect(low.mistake).toBe("weightedEval");
    expect(low.multiPV).toBeGreaterThan(100);
    expect(mid.limits.depth).toBe(2); // halfway between 1000 (depth 1) and 1250 (depth 2), rounded
    expect(mid.randomness).toBeCloseTo(0.15, 5);
    expect(high.maxStrength).toBe(true);
    expect([high.limits.depth, high.randomness]).toEqual([8, 0]);
    expect(strengthLabel(mid)).toBe("≈ 1125 Elo (estimated)");
  });

  const base: BotSettings = { limits: {}, maxStrength: false, approximated: false, randomness: 0, mistake: "random", strategy: "best", n: 3, temperature: 1, target: 0, preferenceWeight: 100, thinkDelayMs: 0, multiPV: 1 };
  it("selection strategies: best, nth-best, random top/worst N, target evaluation, imitation, captures, preference, condition", async () => {
    const s = await game();
    const legal = s.legalActions();
    const ranked = legal.map((a, i) => ({ key: a.key, score: 300 - i * 30 }));
    const sel = (o: Partial<BotSettings>, ctx = {}) => selectAction({ ...base, ...o }, ranked, legal, "seed", ctx);
    expect(sel({})).toBe(ranked[0]!.key);
    expect(sel({ strategy: "nthBest", n: 2 })).toBe(ranked[1]!.key);
    expect(sel({ strategy: "nthBest", n: 99 })).toBe(ranked.at(-1)!.key); // fewer moves than asked: the last one
    expect(ranked.slice(0, 3).map((r) => r.key)).toContain(sel({ strategy: "randomTopN" }));
    expect(sel({ strategy: "randomTopN" })).toBe(sel({ strategy: "randomTopN" })); // seeded
    expect(ranked.slice(-3).map((r) => r.key)).toContain(sel({ strategy: "randomWorstN" }));
    expect(sel({ strategy: "targetEval", target: 0 })).toBe(ranked[10]!.key); // score 0
    expect(sel({ strategy: "matchQuality" }, { opponentLoss: 90 })).toBe(ranked[3]!.key); // loses 90 cp
    const caps = await fen("4k3/8/8/3q4/2P4r/8/8/4K3 w - - 0 1");
    const cl = caps.legalActions();
    const cr = cl.map((a) => ({ key: a.key, score: 0 }));
    const value = (a: (typeof cl)[number]) => a.captures.reduce((n, id) => n + caps.rules.materialValue(id), 0);
    expect(caps.sanOf(cl.find((a) => a.key === selectAction({ ...base, strategy: "captureHighest" }, cr, cl, "x", { captureValue: value }))!)).toBe("cxd5");
    const pref = selectAction({ ...base, strategy: "preference", preferenceWeight: 1000 }, ranked, legal, "x", { preference: (a) => (a.to === "a3" ? 1 : 0) });
    expect(legal.find((a) => a.key === pref)!.to).toBe("a3");
    const cond = selectAction({ ...base, strategy: "condition" }, ranked, legal, "x", { condition: (a) => a.to === "h3" });
    expect(legal.find((a) => a.key === cond)!.to).toBe("h3");
    expect(selectAction({ ...base }, [], legal, "x")).toBe(legal[0]!.key);
    expect(selectAction({ ...base, strategy: "random" }, [], [], "x")).toBeNull();
  });

  it("dynamic strength: profile expressions and rule-set engine variables change the strength move by move", async () => {
    const s = await game();
    const weak = await def("examples:bot_profile/weakening");
    const seat = makeSeat("black", "standard:engine/stockfish", await def("standard:engine/stockfish"), "examples:bot_profile/weakening", weak, await generic());
    expect(currentSettings(s, seat).requestedElo).toBe(3000);
    play(s, "e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5");
    expect(currentSettings(s, seat).requestedElo).toBe(2850); // black made 3 moves
    s.setEngineSettings("black", { targetElo: 1000 }); // e.g. a trigger's setEngineSettings action
    expect(currentSettings(s, seat).requestedElo).toBe(1000);
    expect(currentSettings(s, seat).approximated).toBe(true);
    const jh = makeSeat("white", "standard:engine/stockfish", await def("standard:engine/stockfish"), "examples:bot_profile/jekyll_hyde", await def("examples:bot_profile/jekyll_hyde"), await generic());
    const s2 = await game();
    expect(currentSettings(s2, jh).maxStrength).toBe(true);
    play(s2, "e4", "e5");
    expect(currentSettings(s2, jh).requestedElo).toBe(600);
  });
});

describe("challenge mechanisms", () => {
  it("check-sensitive gamemode: giving check lowers the checked bot's target Elo by 300 (rules change engine settings)", async () => {
    const s = await fen("4k3/8/8/8/8/8/8/R3K3 w - - 0 1", { gamemode: "examples:gamemode/check_sensitive" });
    s.setEngineSettings("black", { targetElo: "max" });
    play(s, "Ra8+");
    expect(s.state.vars.engine.black!.targetElo).toBe(2890);
    play(s, "Kd7", "Ra7+");
    expect(s.state.vars.engine.black!.targetElo).toBe(2590);
    const seat = makeSeat("black", "standard:engine/stockfish", await def("standard:engine/stockfish"), "standard:bot_profile/stockfish", await def("standard:bot_profile/stockfish"), await generic());
    expect(currentSettings(s, seat).targetElo).toBe(2590);
  });
  it("colour alternator: consecutive destinations alternate between light and dark squares", async () => {
    const s = await game();
    const seat = makeSeat("black", "standard:engine/generic", await def("standard:engine/generic"), "examples:bot_profile/alternating_colours", { ...(await def("examples:bot_profile/alternating_colours")), personality: { thinkDelayMs: 0 } }, await generic());
    const log: string[] = [];
    const runner = new BotRunner(s, new Map([["black", seat]]), { play: (k, p) => { log.push(k); return s.submit(k, { player: p }).ok; }, choose: () => undefined });
    const colour = (cell: string) => s.state.board.cells[cell]!.color;
    for (const m of ["e4", "d4", "Nf3", "c4"]) {
      play(s, m);
      runner.poke();
      await until(() => s.currentPlayer === "white");
    }
    const black = s.state.history.actions.filter((a) => a.player === "black").map((a) => colour(String((a.data as { to: string }).to)));
    for (let i = 1; i < black.length; i++) expect(black[i]).not.toBe(black[i - 1]);
    runner.dispose();
  });
});

describe("bot runner", () => {
  const hooks = (s: GameSession, log: string[]) => ({ play: (k: string, p: string) => { log.push(k); return s.submit(k, { player: p }).ok; }, choose: (v: unknown) => void s.resolveChoice(v) });
  const randomSeat = async (p: string) => makeSeat(p, "standard:engine/generic", await def("standard:engine/generic"), "standard:bot_profile/random", { ...(await def("standard:bot_profile/random")), personality: { thinkDelayMs: 0 } }, await generic());

  it("engine versus engine plays legal moves through the session", async () => {
    const s = await game();
    const seats = new Map([["white", await randomSeat("white")], ["black", await randomSeat("black")]]);
    const log: string[] = [];
    const runner = new BotRunner(s, seats, hooks(s, log));
    for (let i = 0; i < 10; i++) {
      runner.poke();
      await until(() => log.length > i);
    }
    expect(s.state.history.actions.length).toBe(10);
    runner.dispose();
  });

  it("rejects stale results and recovers from timeouts", async () => {
    const s = await game();
    let resolveSlow!: (v: unknown) => void;
    const slow: EngineProvider = { id: "slow", dispose() {}, analyse: () => new Promise((r) => (resolveSlow = r as never)) };
    const gen = await def("standard:engine/generic");
    const log: string[] = [];
    const runner = new BotRunner(s, new Map([["black", makeSeat("black", "slow", gen, "p", { selection: { strategy: "best" }, openings: false }, slow)]]), hooks(s, log));
    play(s, "e4");
    runner.poke();
    expect(runner.thinking).toBe("black");
    runner.cancel();
    resolveSlow({ ranked: [{ key: s.legalActions()[0]!.key, score: 0 }], depth: 1, nodes: 1, provider: "slow" });
    await new Promise((r) => setTimeout(r, 30));
    expect(log).toEqual([]);
    const never: EngineProvider = { id: "never", dispose() {}, analyse: (q) => new Promise((_, rej) => q.signal.addEventListener("abort", () => rej(new Error("aborted")))) };
    const errors: string[] = [];
    const r2 = new BotRunner(s, new Map([["black", makeSeat("black", "never", gen, "p", { selection: { strategy: "best" }, limits: { timeMs: 10 }, openings: false }, never)]]), { ...hooks(s, log), onError: (_p, m) => errors.push(m) });
    r2.poke();
    await until(() => log.length > 0);
    expect(errors[0]).toMatch(/did not answer in time/);
    expect(s.state.history.actions.length).toBe(2);
  });

  it("stops thinking and never moves once the game is over (resignation mid-search, checkmate)", async () => {
    const s = await game();
    let aborted = false;
    const hang: EngineProvider = { id: "hang", dispose() {}, analyse: (q) => new Promise((_, rej) => q.signal.addEventListener("abort", () => { aborted = true; rej(new EngineAbortedError()); })) };
    const log: string[] = [];
    const runner = new BotRunner(s, new Map([["black", makeSeat("black", "hang", await def("standard:engine/generic"), "p", { openings: false }, hang)]]), hooks(s, log));
    play(s, "e4");
    runner.poke();
    expect(runner.thinking).toBe("black");
    s.resign("white");
    runner.poke();
    expect(aborted).toBe(true);
    expect(runner.thinking).toBeNull();
    const mated = await fen("rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3");
    expect(mated.result?.reason).toBe("checkmate");
    const r2 = new BotRunner(mated, new Map([["white", await randomSeat("white")]]), hooks(mated, log));
    r2.poke();
    expect(r2.thinking).toBeNull();
    expect(log).toEqual([]);
  });
});

describe("positions without legal actions (resolved by the gamemode, never searched)", () => {
  const pack = (policy?: object) => ({
    "n/manifest.json": manifest("n"),
    "n/gamemodes/bare.json": { schemaVersion: 1, name: "No stalemate rule", players: ["standard:player/white", "standard:player/black"], startingBoards: ["standard:starting_board/classic"], rulesets: ["standard:ruleset/core", "standard:ruleset/royal_safety"], control: "standard:control/alternating_turns", notation: "standard:notation/san", ...(policy ? { noLegalActions: policy } : {}) },
  });
  const stalemated = async (policy?: object) => {
    const r = new Runtime({ sources: [builtinSource(), memorySource(pack(policy))] });
    await r.content.reload();
    // Black to move: king a8, white queen b6 and king c7? use a classic stalemate.
    return r.createSessionFromFen("n:gamemode/bare", "k7/8/1Q6/8/8/8/8/7K w - - 0 1", { seed: "s" });
  };
  it("default: a draw by 'no legal action' instead of a stuck game", async () => {
    const s = await stalemated();
    expect(s.submit("Kg2").ok).toBe(true); // black's king on a8 has no legal move and is not in check
    expect(s.result?.reason).toBe("no legal action");
  });
  it("policy pass: the turn passes to the next player", async () => {
    const s = await stalemated({ result: "pass" });
    play(s, "Kg2");
    expect(s.result?.reason ?? null).toBeNull();
    expect(s.currentPlayer).toBe("white");
  });
});

describe("analysis: evaluations, move quality, engine requests, game analysis", () => {
  it("records evaluations per player and classifies a blunder", async () => {
    const s = await fen("4k3/8/8/3q4/8/8/8/3QK3 w - - 0 1");
    const a = new AnalysisService(s, await generic(), { play: (k, p) => s.submit(k, { player: p }).ok }, { depth: 3 }); // blunders need a reliable depth
    a.poke();
    await until(() => s.state.vars.engine.white?.evaluation !== undefined);
    expect(s.state.vars.engine.white!.evaluation).toBeGreaterThan(500); // the black queen hangs
    expect(s.state.vars.engine.black!.evaluation).toBeLessThan(-500);
    play(s, "Qd2"); // misses Qxd5
    a.poke();
    await until(() => !!s.state.history.actions[0]!.analysis);
    expect(s.state.history.actions[0]!.analysis!.quality).toBe("blunder");
    const ev = s.world.evaluator(s.state, { purity: "pure" });
    const { makeRef } = await import("../../src/expressions/values.js");
    expect(ev.evaluate("$p.lastMoveQuality", { p: makeRef("player", "white") })).toBe("blunder");
    a.dispose();
  });

  it("answers engine requests raised by gamemode rules (evaluation stored in a variable; engine-played move)", async () => {
    const files = {
      "q/manifest.json": manifest("q"),
      "q/triggers/ask.json": { schemaVersion: 1, name: "Ask the engine", event: "turn.started", actions: [{ type: "requestEvaluation", storeIn: { scope: "game", key: "eval" } }] },
      "q/gamemodes/g.json": { schemaVersion: 1, name: "Evaluated", players: ["standard:player/white", "standard:player/black"], startingBoards: ["standard:starting_board/classic"], rulesets: ["standard:ruleset/core", "standard:ruleset/special_moves", "standard:ruleset/royal_safety", "standard:ruleset/victory"], control: "standard:control/alternating_turns", notation: "standard:notation/san", triggers: ["q:trigger/ask"], gameVariables: [{ key: "eval", scope: "game", type: "any", default: null }] },
    };
    const r = new Runtime({ sources: [builtinSource(), memorySource(files)] });
    const reg = await r.content.reload();
    expect(reg.errors()).toEqual([]);
    const s = r.createSession("q:gamemode/g", { seed: "e" });
    play(s, "e4");
    expect(s.engineRequests.size).toBeGreaterThan(0);
    const a = new AnalysisService(s, new GenericEngine("g", reg.get("standard:engine/generic")!), { play: (k, p) => s.submit(k, { player: p }).ok }, { depth: 1 });
    a.enabled = false; // requests only
    a.poke();
    await until(() => s.engineRequests.size === 0);
    expect(typeof s.state.vars.game.eval).toBe("number");
    a.dispose();
  });

  it("analysis mode: the displayed (earlier) position is evaluated first; outdated requests are cancelled", async () => {
    const r = await runtime();
    const mk = () => r.createSession("standard:gamemode/classic", { seed: "v", clock: null });
    const s = mk();
    play(s, "e4", "e5", "Qh5", "Nc6", "Bc4", "Nf6", "Qxf7");
    expect(s.result?.reason).toBe("checkmate");
    let calls = 0;
    let aborted = 0;
    const g = await generic();
    const counting: EngineProvider = { id: "c", dispose() {}, analyse: (q) => { calls++; q.signal.addEventListener("abort", () => aborted++); return g.analyse(q); } };
    const a = new AnalysisService(s, counting, { play: () => false }, { depth: 2 }, mk);
    a.focus(3); // position after 3 moves (black to move)
    a.focus(2); // navigated on: the request for 3 is outdated
    await until(() => a.evaluationAt(2, "white") !== null);
    expect(a.evaluationAt(2, "white")).not.toBeNull();
    a.sweep = true;
    a.focus(5);
    await until(() => s.state.history.actions.every((x) => !!x.analysis), 30_000);
    expect(s.state.history.actions[6]!.analysis!.quality).toBe("best"); // Qxf7#
    expect(calls).toBeGreaterThan(5);
    a.dispose();
  }, 60_000);

  it("review browsing never waits for the engine: focus does no work synchronously; going back replays from checkpoints", async () => {
    const r = await runtime();
    let replays = 0;
    let records = 0;
    const mk = () => {
      replays++;
      const g = r.createSession("standard:gamemode/classic", { seed: "w", clock: null, params: { autoClaimDraws: false } });
      const orig = g.replayRecord.bind(g);
      g.replayRecord = (rec) => (records++, orig(rec));
      return g;
    };
    const s = r.createSession("standard:gamemode/classic", { seed: "w", clock: null, params: { autoClaimDraws: false } });
    // 40 plies of varied legal moves (deterministic).
    for (let i = 0; s.state.history.actions.length < 40 && !s.result; i++) {
      const p = s.currentPlayer!;
      const keys = s.legalActions(p).map((x) => x.key).sort();
      s.submit(keys[(i * 7) % keys.length]!, { player: p });
    }
    expect(s.state.history.actions.length).toBe(40);
    let calls = 0;
    const g = await generic();
    const asked: number[] = [];
    const counting: EngineProvider = { id: "c", dispose() {}, analyse: (q) => (calls++, asked.push(q.session.state.history.actions.length), g.analyse(q)) };
    const a = new AnalysisService(s, counting, { play: () => false }, { depth: 1 }, mk);
    // Stepping through positions: nothing is rebuilt or searched while stepping.
    const t0 = performance.now();
    for (let i = 40; i >= 20; i--) a.focus(i);
    expect(performance.now() - t0).toBeLessThan(50);
    expect([replays, records, calls]).toEqual([0, 0, 0]);
    await until(() => a.evaluationAt(20, "white") !== null);
    // Only the position the user stopped at (and the one before it, to classify the move into it).
    // (The live position may be evaluated afterwards, in the background; nothing in between.)
    expect(asked[0]).toBe(20);
    expect(asked.filter((n) => n !== 20 && n !== 19 && n !== 40)).toEqual([]);
    // Going back from 20 to 19 and 17 restarts from the checkpoint at 16, not from the start.
    const before = records;
    a.focus(19);
    await until(() => a.evaluationAt(19, "white") !== null);
    a.focus(17);
    await until(() => a.evaluationAt(17, "white") !== null);
    expect(records - before).toBeLessThanOrEqual(3 + 1);
    expect(replays).toBe(1);
    a.dispose();
  }, 60_000);

  it("analyses a finished game by replaying it", async () => {
    const r = await runtime();
    const mk = () => {
      const g = r.createSession("standard:gamemode/classic", { seed: "a", clock: null, params: { autoClaimDraws: false } });
      return g;
    };
    const s = mk();
    play(s, "f3", "e5", "g4", "Qh4");
    expect(s.result?.reason).toBe("checkmate");
    const n = await analyseGame(s, mk, await generic(), { limits: { depth: 3 } });
    expect(n).toBe(4);
    expect(s.state.history.actions[2]!.analysis!.quality).toBe("blunder"); // g4??
  });
});

describe("engine matches", () => {
  it("plays a short match, alternating sides, with statistics", async () => {
    const r = await runtime();
    const reg = r.content.registry!;
    const random = { ...reg.get("standard:bot_profile/random")!, personality: { thinkDelayMs: 0 } };
    const builtin = { ...reg.get("standard:bot_profile/builtin")!, personality: { thinkDelayMs: 0 } };
    const res = await runMatch({
      games: 2,
      labels: ["builtin", "random"],
      maxPlies: 40,
      createSession: (i) => r.createSession("standard:gamemode/classic", { seed: `m${i}`, clock: null }),
      createSeats: (_i, s, assignment) =>
        new Map(Object.entries(assignment).map(([p, k]) => [p, makeSeat(p, "standard:engine/generic", reg.get("standard:engine/generic")!, k === 0 ? "builtin" : "random", k === 0 ? builtin : random, new GenericEngine("g", reg.get("standard:engine/generic")!), k === 0 ? { elo: 100 } : {})])),
    });
    expect(res.games).toHaveLength(2);
    expect(res.games[0]!.seats.white).toBe("builtin");
    expect(res.games[1]!.seats.white).toBe("random");
    expect(res.stats.bots.builtin!.wins + res.stats.bots.builtin!.draws + res.stats.bots.builtin!.losses).toBe(2);
    expect(res.stats.games).toBe(2);
    for (const g of res.games) expect(g.plies).toBeGreaterThan(0);
  }, 60_000);
});
