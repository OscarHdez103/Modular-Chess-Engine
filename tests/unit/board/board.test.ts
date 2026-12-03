import { describe, expect, it } from "vitest";
import { expandSymmetry, resolveOrientation, toAbsolute } from "../../../src/board/orientation.js";
import { RegionTable } from "../../../src/board/regions.js";
import { GridTopology, fileIndex, fileLabel } from "../../../src/board/topology.js";
import { DEFAULT_LIMITS, makeLimits } from "../../../src/core/limits.js";

const grid = (extra: Record<string, unknown> = {}, w = 8, h = 8) =>
  new GridTopology({ name: "t", topology: "grid", dimensions: { width: w, height: h }, ...extra }, DEFAULT_LIMITS);
const existing = (t: GridTopology) => new Set(t.initialCells().filter((c) => c.exists).map((c) => c.id));

describe("grid topology (spec §11)", () => {
  it("uses stable algebraic cell IDs and zero-based coordinates", () => {
    const t = grid();
    expect(t.idAt([0, 0])).toBe("a1");
    expect(t.idAt([7, 7])).toBe("h8");
    expect(t.coordOf("e4")).toEqual([4, 3]);
    expect(t.allCellIds).toHaveLength(64);
    expect(t.allCellIds.slice(0, 3)).toEqual(["a1", "b1", "c1"]); // rank-major order
    expect(fileLabel(26)).toBe("aa");
    expect(fileIndex("aa")).toBe(26);
  });

  it("holes are potential but nonexistent cells, never empty playable cells", () => {
    const t = grid({ shape: { excludedCells: [[3, 3], "e5"] } });
    const cells = new Map(t.initialCells().map((c) => [c.id, c]));
    expect(cells.get("d4")!.exists).toBe(false);
    expect(cells.get("e5")!.exists).toBe(false);
    expect(cells.get("e4")!.exists).toBe(true);
    expect(existing(t).size).toBe(62);
  });

  it("masks define non-rectangular shapes (rows from the top)", () => {
    const t = grid({ shape: { mask: [".#.", "###", ".#."] } }, 3, 3);
    expect([...existing(t)].sort()).toEqual(["a2", "b1", "b2", "b3", "c2"]);
  });

  it("includedCells restricts the board to exactly those cells (disconnected regions allowed)", () => {
    const t = grid({ shape: { includedCells: ["a1", "b1", "g7", "h8"] } });
    expect([...existing(t)].sort()).toEqual(["a1", "b1", "g7", "h8"]);
  });

  it("wraps edges when configured", () => {
    const t = grid({ wrap: { x: true } });
    expect(t.step("h4", [1, 0])).toBe("a4");
    expect(t.step("a4", [-2, 0])).toBe("g4");
    expect(t.step("a8", [0, 1])).toBeUndefined(); // y does not wrap
  });

  it("links override geometry (custom adjacency / portals) and are bidirectional by default", () => {
    const t = grid({ links: [{ from: "h1", to: "a8", vector: [1, 0] }] });
    expect(t.step("h1", [1, 0])).toBe("a8");
    expect(t.step("a8", [-1, 0])).toBe("h1");
    expect(t.step("h2", [1, 0])).toBeUndefined();
  });

  it("supports expanding boards via maxBounds and inactive cells", () => {
    const t = grid({ maxBounds: { minX: 0, minY: 0, maxX: 9, maxY: 7 } });
    const cells = new Map(t.initialCells().map((c) => [c.id, c]));
    expect(cells.get("i1")!.exists).toBe(false); // potential cell outside initial dimensions
    expect(cells.get("h1")!.exists).toBe(true);
  });

  it("supports custom cell IDs and per-cell properties", () => {
    const t = grid({ cells: [{ at: [3, 3], id: "center_west", terrain: "lava", tags: ["hazard"], blocked: true }] });
    expect(t.idAt([3, 3])).toBe("center_west");
    const c = t.initialCells().find((x) => x.id === "center_west")!;
    expect(c).toMatchObject({ terrain: "lava", tags: ["hazard"], blocked: true });
  });

  it("refuses boards above the configured cell limit", () => {
    expect(() => new GridTopology({ name: "big", dimensions: { width: 128, height: 128 } }, makeLimits({ boardCells: 1000 }))).toThrow(/limit/);
  });

  it("checkered colours: a1 is dark", () => {
    const c = new Map(grid().initialCells().map((x) => [x.id, x.color]));
    expect(c.get("a1")).toBe("dark");
    expect(c.get("h1")).toBe("light");
  });
});

describe("regions", () => {
  const t = grid();
  const r = new RegionTable(t, {
    promo: { type: "rank", rank: 8 },
    long_diag: { type: "diagonal", through: "a1" },
    box: { type: "rect", from: "c3", to: "d4" },
    combo: { type: "union", regions: ["box", { type: "cells", cells: ["h8"] }] },
    inner: { type: "difference", base: "box", subtract: [{ type: "file", file: "c" }] },
    both: { type: "intersection", regions: ["long_diag", "box"] },
    loop: { type: "union", regions: ["loop"] },
  }, existing(t));

  it("evaluates region primitives and automatic regions", () => {
    expect([...r.get("promo")]).toHaveLength(8);
    expect([...r.get("rank_2")].sort()).toEqual(["a2", "b2", "c2", "d2", "e2", "f2", "g2", "h2"]);
    expect([...r.get("file_e")]).toContain("e4");
    expect([...r.get("long_diag")]).toEqual(["a1", "b2", "c3", "d4", "e5", "f6", "g7", "h8"]);
    expect([...r.get("box")].sort()).toEqual(["c3", "c4", "d3", "d4"]);
    expect([...r.get("combo")].sort()).toEqual(["c3", "c4", "d3", "d4", "h8"]);
    expect([...r.get("inner")].sort()).toEqual(["d3", "d4"]);
    expect([...r.get("both")].sort()).toEqual(["c3", "d4"]);
    expect([...r.get("center")].sort()).toEqual(["d4", "d5", "e4", "e5"]);
    expect([...r.get("corners")].sort()).toEqual(["a1", "a8", "h1", "h8"]);
    expect(r.get("light").size).toBe(32);
    expect(r.regionsOf("d4")).toEqual(expect.arrayContaining(["box", "rank_4", "file_d", "center", "dark"]));
  });

  it("detects cyclic region definitions and unknown names", () => {
    expect(() => r.get("loop")).toThrow(/itself/);
    expect(() => r.get("nowhere")).toThrow(/Unknown region/);
  });
});

describe("orientation and symmetry", () => {
  it("maps relative [right, forward] vectors to absolute ones", () => {
    expect(toAbsolute([0, 1], resolveOrientation("north"))).toEqual([0, 1]);
    expect(toAbsolute([0, 1], resolveOrientation("south"))).toEqual([0, -1]);
    expect(toAbsolute([1, 1], resolveOrientation("east"))).toEqual([1, -1]);
    expect(toAbsolute([0, 1], resolveOrientation("west"))).toEqual([-1, 0]);
  });
  it("expands vectors by symmetry without duplicates", () => {
    expect(expandSymmetry([[1, 2]], "rotate8")).toHaveLength(8);
    expect(expandSymmetry([[1, 0]], "rotate4")).toHaveLength(4);
    expect(expandSymmetry([[1, 1]], "mirror")).toEqual([[1, 1], [-1, 1]]);
    expect(expandSymmetry([[0, 1]], "mirror")).toEqual([[0, 1]]);
    expect(expandSymmetry([[1, 1]], "rotate8")).toHaveLength(4);
  });
});
