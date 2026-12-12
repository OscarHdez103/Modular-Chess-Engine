/**
 * Symmetry-aware conditions: a xiangqi horse written as a leap plus a `when` that looks at the square
 * next to it "in the direction of the move" (turnLike) behaves exactly like the path-based Horse.
 */
import { describe, expect, it } from "vitest";
import { destinations, manifest, positionGame, sorted } from "../helpers.js";

const lameLeaper = {
  "x/manifest.json": manifest("x"),
  "x/pieces/lame.json": {
    schemaVersion: 1, id: "x:piece/lame", name: "Lame horse", symbol: "L", materialValue: 3,
    movementRules: [
      {
        id: "leap", type: "leap", vectors: [[1, 2]], symmetry: "rotate8",
        // The square one step from the horse towards the long side of its move must be empty.
        when: { type: "cellEmpty", cell: { op: "offset", cell: "$origin", vector: { op: "turnLike", vector: [0, 1], like: [1, 2], into: "$vector" } } },
      },
    ],
  },
};

describe("turnLike: conditions that follow a rule's symmetry", () => {
  for (const blockers of [[], ["d5"], ["d5", "e4"], ["c4", "e4", "d3", "d5"]]) {
    it(`same moves as the path-based Horse with blockers ${blockers.join(",") || "none"}`, async () => {
      const place = (type: string) => [[type, "white", "d4"], ...blockers.map((c) => ["pawn", "black", c]), ["king", "white", "h1"], ["king", "black", "h8"]] as never;
      const horse = await positionGame(place("examples:piece/horse"));
      const lame = await positionGame(place("x:piece/lame"), { extraFiles: lameLeaper });
      expect(sorted(destinations(lame, "d4"))).toEqual(sorted(destinations(horse, "d4")));
    });
  }
  it("one blocker removes exactly the two moves on that side", async () => {
    const g = await positionGame([["x:piece/lame", "white", "d4"], ["pawn", "black", "d5"], ["king", "white", "h1"], ["king", "black", "h8"]] as never, { extraFiles: lameLeaper });
    const d = destinations(g, "d4");
    expect(d).not.toContain("c6");
    expect(d).not.toContain("e6");
    expect(d).toContain("f5");
    expect(d).toHaveLength(6);
  });
});
