/** Phase 5A: review analysis — stopped-search race, progressive lines, branches, book moves, explanations. */
import { describe, expect, it } from "vitest";
import { UciEngine } from "../../src/engines/uci.js";
import { EngineAbortedError, type UciTransport } from "../../src/engines/types.js";
import { bookPlies, sanHistory } from "../../src/engines/openings.js";
import { classifyMove, explainQuality } from "../../src/engines/quality.js";
import { GenericEngine } from "../../src/engines/generic.js";
import { GameController } from "../../src/ui/controller.js";
import { logRecords } from "../../src/core/log.js";
import { CLASSIC, game, play, runtime } from "./chess-helpers.js";

/**
 * A scripted UCI engine that answers "isready" at once even while searching and only sends a
 * stopped search's bestmove later — like Stockfish. Each "go" reports a line for the position it
 * was given (a1a1-style moves would be illegal elsewhere).
 */
function fakeEngine(lineFor: (fen: string) => string): UciTransport {
  let listener: (l: string) => void = () => undefined;
  let fen = "";
  let pending: ReturnType<typeof setTimeout> | null = null;
  let searching: string | null = null;
  const emit = (l: string) => setTimeout(() => listener(l), 0);
  return {
    onLine: (f) => (listener = f),
    terminate: () => undefined,
    send(c: string) {
      if (c === "uci") emit("uciok");
      else if (c === "isready") emit("readyok");
      else if (c.startsWith("position fen ")) fen = c.slice(13);
      else if (c.startsWith("go")) {
        const mv = lineFor(fen);
        searching = mv;
        emit(`info depth 5 multipv 1 score cp 20 nodes 100 pv ${mv}`);
        pending = setTimeout(() => {
          searching = null;
          listener(`bestmove ${mv}`);
        }, 80);
      } else if (c === "stop" && searching) {
        const mv = searching;
        searching = null;
        if (pending) clearTimeout(pending);
        setTimeout(() => listener(`bestmove ${mv}`), 30); // late, after the next isready was answered
      }
    },
  };
}

describe("UCI search after a stopped search", () => {
  it("never reads the stopped search's late bestmove as the next position's result", async () => {
    const def = (await runtime()).content.registry!.get("standard:engine/stockfish")!;
    const eng = new UciEngine("fake", def, () => fakeEngine((fen) => (fen.includes(" w ") ? "e2e4" : "e7e5")));
    const s = await game();
    const ac = new AbortController();
    const first = eng.analyse({ session: s, player: "white", limits: { depth: 5 }, multiPV: 1, signal: ac.signal });
    await new Promise((r) => setTimeout(r, 10));
    ac.abort();
    await expect(first).rejects.toBeInstanceOf(EngineAbortedError);
    play(s, "e4");
    const res = await eng.analyse({ session: s, player: "black", limits: { depth: 5 }, multiPV: 1, signal: new AbortController().signal });
    expect(s.legalActions().some((a) => a.key === res.ranked[0]!.key)).toBe(true);
    expect(s.sanOf(s.legalActions().find((a) => a.key === res.ranked[0]!.key)!)).toBe("e5");
  });
});

describe("progressive lines and PVs", () => {
  it("the built-in engine reports each completed depth with ranked lines", async () => {
    const def = (await runtime()).content.registry!.get("standard:engine/generic")!;
    const s = await game();
    const depths: number[] = [];
    const res = await new GenericEngine("g", def).analyse({ session: s, player: "white", limits: { depth: 3 }, multiPV: 3, signal: new AbortController().signal, onProgress: (r) => depths.push(r.depth) });
    expect(depths).toEqual([1, 2, 3]);
    expect(res.ranked.length).toBeGreaterThanOrEqual(3);
  });
});

describe("book moves and explanations", () => {
  it("recognises opening-book plies and classifies them as Book unless clearly wrong", async () => {
    const book = (await runtime()).content.registry!.get("standard:opening_book/classical")!;
    const s = await game();
    play(s, "e4", "c5", "Nf3", "d6", "a3");
    const b = bookPlies(sanHistory(s), [book]);
    expect(b.plies).toBe(4);
    expect(b.name).toMatch(/Sicilian/);
    const base = { playedKey: "x", bestKey: "y", legalCount: 20, reliable: true };
    expect(classifyMove({ ...base, before: 30, after: 10, book: true }).quality).toBe("book");
    expect(classifyMove({ ...base, before: 30, after: -400, book: true }).quality).toBe("blunder");
  });
  it("explanations describe the moves in chess terms, without evaluation numbers or winning chances", () => {
    const t = explainQuality({ quality: "mistake", bestSan: "Nf3", does: ["It claims space on the kingside."], bestDoes: ["It develops the knight towards the centre."] }, "g4");
    expect(t).toBe("Mistake: g4. It claims space on the kingside. Better was Nf3 — it develops the knight towards the centre.");
    expect(explainQuality({ quality: "best", does: ["It forks the king and rook."] }, "Nc7+")).toBe("Best: Nc7+. It forks the king and rook.");
    expect(t).not.toMatch(/%|[+-]\d\.\d\d|evaluation/);
    expect(explainQuality({ quality: "book", book: "Sicilian, Najdorf" }, "c5")).toMatch(/book move \(Sicilian, Najdorf\)/);
  });
});

describe("analysis branches", () => {
  it("moves in analysis mode explore a variation; the game is unchanged; returning is one call", async () => {
    const r = await runtime();
    const s = await game();
    const replay = () => {
      const x = r.createSession(CLASSIC, { seed: "t", clock: null, start: false });
      x.start();
      return x;
    };
    const ctl = new GameController(s, { humanPlayers: ["white", "black"], premovesEnabled: false, premoveClockCostMs: 0, autoQueen: true, lowTimeMs: 0 });
    for (const m of ["e4", "e5", "Nf3", "Nc6"]) expect(ctl.play(m).ok).toBe(true);
    ctl.resign("white");
    const def = r.content.registry!.get("standard:engine/generic")!;
    ctl.attachAnalysis(new GenericEngine("g", def), { limits: { depth: 1 }, replay, wanted: true, info: { engine: "g", level: "full", approximations: [] } });
    expect(ctl.exploring).toBe(true);
    ctl.view(2); // after 1. e4 e5
    expect(ctl.play("Nf3").ok).toBe(true);
    expect(ctl.branch).toBeNull();
    expect(ctl.displayedIndex).toBe(3);
    expect(ctl.play("Bc5").ok).toBe(true); // a different move: a variation
    expect(ctl.branch?.from).toBe(3);
    expect(ctl.play("c3").ok).toBe(true);
    expect(ctl.branchMoves.map((m) => m.san)).toEqual(["Bc5", "c3"]);
    expect(s.state.history.actions.length).toBe(4); // game untouched
    ctl.step(-1);
    expect(ctl.activeIndex).toBe(4);
    expect(ctl.play("Nc3").ok).toBe(true); // replaces the rest of the variation
    expect(ctl.branchMoves.map((m) => m.san)).toEqual(["Bc5", "Nc3"]);
    ctl.exitBranch();
    expect(ctl.branch).toBeNull();
    expect(ctl.displayedIndex).toBe(3);
    expect(logRecords("info", "analysis").some((x) => x.message.includes("branch from position 3"))).toBe(true);
    ctl.dispose();
  });
});

describe("why explanations (test mode)", () => {
  it("explains permitted and forbidden moves step by step", async () => {
    const { explainMove, explainResult } = await import("../../src/session/explain.js");
    const s = await game();
    expect(explainMove(s, "e2", "e4").verdict).toBe("permitted");
    expect(explainMove(s, "e2", "e4").steps.join(" ")).toMatch(/double_step/);
    expect(explainMove(s, "e2", "e5").steps.at(-1)).toMatch(/No movement rule/);
    expect(explainMove(s, "e7", "e5").steps.at(-1)).toMatch(/not .*turn/);
    expect(explainMove(s, "a1", "a3").steps.at(-1)).toMatch(/blocked|own/);
    play(s, "e4", "f5", "Qh5");
    expect(explainMove(s, "g7", "g6").verdict).toBe("permitted");
    expect(explainMove(s, "a7", "a6").steps.at(-1)).toMatch(/royal safety/); // must answer the check
    expect(explainResult(s)).toMatch(/continues/);
  });
});

describe("move descriptions (review explanations)", () => {
  it("names captures, trades, forks, threats, rescues and development", async () => {
    const { describeMove } = await import("../../src/engines/consequences.js");
    const r = await runtime();
    const at = (fen: string, san: string) => {
      const b = r.createSessionFromFen("standard:gamemode/classic", fen, { seed: "d", clock: null } as never);
      const a = b.fork();
      const p = a.currentPlayer!;
      expect(a.submit(san, { player: p }).ok).toBe(true);
      return describeMove(b, a, p, String((a.state.history.actions.at(-1)!.data as { san: string }).san)).join(" ");
    };
    expect(at("4k3/8/8/3r4/8/8/8/3RK3 w - - 0 1", "Rxd5")).toMatch(/wins a rook for free/);
    expect(at("4k3/8/4p3/3n4/8/8/8/3RK3 w - - 0 1", "Rxd5")).toMatch(/takes a knight with the rook, but the rook can be taken back/);
    expect(at("r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1", "Nc7+")).toMatch(/forks the (king and rook|rook and king)/);
    expect(at("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", "Nf3")).toMatch(/develops the knight towards the centre/);
    expect(at("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", "e4")).toMatch(/space in the centre/);
    expect(at("4k3/8/8/8/2b5/8/8/R3K3 w - - 0 1", "Ra4")).toMatch(/attacks the undefended bishop/);
    expect(at("4k3/8/8/8/8/2p5/3N4/4K3 w - - 0 1", "Nf3")).toMatch(/moves the attacked knight to safety/);
  });
});
