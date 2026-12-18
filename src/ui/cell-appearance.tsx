/**
 * Cell appearances (definition kind cell_appearance): how cells look from the game state —
 * terrain (swamps), cell tags, effects on cells, temporarily inaccessible (crumbled) cells or any
 * condition, with an intensity (e.g. a crumbled cell restoring), fading in and out. Purely
 * presentational: computed from the state every viewer already has, never changes the rules.
 * Used by the game board, the setup previews and the editor's preview.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { JsonObject } from "../core/json.js";
import { log } from "../core/log.js";
import { tagsMatch, type TagMatch } from "../core/tags.js";
import { makeRef } from "../expressions/values.js";
import type { GameState } from "../state/types.js";
import type { GameWorld } from "../state/world.js";

const S = 100;

export interface CellLook {
  layer?: "base" | "overlay";
  color?: string;
  opacity?: number;
  pattern?: string;
  patternColor?: string;
  asset?: string;
  assetOpacity?: number;
  border?: { color: string; width?: number; dashed?: boolean };
  icon?: string;
  animation?: string;
}

/** One appearance active on a cell now. */
export interface CellLayer extends CellLook {
  key: string;
  id: string;
  intensity: number;
  label?: string;
  priority: number;
  transition: { appearMs: number; disappearMs: number; changeMs: number };
}

interface AppearanceDef extends CellLook {
  id: string;
  match?: { terrain?: string | string[]; tags?: TagMatch; effects?: string[]; inaccessible?: boolean; blocked?: boolean; cells?: string[] };
  when?: unknown;
  intensity?: unknown;
  label?: unknown;
  transition?: { appearMs?: number; disappearMs?: number; changeMs?: number };
  priority?: number;
}

const reported = new Set<string>();
function reportOnce(key: string, message: string) {
  if (reported.has(key)) return;
  reported.add(key);
  log("ui", "warn", message);
}

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** The cell appearances a game uses: its gamemode's, its rulesets' (with includes), its board's and its effects'. */
export function cellAppearanceDefs(world: GameWorld): AppearanceDef[] {
  const defs = world.snapshot.definitions as Record<string, JsonObject | undefined>;
  const out = new Set<string>();
  const gm = world.gamemode;
  for (const id of ids(gm?.cellAppearances)) out.add(id);
  const seen = new Set<string>();
  const ruleset = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const r = defs[id];
    for (const inc of ids(r?.includes)) ruleset(inc);
    for (const a of ids(r?.cellAppearances)) out.add(a);
  };
  for (const r of ids(gm?.rulesets)) ruleset(r);
  for (const id of ids(world.boardDef?.cellAppearances)) out.add(id);
  return [...out].map((id) => (defs[id] ? ({ ...(defs[id] as object), id } as AppearanceDef) : null)).filter((d): d is AppearanceDef => !!d).sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
}

const terrainMatch = (want: string | string[] | undefined, t: string | null) => want === undefined || (Array.isArray(want) ? want.includes(t ?? "") : want === t);

/**
 * Appearances of every cell in `state` for `viewer` (null = everyone), lowest priority first.
 * Static filters run first; conditions, intensity and labels are expressions (context cellAppearance).
 */
export function cellLayers(world: GameWorld, state: GameState, viewer: string | null = null): Map<string, CellLayer[]> {
  const out = new Map<string, CellLayer[]>();
  const listed = cellAppearanceDefs(world);
  const defs = world.snapshot.definitions as Record<string, JsonObject | undefined>;
  // Effects naming an appearance apply it to the cells they are on.
  const byEffect = new Map<string, string>();
  for (const [id, d] of Object.entries(defs)) if (d?.kind === "effect" && typeof d.cellAppearance === "string") byEffect.set(id, d.cellAppearance);
  if (!listed.length && !byEffect.size) return out;
  let ev: ReturnType<GameWorld["evaluator"]> | null = null;
  const evaluate = (x: unknown, cell: string, what: string, d: AppearanceDef): unknown => {
    ev ??= world.evaluator(state, { purity: "pure" });
    try {
      return ev.evaluate(x as never, { state: makeRef("state", "state"), params: state.params, cell: makeRef("cell", cell), viewer: viewer ? makeRef("player", viewer) : null } as never);
    } catch (e) {
      reportOnce(`${d.id}#${what}`, `${d.id}: cell appearance ${what} failed: ${(e as Error).message}`);
      return undefined;
    }
  };
  const ply = state.control.ply;
  for (const [cid, c] of Object.entries(state.board.cells)) {
    if (!c.exists) continue;
    const inaccessible = c.inaccessibleUntilPly !== null && ply < c.inaccessibleUntilPly;
    const fromEffects = new Set((c.effects ?? []).map((e) => byEffect.get(e.effect)).filter((x): x is string => !!x));
    const layers: CellLayer[] = [];
    const consider = (d: AppearanceDef, viaEffect: boolean) => {
      const m = d.match;
      if (!viaEffect) {
        if (!m && d.when === undefined) return;
        if (m) {
          if (!terrainMatch(m.terrain, c.terrain)) return;
          if (m.tags !== undefined && !tagsMatch(m.tags, c.tags)) return;
          if (m.effects && !m.effects.some((e) => (c.effects ?? []).some((x) => x.effect === e))) return;
          if (m.inaccessible !== undefined && m.inaccessible !== inaccessible) return;
          if (m.blocked !== undefined && m.blocked !== c.blocked) return;
          if (m.cells && !m.cells.includes(cid)) return;
        }
      }
      if (d.when !== undefined && evaluate(world.expandCondition(d.when), cid, "condition", d) !== true) return;
      const raw = d.intensity === undefined ? 1 : Number(evaluate(d.intensity, cid, "intensity", d));
      const intensity = Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 1;
      const label = d.label === undefined ? undefined : evaluate(d.label, cid, "label", d);
      const t = d.transition ?? {};
      layers.push({
        ...pickLook(d),
        key: `${cid}|${d.id}`,
        id: d.id,
        intensity,
        ...(label !== undefined && label !== null ? { label: String(label) } : {}),
        priority: d.priority ?? 0,
        transition: { appearMs: t.appearMs ?? 500, disappearMs: t.disappearMs ?? 900, changeMs: t.changeMs ?? 600 },
      });
    };
    for (const d of listed) consider(d, fromEffects.has(d.id));
    for (const id of fromEffects) if (!listed.some((d) => d.id === id) && defs[id]) consider({ ...(defs[id] as object), id } as AppearanceDef, true);
    if (layers.length) out.set(cid, layers.sort((a, b) => a.priority - b.priority));
  }
  return out;
}

function pickLook(d: CellLook): CellLook {
  const o: CellLook = {};
  for (const k of ["layer", "color", "opacity", "pattern", "patternColor", "asset", "assetOpacity", "border", "icon", "animation"] as const) if (d[k] !== undefined) (o as Record<string, unknown>)[k] = d[k];
  return o;
}

/** A custom square colour from the board definition (cells[].color), when it is a CSS colour. */
export function customCellColor(color: string | undefined | null): string | null {
  return color && color !== "light" && color !== "dark" && color !== "none" ? color : null;
}

// ─────────────────────────────── drawing ───────────────────────────────

/** Small deterministic numbers per cell (the same cracks and stones on every render). */
function rng(seedText: string) {
  let h = 2166136261;
  for (const ch of seedText) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h >>>= 0) % 100000) / 100000;
  };
}

function darker(color: string | undefined, fallback: string): string {
  return color ? `color-mix(in srgb, ${color} 55%, #000)` : fallback;
}

/** The pattern of one cell, in a cell-sized box at (x, y). */
function Pattern({ x, y, kind, color, intensity, seed }: { x: number; y: number; kind: string; color: string; intensity: number; seed: string }): ReactNode {
  const r = rng(seed + kind);
  const sw = S * 0.035;
  switch (kind) {
    case "cracks": {
      const lines = Array.from({ length: 4 }, () => {
        let px = x + S * (0.2 + r() * 0.6), py = y + S * (0.2 + r() * 0.6);
        const pts = [`${px},${py}`];
        const a = r() * Math.PI * 2;
        for (let i = 0; i < 4; i++) {
          px += Math.cos(a + (r() - 0.5) * 1.4) * S * 0.12;
          py += Math.sin(a + (r() - 0.5) * 1.4) * S * 0.12;
          pts.push(`${Math.max(x + 2, Math.min(x + S - 2, px))},${Math.max(y + 2, Math.min(y + S - 2, py))}`);
        }
        return pts.join(" ");
      });
      return <g stroke={color} strokeWidth={sw} fill="none" strokeLinecap="round" strokeLinejoin="round">{lines.map((p, i) => <polyline key={i} points={p} />)}</g>;
    }
    case "rubble": {
      const all = Array.from({ length: 12 }, () => {
        const cx = x + S * (0.12 + r() * 0.76), cy = y + S * (0.12 + r() * 0.76), rad = S * (0.05 + r() * 0.07);
        const pts = Array.from({ length: 6 }, (_, k) => {
          const a = (k / 6) * Math.PI * 2 + r() * 0.5;
          const rr = rad * (0.7 + r() * 0.5);
          return `${cx + Math.cos(a) * rr},${cy + Math.sin(a) * rr}`;
        });
        return pts.join(" ");
      });
      // Fewer stones as the intensity falls (a crumbled cell clearing up).
      const n = Math.max(intensity > 0 ? 1 : 0, Math.round(all.length * intensity));
      return <g fill={color} stroke="rgba(0,0,0,.35)" strokeWidth={S * 0.012}>{all.slice(0, n).map((p, i) => <polygon key={i} points={p} />)}</g>;
    }
    case "water":
      return <g stroke={color} strokeWidth={sw} fill="none" strokeLinecap="round">{[0.3, 0.55, 0.8].map((f, i) => <path key={i} d={`M${x + 8} ${y + S * f} q${S * 0.14} ${-S * 0.08} ${S * 0.28} 0 t${S * 0.28} 0`} />)}</g>;
    case "reeds":
      return <g stroke={color} strokeWidth={sw * 0.9} strokeLinecap="round" fill="none">{Array.from({ length: 7 }, (_, i) => { const bx = x + S * (0.12 + i * 0.12 + (r() - 0.5) * 0.05), h = S * (0.25 + r() * 0.35); return <path key={i} d={`M${bx} ${y + S - 8} q${(r() - 0.5) * 14} ${-h / 2} ${(r() - 0.5) * 10} ${-h}`} />; })}</g>;
    case "mud":
      return <g fill={color}>{Array.from({ length: 6 }, (_, i) => <ellipse key={i} cx={x + S * (0.15 + r() * 0.7)} cy={y + S * (0.15 + r() * 0.7)} rx={S * (0.06 + r() * 0.08)} ry={S * (0.04 + r() * 0.05)} opacity={0.7} />)}</g>;
    case "dots":
      return <g fill={color}>{[0.25, 0.5, 0.75].flatMap((fx) => [0.25, 0.5, 0.75].map((fy) => <circle key={`${fx}${fy}`} cx={x + S * fx} cy={y + S * fy} r={S * 0.05} />))}</g>;
    case "stripes":
      return <g stroke={color} strokeWidth={sw * 1.4} strokeLinecap="round">{[0.2, 0.4, 0.6, 0.8].flatMap((k) => [<line key={`a${k}`} x1={x + 3} y1={y + S * k} x2={x + S * k} y2={y + 3} />, <line key={`b${k}`} x1={x + S * k} y1={y + S - 3} x2={x + S - 3} y2={y + S * k} />])}</g>;
    case "hatch":
      return <g stroke={color} strokeWidth={sw}>{[0.2, 0.5, 0.8].flatMap((o) => [<line key={`a${o}`} x1={x + S * o} y1={y + 4} x2={x + 4} y2={y + S * o} />, <line key={`b${o}`} x1={x + S - S * o} y1={y + S - 4} x2={x + S - 4} y2={y + S - S * o} />])}</g>;
    case "grid":
      return <g stroke={color} strokeWidth={sw * 0.8}>{[0.33, 0.66].flatMap((o) => [<line key={`v${o}`} x1={x + S * o} y1={y + 4} x2={x + S * o} y2={y + S - 4} />, <line key={`h${o}`} x1={x + 4} y1={y + S * o} x2={x + S - 4} y2={y + S * o} />])}</g>;
    case "ice":
      return <g stroke="#ffffff" strokeWidth={sw} strokeLinecap="round" opacity={0.8}><line x1={x + S * 0.2} y1={y + S * 0.45} x2={x + S * 0.45} y2={y + S * 0.2} /><line x1={x + S * 0.5} y1={y + S * 0.8} x2={x + S * 0.8} y2={y + S * 0.5} /><line x1={x + S * 0.35} y1={y + S * 0.85} x2={x + S * 0.42} y2={y + S * 0.78} /></g>;
    case "lava":
      return <g>{Array.from({ length: 5 }, (_, i) => <circle key={i} cx={x + S * (0.15 + r() * 0.7)} cy={y + S * (0.15 + r() * 0.7)} r={S * (0.05 + r() * 0.09)} fill={i % 2 ? "#ffeb3b" : color} opacity={0.85} />)}</g>;
    case "glow":
      return <circle cx={x + S / 2} cy={y + S / 2} r={S * 0.45} fill={color} opacity={0.6} filter="blur(6px)" />;
    default:
      return null;
  }
}

/** Draws one layer of one cell (base or overlay). */
export function CellLayerShape({ layer, x, y, cell, asset, leaving, animationsOn = true }: { layer: CellLayer; x: number; y: number; cell: string; asset?: (id: string | undefined) => string | null; leaving?: boolean; animationsOn?: boolean }) {
  const op = (layer.opacity ?? (layer.layer === "base" ? 1 : 0.85)) * layer.intensity;
  const t = layer.transition;
  const st: CSSProperties = animationsOn
    ? { opacity: op, transition: `opacity ${t.changeMs}ms ease`, animation: leaving ? `cell-out ${t.disappearMs}ms ease forwards` : `cell-in ${t.appearMs}ms ease backwards`, ["--cell-op" as string]: String(op) }
    : { opacity: leaving ? 0 : op };
  const href = asset?.(layer.asset);
  const pc = layer.patternColor ?? darker(layer.color, "rgba(0,0,0,.45)");
  const anim = animationsOn && layer.animation && layer.animation !== "none" ? ` cell-anim-${layer.animation}` : "";
  return (
    <g className={`cell-layer${anim}`} style={st} data-cell-appearance={layer.id} data-intensity={layer.intensity.toFixed(2)} data-leaving={leaving ? "1" : undefined} pointerEvents="none">
      {layer.color && <rect x={x} y={y} width={S} height={S} fill={layer.color} />}
      {layer.pattern && layer.pattern !== "none" && <Pattern x={x} y={y} kind={layer.pattern} color={pc} intensity={layer.intensity} seed={cell} />}
      {href && <image href={href} x={x} y={y} width={S} height={S} preserveAspectRatio="xMidYMid slice" opacity={layer.assetOpacity ?? 1} />}
      {layer.border && <rect x={x + S * (layer.border.width ?? 0.06) / 2} y={y + S * (layer.border.width ?? 0.06) / 2} width={S * (1 - (layer.border.width ?? 0.06))} height={S * (1 - (layer.border.width ?? 0.06))} fill="none" stroke={layer.border.color} strokeWidth={S * (layer.border.width ?? 0.06)} strokeDasharray={layer.border.dashed ? `${S * 0.12} ${S * 0.08}` : undefined} />}
      {layer.icon && <text x={x + S * 0.83} y={y + S * 0.2} fontSize={S * 0.22} textAnchor="middle" dominantBaseline="central">{layer.icon}</text>}
    </g>
  );
}

/**
 * Layers with fading: a layer that stops matching stays for its disappearMs, fading out (a
 * crumbled cell restoring smoothly), instead of vanishing.
 */
export function useCellLayers(current: Map<string, CellLayer[]>, animationsOn: boolean): { cell: string; layer: CellLayer; leaving: boolean }[] {
  const gone = useRef(new Map<string, { cell: string; layer: CellLayer; until: number }>());
  const prev = useRef(new Map<string, { cell: string; layer: CellLayer }>());
  const [, tick] = useState(0);
  const now = Date.now();
  const live = new Map<string, { cell: string; layer: CellLayer }>();
  for (const [cell, ls] of current) for (const l of ls) live.set(l.key, { cell, layer: l });
  if (animationsOn) for (const [k, v] of prev.current) if (!live.has(k) && !gone.current.has(k)) gone.current.set(k, { ...v, until: now + v.layer.transition.disappearMs });
  for (const k of live.keys()) gone.current.delete(k);
  for (const [k, g] of gone.current) if (g.until <= now) gone.current.delete(k);
  prev.current = live;
  useEffect(() => {
    if (!gone.current.size) return;
    const next = Math.min(...[...gone.current.values()].map((g) => g.until));
    const t = setTimeout(() => tick((x) => x + 1), Math.max(30, next - Date.now() + 20));
    return () => clearTimeout(t);
  });
  return [...[...live.values()].map((v) => ({ ...v, leaving: false })), ...[...gone.current.values()].map((g) => ({ cell: g.cell, layer: g.layer, leaving: true }))].sort((a, b) => a.layer.priority - b.layer.priority);
}

/**
 * Editor previews (no game): the appearances whose static filters (terrain, tags, cells, blocked)
 * match a board cell as written in a board definition, at full intensity.
 */
export function staticCellLayers(defs: (JsonObject | undefined)[], cell: { id: string; terrain?: unknown; tags?: unknown; blocked?: unknown }): CellLayer[] {
  const out: CellLayer[] = [];
  for (const raw of defs) {
    if (!raw) continue;
    const d = raw as unknown as AppearanceDef;
    const m = d.match;
    if (!m || m.inaccessible === true || m.effects) continue;
    if (!terrainMatch(m.terrain, typeof cell.terrain === "string" ? cell.terrain : null)) continue;
    if (m.tags !== undefined && !tagsMatch(m.tags, Array.isArray(cell.tags) ? (cell.tags as string[]) : [])) continue;
    if (m.blocked !== undefined && m.blocked !== (cell.blocked === true)) continue;
    if (m.cells && !m.cells.includes(cell.id)) continue;
    out.push({ ...pickLook(d), key: `${cell.id}|${String(d.id)}`, id: String(d.id), intensity: 1, ...(typeof d.label === "string" ? { label: d.label } : {}), priority: d.priority ?? 0, transition: { appearMs: 0, disappearMs: 0, changeMs: 0 } });
  }
  return out.sort((a, b) => a.priority - b.priority);
}

/** Editor preview of a cell appearance: three cells at full, medium and low intensity. */
export function CellAppearancePreview({ spec, asset }: { spec: Record<string, unknown>; asset?: (id: string | undefined) => string | null }) {
  const levels = [1, 0.6, 0.25];
  const base: CellLayer = { ...pickLook(spec as CellLook), key: "p", id: String(spec.id ?? "preview"), intensity: 1, priority: 0, transition: { appearMs: 0, disappearMs: 0, changeMs: 0 } };
  return (
    <div className="cell-preview" data-testid="cell-preview">
      <svg viewBox={`0 0 ${levels.length * S} ${S}`} width={levels.length * 80} height={80}>
        {levels.map((v, i) => (
          <g key={i}>
            <rect x={i * S} y={0} width={S} height={S} fill={i % 2 ? "#769656" : "#eeeed2"} />
            <CellLayerShape layer={{ ...base, key: `p${i}`, intensity: v }} x={i * S} y={0} cell={`c${i}`} {...(asset ? { asset } : {})} animationsOn={false} />
          </g>
        ))}
      </svg>
      <div className="muted tiny">Intensity 1 · 0.6 · 0.25{typeof spec.label === "string" ? ` — “${spec.label}”` : ""}</div>
    </div>
  );
}
