/** Tracing pictures into recolourable piece shapes. */
import { describe, expect, it } from "vitest";
import { contours, traceGlyph, type Raster } from "../../../src/ui/glyph-trace.js";
import { shapeMarkup } from "../../../src/ui/pieces.js";

/** A light piece: white disc with a black ring and a black dot, on transparent or white background. */
function piece(size: number, opts: { background?: [number, number, number]; dark?: boolean } = {}): Raster {
  const data = new Uint8Array(size * size * 4);
  const c = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x + 0.5 - c, y + 0.5 - c);
      const i = (y * size + x) * 4;
      let rgb: [number, number, number] | null = null;
      if (r < size * 0.4) rgb = opts.dark ? [20, 20, 20] : [250, 250, 250];
      if (r >= size * 0.36 && r < size * 0.4) rgb = [10, 10, 10]; // outline ring
      if (r < size * 0.06) rgb = opts.dark ? [235, 235, 235] : [10, 10, 10]; // inner dot (a line)
      if (rgb) data.set([...rgb, 255], i);
      else if (opts.background) data.set([...opts.background, 255], i);
    }
  }
  return { width: size, height: size, data };
}

describe("glyph tracing", () => {
  it("finds loops along pixel edges, holes included", () => {
    const m = new Uint8Array([0, 0, 0, 0, 0, 1, 1, 1, 0, 1, 0, 1, 0, 1, 1, 1].concat(new Array(4).fill(0)));
    const loops = contours(m, 4, 5);
    expect(loops).toHaveLength(2); // outer square and the hole
  });

  it("a light picture: body {B} outlined in {L}, lines in {L}; the derived dark drawing keeps inner lines visible ({D})", () => {
    const t = traceGlyph(piece(120));
    expect(t.viewBox).toBe("0 0 45 45");
    expect(t.light).toContain('fill="{B}"');
    expect(t.light).toContain('fill="{L}"');
    expect(t.dark).toContain('fill="{D}"'); // the inner dot
    expect(t.dark).toContain('fill="{L}"'); // the outline ring stays an outline
    // The picture's framing is kept (disc = 80 % of the picture → 36 of 45 units), or it fills the box.
    const span = (m: string) => {
      const xs = [...m.matchAll(/[MQL ]([\d.]+) ([\d.]+)/g)].map((x) => Number(x[1]));
      return [Math.min(...xs), Math.max(...xs)];
    };
    const [a, b] = span(t.light);
    expect(b - a).toBeGreaterThan(34);
    expect(b - a).toBeLessThan(38);
    const [c, d] = span(traceGlyph(piece(120), null, { fit: true }).light);
    expect(c).toBeGreaterThan(2);
    expect(d - c).toBeGreaterThan(37);
  });

  it("pictures without transparency: the background around the piece is removed", () => {
    const withBg = traceGlyph(piece(120, { background: [255, 255, 255] }));
    const clear = traceGlyph(piece(120));
    expect(withBg.light.length).toBeGreaterThan(100);
    expect(Math.abs(withBg.light.length - clear.light.length) / clear.light.length).toBeLessThan(0.25);
  });

  it("two pictures: the dark drawing comes from the dark picture (light details become {D})", () => {
    const t = traceGlyph(piece(120), piece(120, { dark: true }));
    expect(t.dark).toContain('fill="{D}"');
    expect(t.light).not.toContain("{D}");
  });

  it("is drawn with any player's colours through the same rules as the built-in shapes", () => {
    const t = traceGlyph(piece(80));
    const red = shapeMarkup(t, "#c0392b", "#111111", undefined, "auto");
    expect(red).toContain("#c0392b");
    expect(red).not.toMatch(/\{[BLD]\}/);
    const navy = shapeMarkup(t, "#101040", "#000000", "#eeeeee", "auto");
    expect(navy).toContain("#eeeeee"); // dark colours use the dark drawing, details light
  });

  it("refuses an empty picture", () => {
    expect(() => traceGlyph({ width: 10, height: 10, data: new Uint8Array(400) })).toThrow(/no visible piece/);
  });
});
