/**
 * Cell appearances (Phase 7B): special cells look like what they are, from the game state —
 * swamps by terrain, crumbled cells while inaccessible (fading as they restore), portals by tag —
 * and the same layers come back from a saved game (replays, previews, online guests all draw
 * from the state).
 */
import { describe, expect, it } from "vitest";
import { parseSavedGame, restoreGame, serializeGame } from "../../src/persistence/save.js";
import type { GameSession } from "../../src/session/session.js";
import { cellAppearanceDefs, cellLayers, customCellColor, staticCellLayers } from "../../src/ui/cell-appearance.js";
import { game, runtime } from "./chess-helpers.js";

const C = (n: string) => `challenges:gamemode/${n}`;
const lcg = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const step = (s: GameSession, r: () => number) => {
  const legal = s.legalActions();
  const a = legal[Math.floor(r() * legal.length)]!;
  expect(s.submit(a.key).ok).toBe(true);
};

describe("cell appearances", () => {
  it("swamp cells look like swamps (terrain), with a label", async () => {
    const s = await game(C("hazard_cells"));
    expect(cellAppearanceDefs(s.world).map((d) => d.id)).toContain("challenges:cell_appearance/swamp");
    const layers = cellLayers(s.world, s.state);
    for (const c of ["c4", "f4", "c5", "f5"]) expect(layers.get(c)?.[0]).toMatchObject({ id: "challenges:cell_appearance/swamp", pattern: "reeds", intensity: 1 });
    expect(layers.get("c4")![0]!.label).toMatch(/stuck/);
    expect(layers.has("e4")).toBe(false);
  });

  it("crumbled cells stay visibly crumbled while inaccessible and fade as they restore", async () => {
    const s = await game(C("crumbling_board"));
    const r = lcg(3);
    let cell: string | undefined;
    for (let i = 0; i < 12 && !cell; i++) {
      step(s, r);
      cell = Object.entries(s.state.board.cells).find(([, c]) => c.inaccessibleUntilPly !== null && s.state.control.ply < c.inaccessibleUntilPly)?.[0];
    }
    expect(cell).toBeDefined();
    const seen: number[] = [];
    while (s.state.board.cells[cell!]!.inaccessibleUntilPly! > s.state.control.ply) {
      const l = cellLayers(s.world, s.state).get(cell!)?.find((x) => x.id === "challenges:cell_appearance/crumbled");
      expect(l, `crumbled look at ply ${s.state.control.ply}`).toBeDefined();
      expect(l!.label).toMatch(/no piece may land on or pass through this cell for \d+ more moves/);
      seen.push(l!.intensity);
      // Pieces really cannot land there.
      expect(s.legalActions().some((a) => a.to === cell)).toBe(false);
      step(s, r);
    }
    expect(seen[0]).toBeCloseTo(1, 5);
    for (let i = 1; i < seen.length; i++) expect(seen[i]!).toBeLessThan(seen[i - 1]!);
    expect(seen.at(-1)!).toBeGreaterThanOrEqual(0.3);
    // Restored: the look is gone (the board fades it out).
    expect(cellLayers(s.world, s.state).get(cell!)?.some((x) => x.id === "challenges:cell_appearance/crumbled") ?? false).toBe(false);
  });

  it("a saved game shows the same cell looks (replays and online guests draw from the state)", async () => {
    const rt = await runtime();
    const s = rt.createSession(C("crumbling_board"), { seed: "t", clock: null, start: false });
    s.start();
    const initial = structuredClone(s.state);
    const r = lcg(3);
    for (let i = 0; i < 7; i++) step(s, r);
    const before = JSON.stringify([...cellLayers(s.world, s.state)]);
    expect(before).toContain("crumbled");
    const back = restoreGame(rt, parseSavedGame(JSON.stringify(serializeGame(s, initial, { name: "t", controllers: {} }))));
    expect(JSON.stringify([...cellLayers(back.session.world, back.session.state)])).toBe(before);
  });

  it("portals are marked and labelled with their destination; custom cell colours are honoured", async () => {
    const s = await game(C("portal_chess"));
    const l = cellLayers(s.world, s.state).get("a4")![0]!;
    expect(l.label).toBe("Portal to h5");
    expect(customCellColor(s.state.board.cells.a4!.color)).toBe("#7e57c2");
    expect(customCellColor("light")).toBeNull();
  });

  it("editor previews match board cells statically", async () => {
    const rt = await runtime();
    const def = rt.content.registry!.get("challenges:cell_appearance/swamp") as never;
    expect(staticCellLayers([def], { id: "c4", terrain: "swamp" })).toHaveLength(1);
    expect(staticCellLayers([def], { id: "e4" })).toHaveLength(0);
  });
});
