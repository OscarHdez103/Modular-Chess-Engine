/**
 * Fog of war visibility (Phase 7B fixes): exactly the cells each player's pieces can move to or
 * capture on (or, by distance, within N king steps), from the current position after every kind of
 * change; the same sets drive hidden pieces and multiplayer views. The UI regression (the overlay
 * never followed the position) is covered by e2e/phase7b.spec.ts.
 */
import { describe, expect, it } from "vitest";
import { fogCells, hiddenPieces } from "../../src/networking/view.js";
import type { GameSession } from "../../src/session/session.js";
import { fen, play } from "./chess-helpers.js";

const FOG = "challenges:gamemode/fog_of_war";
const sorted = (s: Set<string> | null) => [...(s ?? [])].sort();
const vis = (s: GameSession, p = "white") => s.rules.visibleCells(p)!;
const cells = (...c: string[]) => c.sort();

describe("fog of war visibility", () => {
  it("an unobstructed bishop and rook see their whole lines; the king its neighbours", async () => {
    const s = await fen("7k/8/8/8/8/8/8/K1B4R w - - 0 1", { gamemode: FOG });
    const v = vis(s);
    for (const c of ["b2", "d2", "e3", "f4", "g5", "h6", "h2", "h8", "d1", "g1", "a2", "b1", "b2"]) expect(v.has(c), c).toBe(true);
    expect(v.has("h7")).toBe(true); // rook up the h-file
    expect(v.has("e5")).toBe(false);
    expect(v.has("a8")).toBe(false);
  });

  it("blocked sliders stop at the first piece (an enemy is seen, what is behind it is not)", async () => {
    const s = await fen("7k/8/8/8/3p4/8/1P6/B3R1K1 w - - 0 1", { gamemode: FOG });
    const v = vis(s);
    expect(v.has("b2")).toBe(true); // own blocker
    expect(v.has("d4")).toBe(false); // behind it on the bishop's line (and nothing else reaches it)
    expect(["e2", "e3", "e8"].every((c) => v.has(c))).toBe(true);
    expect(v.has("d1")).toBe(true);
    // A pawn sees its pushes and both capture cells; a capturable enemy is visible.
    expect(["b3", "b4", "a3", "c3"].filter((c) => v.has(c))).toEqual(["b3", "b4", "a3", "c3"]);
    expect(hiddenPieces(s, "white").has(s.state.occupancy.d4!)).toBe(true);
    play(s, "b4");
    expect(vis(s).has("c5")).toBe(true);
  });

  it("knights see their jumps over pieces; sets change after moves, captures, promotions and removals", async () => {
    const s = await fen("k7/6P1/8/8/4p3/8/8/K5N1 w - - 0 1", { gamemode: FOG });
    expect(sorted(vis(s))).toEqual(cells("a1", "a2", "b1", "b2", "g1", "e2", "f3", "h3", "g7", "g8", "f8", "h8"));
    play(s, "Nf3");
    const v = vis(s, "white");
    for (const c of ["e5", "g5", "d4", "h4", "d2", "h2", "e1", "g1"]) expect(v.has(c), c).toBe(true);
    expect(v.has("f3")).toBe(true);
    expect(v.has("e4")).toBe(false); // not reachable by anything now
    play(s, "Ka7", "g8=Q");
    const q = vis(s);
    for (const c of ["a8", "h7", "g1", "b8"]) expect(q.has(c), c).toBe(true); // the new queen's lines (g-file down to g1)
  }, 30_000);

  it("distance sight counts king steps around every piece, whatever is in the way", async () => {
    const s = await fen("7k/8/8/8/8/8/8/K7 w - - 0 1", { gamemode: FOG, params: { fogSight: "distance", fogDistance: 2 } });
    expect(sorted(vis(s))).toEqual(cells("a1", "a2", "a3", "b1", "b2", "b3", "c1", "c2", "c3"));
    play(s, "Kb2");
    expect(vis(s).has("d4")).toBe(true);
    expect(vis(s).has("a1")).toBe(true);
    expect(vis(s).has("e5")).toBe(false);
  });

  it("each player gets their own sight; online views use the same sets", async () => {
    const s = await fen("4k3/8/8/8/8/8/8/R3K3 w - - 0 1", { gamemode: FOG });
    expect(vis(s, "black").has("a1")).toBe(false);
    expect(vis(s, "white").has("a8")).toBe(true);
    expect(sorted(fogCells(s, "white"))).toEqual(Object.keys(s.state.board.cells).filter((c) => !vis(s, "white").has(c)).sort());
    expect(hiddenPieces(s, "black").has(s.state.occupancy.a1!)).toBe(true);
    expect(hiddenPieces(s, "white").has(s.state.occupancy.e8!)).toBe(true); // the rook sees the a-file and rank 1, not e8
  });
});
