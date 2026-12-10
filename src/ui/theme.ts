/** Theme definitions (content kind "theme") → board colours and CSS variables. */
import type { ContentRegistry } from "../content/registry.js";
import type { BoardTheme } from "./Board.js";
import { assetUrlById } from "./assets.js";

export interface ThemeDef {
  id: string;
  name: string;
  board: Partial<Omit<BoardTheme, "texture" | "terrain">> & { light: string; dark: string; markers?: string[]; texture?: string; textureOpacity?: number; terrain?: Record<string, string> };
  sounds?: Record<string, string>;
  music?: string;
  ui?: Record<string, string>;
  pieceStyle?: { light?: string; dark?: string; outline?: string };
}

const FALLBACK: ThemeDef = {
  id: "builtin:fallback",
  name: "Fallback",
  board: { light: "#ebecd0", dark: "#739552" },
};

/** Sound cue → data URL from the theme's sound assets. */
export function themeSounds(t: ThemeDef, registry: ContentRegistry): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [cue, id] of Object.entries(t.sounds ?? {})) {
    const u = assetUrlById((x) => registry.get(x), id);
    if (u) out[cue] = u;
  }
  return out;
}

export function listThemes(registry: ContentRegistry): ThemeDef[] {
  return registry.list("theme").map((e) => ({ ...(e.resolved as unknown as ThemeDef), id: e.id }));
}

export function resolveTheme(registry: ContentRegistry, id: string): ThemeDef {
  const all = listThemes(registry);
  return all.find((t) => t.id === id) ?? all.find((t) => t.id === "standard:theme/green") ?? all[0] ?? FALLBACK;
}

export function boardTheme(t: ThemeDef, settings: { highlightColors: string[] }, registry?: ContentRegistry): BoardTheme {
  const b = t.board;
  const asset = (id: string | undefined) => (registry ? assetUrlById((x) => registry.get(x), id) : null);
  const terrain: Record<string, string> = {};
  for (const [k, v] of Object.entries(b.terrain ?? {})) {
    const u = asset(v);
    if (u) terrain[k] = u;
  }
  return {
    light: b.light,
    dark: b.dark,
    coordinates: b.coordinates,
    lastMove: b.lastMove ?? "rgba(255,255,51,0.45)",
    selected: b.selected ?? "rgba(255,255,51,0.45)",
    check: b.check ?? "rgba(235,64,52,0.85)",
    legalDot: b.legalDot ?? "rgba(0,0,0,0.15)",
    capture: b.capture ?? "rgba(0,0,0,0.15)",
    premove: b.premove ?? "rgba(20,85,200,0.5)",
    arrow: b.arrow ?? "rgba(255,170,0,0.8)",
    markers: settings.highlightColors.length ? settings.highlightColors : (b.markers ?? ["rgba(235,97,80,0.8)", "rgba(172,206,89,0.8)", "rgba(82,176,220,0.8)", "rgba(255,170,0,0.8)"]),
    hole: b.hole,
    blocked: b.blocked ?? "#555",
    pieceLight: t.pieceStyle?.light,
    pieceDark: t.pieceStyle?.dark,
    outline: t.pieceStyle?.outline ?? "#1f1f1f",
    texture: asset(b.texture) ?? undefined,
    textureOpacity: b.textureOpacity ?? 0.35,
    terrain,
  };
}

export function cssVariables(t: ThemeDef, uiScale: number, registry?: ContentRegistry): Record<string, string> {
  const u = t.ui ?? {};
  const bg = registry ? assetUrlById((x) => registry.get(x), u.backgroundImage) : null;
  return {
    ...(bg ? { "--bg-image": `url("${bg}")` } : {}),
    ...(u.font ? { fontFamily: u.font } : {}),
    "--bg": u.background ?? "#302e2b",
    "--panel": u.panel ?? "#262522",
    "--panel-alt": u.panelAlt ?? "#3c3a37",
    "--text": u.text ?? "#ffffff",
    "--muted": u.muted ?? "#bababa",
    "--accent": u.accent ?? "#81b64c",
    "--danger": u.danger ?? "#e02828",
    "--scale": String(uiScale),
  };
}
