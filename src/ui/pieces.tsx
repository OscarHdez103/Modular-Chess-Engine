/**
 * Piece rendering. The built-in vector set is the BSD-licensed "Cburnett" set (see
 * docs/licenses/THIRD_PARTY.md), recoloured per player colour. Resolution order for a piece:
 * content asset (appearance.assetsByColor / asset) → built-in glyph by standard role tag/type →
 * a lettered token (the fallback for any custom piece, spec §9 R9.16). The "letters" piece set
 * renders tokens for every piece (an accessibility option: shapes plus text).
 */
import { previewIndicators, type ShownIndicator } from "./indicators.js";
import type { JsonObject } from "../core/json.js";
import type { ReactElement } from "react";
import type { GameWorld } from "../state/world.js";
import { CBURNETT } from "./art/cburnett.js";

export type PieceSet = "vector" | "letters";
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
export function PieceShape({ world, look, set }: { world: GameWorld; look: PieceLook; set: PieceSet }) {
  const def = world.snapshot.definitions[look.type] as { appearance?: { asset?: string; assetsByColor?: Record<string, string>; scale?: number; tint?: string; colors?: Record<string, Colors>; overlays?: string[] } } | undefined;
  const app = def?.appearance ?? {};
  const scale = app.scale ?? 1;
  const c0 = pieceColors(world, look, app);
  const { outline, detail, style } = c0;
  const fill = look.tint ?? c0.fill;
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
  if (set === "vector") {
    const colorName = String(playerDef(world, look.owner)?.color ?? "");
    const asset = assetElement(world, (look.owner && (app.assetsByColor?.[look.owner] ?? app.assetsByColor?.[colorName])) || app.asset, fill, outline, detail);
    if (asset) return wrap(asset);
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
export function pieceColors(world: GameWorld, look: PieceLook, app: { tint?: string; colors?: Record<string, Colors> }): { fill: string; outline: string; detail: string; style: "light" | "dark" } {
  const own = (look.owner && app.colors?.[look.owner]) || app.colors?.default || {};
  const player = (playerDef(world, look.owner, look.player)?.pieceColors as Colors | undefined) ?? {};
  return resolvePieceColors(own, player, app.tint, look);
}

/** The colour resolution shared by the game and the editor's previews. */
export function resolvePieceColors(own: Colors, player: Colors, tint: string | undefined, look: { color: string; outline: string; detail?: string }): { fill: string; outline: string; detail: string; style: "light" | "dark" } {
  const fill = own.fill ?? tint ?? player.fill ?? look.color;
  const outline = own.outline ?? player.outline ?? look.outline;
  const style = resolveStyle(own.style ?? player.style, fill);
  const detail = own.detail ?? player.detail ?? look.detail ?? (style === "dark" ? "#ececec" : outline);
  return { fill, outline, detail, style };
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
export function PieceIcon({ world, look, set, size = 28 }: { world: GameWorld; look: PieceLook; set: PieceSet; size?: number }) {
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label={look.label}>
      <PieceShape world={world} look={look} set={set} />
    </svg>
  );
}
