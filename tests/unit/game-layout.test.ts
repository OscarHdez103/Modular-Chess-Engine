import { describe, expect, it } from "vitest";
import { computeLayout } from "../../src/ui/game-layout.js";

const base = { aspect: 1, boardMax: 1000, analysis: true, userSide: null, devW: 0, evalW: 26 };

describe("desktop game layout", () => {
  it("wide screens give the analysis panel the free space, in two columns", () => {
    const l = computeLayout({ ...base, vw: 1920, vh: 1080 })!;
    expect(l.twoCol).toBe(true);
    expect(l.side).toBeGreaterThan(700);
    expect(l.board).toBeGreaterThan(900);
    // Everything fits and the group is centred (small, equal margins).
    const total = 110 + l.board + 26 + 14 + l.side;
    expect(total + l.rightPad).toBeLessThanOrEqual(1920 - 28);
    expect(Math.abs(1920 - 28 - total - 2 * l.rightPad)).toBeLessThanOrEqual(2);
  });
  it("a laptop gets a single column; live games a narrower panel", () => {
    const l = computeLayout({ ...base, vw: 1366, vh: 768 })!;
    expect(l.twoCol).toBe(false);
    expect(l.side).toBeGreaterThanOrEqual(320);
    expect(computeLayout({ ...base, analysis: false, vw: 1920, vh: 1080 })!.side).toBeLessThanOrEqual(420);
  });
  it("resizing keeps the right edge in place: only the left edge (and the board) move", () => {
    const d = computeLayout({ ...base, vw: 1600, vh: 900 })!;
    const w = computeLayout({ ...base, vw: 1600, vh: 900, userSide: d.side + 120 })!;
    expect(w.side).toBe(d.side + 120);
    expect(w.rightPad).toBe(d.rightPad);
    const narrower = computeLayout({ ...base, vw: 1600, vh: 900, userSide: d.side - 60 })!;
    expect(narrower.rightPad).toBe(d.rightPad);
  });
  it("phones and narrow windows use the stacked layout", () => {
    expect(computeLayout({ ...base, vw: 800, vh: 900 })).toBeNull();
  });
});
