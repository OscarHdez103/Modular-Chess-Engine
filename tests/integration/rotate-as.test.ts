/**
 * Symmetry-aware conditions: a xiangqi horse written as a leap plus a `when` that looks at the square
 * next to it "in the direction of the move" (rotateAs, formerly turnLike) behaves exactly like the
 * path-based Horse; the checker knows the result is never null there (no false warning).
 */
import { describe, expect, it } from "vitest";
import { destinations, manifest, positionGame, runtimeWith, sorted } from "../helpers.js";

const leg = (op = "rotateAs") => ({ op: "offset", cell: "$origin", vector: op === "rotateAs" ? { op, vector: [0, 1], from: [1, 2], to: "$vector" } : { op, vector: [0, 1], like: [1, 2], into: "$vector" } });
const pieceWith = (id: string, vectors: number[][], symmetry: string, cell: unknown) => ({
  schemaVersion: 1, id: `x:piece/${id}`, name: id, symbol: "Z", materialValue: 3,
  movementRules: [{ id: "leap", type: "leap", vectors, symmetry, when: { type: "cellEmpty", cell } }],
});
const warningsOf = async (files: Record<string, unknown>, id: string) => {
  const { registry } = await runtimeWith({ "x/manifest.json": manifest("x"), ...files });
  const e = registry.list(undefined, { includeInvalid: true }).find((x) => x.id === id)!;
  return e.diagnostics.filter((d) => d.severity !== "info").map((d) => d.message);
};

const lameLeaper = {
  "x/manifest.json": manifest("x"),
  "x/pieces/lame.json": {
    schemaVersion: 1, id: "x:piece/lame", name: "Lame horse", symbol: "L", materialValue: 3,
    movementRules: [
      {
        id: "leap", type: "leap", vectors: [[1, 2]], symmetry: "rotate8",
        // The square one step from the horse towards the long side of its move must be empty.
        when: { type: "cellEmpty", cell: leg() },
      },
    ],
  },
};

describe("rotateAs: conditions that follow a rule's symmetry", () => {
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
  it("no null warning when every vector of the rule is a rotation/mirror of `from` (rotateAs and the old turnLike)", async () => {
    for (const op of ["rotateAs", "turnLike"]) {
      expect(await warningsOf({ "x/pieces/a.json": pieceWith("a", [[1, 2]], "rotate8", leg(op)) }, "x:piece/a"), op).toEqual([]);
      expect(await warningsOf({ "x/pieces/a.json": pieceWith("a", [[1, 2], [2, 1]], "rotate4", leg(op)) }, "x:piece/a"), op).toEqual([]);
    }
  });
  it("a genuinely nullable use is still reported, with the safe form accepted", async () => {
    // [1, 0] is not a turn of [1, 2]: for that move the result would be null.
    const w = await warningsOf({ "x/pieces/b.json": pieceWith("b", [[1, 2], [1, 0]], "rotate4", leg()) }, "x:piece/b");
    expect(w.join()).toMatch(/may be null/);
    // coalesce gives a fallback, so the value is never null.
    const safe = { op: "offset", cell: "$origin", vector: { op: "coalesce", args: [{ op: "rotateAs", vector: [0, 1], from: [1, 2], to: "$vector" }, [0, 0]] } };
    expect(await warningsOf({ "x/pieces/c.json": pieceWith("c", [[1, 2], [1, 0]], "rotate4", safe) }, "x:piece/c")).toEqual([]);
  });
  it("literal arguments are folded: a matching pair is a coordinate", async () => {
    const lit = { op: "offset", cell: "$origin", vector: { op: "rotateAs", vector: [0, 1], from: [1, 2], to: [-2, 1] } };
    expect(await warningsOf({ "x/pieces/d.json": pieceWith("d", [[1, 0]], "rotate4", lit) }, "x:piece/d")).toEqual([]);
  });
});
