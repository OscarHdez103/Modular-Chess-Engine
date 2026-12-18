/**
 * Review evaluation chart data (2026-12-18): the timeline comes from the analysis service's own
 * results (no extra searches); only important moments are marked; pending and unavailable
 * positions stay unknown; games with more than two players get one curve per player.
 */
import { describe, expect, it } from "vitest";
import { AnalysisService } from "../../src/engines/analysis.js";
import { buildTimeline, evalHeight, keyMoments, type TimelineMove, type TimelineSource } from "../../src/engines/eval-timeline.js";
import { GenericEngine } from "../../src/engines/generic.js";
import { MATE } from "../../src/engines/types.js";
import { play, runtime } from "./chess-helpers.js";

const until = async (f: () => boolean, ms = 30_000) => {
  const t = Date.now();
  while (!f()) {
    if (Date.now() - t > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
};
const src = (n: number, players: string[], ev: Record<number, number | null>, extra: Partial<TimelineSource> = {}): TimelineSource => ({
  n,
  players,
  evalAt: (i, p) => (ev[i] === undefined || ev[i] === null ? null : p === players[0] ? ev[i]! : -ev[i]!),
  toMoveAt: (i) => (ev[i] === undefined ? null : players[i % players.length]!),
  unavailableAt: () => null,
  analysed: (i) => ev[i] !== undefined,
  ...extra,
});

describe("evaluation timeline", () => {
  it("two players: one curve from the first player's view; pending and unavailable positions stay unknown", () => {
    const t = buildTimeline(src(4, ["white", "black"], { 0: 20, 1: 35, 3: -150 }, { unavailableAt: (i) => (i === 2 ? "could not be rebuilt" : null), analysed: (i) => i !== 4 }));
    expect(t.mode).toBe("two");
    expect(t.series[0]!.points.map((p) => p.v)).toEqual([20, 35, null, -150, null]);
    expect(t.series[0]!.points[2]!.unavailable).toBe("could not be rebuilt");
    expect(t.series[0]!.points[4]!.pending).toBe(true);
    expect(t.done).toBe(4);
    expect(t.total).toBe(5);
  });

  it("maps evaluations to heights with mates at the ends", () => {
    expect(evalHeight(0)).toBe(0.5);
    expect(evalHeight(MATE - 3)).toBe(1);
    expect(evalHeight(-(MATE - 5))).toBe(0);
    expect(evalHeight(300)).toBeGreaterThan(0.7);
    expect(evalHeight(300)).toBeLessThan(1);
  });

  it("marks only important moments, never crowded, never inaccuracies; finds the decisive moment", () => {
    const moves: TimelineMove[] = Array.from({ length: 60 }, (_, k) => ({ index: k + 1, player: k % 2 ? "black" : "white", quality: "good", before: 0, after: 0 }));
    moves[9] = { ...moves[9]!, quality: "blunder", before: 50, after: -400 };
    moves[10] = { ...moves[10]!, quality: "mistake", before: 400, after: 150 }; // next to the blunder: not shown
    moves[20] = { ...moves[20]!, quality: "brilliant", before: 100, after: 100 };
    moves[30] = { ...moves[30]!, quality: "inaccuracy", before: 0, after: -80 };
    moves[40] = { ...moves[40]!, quality: "mistake", before: 20, after: -15 }; // small swing: not shown
    for (let k = 41; k < 50; k++) moves[k] = { ...moves[k]!, quality: "great", before: 0, after: 0 };
    const ev: Record<number, number> = {};
    for (let i = 0; i <= 60; i++) ev[i] = i < 45 ? 30 : 900; // decided from position 45 on
    const m = keyMoments(moves, buildTimeline(src(60, ["white", "black"], ev)));
    expect(m.length).toBeLessThanOrEqual(Math.round(60 / 8));
    expect(m.map((x) => x.kind)).toContain("blunder");
    expect(m.map((x) => x.kind)).toContain("brilliant");
    expect(m.some((x) => x.index === 11)).toBe(false);
    expect(m.some((x) => x.index === 31 || x.index === 41)).toBe(false);
    for (let k = 1; k < m.length; k++) expect(m[k]!.index - m[k - 1]!.index).toBeGreaterThan(2);
    // A run of "great" moves gives a few markers, not one per move.
    expect(m.filter((x) => x.kind === "great").length).toBeLessThanOrEqual(4);
  });

  it("from a real analysis of a game; more than two players gives one curve per player", async () => {
    const r = await runtime();
    const generic = new GenericEngine("standard:engine/generic", r.content.registry.get("standard:engine/generic")!);
    const mk = () => r.createSession("standard:gamemode/classic", { seed: "t", clock: null });
    const s = mk();
    play(s, "e4", "e5", "Qh5", "Nc6", "Bc4", "Nf6", "Qxf7");
    const a = new AnalysisService(s, generic, { play: () => false }, { depth: 2 }, mk);
    a.sweep = true;
    a.focus(0);
    await until(() => s.state.history.actions.every((x) => !!x.analysis));
    const view = (sv: AnalysisService, n: number, players: string[]) => buildTimeline({ n, players, evalAt: (i, p) => sv.evaluationAt(i, p), toMoveAt: (i) => sv.toMoveAt(i), unavailableAt: (i) => sv.unavailableAt(i), analysed: (i) => sv.analysed(i) });
    const t = view(a, 7, s.state.playerOrder);
    expect(t.done).toBe(8);
    expect(t.series[0]!.points[7]!.v).toBeGreaterThanOrEqual(MATE - 1000); // checkmate: white wins
    const moments = keyMoments(s.state.history.actions.map((x, k) => ({ index: k + 1, player: x.player, quality: x.analysis!.quality, before: x.analysis!.before, after: x.analysis!.after })), t);
    expect(moments.map((x) => x.index)).toContain(6); // ...Nf6?? lets the mate in
    a.dispose();

    const mk4 = () => r.createSession("challenges:gamemode/four_player", { seed: "q", clock: null });
    const s4 = mk4();
    for (let k = 0; k < 4; k++) {
      const p = s4.currentPlayer!;
      s4.submit(s4.legalActions(p).map((x) => x.key).sort()[0]!, { player: p });
    }
    const a4 = new AnalysisService(s4, generic, { play: () => false }, { depth: 1 }, () => {
      const g = mk4();
      for (const rec of s4.state.history.actions) g.replayRecord(rec);
      return g;
    });
    a4.sweep = true;
    a4.focus(0);
    await until(() => [0, 1, 2, 3, 4].every((i) => a4.analysed(i)));
    const t4 = view(a4, 4, s4.state.playerOrder);
    expect(t4.mode).toBe("multi");
    expect(t4.series).toHaveLength(4);
    // Each player's curve holds the positions where that player acts.
    for (const se of t4.series) for (const p of se.points) expect(a4.toMoveAt(p.i)).toBe(se.player);
    a4.dispose();
  }, 90_000);
});
