/**
 * Piece shapes (definition kind glyph) in the editor:
 *  - GlyphPicker: choose a piece's shape — the built-in ones or any piece shape definition — with
 *    a preview in light and dark colours (appearance.glyph).
 *  - GlyphMaker: make a piece shape from one or two pictures (traced into recolourable drawings),
 *    with a preview in several player colours and light/dark drawings, as the game will draw it.
 */
import { useEffect, useMemo, useState } from "react";
import type { JsonObject } from "../../core/json.js";
import { glyphMarkup, resolvePieceColors, shapeMarkup, type Glyph, type GlyphDef, type PieceStyle } from "../pieces.js";
import { traceGlyph, type Raster } from "../glyph-trace.js";
import { suggestable } from "./hidden-packs.js";
import type { FormContext } from "./form.js";

const BUILTIN: Glyph[] = ["king", "queen", "rook", "bishop", "knight", "pawn"];

/** A shape drawn small, in the given colours. */
function ShapePreview({ shape, builtin, fill, outline, detail, style, size = 40 }: { shape?: GlyphDef; builtin?: Glyph; fill: string; outline: string; detail?: string; style?: PieceStyle; size?: number }) {
  const markup = builtin ? glyphMarkup(builtin, fill, outline, detail, style) : shape?.light ? shapeMarkup(shape, fill, outline, detail, style) : "";
  return <svg viewBox={builtin ? "0 0 45 45" : (shape?.viewBox ?? "0 0 45 45")} width={size} height={size} dangerouslySetInnerHTML={{ __html: markup }} />;
}

export function GlyphPicker({ value, onChange, ctx }: { value: unknown; onChange(v: string | undefined): void; ctx: FormContext }) {
  const [open, setOpen] = useState(false);
  const v = typeof value === "string" ? value : "";
  const defs = ctx.registry.list("glyph").filter((e) => e.id === v || suggestable(e.id));
  const shapeOf = (id: string) => ctx.lookup(id) as unknown as GlyphDef | undefined;
  const label = !v ? "None (an image, or a lettered token)" : BUILTIN.includes(v as Glyph) ? `Built-in ${v}` : String((ctx.lookup(v) as { name?: string } | undefined)?.name ?? v);
  const preview = (id: string, size = 34) => (
    <span className="ed-glyph-pair">
      {(["#ffffff", "#1f1f1f"] as const).map((fill) => (
        <ShapePreview key={fill} {...(BUILTIN.includes(id as Glyph) ? { builtin: id as Glyph } : { shape: shapeOf(id) })} fill={fill} outline="#000000" size={size} />
      ))}
    </span>
  );
  return (
    <div className="ed-glyphpick" data-testid="glyph-picker">
      <button className="ed-glyph-current" disabled={ctx.readOnly} onClick={() => setOpen(!open)} aria-expanded={open}>
        {v ? preview(v) : <span className="muted">—</span>}
        <span>{label}</span>
        <span className="muted">▾</span>
      </button>
      {open && (
        <div className="ed-glyph-grid" role="listbox" aria-label="Piece shapes">
          <button role="option" aria-selected={!v} onClick={() => { onChange(undefined); setOpen(false); }}>
            <span className="muted">—</span>
            <span className="small">None</span>
          </button>
          {BUILTIN.map((g) => (
            <button key={g} role="option" aria-selected={v === g} onClick={() => { onChange(g); setOpen(false); }} data-testid={`glyph-${g}`}>
              {preview(g)}
              <span className="small">{g}</span>
            </button>
          ))}
          {defs.filter((e) => !e.id.startsWith("standard:glyph/")).map((e) => (
            <button key={e.id} role="option" aria-selected={v === e.id} onClick={() => { onChange(e.id); setOpen(false); }} data-testid={`glyph-${e.id}`}>
              {preview(e.id)}
              <span className="small">{String((ctx.lookup(e.id) as { name?: string } | undefined)?.name ?? e.id)}</span>
            </button>
          ))}
          <p className="muted tiny ed-glyph-hint">Your own shapes: create a <b>Piece shape</b> (＋ New → Piece shape) and make it from a white and a black picture.</p>
        </div>
      )}
    </div>
  );
}

/** Decodes a picture file into pixels (longest side `max`), keeping transparency. */
async function toRaster(file: File, max = 220): Promise<Raster> {
  const draw = (img: CanvasImageSource, w: number, h: number): Raster => {
    const s = Math.min(1, max / Math.max(w, h));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * s));
    c.height = Math.max(1, Math.round(h * s));
    const g = c.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.drawImage(img, 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height);
    return { width: d.width, height: d.height, data: d.data };
  };
  try {
    const bmp = await createImageBitmap(file);
    const r = draw(bmp, bmp.width, bmp.height);
    bmp.close();
    return r;
  } catch {
    const url = await new Promise<string>((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = () => reject(new Error("Could not read the picture."));
      fr.readAsDataURL(file);
    });
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("This picture cannot be read by this browser (try PNG or JPEG)."));
      img.src = url;
    });
    return draw(img, img.naturalWidth || max, img.naturalHeight || max);
  }
}

const SAMPLES: { name: string; fill: string; outline: string; style?: PieceStyle }[] = [
  { name: "White", fill: "#ffffff", outline: "#000000" },
  { name: "Black", fill: "#000000", outline: "#000000" },
  { name: "Red", fill: "#d63b2f", outline: "#2a0d0a" },
  { name: "Blue", fill: "#2f6fd6", outline: "#0b1a33" },
  { name: "Green (dark drawing)", fill: "#3aa05a", outline: "#0c2614", style: "dark" },
  { name: "Gold (light drawing)", fill: "#e2b93b", outline: "#3b2c05", style: "light" },
];

export function GlyphMaker({ value, onChange, ctx }: { value: JsonObject; onChange(v: JsonObject): void; ctx: FormContext }) {
  const [light, setLight] = useState<{ name: string; raster: Raster } | null>(null);
  const [dark, setDark] = useState<{ name: string; raster: Raster } | null>(null);
  const [detail, setDetail] = useState(0.5);
  const [auto, setAuto] = useState(true);
  const [threshold, setThreshold] = useState(0.5);
  const [fit, setFit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ro = ctx.readOnly;
  const pick = (set: (v: { name: string; raster: Raster } | null) => void) => async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    try {
      set({ name: f.name, raster: await toRaster(f) });
    } catch (e) {
      setError((e as Error).message);
    }
  };
  // Trace again whenever pictures or settings change.
  useEffect(() => {
    if (!light || ro) return;
    try {
      const t = traceGlyph(light.raster, dark?.raster ?? null, { detail, fit, ...(auto ? {} : { threshold }) });
      onChange({ ...value, viewBox: t.viewBox, light: t.light, dark: t.dark });
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [light, dark, detail, auto, threshold, fit]); // eslint-disable-line react-hooks/exhaustive-deps
  const shape = value.light ? (value as unknown as GlyphDef) : null;
  const samples = useMemo(() => SAMPLES.map((s) => ({ ...s, c: resolvePieceColors(s.style ? { style: s.style } : {}, {}, undefined, { color: s.fill, outline: s.outline }) })), []);
  return (
    <div className="ed-glyphmaker" data-testid="glyph-maker">
      <p className="muted small">
        Give a picture of the piece for light colours (e.g. your white piece) and, if you have one, a picture for dark colours (your black piece). They are
        traced into drawings that take any player's colours, exactly like the built-in pieces: players choose fill, outline and detail colours and whether the
        light or the dark drawing is used (Players → piece colours). One picture is enough: the dark drawing is then made from it.
      </p>
      <div className="ed-glyph-sources">
        {([["Light picture (e.g. white piece)", light, setLight, "glyph-light-file"], ["Dark picture (optional, e.g. black piece)", dark, setDark, "glyph-dark-file"]] as const).map(([label, cur, set, tid]) => (
          <div key={tid} className="ed-glyph-source">
            <b className="small">{label}</b>
            <label className={`btn-${cur ? "secondary" : "primary"} btn-sm ed-upload`}>
              {cur ? "Change…" : "Choose picture…"}
              <input type="file" hidden accept="image/*,.svg" disabled={ro} data-testid={tid} onChange={(e) => { void pick(set)(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            {cur && <span className="muted tiny">{cur.name}</span>}
            {cur && set === setDark && <button className="btn-ghost btn-sm" onClick={() => setDark(null)}>Remove</button>}
          </div>
        ))}
      </div>
      {light && (
        <div className="ed-glyph-settings">
          <label className="small">Detail <input type="range" min={0} max={1} step={0.05} value={detail} onChange={(e) => setDetail(Number(e.target.value))} data-testid="glyph-detail" /></label>
          <label className="small"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Automatic split between body and lines</label>
          <label className="small" title="Off: the picture's own framing is kept, so pieces drawn at the same scale keep their sizes (a pawn smaller than a king)"><input type="checkbox" checked={fit} onChange={(e) => setFit(e.target.checked)} /> Enlarge to fill the square</label>
          {!auto && <label className="small">Lines are darker than <input type="range" min={0.05} max={0.95} step={0.05} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} /></label>}
        </div>
      )}
      {error && <p className="error small">⚠ {error}</p>}
      {shape ? (
        <div className="ed-glyph-samples" data-testid="glyph-samples">
          {samples.map((s) => (
            <figure key={s.name}>
              <span className="ed-glyph-square light"><ShapePreview shape={shape} fill={s.c.fill} outline={s.c.outline} detail={s.c.detail} style={s.c.style} size={56} /></span>
              <span className="ed-glyph-square dark"><ShapePreview shape={shape} fill={s.c.fill} outline={s.c.outline} detail={s.c.detail} style={s.c.style} size={56} /></span>
              <figcaption className="tiny muted">{s.name}</figcaption>
            </figure>
          ))}
        </div>
      ) : (
        !light && <p className="muted small">No drawing yet. The drawings can also be written by hand below (SVG with {"{B}"}, {"{L}"} and {"{D}"} where the colours go).</p>
      )}
    </div>
  );
}
