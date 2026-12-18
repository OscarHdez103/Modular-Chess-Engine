/**
 * Piece rendering. The built-in vector set is the BSD-licensed "Cburnett" set (see
 * docs/licenses/THIRD_PARTY.md), recoloured per player colour. Resolution order for a piece:
 * content asset (appearance.assetsByColor / asset) → built-in glyph by standard role tag/type →
 * a lettered token (the fallback for any custom piece, spec §9 R9.16). The default "modern" set
 * (and any set from content) replaces the built-in roles' drawings with its glyph definitions;
 * "vector" keeps the Classic drawings; "letters" renders tokens for every piece (an
 * accessibility option: shapes plus text).
 */
import { previewIndicators, type ShownIndicator } from "./indicators.js";
import type { JsonObject } from "../core/json.js";
import type { ReactElement } from "react";
import type { GameWorld } from "../state/world.js";
import { CBURNETT } from "./art/cburnett.js";

/**
 * A piece set: "modern" (the default; glyph definitions tagged piece-set:modern), "vector" (the
 * Classic Cburnett drawings), "letters" (tokens), or any other set id whose glyph definitions are
 * tagged piece-set:<id> and glyph:<role> in a content pack.
 */
export type PieceSet = string;
export const DEFAULT_PIECE_SET = "modern";

/** The set chosen in Settings, for drawings that are not given one (editor previews, icons). */
let appPieceSet: PieceSet = DEFAULT_PIECE_SET;
export function setAppPieceSet(s: PieceSet): void {
  appPieceSet = s || DEFAULT_PIECE_SET;
}
export function appPieceSetNow(): PieceSet {
  return appPieceSet;
}

/** Glyph definitions of the loaded content (piece sets), also for drawings made without a game. */
let appGlyphs: { snapshot: { definitions: Record<string, unknown> } } = { snapshot: { definitions: {} } };
export function setAppGlyphs(definitions: Record<string, unknown>): void {
  appGlyphs = { snapshot: { definitions } };
}

type SetGlyph = GlyphDef & { palette?: { white?: Colors; black?: Colors; outline?: string } };
const setIndex = new WeakMap<object, Map<string, SetGlyph>>();
/** The drawing of a set for a role (king…pawn), from the loaded content. */
function setGlyph(world: GameWorld, set: PieceSet, role: string): SetGlyph | null {
  // A game's snapshot holds only what its gamemode uses: piece sets come from the loaded content.
  return setGlyphIn(world.snapshot.definitions, set, role) ?? (world.snapshot.definitions !== appGlyphs.snapshot.definitions ? setGlyphIn(appGlyphs.snapshot.definitions, set, role) : null);
}
function setGlyphIn(definitions: Record<string, unknown>, set: PieceSet, role: string): SetGlyph | null {
  const defs = definitions as Record<string, { kind?: string; tags?: string[] } & Partial<SetGlyph>>;
  let idx = setIndex.get(defs);
  if (!idx) {
    idx = new Map();
    for (const [id, d] of Object.entries(defs)) {
      if (!id.includes(":glyph/") || !d.light) continue;
      const tags = d.tags ?? [];
      const sets = tags.filter((t) => t.startsWith("piece-set:")).map((t) => t.slice(10));
      const roles = tags.filter((t) => t.startsWith("glyph:")).map((t) => t.slice(6));
      for (const st of sets) for (const r of roles) if (!idx.has(`${st}/${r}`)) idx.set(`${st}/${r}`, d as SetGlyph);
    }
    setIndex.set(defs, idx);
  }
  return idx.get(`${set}/${role}`) ?? null;
}


/**
 * A standard piece in the chosen set as SVG markup and viewBox, in the set's own white or black
 * (Classic drawings when the set has no such piece) — for boards drawn without a game.
 */
export function roleMarkup(role: Glyph, white: boolean, set: PieceSet = appPieceSet): { markup: string; viewBox: string } {
  const sg = set !== "vector" && set !== "letters" ? setGlyphIn(appGlyphs.snapshot.definitions, set, role) : null;
  if (sg) {
    const p = (white ? sg.palette?.white : sg.palette?.black) ?? {};
    const fill = p.fill ?? (white ? "#ffffff" : "#000000");
    const outline = p.outline ?? "#000000";
    return { markup: shapeMarkup(sg, fill, outline, p.detail ?? outline, white ? "light" : "dark"), viewBox: sg.viewBox ?? "0 0 45 45" };
  }
  return { markup: glyphMarkup(role, white ? "#ffffff" : "#000000", "#000000"), viewBox: "0 0 45 45" };
}

/**
 * A standard piece of the chosen set in resolved colours (editor previews), drawn like on a board:
 * the set's palette replaces only colours that came from the theme.
 */
export function roleMarkupIn(role: Glyph, c: ResolvedColors, set: PieceSet = appPieceSet): { markup: string; viewBox: string } {
  const sg = set !== "vector" && set !== "letters" ? setGlyphIn(appGlyphs.snapshot.definitions, set, role) : null;
  if (!sg) return { markup: glyphMarkup(role, c.fill, c.outline, c.detail, c.style), viewBox: "0 0 45 45" };
  let { fill, outline, detail } = c;
  const lum = luminance(fill);
  const p = c.fillFrom === "theme" ? (lum >= 0.92 ? sg.palette?.white : lum <= 0.08 ? sg.palette?.black : null) : null;
  if (p) {
    fill = p.fill ?? fill;
    if (c.outlineFrom === "theme") outline = p.outline ?? outline;
    if (c.detailFrom === "default") detail = p.detail ?? outline;
  } else if (c.outlineFrom === "theme" && sg.palette?.outline) {
    outline = sg.palette.outline;
    if (c.detailFrom === "default" && c.style === "light") detail = outline;
  }
  return { markup: shapeMarkup(sg, fill, outline, detail, c.style), viewBox: sg.viewBox ?? "0 0 45 45" };
}

/** Piece sets offered in Settings: the built-in ones and any found in the loaded content. */
export function pieceSets(definitions: Record<string, { tags?: string[] } | unknown>): { value: PieceSet; label: string }[] {
  const out = [
    { value: "modern", label: "Modern (default)" },
    { value: "vector", label: "Classic (Cburnett)" },
    { value: "letters", label: "Letters (high legibility)" },
  ];
  const found = new Set<string>();
  for (const [id, d] of Object.entries(definitions)) if (id.includes(":glyph/")) for (const t of (d as { tags?: string[] }).tags ?? []) if (t.startsWith("piece-set:")) found.add(t.slice(10));
  for (const f of found) if (!out.some((o) => o.value === f)) out.push({ value: f, label: f.replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase()) });
  return out;
}
export type Glyph = "king" | "queen" | "rook" | "bishop" | "knight" | "pawn";

/** A built-in shape name, or the id of a piece shape definition (kind glyph). */
function glyphFor(world: GameWorld, type: string): Glyph | string | null {
  const t = world.pieceType(type);
  // Explicit: appearance.glyph. Automatic fallback (content without an appearance): the standard
  // types and pieces tagged glyph:<name>.
  const explicit = (t.def.appearance as { glyph?: Glyph | string } | undefined)?.glyph;
  if (explicit) return explicit;
  const tail = type.split("/").pop() ?? "";
  if ((["king", "queen", "rook", "bishop", "knight", "pawn"] as string[]).includes(tail) && type.startsWith("standard:")) return tail as Glyph;
  for (const g of ["king", "queen", "rook", "bishop", "knight", "pawn"] as Glyph[]) if (t.tags.includes(`glyph:${g}`)) return g;
  return null;
}

/** Inline SVG of an asset definition (svg markup or image data URL), or null. */
function assetElement(world: GameWorld, assetId: string | undefined, color: string, outline: string, detail: string): ReactElement | null {
  if (!assetId) return null;
  const a = world.snapshot.definitions[assetId] as { type?: string; data?: string; viewBox?: string; recolor?: boolean } | undefined;
  if (!a?.data) return null;
  if (a.type === "image" || a.data.startsWith("data:")) return <image href={a.data} x={0} y={0} width={100} height={100} preserveAspectRatio="xMidYMid meet" />;
  if (a.type === "svg") {
    const markup = a.recolor === false ? safeSvg(a.data) : safeSvg(a.data).replace(/currentColor/g, color).replace(/var\(--outline\)/g, outline).replace(/var\(--detail\)/g, detail);
    return <svg viewBox={a.viewBox ?? "0 0 100 100"} width={100} height={100} dangerouslySetInnerHTML={{ __html: markup }} />;
  }
  return null;
}

export interface PieceLook {
  type: string;
  color: string;
  outline: string;
  /** Detail colour (inner lines); default: contrasting with the fill. */
  detail?: string;
  label: string;
  /** Spoken name for screen readers, e.g. "White Pawn". */
  name?: string;
  owner: string | null;
  ownerColorName?: string;
  /** The owner's player definition id (its pieceColors apply); else found from the game's seats. */
  player?: string | null;
  /** Indicators to draw (from the game); undefined = editor preview (each indicator's preview). */
  indicators?: ShownIndicator[];
  /** Fill from an effect (appearance modifier), over every other colour. */
  tint?: string;
  /** 0–1 (effects; hidden pieces in test mode). */
  opacity?: number;
  /** Not drawn for this viewer (visibility modifier). */
  hidden?: boolean;
}

/** A piece drawn into a 100×100 box. */
export function PieceShape({ world, look, set: setProp }: { world: GameWorld; look: PieceLook; set?: PieceSet }) {
  const set = setProp ?? appPieceSet;
  const def = world.snapshot.definitions[look.type] as { appearance?: { asset?: string; assetsByColor?: Record<string, string>; scale?: number; tint?: string; colors?: Record<string, Colors>; overlays?: string[] } } | undefined;
  const app = def?.appearance ?? {};
  const scale = app.scale ?? 1;
  const c0 = pieceColors(world, look, app);
  let { outline, detail } = c0;
  const { style } = c0;
  let fill = look.tint ?? c0.fill;
  // A piece set's own drawing for this piece (built-in roles), with its colours for the default
  // white and black; colours chosen by players, pieces or effects are kept.
  const g0 = set !== "vector" && set !== "letters" ? glyphFor(world, look.type) : null;
  const role = typeof g0 === "string" ? g0.replace(/^standard:glyph\//, "") : null;
  const sg = role && BUILTIN_GLYPHS.includes(role) ? setGlyph(world, set, role) : null;
  if (sg?.palette) {
    const themed = c0.fillFrom === "theme" && !look.tint;
    const lum = luminance(fill);
    const p = themed ? (lum >= 0.92 ? sg.palette.white : lum <= 0.08 ? sg.palette.black : null) : null;
    if (p) {
      fill = p.fill ?? fill;
      if (c0.outlineFrom === "theme") outline = p.outline ?? outline;
      if (c0.detailFrom === "default") detail = p.detail ?? outline;
    } else if (c0.outlineFrom === "theme" && sg.palette.outline) {
      outline = sg.palette.outline;
      if (c0.detailFrom === "default" && style === "light") detail = outline;
    }
  }
  // Overlays (badges, attachments) are drawn on top of the piece, in its colours.
  const overlays = (app.overlays ?? []).map((id, i) => <g key={`o${i}`}>{assetElement(world, id, fill, outline, detail)}</g>);
  const shownIndicators = look.indicators ?? previewIndicators(def as JsonObject | undefined);
  const indicatorEls = shownIndicators.map((ind, i) => <IndicatorMark key={`i${i}`} world={world} ind={ind} fill={fill} outline={outline} detail={detail} />);
  const wrap = (el: ReactElement) => {
    const body = overlays.length ? <g>{el}{overlays}</g> : el;
    const scaled = scale === 1 ? body : <g transform={`translate(${50 - 50 * scale} ${50 - 50 * scale}) scale(${scale})`}>{body}</g>;
    if (!indicatorEls.length && look.opacity === undefined) return scaled;
    return <g opacity={look.opacity} data-indicators={indicatorEls.length || undefined}>{scaled}{indicatorEls}</g>;
  };
  if (set !== "letters") {
    const colorName = String(playerDef(world, look.owner)?.color ?? "");
    const asset = assetElement(world, (look.owner && (app.assetsByColor?.[look.owner] ?? app.assetsByColor?.[colorName])) || app.asset, fill, outline, detail);
    if (asset) return wrap(asset);
    if (sg) return wrap(<svg viewBox={sg.viewBox ?? "0 0 45 45"} width={100} height={100} dangerouslySetInnerHTML={{ __html: shapeMarkup(sg, fill, outline, detail, style) }} />);
    const g = glyphFor(world, look.type);
    if (g && BUILTIN_GLYPHS.includes(g)) {
      return wrap(<svg viewBox="0 0 45 45" width={100} height={100} dangerouslySetInnerHTML={{ __html: glyphMarkup(g as Glyph, fill, outline, detail, style) }} />);
    }
    const shape = g ? (world.snapshot.definitions[g] as unknown as GlyphDef | undefined) : undefined;
    if (shape?.light) {
      return wrap(<svg viewBox={shape.viewBox ?? "0 0 45 45"} width={100} height={100} dangerouslySetInnerHTML={{ __html: shapeMarkup(shape, fill, outline, detail, style) }} />);
    }
  }
  // Token: circle + symbol letters (shape + text, not colour alone).
  const text = look.label.slice(0, 3);
  return wrap(
    <g>
      <circle cx={50} cy={50} r={36} fill={fill} stroke={outline} strokeWidth={4} />
      <text x={50} y={52} textAnchor="middle" dominantBaseline="middle" fontSize={text.length > 1 ? 30 : 42} fontWeight={700} fill={contrast(fill)} fontFamily="system-ui, sans-serif">
        {text}
      </text>
    </g>,
  );
}

/** One indicator in the 100×100 piece box: a shape with text, and/or an image. */
function IndicatorMark({ world, ind, fill, outline, detail }: { world: GameWorld; ind: ShownIndicator; fill: string; outline: string; detail: string }) {
  const d = ind.size * 100;
  const r = d / 2;
  const pos: Record<string, [number, number]> = { center: [50, 50], top: [50, r], bottom: [50, 100 - r], topLeft: [r, r], topRight: [100 - r, r], bottomLeft: [r, 100 - r], bottomRight: [100 - r, 100 - r] };
  const [cx, cy] = pos[ind.position] ?? pos.topRight!;
  const text = ind.text ?? "";
  const fs = d * (text.length <= 1 ? 0.7 : text.length === 2 ? 0.56 : 0.42);
  return (
    <g data-indicator={ind.position} pointerEvents="none">
      {ind.shape === "circle" && <circle cx={cx} cy={cy} r={r} fill={ind.background} stroke="#fff" strokeWidth={2} />}
      {ind.shape === "square" && <rect x={cx - r} y={cy - r} width={d} height={d} rx={d * 0.18} fill={ind.background} stroke="#fff" strokeWidth={2} />}
      {ind.asset && <g transform={`translate(${cx - r} ${cy - r}) scale(${d / 100})`}>{assetElement(world, ind.asset, fill, outline, detail)}</g>}
      {text && <text x={cx} y={cy} dy="0.35em" textAnchor="middle" fontSize={fs} fontWeight={800} fill={ind.color} fontFamily="system-ui, sans-serif" stroke={ind.shape === "none" ? "#000" : undefined} strokeWidth={ind.shape === "none" ? 1.5 : undefined} paintOrder="stroke">{text}</text>}
    </g>
  );
}

/**
 * The owner's player definition: the one named by the look, else the seat of this game with that
 * player id (several definitions may share an id, e.g. "white"), else any definition with it.
 */
function playerDef(world: GameWorld, owner: string | null, defId?: string | null): Record<string, unknown> | undefined {
  if (defId) {
    const d = world.snapshot.definitions[defId] as Record<string, unknown> | undefined;
    if (d) return d;
  }
  if (!owner) return undefined;
  const seat = (world as { playerDefs?: Record<string, unknown>[] }).playerDefs?.find((d) => d.playerId === owner);
  if (seat) return seat;
  return Object.entries(world.snapshot.definitions).find(([id, d]) => id.includes(":player/") && d.playerId === owner)?.[1];
}

interface Colors {
  fill?: string;
  outline?: string;
  detail?: string;
  style?: PieceStyle;
}

/** Which built-in drawing is recoloured: the white set's ("light") or the black set's ("dark"). */
export type PieceStyle = "auto" | "light" | "dark";
/** The drawing actually used for a fill: "auto" picks by brightness (above 50 % → light). */
export const resolveStyle = (style: PieceStyle | undefined, fill: string): "light" | "dark" => (style === "light" || style === "dark" ? style : luminance(fill) > 0.5 ? "light" : "dark");

/**
 * Piece colours, most specific first: appearance.colors[owner] (or .default) → appearance.tint →
 * the player's pieceColors → the theme (look). Details default to a colour contrasting with the
 * fill, so dark pieces keep visible inner lines (SVG art should draw details with var(--detail)).
 */
export function pieceColors(world: GameWorld, look: PieceLook, app: { tint?: string; colors?: Record<string, Colors> }): ResolvedColors {
  const own = (look.owner && app.colors?.[look.owner]) || app.colors?.default || {};
  const player = (playerDef(world, look.owner, look.player)?.pieceColors as Colors | undefined) ?? {};
  return resolvePieceColors(own, player, app.tint, look);
}

/** The colour resolution shared by the game and the editor's previews. */
export interface ResolvedColors {
  fill: string;
  outline: string;
  detail: string;
  style: "light" | "dark";
  /** Where each colour came from: a piece set's palette only replaces the theme's defaults. */
  fillFrom: "piece" | "player" | "theme";
  outlineFrom: "piece" | "player" | "theme";
  detailFrom: "piece" | "player" | "theme" | "default";
}
export function resolvePieceColors(own: Colors, player: Colors, tint: string | undefined, look: { color: string; outline: string; detail?: string }): ResolvedColors {
  const fill = own.fill ?? tint ?? player.fill ?? look.color;
  const outline = own.outline ?? player.outline ?? look.outline;
  const style = resolveStyle(own.style ?? player.style, fill);
  const detail = own.detail ?? player.detail ?? look.detail ?? (style === "dark" ? "#ececec" : outline);
  return {
    fill,
    outline,
    detail,
    style,
    fillFrom: own.fill || tint ? "piece" : player.fill ? "player" : "theme",
    outlineFrom: own.outline ? "piece" : player.outline ? "player" : "theme",
    detailFrom: own.detail ? "piece" : player.detail ? "player" : look.detail ? "theme" : "default",
  };
}

/**
 * SVG markup from content packs is drawn inline, and packs are shared between people: drop
 * anything that could run code or load from elsewhere (scripts, event handlers, foreign objects,
 * external or javascript: links). Plain drawing markup is unchanged.
 */
export function safeSvg(markup: string): string {
  return markup
    .replace(/<\s*(script|foreignObject|iframe|object|embed)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*(script|foreignObject|iframe|object|embed)\b[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(?:xlink:)?href\s*=\s*("|')\s*(?!#|data:image\/)[^"']*\1/gi, "");
}

const BUILTIN_GLYPHS: string[] = ["king", "queen", "rook", "bishop", "knight", "pawn"];

/** A piece shape definition (kind glyph): drawings for light and dark colours with {B}/{L}/{D} slots. */
export interface GlyphDef {
  viewBox?: string;
  light: string;
  dark?: string;
}

/**
 * Recoloured piece-shape markup, by the same rules as the built-in shapes: the light drawing for
 * light colours, the dark one for dark colours (absent: the light drawing with its outline lines in
 * the detail colour, so they stay visible on a dark body).
 */
export function shapeMarkup(shape: GlyphDef, fill: string, outline: string, detail?: string, style?: PieceStyle): string {
  const light = resolveStyle(style, fill) === "light";
  const src = light ? shape.light : (shape.dark ?? shape.light.replace(/\{L\}/g, "{D}"));
  return safeSvg(src)
    .replace(/\{B\}/g, fill)
    .replace(/\{L\}/g, outline)
    .replace(/\{D\}/g, detail ?? (light ? outline : "#ececec"));
}

/** Recoloured built-in glyph markup (viewBox 0 0 45 45). */
export function glyphMarkup(g: Glyph, fill: string, outline: string, detail?: string, style?: PieceStyle): string {
  const light = resolveStyle(style, fill) === "light";
  return CBURNETT[`${g}-${light ? "light" : "dark"}`]!
    .replace(/\{B\}/g, fill)
    .replace(/\{L\}/g, outline)
    .replace(/\{D\}/g, detail ?? (light ? outline : "#ececec"));
}

function luminance(color: string): number {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(color.trim());
  if (!m) return /white|ivory|#fff/i.test(color) ? 1 : 0;
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h!, 16) / 255);
  return 0.299 * r! + 0.587 * g! + 0.114 * b!;
}

/** Black or white, whichever reads better on the colour. */
export function contrast(color: string): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(color.trim());
  if (!m) return "#000";
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h!, 16));
  return 0.299 * r! + 0.587 * g! + 0.114 * b! > 150 ? "#1a1a1a" : "#f5f5f5";
}

/** Small standalone icon (captured pieces, choices, reserves). */
export function PieceIcon({ world, look, set, size = 28 }: { world: GameWorld; look: PieceLook; set?: PieceSet; size?: number }) {
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label={look.label}>
      <PieceShape world={world} look={look} set={set} />
    </svg>
  );
}
