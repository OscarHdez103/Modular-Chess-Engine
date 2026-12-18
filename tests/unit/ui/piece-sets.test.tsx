/**
 * Piece sets (2026-12-17): the Modern set is the default and comes from glyph definitions in the
 * standard pack (data, not code); its own white and black replace the theme's defaults, while
 * colours chosen by players, pieces or effects are kept; Classic stays available; saved settings
 * keep explicit choices.
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PieceShape, pieceSets, roleMarkup, setAppGlyphs, setAppPieceSet } from "../../../src/ui/pieces.js";
import { DEFAULT_SETTINGS, normaliseSettings } from "../../../src/ui/settings.js";
import { runtime } from "../../integration/chess-helpers.js";
import king from "../../../content/builtin/standard/glyphs/modern/king.json" with { type: "json" };

const MODERN_VIEWBOX = king.viewBox;

async function world() {
  const r = await runtime();
  const reg = r.content.registry;
  setAppGlyphs(Object.fromEntries(reg.list("glyph").map((e) => [e.id, e.raw])));
  return { reg, w: r.createSession("standard:gamemode/classic", { seed: "x", clock: null }).world };
}
const draw = (w: unknown, look: Record<string, unknown>, set?: string) => renderToStaticMarkup(createElement("svg", null, createElement(PieceShape, { world: w as never, ...(set ? { set } : {}), look: { outline: "#000000", label: "K", ...look } as never })));

describe("piece sets", () => {
  it("draws the standard pieces with the Modern set by default, in its own white and black", async () => {
    const { w } = await world();
    setAppPieceSet(DEFAULT_SETTINGS.pieceSet);
    expect(DEFAULT_SETTINGS.pieceSet).toBe("modern");
    const white = draw(w, { type: "standard:piece/king", color: "#ffffff", owner: "white" });
    const black = draw(w, { type: "standard:piece/king", color: "#000000", owner: "black" });
    expect(white).toContain(`viewBox="${MODERN_VIEWBOX}"`); // the Modern drawing
    expect(white).toContain("#f8f9f8");
    expect(white).toContain("#454644");
    expect(black).toContain("#555352");
    expect(black).toContain("#302f2d");
    // Same drawing for both colours: only the colours differ.
    expect(white.replace(/#f8f9f8/g, "B").replace(/#454644/g, "L")).toBe(black.replace(/#555352/g, "B").replace(/#302f2d/g, "L"));
  });

  it("keeps players' own colours and effect tints, and lets Classic and Letters be chosen", async () => {
    const { w } = await world();
    const red = draw(w, { type: "standard:piece/queen", color: "#c0392b", owner: "white" }, "modern");
    expect(red).toContain("#c0392b"); // a player's colour is not replaced
    expect(red).toContain("#333231"); // with the set's outline
    const tinted = draw(w, { type: "standard:piece/queen", color: "#ffffff", owner: "white", tint: "#22aa22" }, "modern");
    expect(tinted).toContain("#22aa22");
    expect(tinted).not.toContain("#f6f6f6");
    expect(draw(w, { type: "standard:piece/queen", color: "#ffffff", owner: "white" }, "vector")).toContain('viewBox="0 0 45 45"');
    expect(draw(w, { type: "standard:piece/queen", color: "#ffffff", owner: "white" }, "letters")).toContain("<circle");
  });

  it("offers the sets found in content and draws menu boards in the chosen set", async () => {
    const { reg } = await world();
    const sets = pieceSets(Object.fromEntries(reg.list("glyph").map((e) => [e.id, e.raw])));
    expect(sets.map((s) => s.value)).toEqual(["modern", "vector", "letters"]);
    expect(roleMarkup("rook", true, "modern").viewBox).not.toBe("0 0 45 45");
    expect(roleMarkup("rook", true, "vector").viewBox).toBe("0 0 45 45");
  });

  it("migrates saved settings: the old default becomes Modern, explicit choices stay", () => {
    expect(normaliseSettings({ pieceSet: "vector" }).pieceSet).toBe("modern");
    expect(normaliseSettings({ pieceSet: "vector", pieceSetChosen: true }).pieceSet).toBe("vector");
    expect(normaliseSettings({ pieceSet: "letters" }).pieceSet).toBe("letters");
    expect(normaliseSettings({}).pieceSet).toBe("modern");
  });
});

describe("Modern set sizing", () => {
  it("draws every piece at one scale on one baseline, inside its square", async () => {
    const roles = ["king", "queen", "bishop", "knight", "rook", "pawn"];
    const boxes = await Promise.all(roles.map(async (r) => (await import(`../../../content/builtin/standard/glyphs/modern/${r}.json`, { with: { type: "json" } })).default.viewBox.split(" ").map(Number)));
    const size = boxes[0]![2];
    for (const b of boxes) {
      expect(b[2]).toBeCloseTo(size, 5); // same square size: same scale for all pieces
      expect(b[3]).toBeCloseTo(size, 5);
      expect(b[1]).toBeCloseTo(boxes[0]![1], 5); // same baseline
    }
  });
});
