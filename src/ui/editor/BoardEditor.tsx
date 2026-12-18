/**
 * Board editor (spec §31 "Board editor"): dimensions, painting cells in and out (holes, any
 * shape), regions, terrain, blocked cells, colours, portal links, per-cell properties, coordinate
 * labels, zoom (the view scrolls to pan) and shape validation. Edits keep the board's own shape
 * representation (mask, included or excluded cells) and every other field.
 */
import { useMemo, useState } from "react";
import type { JsonObject, JsonValue } from "../../core/json.js";
import { fileIndex, fileLabel } from "../../board/topology.js";
import { ObjectFields, type FormContext } from "./form.js";
import { boardRegions, playersAssigning, regionUsers } from "./RegionsPanel.js";
import { DEFINITION_SCHEMAS } from "../../content/schema/definitions.js";
import { CellLayerShape, customCellColor, staticCellLayers } from "../cell-appearance.js";

type Tool = "select" | "cells" | "region" | "terrain" | "blocked" | "color" | "portal";
type CellRef = string | [number, number];
type CellEntry = JsonObject & { at: CellRef };

const TOOLS: { key: Tool; label: string; icon: string; help: string }[] = [
  { key: "select", label: "Inspect", icon: "🔍", help: "Click a cell to see and edit its properties." },
  { key: "cells", label: "Cells", icon: "▦", help: "Click or drag to add or remove cells (holes)." },
  { key: "region", label: "Region", icon: "🟦", help: "Paint the cells of a named region." },
  { key: "terrain", label: "Terrain", icon: "⛰", help: "Paint a terrain name onto cells (readable as $cell.terrain)." },
  { key: "blocked", label: "Blocked", icon: "⛔", help: "Blocked cells exist but nothing can enter them." },
  { key: "color", label: "Colour", icon: "🎨", help: "Paint a display colour." },
  { key: "portal", label: "Portal", icon: "🌀", help: "Click a cell, then its destination." },
];

const keyOf = (x: number, y: number) => `${x},${y}`;

export function BoardEditor({ value, onChange, ctx }: { value: JsonObject; onChange(v: JsonObject): void; ctx: FormContext }) {
  const dims = (value.dimensions ?? { width: 8, height: 8 }) as { width: number; height: number };
  const W = dims.width;
  const H = dims.height;
  const numeric = (value.coordinateSystem as { type?: string } | undefined)?.type === "numeric";
  const name = (x: number, y: number) => (numeric ? `${x},${y}` : `${fileLabel(x)}${y + 1}`);
  const parse = (r: unknown): [number, number] | null => {
    if (Array.isArray(r)) return [Number(r[0]), Number(r[1])];
    if (typeof r !== "string") return null;
    const m = /^([a-z]+)(\d+)$/.exec(r);
    if (m) return [fileIndex(m[1]!), Number(m[2]) - 1];
    const n = /^(-?\d+),(-?\d+)$/.exec(r);
    return n ? [Number(n[1]), Number(n[2])] : null;
  };
  const refFor = (x: number, y: number): CellRef => (W <= 26 && !numeric ? name(x, y) : [x, y]);

  const shape = (value.shape ?? {}) as { mask?: string[]; excludedCells?: unknown[]; includedCells?: unknown[]; inactiveCells?: unknown[] };
  const exists = useMemo(() => {
    const set = new Set<string>();
    if (shape.mask) shape.mask.forEach((row, i) => [...row].forEach((ch, x) => ch !== "." && ch !== " " && set.add(keyOf(x, H - 1 - i))));
    else if (shape.includedCells) for (const c of shape.includedCells) { const p = parse(c); if (p) set.add(keyOf(...p)); }
    else {
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) set.add(keyOf(x, y));
      for (const c of shape.excludedCells ?? []) { const p = parse(c); if (p) set.delete(keyOf(...p)); }
    }
    return set;
  }, [value.shape, W, H]); // eslint-disable-line react-hooks/exhaustive-deps

  const cells = (value.cells ?? []) as CellEntry[];
  const cellAt = useMemo(() => {
    const m = new Map<string, CellEntry>();
    for (const c of cells) { const p = parse(c.at); if (p) m.set(keyOf(...p), c); }
    return m;
  }, [value.cells]); // eslint-disable-line react-hooks/exhaustive-deps
  const regions = (value.regions ?? {}) as Record<string, JsonObject>;

  const [tool, setTool] = useState<Tool>("select");
  const [zoom, setZoom] = useState(1);
  const [sel, setSel] = useState<[number, number] | null>(null);
  const [region, setRegion] = useState<string>(Object.keys(regions).find((r) => regions[r]!.type === "cells") ?? Object.keys(regions)[0] ?? "");
  const [terrain, setTerrain] = useState("water");
  const [color, setColor] = useState("#6a8caf");
  const [portalFrom, setPortalFrom] = useState<[number, number] | null>(null);
  const [painting, setPainting] = useState<null | boolean>(null);
  const ro = ctx.readOnly;

  /** Cells a region covers on this board (only for simple primitives; others are listed by name). */
  const regionCells = (r: JsonObject | undefined): Set<string> => {
    const out = new Set<string>();
    if (!r) return out;
    if (r.type === "cells") for (const c of (r.cells ?? []) as unknown[]) { const p = parse(c); if (p) out.add(keyOf(...p)); }
    if (r.type === "rank") for (let x = 0; x < W; x++) out.add(keyOf(x, Number(r.rank) - 1));
    if (r.type === "file") { const f = typeof r.file === "number" ? r.file - 1 : fileIndex(String(r.file)); for (let y = 0; y < H; y++) out.add(keyOf(f, y)); }
    if (r.type === "rect") {
      const a = parse(r.from);
      const b = parse(r.to);
      if (a && b) for (let x = Math.min(a[0], b[0]); x <= Math.max(a[0], b[0]); x++) for (let y = Math.min(a[1], b[1]); y <= Math.max(a[1], b[1]); y++) out.add(keyOf(x, y));
    }
    return out;
  };
  // Every region (named of any type, or automatic) resolved on this board, for display.
  const br = useMemo(() => boardRegions(value), [value]);
  const shownRegion = useMemo(() => {
    if (regions[region]?.type === "cells" || !br || !region) return regionCells(regions[region]);
    const out = new Set<string>();
    for (const id of br.cells(region)) { const c = br.topo.coordOf(id); if (c) out.add(keyOf(c[0] - br.topo.bounds.minX, c[1] - br.topo.bounds.minY)); }
    return out;
  }, [region, value, br]); // eslint-disable-line react-hooks/exhaustive-deps
  const addRegionOf = (base: string, def: JsonObject) => {
    let n = base;
    for (let i = 2; regions[n]; i++) n = `${base}_${i}`;
    onChange({ ...value, regions: { ...regions, [n]: def } });
    setRegion(n);
  };
  /** Turns any region into an explicit cell list, so single cells can be added or removed. */
  const toCells = () => {
    const cells = [...shownRegion].map((k) => refFor(...(k.split(",").map(Number) as [number, number])));
    onChange({ ...value, regions: { ...regions, [region]: { type: "cells", cells: cells as JsonValue[] } } });
  };

  // ── edits ──
  const setShape = (next: Set<string>) => {
    let s: JsonObject;
    if (shape.mask) {
      const rows: string[] = [];
      for (let y = H - 1; y >= 0; y--) rows.push(Array.from({ length: W }, (_, x) => (next.has(keyOf(x, y)) ? "#" : ".")).join(""));
      s = { ...(value.shape as JsonObject), mask: rows };
    } else if (shape.includedCells) s = { ...(value.shape as JsonObject), includedCells: [...next].map((k) => refFor(...(k.split(",").map(Number) as [number, number]))) as JsonValue[] };
    else {
      const ex: JsonValue[] = [];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!next.has(keyOf(x, y))) ex.push([x, y]);
      const { excludedCells: _e, ...rest } = shape as JsonObject;
      s = ex.length ? { ...rest, excludedCells: ex } : rest;
    }
    const { shape: _s, ...v } = value;
    onChange(Object.keys(s).length ? { ...v, shape: s } : v);
  };
  const updateCell = (x: number, y: number, f: (c: CellEntry) => CellEntry | null) => {
    const k = keyOf(x, y);
    const cur = cellAt.get(k) ?? ({ at: refFor(x, y) } as CellEntry);
    const next = f({ ...cur });
    const others = cells.filter((c) => c !== cellAt.get(k));
    const keep = next && Object.keys(next).some((p) => p !== "at");
    const list = keep ? [...others, next!] : others;
    const { cells: _c, ...v } = value;
    onChange(list.length ? { ...v, cells: list as JsonValue[] } : v);
  };
  const setProp = (c: CellEntry, key: string, v: JsonValue | undefined): CellEntry => {
    const n = { ...c };
    if (v === undefined || v === false || v === "") delete n[key];
    else n[key] = v;
    return n;
  };

  const apply = (x: number, y: number, first: boolean) => {
    if (ro) return;
    const k = keyOf(x, y);
    switch (tool) {
      case "select":
        if (first) setSel([x, y]);
        break;
      case "cells": {
        const on = painting ?? !exists.has(k);
        if (first) setPainting(on);
        const n = new Set(exists);
        if (on) n.add(k);
        else n.delete(k);
        if (n.size !== exists.size) setShape(n);
        break;
      }
      case "region": {
        const r = regions[region];
        if (!r || r.type !== "cells") return;
        const list = ((r.cells ?? []) as unknown[]).filter((c) => { const p = parse(c); return !p || keyOf(...p) !== k; });
        const on = painting ?? !shownRegion.has(k);
        if (first) setPainting(on);
        onChange({ ...value, regions: { ...regions, [region]: { ...r, cells: (on ? [...list, refFor(x, y)] : list) as JsonValue[] } } });
        break;
      }
      case "terrain":
      case "blocked":
      case "color": {
        const cur = cellAt.get(k);
        const val: JsonValue = tool === "terrain" ? terrain : tool === "color" ? color : true;
        const on = painting ?? cur?.[tool] !== val;
        if (first) setPainting(on);
        updateCell(x, y, (c) => setProp(c, tool, on ? val : undefined));
        break;
      }
      case "portal":
        if (!first) return;
        if (!portalFrom) setPortalFrom([x, y]);
        else {
          const [fx, fy] = portalFrom;
          updateCell(fx, fy, (c) => setProp(c, "portal", fx === x && fy === y ? undefined : refFor(x, y)));
          setPortalFrom(null);
        }
        break;
    }
  };

  const resize = (w: number, h: number) => onChange({ ...value, dimensions: { width: Math.max(1, Math.min(128, w)), height: Math.max(1, Math.min(128, h)) } });
  const addRegion = () => {
    let n = "region";
    for (let i = 2; regions[n]; i++) n = `region_${i}`;
    onChange({ ...value, regions: { ...regions, [n]: { type: "cells", cells: [] } } });
    setRegion(n);
    setTool("region");
  };

  // ── validation ──
  const problems: string[] = [];
  if (!exists.size) problems.push("The board has no cells.");
  if (shape.mask && (shape.mask.length !== H || shape.mask.some((r) => r.length !== W))) problems.push(`The mask is not ${W}×${H} (rows × columns must match the dimensions).`);
  const isolated = [...exists].filter((k) => {
    const [x, y] = k.split(",").map(Number) as [number, number];
    return ![-1, 0, 1].some((dx) => [-1, 0, 1].some((dy) => (dx || dy) && exists.has(keyOf(x + dx, y + dy))));
  });
  if (isolated.length) problems.push(`${isolated.length} cell(s) have no neighbour (${isolated.slice(0, 4).map((k) => name(...(k.split(",").map(Number) as [number, number]))).join(", ")}).`);
  const components = countComponents(exists);
  if (components > 1) problems.push(`The board is split into ${components} separate parts (allowed, but pieces cannot move between them without portals or leaps).`);
  for (const c of cells) if (!parse(c.at) || !exists.has(keyOf(...parse(c.at)!))) problems.push(`Cell properties at ${JSON.stringify(c.at)} refer to a cell that does not exist.`);

  const S = 40;
  const appearanceDefs = ((value.cellAppearances ?? []) as string[]).map((id) => ctx.lookup(id) as JsonObject | undefined);
  const pts = (x: number, y: number) => [x * S, (H - 1 - y) * S] as const;
  const selCell = sel ? cellAt.get(keyOf(...sel)) : undefined;
  return (
    <div className="ed-board" data-testid="board-editor" onPointerUp={() => setPainting(null)} onPointerLeave={() => setPainting(null)}>
      <div className="ed-board-bar">
        <div className="ed-ctl inline">
          <span>Size</span>
          <input type="number" aria-label="Width" min={1} max={128} readOnly={ro} value={W} onChange={(e) => resize(Number(e.target.value), H)} />×
          <input type="number" aria-label="Height" min={1} max={128} readOnly={ro} value={H} onChange={(e) => resize(W, Number(e.target.value))} />
        </div>
        <div className="seg wrap" role="toolbar" aria-label="Board tools">
          {TOOLS.map((t) => (
            <button key={t.key} aria-selected={tool === t.key} title={t.help} disabled={ro && t.key !== "select" && t.key !== "region"} onClick={() => { setTool(t.key); setPortalFrom(null); }} data-tool={t.key}>
              {t.icon} {t.label}
            </button>
          ))}
        </div>
        <div className="ed-zoom">
          <button className="ed-mini" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.3, z / 1.25))}>−</button>
          <span className="muted small">{Math.round(zoom * 100)}%</span>
          <button className="ed-mini" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(3, z * 1.25))}>＋</button>
        </div>
      </div>
      <div className="ed-board-sub">
        {tool === "region" && (
          <>
            <select value={region} onChange={(e) => setRegion(e.target.value)} aria-label="Region">
              {Object.keys(regions).length === 0 && <option value="">(no regions)</option>}
              {Object.entries(regions).map(([n, r]) => <option key={n} value={n}>{n}{r.type !== "cells" ? ` (${String(r.type)})` : ""}</option>)}
              {br && <optgroup label="Automatic (shown only)">{br.names.filter((n) => !regions[n]).map((n) => <option key={n} value={n}>{n}</option>)}</optgroup>}
            </select>
            {!ro && <button className="btn-secondary btn-sm" onClick={addRegion}>＋ New region</button>}
            {!ro && sel && <button className="btn-secondary btn-sm" title="A region of the selected cell's row" onClick={() => addRegionOf(`row_${sel[1] + 1}`, { type: "rank", rank: sel[1] + 1 })}>＋ Row of {name(...sel)}</button>}
            {!ro && sel && <button className="btn-secondary btn-sm" title="A region of the selected cell's column" onClick={() => addRegionOf(`column_${numeric ? sel[0] + 1 : fileLabel(sel[0])}`, { type: "file", file: numeric ? sel[0] + 1 : fileLabel(sel[0]) })}>＋ Column of {name(...sel)}</button>}
            {!ro && region && regions[region] && regions[region]!.type !== "cells" && <button className="btn-ghost btn-sm" title="Convert to an explicit cell list, then click cells to add or remove them" onClick={toCells}>Edit cell by cell</button>}
            {!ro && region && !regions[region] && br?.names.includes(region) && <button className="btn-ghost btn-sm" title="Copy this automatic region as an editable cell list" onClick={() => addRegionOf(`${region}_custom`, { type: "cells", cells: [...shownRegion].map((k) => refFor(...(k.split(",").map(Number) as [number, number]))) as JsonValue[] })}>Copy as editable</button>}
            {region && !ro && (
              <input className="ed-rename" aria-label="Region name" defaultValue={region} key={region} onBlur={(e) => {
                const n = e.target.value.replace(/[^A-Za-z0-9_]/g, "_");
                if (!n || n === region || regions[n]) return;
                const next = Object.fromEntries(Object.entries(regions).map(([k, v]) => [k === region ? n : k, v]));
                onChange({ ...value, regions: next });
                setRegion(n);
              }} />
            )}
          </>
        )}
        {tool === "terrain" && <label className="ed-ctl inline"><span>Terrain</span><input value={terrain} onChange={(e) => setTerrain(e.target.value)} list="ed-terrains" /><datalist id="ed-terrains">{[...new Set(cells.map((c) => String(c.terrain ?? "")).filter(Boolean)), "water", "forest", "mountain", "lava"].map((t) => <option key={t} value={t} />)}</datalist></label>}
        {tool === "color" && <label className="ed-ctl inline"><span>Colour</span><input type="color" value={color} onChange={(e) => setColor(e.target.value)} /></label>}
        {tool === "portal" && <span className="muted small">{portalFrom ? `From ${name(...portalFrom)}: click the destination (or the same cell to remove).` : "Click the portal's cell."}</span>}
        <span className="muted small ed-tool-help">{TOOLS.find((t) => t.key === tool)?.help}</span>
      </div>
      {tool === "region" && region && <RegionInfo name={region} count={shownRegion.size} ctx={ctx} def={regions[region]} />}
      {/* At 100 % or less the board fits the width; zoomed in, Shift+wheel scrolls sideways. */}
      <div className="ed-board-view" onWheel={(e) => { if (e.shiftKey && e.deltaY && e.currentTarget.scrollWidth > e.currentTarget.clientWidth) { e.currentTarget.scrollLeft += e.deltaY; } }}>
        <svg width={(W * S + 24) * zoom} height={(H * S + 24) * zoom} viewBox={`-20 0 ${W * S + 24} ${H * S + 24}`} className={`ed-board-svg${zoom <= 1 ? " fit" : ""}`} role="grid" aria-label="Board">
          {Array.from({ length: W * H }, (_, i) => {
            const x = i % W;
            const y = Math.floor(i / W);
            const k = keyOf(x, y);
            const [px, py] = pts(x, y);
            const c = cellAt.get(k);
            const on = exists.has(k);
            const light = (x + y) % 2 === 1;
            return (
              <g
                key={k}
                data-cell={name(x, y)}
                data-exists={on}
                onPointerDown={(e) => { (e.target as Element).releasePointerCapture?.((e as unknown as PointerEvent).pointerId); apply(x, y, true); }}
                onPointerEnter={(e) => e.buttons === 1 && painting !== null && apply(x, y, false)}
              >
                <title>{`${name(x, y)}  [${x}, ${y}]${c?.terrain ? ` · ${String(c.terrain)}` : ""}${c?.blocked ? " · blocked" : ""}${c?.portal ? ` · portal → ${JSON.stringify(c.portal)}` : ""}`}</title>
                <rect x={px} y={py} width={S} height={S} fill={on ? (customCellColor(typeof c?.color === "string" ? c.color : null) ?? (value.cellColors === "none" ? "#c8c2b4" : light ? "#eeeed2" : "#769656")) : "transparent"} stroke={on ? "none" : "rgba(255,255,255,.12)"} strokeDasharray={on ? undefined : "3 3"} />
                {on && staticCellLayers(appearanceDefs, { id: name(x, y), terrain: c?.terrain, tags: c?.tags, blocked: c?.blocked }).map((l) => (
                  <g key={l.key} transform={`translate(${px} ${py}) scale(${S / 100})`}><CellLayerShape layer={l} x={0} y={0} cell={name(x, y)} animationsOn={false} /></g>
                ))}
                {on && shownRegion.has(k) && tool === "region" && <rect x={px + 2} y={py + 2} width={S - 4} height={S - 4} fill="#4aa3ff" opacity={0.42} />}
                {on && c?.terrain ? <text x={px + S / 2} y={py + S / 2 + 5} textAnchor="middle" fontSize={14}>{terrainIcon(String(c.terrain))}</text> : null}
                {on && c?.blocked ? <path d={`M${px + 8} ${py + 8}L${px + S - 8} ${py + S - 8}M${px + S - 8} ${py + 8}L${px + 8} ${py + S - 8}`} stroke="#8a1c1c" strokeWidth={4} /> : null}
                {on && c?.portal ? <circle cx={px + S / 2} cy={py + S / 2} r={9} fill="none" stroke="#9b59d0" strokeWidth={3} /> : null}
                {sel && sel[0] === x && sel[1] === y && <rect x={px + 1.5} y={py + 1.5} width={S - 3} height={S - 3} fill="none" stroke="#f4d23c" strokeWidth={3} />}
                {portalFrom && portalFrom[0] === x && portalFrom[1] === y && <rect x={px + 1.5} y={py + 1.5} width={S - 3} height={S - 3} fill="none" stroke="#9b59d0" strokeWidth={3} />}
              </g>
            );
          })}
          {cells.filter((c) => c.portal).map((c, i) => {
            const a = parse(c.at);
            const b = parse(c.portal);
            if (!a || !b) return null;
            const [ax, ay] = pts(...a);
            const [bx, by] = pts(...b);
            return <line key={`p${i}`} x1={ax + S / 2} y1={ay + S / 2} x2={bx + S / 2} y2={by + S / 2} stroke="#9b59d0" strokeWidth={2} strokeDasharray="5 4" pointerEvents="none" />;
          })}
          {Array.from({ length: W }, (_, x) => <text key={`f${x}`} x={x * S + S / 2} y={H * S + 16} textAnchor="middle" fontSize={12} fill="#aaa">{numeric ? x : fileLabel(x)}</text>)}
          {Array.from({ length: H }, (_, y) => <text key={`r${y}`} x={-10} y={(H - 1 - y) * S + S / 2 + 4} textAnchor="middle" fontSize={12} fill="#aaa">{numeric ? y : y + 1}</text>)}
        </svg>
      </div>
      <div className="ed-board-foot">
        <span className="muted small">{exists.size} cells · {W}×{H}{Object.keys(regions).length ? ` · ${Object.keys(regions).length} region(s)` : ""}</span>
        {problems.length === 0 ? <span className="ok small">✓ Shape is valid</span> : <ul className="ed-diags">{problems.map((p, i) => <li key={i} className={p.includes("allowed") ? "warning" : "error"}>{p}</li>)}</ul>}
      </div>
      {sel && tool === "select" && (
        <div className="ed-cellprops" data-testid="cell-properties">
          <div className="ed-ov-h">Cell {name(...sel)} <span className="muted">[{sel[0]}, {sel[1]}]</span>{!exists.has(keyOf(...sel)) && <span className="ed-error inline">does not exist</span>}</div>
          <ObjectFields
            schema={(DEFINITION_SCHEMAS.board as unknown as { properties: { cells: { items: never } } }).properties.cells.items}
            value={selCell ?? ({ at: refFor(...sel) } as CellEntry)}
            onChange={(nv) => updateCell(sel[0], sel[1], () => nv as CellEntry)}
            ctx={ctx}
            skip={["at"]}
          />
        </div>
      )}
    </div>
  );
}

const terrainIcon = (t: string) => ({ water: "🌊", forest: "🌲", mountain: "⛰", lava: "🌋", ice: "🧊", sand: "🏜", swamp: "🪷" })[t] ?? "▪";

function countComponents(cells: Set<string>): number {
  const seen = new Set<string>();
  let n = 0;
  for (const c of cells) {
    if (seen.has(c)) continue;
    n++;
    const stack = [c];
    seen.add(c);
    while (stack.length) {
      const [x, y] = stack.pop()!.split(",").map(Number) as [number, number];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const k = keyOf(x + dx!, y + dy!);
        if (cells.has(k) && !seen.has(k)) (seen.add(k), stack.push(k));
      }
    }
  }
  return n;
}

/** Where a region is used: players mapping a role to it, rules naming it (directly or by role). */
function RegionInfo({ name, count, ctx, def }: { name: string; count: number; ctx: FormContext; def: JsonObject | undefined }) {
  const assigned = playersAssigning(ctx.registry, name);
  const roles = [...new Set(assigned.map((a) => a.role))];
  const users = [...new Set([name, ...roles].flatMap((n) => regionUsers(ctx.registry, n).map((u) => u.id)))];
  const label = (id: string) => String((ctx.lookup(id) as { name?: string } | undefined)?.name ?? id);
  return (
    <div className="ed-region-info small" data-testid="region-info">
      <span><b>{name}</b> · {count} cell{count === 1 ? "" : "s"} · {def ? (def.type === "cells" ? "explicit cells: click cells to add or remove" : `${String(def.type)} region (use “Edit cell by cell” to change single cells)`) : "automatic region"}</span>
      <span>
        Assigned as a role by: {assigned.length ? assigned.map((a) => <button key={a.id + a.role} className="link" onClick={() => ctx.openDefinition(a.id)}>{label(a.id)} ({a.role})</button>) : <span className="muted">no player</span>}
      </span>
      <span>
        Used by: {users.length ? users.slice(0, 6).map((id) => <button key={id} className="link" onClick={() => ctx.openDefinition(id)}>{label(id)}</button>) : <span className="muted">no rule names it{roles.length ? " or its roles" : ""}</span>}
      </span>
    </div>
  );
}
