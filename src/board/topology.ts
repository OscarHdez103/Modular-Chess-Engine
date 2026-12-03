/**
 * Square-grid topology (spec §11). Supports arbitrary finite shapes (holes, masks, explicit cell
 * lists), wrapping edges, custom links (direction-labelled adjacency overrides / portals as
 * geometry), and *potential* cells inside `maxBounds` so boards can grow or shrink at runtime.
 *
 * The topology answers geometric questions only. Whether a cell currently exists, is blocked or
 * occupied is game state (src/state); see BoardView.
 *
 * Other topologies (hex, …) implement the same `Topology` interface; only "grid" exists today.
 */
import { EngineError } from "../core/errors.js";
import type { JsonObject } from "../core/json.js";
import type { Limits } from "../core/limits.js";

export type Coord = [number, number];
export type Vec = [number, number];

export interface InitialCell {
  id: string;
  coord: Coord;
  exists: boolean;
  color: string;
  tags: string[];
  terrain: string | null;
  blocked: boolean;
  owner: string | null;
  vars: Record<string, unknown>;
  portal: string | null;
  occupancy: { types?: string[]; tags?: string[]; players?: string[] } | null;
}

export interface Topology {
  readonly kind: string;
  /** Every potential cell, in canonical order (rank-major: y, then x). */
  readonly allCellIds: readonly string[];
  idAt(coord: Coord): string | undefined;
  coordOf(id: string): Coord | undefined;
  has(id: string): boolean;
  /** Geometric step: links first, then wrapping; undefined when leaving the potential area. */
  step(from: string, vector: Vec): string | undefined;
  initialCells(): InitialCell[];
  readonly bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

export function fileLabel(index: number): string {
  let n = index;
  let s = "";
  do {
    s = String.fromCharCode(97 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

export function fileIndex(label: string): number {
  let n = 0;
  for (const ch of label) n = n * 26 + (ch.charCodeAt(0) - 96);
  return n - 1;
}

type CellRefLike = string | [number, number];

export class GridTopology implements Topology {
  readonly kind = "grid";
  readonly width: number;
  readonly height: number;
  readonly bounds: { minX: number; minY: number; maxX: number; maxY: number };
  readonly wrapX: boolean;
  readonly wrapY: boolean;
  readonly allCellIds: string[] = [];
  private readonly byCoord = new Map<string, string>();
  private readonly byId = new Map<string, Coord>();
  private readonly links = new Map<string, string>();
  /** Longest extent along any axis minus one: the most steps an unlimited ray can take on this board. */
  get span(): number {
    if (this.spanCache !== undefined) return this.spanCache;
    let best = 0;
    const coords = [...this.byId.values()];
    const dims = coords[0]?.length ?? 0;
    for (let d = 0; d < dims; d++) {
      let lo = Infinity, hi = -Infinity;
      for (const c of coords) {
        lo = Math.min(lo, c[d]!);
        hi = Math.max(hi, c[d]!);
      }
      best = Math.max(best, hi - lo);
    }
    return (this.spanCache = best);
  }
  private spanCache: number | undefined;

  get hasLinks(): boolean {
    return this.links.size > 0;
  }
  private readonly initial: InitialCell[] = [];

  constructor(def: JsonObject, limits: Limits) {
    const dims = def.dimensions as { width: number; height: number };
    this.width = dims.width;
    this.height = dims.height;
    const mb = (def.maxBounds as GridTopology["bounds"] | undefined) ?? { minX: 0, minY: 0, maxX: this.width - 1, maxY: this.height - 1 };
    this.bounds = mb;
    const count = (mb.maxX - mb.minX + 1) * (mb.maxY - mb.minY + 1);
    if (count > limits.boardCells) throw new EngineError("board.too-large", `Board has ${count} potential cells; the limit is ${limits.boardCells}.`);
    const wrap = (def.wrap ?? {}) as { x?: boolean; y?: boolean };
    this.wrapX = !!wrap.x;
    this.wrapY = !!wrap.y;

    const cs = (def.coordinateSystem ?? {}) as { type?: string; fileLabels?: string[]; rankLabels?: string[] };
    const numeric = cs.type === "numeric";
    const defaultId = (x: number, y: number) => {
      if (numeric) return `${x},${y}`;
      const f = cs.fileLabels?.[x - mb.minX] ?? (x >= 0 ? fileLabel(x) : `f${x}`);
      const r = cs.rankLabels?.[y - mb.minY] ?? String(y + 1);
      return `${f}${r}`;
    };

    // Custom IDs from the cells list.
    const cellsList = (def.cells ?? []) as { at: CellRefLike; id?: string }[];
    const customIds = new Map<string, string>();
    const resolveDefault = (ref: CellRefLike): Coord => {
      if (Array.isArray(ref)) return ref;
      for (let y = mb.minY; y <= mb.maxY; y++) for (let x = mb.minX; x <= mb.maxX; x++) if (defaultId(x, y) === ref) return [x, y];
      throw new EngineError("board.unknown-cell", `Board "${def.name}" refers to unknown cell "${ref}".`);
    };
    for (const c of cellsList) if (c.id) customIds.set(key(resolveDefault(c.at)), c.id);

    for (let y = mb.minY; y <= mb.maxY; y++) {
      for (let x = mb.minX; x <= mb.maxX; x++) {
        const id = customIds.get(key([x, y])) ?? defaultId(x, y);
        if (this.byId.has(id)) throw new EngineError("board.duplicate-cell-id", `Board "${def.name}" has two cells named "${id}".`);
        this.byCoord.set(key([x, y]), id);
        this.byId.set(id, [x, y]);
        this.allCellIds.push(id);
      }
    }

    // Shape: which potential cells exist initially.
    const shape = (def.shape ?? {}) as { excludedCells?: CellRefLike[]; includedCells?: CellRefLike[]; mask?: string[]; inactiveCells?: CellRefLike[] };
    const inBox = (x: number, y: number) => x >= 0 && y >= 0 && x < this.width && y < this.height;
    let exists = (x: number, y: number) => inBox(x, y);
    if (shape.mask) {
      const rows = shape.mask;
      if (rows.length !== this.height) throw new EngineError("board.mask", `Mask of board "${def.name}" has ${rows.length} rows; expected ${this.height}.`);
      exists = (x, y) => {
        if (!inBox(x, y)) return false;
        const ch = rows[this.height - 1 - y]![x];
        return ch !== undefined && ch !== "." && ch !== " ";
      };
    }
    if (shape.includedCells) {
      const inc = new Set(shape.includedCells.map((r) => key(this.resolve(r))));
      const prev = exists;
      exists = (x, y) => inc.has(key([x, y])) && (shape.mask ? prev(x, y) : true);
    }
    const excluded = new Set([...(shape.excludedCells ?? []), ...(shape.inactiveCells ?? [])].map((r) => key(this.resolve(r))));

    const props = new Map<string, { color?: string; tags?: string[]; terrain?: string; blocked?: boolean; owner?: string; vars?: Record<string, unknown>; portal?: string | [number, number] | null; occupancy?: InitialCell["occupancy"] }>();
    for (const c of cellsList) props.set(key(this.resolve(c.at)), c as never);
    const checkered = def.cellColors !== "none";

    for (const id of this.allCellIds) {
      const [x, y] = this.byId.get(id)!;
      const p = props.get(key([x, y])) ?? {};
      this.initial.push({
        id,
        coord: [x, y],
        exists: exists(x, y) && !excluded.has(key([x, y])),
        color: p.color ?? (checkered ? ((x + y) % 2 === 0 ? "dark" : "light") : "none"),
        tags: p.tags ?? [],
        terrain: p.terrain ?? null,
        blocked: p.blocked ?? false,
        owner: p.owner ?? null,
        vars: p.vars ?? {},
        portal: null,
        occupancy: p.occupancy ?? null,
      });
    }

    for (const c of cellsList as { at: CellRefLike; portal?: CellRefLike | null }[]) {
      if (c.portal === undefined || c.portal === null) continue;
      const from = this.idAt(this.resolve(c.at))!;
      const cell = this.initial.find((x) => x.id === from)!;
      cell.portal = this.idAt(this.resolve(c.portal))!;
    }
    for (const l of (def.links ?? []) as { from: CellRefLike; to: CellRefLike; vector: Vec; bidirectional?: boolean }[]) {
      const from = this.idAt(this.resolve(l.from))!;
      const to = this.idAt(this.resolve(l.to))!;
      this.links.set(linkKey(from, l.vector), to);
      if (l.bidirectional !== false) this.links.set(linkKey(to, [-l.vector[0], -l.vector[1]]), from);
    }
  }

  /** Resolves a CellRef (ID or coordinate) to a coordinate, throwing for unknown cells. */
  resolve(ref: CellRefLike): Coord {
    if (Array.isArray(ref)) {
      if (!this.byCoord.has(key(ref))) throw new EngineError("board.unknown-cell", `Coordinate [${ref.join(", ")}] is outside the board.`);
      return ref;
    }
    const c = this.byId.get(ref);
    if (!c) throw new EngineError("board.unknown-cell", `Unknown cell "${ref}".`);
    return c;
  }
  resolveId(ref: CellRefLike): string {
    return this.idAt(this.resolve(ref))!;
  }

  idAt(coord: Coord): string | undefined {
    const g = this.grid;
    if (g) {
      const x = coord[0] - g.minX;
      const y = coord[1] - g.minY;
      if (x < 0 || y < 0 || x >= g.w || y >= g.h || !Number.isInteger(x) || !Number.isInteger(y)) return undefined;
      return g.ids[x * g.h + y];
    }
    return this.byCoord.get(key(coord));
  }
  /** Dense lookup table for 2-D coordinates (built lazily; boards are bounded by limits). */
  private get grid(): { minX: number; minY: number; w: number; h: number; ids: (string | undefined)[] } | null {
    if (this.gridCache !== undefined) return this.gridCache;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const c of this.byId.values()) {
      if (c.length !== 2) return (this.gridCache = null);
      minX = Math.min(minX, c[0]); maxX = Math.max(maxX, c[0]);
      minY = Math.min(minY, c[1]); maxY = Math.max(maxY, c[1]);
    }
    const w = maxX - minX + 1;
    const h = maxY - minY + 1;
    if (!Number.isFinite(w) || w * h > 1_000_000) return (this.gridCache = null);
    const ids: (string | undefined)[] = new Array(w * h);
    for (const [id, c] of this.byId) ids[(c[0] - minX) * h + (c[1] - minY)] = id;
    return (this.gridCache = { minX, minY, w, h, ids });
  }
  private gridCache: { minX: number; minY: number; w: number; h: number; ids: (string | undefined)[] } | null | undefined = undefined;
  coordOf(id: string): Coord | undefined {
    return this.byId.get(id);
  }
  has(id: string): boolean {
    return this.byId.has(id);
  }
  initialCells(): InitialCell[] {
    return this.initial.map((c) => ({ ...c, coord: [...c.coord] as Coord, tags: [...c.tags], vars: { ...c.vars } }));
  }

  step(from: string, vector: Vec): string | undefined {
    const linked = this.links.get(linkKey(from, vector));
    if (linked) return linked;
    const c = this.byId.get(from);
    if (!c) return undefined;
    let x = c[0] + vector[0];
    let y = c[1] + vector[1];
    const b = this.bounds;
    if (this.wrapX) x = b.minX + ((((x - b.minX) % (b.maxX - b.minX + 1)) + (b.maxX - b.minX + 1)) % (b.maxX - b.minX + 1));
    if (this.wrapY) y = b.minY + ((((y - b.minY) % (b.maxY - b.minY + 1)) + (b.maxY - b.minY + 1)) % (b.maxY - b.minY + 1));
    return this.byCoord.get(key([x, y]));
  }
}

function key(c: Coord): string {
  return `${c[0]},${c[1]}`;
}
function linkKey(from: string, v: Vec): string {
  return `${from}|${v[0]},${v[1]}`;
}
