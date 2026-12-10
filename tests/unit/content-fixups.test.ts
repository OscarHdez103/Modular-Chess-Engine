/** Removed/merged settings keep loading (2026-12-10): badges → indicators; unused fields dropped. */
import { expect, it } from "vitest";
import { manifest, runtimeWith } from "../helpers.js";

it("old piece files with badges, colorSource, abbreviation and variable persistence still load", async () => {
  const { registry } = await runtimeWith({
    "t/manifest.json": manifest("t", { standard: "^1.0.0", examples: "^1.0.0" }),
    "t/pieces/p.json": {
      schemaVersion: 1, id: "t:piece/p", name: "P", symbol: "P", abbreviation: "P", materialValue: 1,
      variables: [{ key: "n", type: "integer", default: 0, persistence: "transient" }],
      movementRules: [{ id: "step", type: "leap", vectors: [[0, 1]] }],
      appearance: { glyph: "pawn", colorSource: "owner", fixedColor: "#fff", badges: [{ asset: "examples:asset/snowflake" }] },
    },
  });
  const e = registry.entry("t:piece/p")!;
  expect(e.status).toBe("valid");
  expect(e.diagnostics.filter((d) => d.severity !== "info")).toEqual([]);
  const r = e.resolved as Record<string, any>;
  expect(r.abbreviation).toBeUndefined();
  expect(r.appearance.colorSource).toBeUndefined();
  expect(r.appearance.badges).toBeUndefined();
  expect(r.appearance.indicators).toEqual([{ asset: "examples:asset/snowflake", position: "topRight", size: 0.4 }]);
  expect(r.variables[0].persistence).toBeUndefined();
});
