/**
 * The built-in pieces must look exactly the same whatever is added for custom shapes: the rendered
 * markup of every standard piece, for both drawings and several colours, is pinned by a hash.
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createHash } from "node:crypto";
import { PieceShape, glyphMarkup } from "../../../src/ui/pieces.js";
import { runtime } from "../../integration/chess-helpers.js";

const PINNED = "2d607d3a30303cef9dfb6fd585a304a78f001ed5de27766e78ab7dfbc02f13c2";

describe("standard piece look", () => {
  it("is unchanged (all six pieces, light and dark drawings, several colours)", async () => {
    const r = await runtime();
    const s = r.createSession("standard:gamemode/classic", { seed: "x", clock: null });
    let all = "";
    for (const p of ["king", "queen", "rook", "bishop", "knight", "pawn"] as const) {
      for (const [fill, outline, style] of [["#ffffff", "#000000", "auto"], ["#000000", "#000000", "auto"], ["#c0392b", "#222222", "light"], ["#2e86de", "#111111", "dark"]] as const) {
        all += glyphMarkup(p, fill, outline, undefined, style);
        for (const owner of ["white", "black"]) {
          all += renderToStaticMarkup(createElement("svg", null, createElement(PieceShape, { world: s.world, set: "vector", look: { type: `standard:piece/${p}`, color: fill, outline, label: p, owner } })));
        }
      }
    }
    const h = createHash("sha256").update(all).digest("hex");
    expect(h).toBe(PINNED);
  });
});
