/**
 * "How the piece looks": the three ways a piece can be drawn, without editing the appearance JSON —
 * a glyph of the built-in set (recoloured per player), one image for every player (an SVG drawn
 * with currentColor is recoloured too), or a separate image per player (two pictures for White and
 * Black, like the built-in pieces). Images are imported into the pack from the asset browser.
 */
import type { JsonObject } from "../../core/json.js";
import { AssetPicker, type FormContext } from "./form.js";

const GLYPHS = ["king", "queen", "rook", "bishop", "knight", "pawn"] as const;
type Mode = "glyph" | "one" | "each";

export function PieceLookEditor({ value, onChange, ctx, players }: { value: JsonObject; onChange(v: JsonObject): void; ctx: FormContext; players: { key: string; name: string }[] }) {
  const app = (value.appearance ?? {}) as JsonObject;
  const byPlayer = (app.assetsByColor ?? {}) as Record<string, string>;
  const mode: Mode = Object.keys(byPlayer).length ? "each" : app.asset ? "one" : "glyph";
  const setApp = (next: JsonObject) => {
    const clean = Object.fromEntries(Object.entries(next).filter(([, x]) => x !== undefined && x !== "" && !(typeof x === "object" && x !== null && !Array.isArray(x) && !Object.keys(x).length)));
    const v = { ...value } as JsonObject;
    if (Object.keys(clean).length) v.appearance = clean as JsonObject;
    else delete v.appearance;
    onChange(v);
  };
  const pick = (m: Mode) => {
    if (m === mode) return;
    const { asset: _a, assetsByColor: _b, glyph: _g, ...rest } = app;
    if (m === "glyph") setApp({ ...rest, ...(app.glyph ? { glyph: app.glyph } : {}) });
    if (m === "one") setApp({ ...rest, asset: (app.asset as string | undefined) ?? Object.values(byPlayer)[0] ?? "" });
    if (m === "each") setApp({ ...rest, assetsByColor: Object.fromEntries(players.map((p) => [p.key, byPlayer[p.key] ?? (app.asset as string | undefined) ?? ""])) });
  };
  const ro = ctx.readOnly;
  return (
    <div className="ed-look" data-testid="piece-look">
      <div className="ed-look-modes" role="radiogroup" aria-label="How the piece is drawn">
        {([
          ["glyph", "Built-in shape", "A shape of the built-in set, in each player's colours"],
          ["one", "One image", "The same picture for every player (an SVG using currentColor is recoloured per player)"],
          ["each", "An image per player", "A separate picture for each player, e.g. a white and a black version"],
        ] as const).map(([m, label, hint]) => (
          <label key={m} className={`ed-look-mode${mode === m ? " on" : ""}`} title={hint}>
            <input type="radio" name="piece-look" checked={mode === m} disabled={ro} onChange={() => pick(m)} data-testid={`look-${m}`} />
            <span><b>{label}</b><span className="muted tiny">{hint}</span></span>
          </label>
        ))}
      </div>
      {mode === "glyph" && (
        <label className="ed-look-row">
          Shape
          <select value={String(app.glyph ?? "")} disabled={ro} onChange={(e) => setApp({ ...app, glyph: e.target.value || undefined } as JsonObject)} data-testid="look-glyph">
            <option value="">Automatic (standard pieces; otherwise a lettered token)</option>
            {GLYPHS.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        </label>
      )}
      {mode === "one" && (
        <div className="ed-look-row">
          <span>Image</span>
          <AssetPicker value={String(app.asset ?? "")} onChange={(id) => setApp({ ...app, asset: id })} ctx={ctx} />
        </div>
      )}
      {mode === "each" && players.map((p) => (
        <div key={p.key} className="ed-look-row" data-testid={`look-player-${p.key}`}>
          <span>{p.name}</span>
          <AssetPicker value={byPlayer[p.key] ?? ""} onChange={(id) => setApp({ ...app, assetsByColor: { ...byPlayer, [p.key]: id } })} ctx={ctx} />
        </div>
      ))}
      <p className="muted tiny">
        Browse… opens the image library; <b>Import file…</b> there copies a picture (PNG, JPEG, WebP, GIF or SVG) into your pack. Colours, tint, badges and
        indicators are under <i>Appearance</i> below; the overview above shows the result for every player.
      </p>
    </div>
  );
}
