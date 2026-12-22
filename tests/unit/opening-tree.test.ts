import { describe, expect, it } from "vitest";
import { OpeningTree } from "../../src/engines/opening-tree.js";

const book = { id: "t:opening_book/x", lines: [
  { moves: "e4 e5 Nf3 Nc6 Bb5 a6", weight: 8, name: "Ruy Lopez, Morphy Defence" },
  { moves: "e4 e5 Nf3 Nc6 Bb5 Nf6", weight: 4, name: "Ruy Lopez, Berlin", ideas: "Black aims for a solid endgame." },
  { moves: "e4 e5 Nf3 Nc6 Bc4", weight: 6, name: "Italian Game" },
  { moves: "e4 c5", weight: 10, name: "Sicilian Defence", eco: "B20" },
  { moves: "d4 d5", weight: 6 },
] };

describe("opening tree", () => {
  const t = OpeningTree.fromBooks([book as never]);
  it("names positions by the most specific known name, branches by the common part", () => {
    expect(t.nameAt(["e4", "e5", "Nf3", "Nc6", "Bb5"]).name).toBe("Ruy Lopez");
    expect(t.nameAt(["e4", "e5", "Nf3", "Nc6", "Bb5", "Nf6", "O-O"])).toEqual({ name: "Ruy Lopez, Berlin", plies: 6, eco: null });
    expect(t.nameAt(["e4", "c5+"]).eco).toBe("B20");
  });
  it("continuations carry the book's own weights as shares; ideas only where a line has them", () => {
    const c = t.continuations(["e4", "e5", "Nf3", "Nc6"]);
    expect(c.map((x) => x.san)).toEqual(["Bb5", "Bc4"]);
    expect(c[0]!.share).toBeCloseTo(12 / 18);
    expect(t.at(["e4", "e5", "Nf3", "Nc6", "Bb5", "Nf6"])!.ideas).toEqual(["Black aims for a solid endgame."]);
    expect(t.at(["e4", "e5", "Nf3", "Nc6", "Bc4"])!.ideas).toEqual([]);
  });
  it("book depth and search by name", () => {
    expect(t.bookPlies(["e4", "e5", "Nf3", "d6"])).toBe(3);
    expect(t.search("ruy").map((x) => x.name)).toEqual(["Ruy Lopez, Berlin", "Ruy Lopez, Morphy Defence"]);
    expect(t.search("sicil")[0]!.moves).toEqual(["e4", "c5"]);
  });
});
