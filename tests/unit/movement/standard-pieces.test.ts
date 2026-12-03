/**
 * Geometric / pseudo-legal movement of the six standard pieces, defined purely in content
 * (spec §8, §40 "every standard piece's movement", "blocked movement", "captures").
 * Legality (pins, check, castling, en passant, promotion) is phase 2.
 */
import { describe, expect, it } from "vitest";
import { destinations, positionGame } from "../../helpers.js";

describe("standard pieces from content definitions", () => {
  it("rook slides orthogonally until blocked; captures enemies, not friends", async () => {
    const g = await positionGame([["rook", "white", "d4"], ["pawn", "white", "d6"], ["knight", "black", "f4"]]);
    expect(destinations(g, "d4")).toEqual(["a4", "b4", "c4", "d1", "d2", "d3", "d5", "e4", "f4"]);
    const capture = g.movement.generate(g.state, g.state.occupancy.d4!).find((m) => m.to === "f4")!;
    expect(capture.captures).toEqual([g.state.occupancy.f4]);
    expect(capture.occupantRelation).toBe("enemy");
  });

  it("rook on an empty board: 14 moves from any square", async () => {
    for (const sq of ["a1", "d4", "h8"]) {
      const g = await positionGame([["rook", "white", sq]]);
      expect(destinations(g, sq)).toHaveLength(14);
    }
  });

  it("bishop slides diagonally: 13 from d4, 7 from a1", async () => {
    expect(destinations(await positionGame([["bishop", "white", "d4"]]), "d4")).toHaveLength(13);
    expect(destinations(await positionGame([["bishop", "white", "a1"]]), "a1")).toEqual(["b2", "c3", "d4", "e5", "f6", "g7", "h8"]);
  });

  it("queen combines both: 27 from d4", async () => {
    expect(destinations(await positionGame([["queen", "white", "d4"]]), "d4")).toHaveLength(27);
  });

  it("knight jumps over pieces: 8 from d4, 2 from a1", async () => {
    const g = await positionGame([["knight", "white", "d4"], ["pawn", "white", "d5"], ["pawn", "white", "e5"], ["pawn", "white", "c4"], ["pawn", "black", "e6"]]);
    expect(destinations(g, "d4")).toEqual(["b3", "b5", "c2", "c6", "e2", "e6", "f3", "f5"]);
    expect(destinations(await positionGame([["knight", "white", "a1"]]), "a1")).toEqual(["b3", "c2"]);
  });

  it("king steps one cell in every direction", async () => {
    expect(destinations(await positionGame([["king", "white", "e4"]]), "e4")).toEqual(["d3", "d4", "d5", "e3", "e5", "f3", "f4", "f5"]);
    expect(destinations(await positionGame([["king", "white", "a1"]]), "a1")).toEqual(["a2", "b1", "b2"]);
  });

  it("white pawn: single and double step from its start rank, diagonal captures only", async () => {
    const g = await positionGame([["pawn", "white", "e2"], ["pawn", "black", "d3"], ["pawn", "white", "f3"]]);
    expect(destinations(g, "e2")).toEqual(["d3", "e3", "e4"]);
    const moves = g.movement.generate(g.state, g.state.occupancy.e2!);
    expect(moves.find((m) => m.to === "e4")!.tags).toContain("double_step");
    expect(moves.find((m) => m.to === "d3")!.captures).toHaveLength(1);
  });

  it("black pawn moves towards rank 1 (orientation from the player definition)", async () => {
    const g = await positionGame([["pawn", "black", "d7"], ["pawn", "white", "e6"]]);
    expect(destinations(g, "d7")).toEqual(["d5", "d6", "e6"]);
  });

  it("pawn pushes are blocked by any piece; double step needs both cells empty", async () => {
    const g = await positionGame([["pawn", "white", "a2"], ["knight", "black", "a3"], ["pawn", "white", "b2"], ["knight", "black", "b4"]]);
    expect(destinations(g, "a2")).toEqual([]);
    expect(destinations(g, "b2")).toEqual(["a3", "b3"]);
  });

  it("no double step after the pawn has moved or away from its start rank", async () => {
    const g = await positionGame([["pawn", "white", "c3"]]);
    expect(destinations(g, "c3")).toEqual(["c4"]);
  });

  it("pawn threats are diagonal even when empty; pushes are not threats", async () => {
    const g = await positionGame([["pawn", "white", "e4"]]);
    expect(destinations(g, "e4", "threats")).toEqual(["d5", "f5"]);
  });

  it("sliders threaten (protect) friendly-occupied cells but cannot move there", async () => {
    const g = await positionGame([["rook", "white", "a1"], ["pawn", "white", "a2"], ["knight", "white", "b1"]]);
    expect(destinations(g, "a1")).toEqual([]);
    expect(destinations(g, "a1", "threats")).toEqual(["a2", "b1"]);
  });

  it("starting position: 20 pseudo-legal moves per side", async () => {
    const { runtimeWith } = await import("../../helpers.js");
    const { runtime } = await runtimeWith();
    const g = runtime.createGame("standard:starting_board/classic", { seed: "x" });
    for (const player of ["white", "black"]) {
      const n = Object.values(g.state.pieces).filter((p) => p.owner === player).reduce((s, p) => s + g.movement.generate(g.state, p.id).length, 0);
      expect(n).toBe(20);
    }
    expect(g.movement.threatenedCells(g.state, "white").size).toBe(22);
  });

  it("generation is pure: it never changes the state", async () => {
    const g = await positionGame([["queen", "white", "d4"], ["pawn", "black", "d7"]]);
    const before = JSON.stringify(g.state);
    g.movement.generate(g.state, "p1");
    g.movement.generate(g.state, "p1", "threats");
    g.movement.threatenedCells(g.state, "black");
    expect(JSON.stringify(g.state)).toBe(before);
  });
});
