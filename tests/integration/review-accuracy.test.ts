/**
 * Move-quality consistency (2026-12-22): classifications come from the lines shown for the
 * position before the move; a move the engine ranks best is never an error; errors judged across
 * two different searches are provisional until a deeper search confirms them; better evidence
 * re-classifies consistently.
 */
import { afterAll, describe, expect, it } from "vitest";
import { AnalysisService } from "../../src/engines/analysis.js";
import type { EngineProvider, SearchRequest, SearchResult } from "../../src/engines/types.js";
import { UciEngine } from "../../src/engines/uci.js";
import { nodeUciTransport } from "../../src/platform/node-uci.js";
import type { GameSession } from "../../src/session/session.js";
import { CLASSIC, runtime } from "./chess-helpers.js";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 20000) {
  const t = Date.now();
  while (!f() && Date.now() - t < ms) await wait(30);
  return f();
}

/** Scripted engine: SAN lines per position (history length) and search depth class. */
function scripted(script: Record<number, { shallow: [string, number][]; deep: [string, number][] }>): EngineProvider & { calls: string[] } {
  const calls: string[] = [];
  return {
    id: "scripted",
    calls,
    dispose() {},
    async analyse(req: SearchRequest): Promise<SearchResult> {
      const s = req.session;
      const n = s.state.history.actions.length;
      const deep = (req.limits.depth ?? 0) >= 12;
      calls.push(`${n}${deep ? "d" : ""}`);
      const lines = script[n]?.[deep ? "deep" : "shallow"] ?? [];
      const legal = s.legalActions(req.player);
      const ranked = lines.map(([san, score]) => {
        const a = legal.find((x) => s.sanOf(x) === san)!;
        return { key: a.key, score, pv: [san], depth: deep ? 12 : 4 };
      });
      await wait(1);
      return { ranked, depth: deep ? 12 : 4, nodes: 1, provider: "scripted" };
    },
  };
}

async function game(moves: string[]): Promise<{ s: GameSession; replay: () => GameSession }> {
  const r = await runtime();
  const mk = () => r.createSession(CLASSIC, { seed: "acc", clock: null } as never);
  const s = mk();
  for (const m of moves) expect(s.submit(m, { player: s.currentPlayer! }).ok).toBe(true);
  return { s, replay: mk };
}

describe("move-quality consistency", () => {
  it("an error judged across two searches is provisional, then re-classified by the deeper search", async () => {
    const { s, replay } = await game(["e4", "c5"]);
    // Shallow: e4 is not among White's lines and the position after it looks bad for White.
    // Deep: e4 is White's best move and the position after it is fine.
    const eng = scripted({
      0: { shallow: [["d4", 40], ["Nf3", 30], ["c4", 25]], deep: [["e4", 35], ["d4", 33], ["Nf3", 30]] },
      1: { shallow: [["c5", 150], ["e5", 140]], deep: [["c5", -30], ["e5", -35]] },
      2: { shallow: [["Nf3", 30]], deep: [["Nf3", 32]] },
    });
    const svc = new AnalysisService(s, eng, { play: () => false }, { depth: 4 }, replay);
    svc.sweep = true;
    svc.deepLimits = { depth: 12 };
    const seen: string[] = [];
    (svc as unknown as { hooks: { onUpdate(): void } }).hooks.onUpdate = () => {
      const a = s.state.history.actions[0]!.analysis;
      if (a) seen.push(`${a.quality}${a.provisional ? "?" : ""}`);
    };
    svc.focus(null); // the live position (after 1…c5) is shown: its deep search runs first
    svc.poke();
    expect(await until(() => !!s.state.history.actions[0]!.analysis && !s.state.history.actions[0]!.analysis!.provisional && svc.pendingVerifications === 0)).toBe(true);
    const a = s.state.history.actions[0]!.analysis!;
    expect(seen[0]).toMatch(/^(mistake|inaccuracy)\?$/); // first judged from the shallow searches: provisional
    expect(a.quality).toBe("best"); // the deeper lines rank e4 first
    expect(a.bestSan).toBe("e4");
    expect(eng.calls).toContain("0d"); // the position before the move was verified
    svc.detach();
  });

  it("the move shown as best in the lines of the position before it is never marked as an error", async () => {
    const { s, replay } = await game(["e4"]);
    // Shallow and deep agree that e4 is best, but the position after it scores worse than before
    // (different searches): the comparison uses e4's own line, not the next evaluation.
    const eng = scripted({
      0: { shallow: [["e4", 40], ["d4", 35]], deep: [["e4", 45], ["d4", 30]] },
      1: { shallow: [["c5", 200]], deep: [["c5", 180]] },
    });
    const svc = new AnalysisService(s, eng, { play: () => false }, { depth: 4 }, replay);
    svc.sweep = true;
    svc.deepLimits = { depth: 12 };
    svc.focus(0);
    svc.poke();
    expect(await until(() => !!s.state.history.actions[0]!.analysis && svc.linesAt(0)?.final === true && svc.linesAt(0)!.depth === 12)).toBe(true);
    await wait(100);
    const a = s.state.history.actions[0]!.analysis!;
    expect(a.quality).toBe("best");
    expect(a.best).toBe(svc.linesAt(0)!.lines[0]!.key);
    svc.detach();
  });
});

let sf: UciEngine | null = null;
afterAll(() => sf?.dispose());

describe("real engine: classifications agree with the displayed lines", () => {
  it("every move's mark matches the lines of the position before it; no provisional marks remain", async () => {
    const r = await runtime();
    sf ??= new UciEngine("standard:engine/stockfish", r.content.registry!.get("standard:engine/stockfish")!, nodeUciTransport);
    const moves = ["e4", "e5", "Nf3", "d6", "d4", "Bg4", "dxe5", "Bxf3", "Qxf3", "dxe5", "Bc4", "Nf6", "Qb3", "Qe7"];
    const { s, replay } = await game(moves);
    const svc = new AnalysisService(s, sf, { play: () => false }, { depth: 8 }, replay);
    svc.sweep = true;
    svc.deepLimits = { depth: 11 };
    svc.focus(null);
    svc.poke();
    const all = () => s.state.history.actions.every((a, i) => a.analysis && !a.analysis.provisional && !svc.explanationPending(i + 1)) && svc.pendingVerifications === 0;
    expect(await until(all, 90000)).toBe(true);
    for (let i = 1; i <= moves.length; i++) {
      const a = s.state.history.actions[i - 1]!.analysis!;
      const played = String((s.state.history.actions[i - 1]!.data as { key: string }).key);
      const lines = svc.linesAt(i - 1)!;
      if (a.best === played) expect(["inaccuracy", "mistake", "blunder"], `move ${i} ${moves[i - 1]}`).not.toContain(a.quality);
      // The recorded best move is the top line of the evidence it was classified from.
      if (lines.final && lines.depth >= (a.depth ?? 0)) expect(a.best, `move ${i}`).toBe(lines.lines[0]!.key);
      expect(a.summary, `move ${i}`).toBeTruthy();
    }
    // Qxf3?? and the known punishment: the opening mistakes of this line are explained concretely.
    const bad = s.state.history.actions.filter((x) => ["mistake", "blunder"].includes(x.analysis!.quality));
    for (const b of bad) expect(b.analysis!.insights?.length ?? 0).toBeGreaterThan(0);
    svc.detach();
  }, 120000);
});
