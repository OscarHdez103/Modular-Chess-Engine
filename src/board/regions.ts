/**
 * Board regions (spec §11): named, reusable sets of cells. Region primitives are registered with
 * the content layer (schemas) and evaluated here. Automatic regions: all, rank_N (1-based),
 * file_<label>, light, dark, corners, center.
 */
import { EngineError } from "../core/errors.js";
import type { ContentExtensions, PrimitiveSchema } from "../content/extensions.js";
import { fileIndex, type GridTopology } from "./topology.js";

const cellRef = { anyOf: [{ type: "string" }, { type: "array", items: { type: "integer" }, minItems: 2, maxItems: 2 }] };
const regionRef = { anyOf: [{ type: "string", description: "Name of another region." }, { type: "object", required: ["type"] }], "x-primitive-inline": "region" };

export const REGION_PRIMITIVES: PrimitiveSchema[] = [
  {
    type: "rank",
    description: "All cells of a rank (row). Ranks are numbered from 1 at y = 0.",
    schema: { type: "object", required: ["type", "rank"], additionalProperties: false, properties: { type: { const: "rank" }, rank: { type: "integer", minimum: 1 } } },
  },
  {
    type: "file",
    description: 'All cells of a file (column), by letter ("e") or 1-based number.',
    schema: { type: "object", required: ["type", "file"], additionalProperties: false, properties: { type: { const: "file" }, file: { anyOf: [{ type: "string" }, { type: "integer", minimum: 1 }] } } },
  },
  {
    type: "diagonal",
    description: 'The diagonal through a cell: "main" (↗) or "anti" (↖).',
    schema: { type: "object", required: ["type", "through"], additionalProperties: false, properties: { type: { const: "diagonal" }, through: cellRef, direction: { enum: ["main", "anti"], default: "main" } } },
  },
  {
    type: "cells",
    description: "An explicit list of cells.",
    schema: { type: "object", required: ["type", "cells"], additionalProperties: false, properties: { type: { const: "cells" }, cells: { type: "array", items: cellRef } } },
  },
  {
    type: "rect",
    description: "All cells in the rectangle spanned by two corner cells (inclusive).",
    schema: { type: "object", required: ["type", "from", "to"], additionalProperties: false, properties: { type: { const: "rect" }, from: cellRef, to: cellRef } },
  },
  {
    type: "union",
    description: "Cells in any of the listed regions.",
    schema: { type: "object", required: ["type", "regions"], additionalProperties: false, properties: { type: { const: "union" }, regions: { type: "array", items: regionRef } } },
  },
  {
    type: "intersection",
    description: "Cells in all of the listed regions.",
    schema: { type: "object", required: ["type", "regions"], additionalProperties: false, properties: { type: { const: "intersection" }, regions: { type: "array", items: regionRef } } },
  },
  {
    type: "difference",
    description: "Cells of `base` that are not in any of `subtract`.",
    schema: { type: "object", required: ["type", "base", "subtract"], additionalProperties: false, properties: { type: { const: "difference" }, base: regionRef, subtract: { type: "array", items: regionRef } } },
  },
];

export function registerRegionPrimitives(ext: ContentExtensions): void {
  for (const p of REGION_PRIMITIVES) ext.registerPrimitive("region", { ...p, status: "implemented" });
}

type RegionDef = string | ({ type: string } & Record<string, unknown>);

/** Computes region memberships for a board. Static: based on potential cells. */
export class RegionTable {
  private readonly cache = new Map<string, ReadonlySet<string>>();
  private readonly computing = new Set<string>();
  private readonly cellRegions = new Map<string, string[]>();

  constructor(
    private readonly topo: GridTopology,
    private readonly defs: Record<string, RegionDef>,
    private readonly initiallyExisting: ReadonlySet<string>,
  ) {}

  names(): string[] {
    const auto = ["all", "light", "dark", "corners", "center"];
    for (let y = this.topo.bounds.minY; y <= this.topo.bounds.maxY; y++) auto.push(`rank_${y + 1}`);
    for (let x = this.topo.bounds.minX; x <= this.topo.bounds.maxX; x++) {
      const id = this.topo.idAt([x, this.topo.bounds.minY]);
      if (id) auto.push(`file_${id.replace(/[0-9,-]+$/, "") || x + 1}`);
    }
    return [...new Set([...Object.keys(this.defs), ...auto])];
  }

  has(name: string): boolean {
    try {
      this.get(name);
      return true;
    } catch {
      return false;
    }
  }

  get(name: string): ReadonlySet<string> {
    const hit = this.cache.get(name);
    if (hit) return hit;
    if (this.computing.has(name)) throw new EngineError("region.cycle", `Region "${name}" is defined in terms of itself.`);
    this.computing.add(name);
    try {
      const def = this.defs[name];
      const set = def !== undefined ? this.evaluate(def) : this.automatic(name);
      this.cache.set(name, set);
      return set;
    } finally {
      this.computing.delete(name);
    }
  }

  /** Region names containing a cell (named + rank/file automatic ones). */
  regionsOf(cellId: string): string[] {
    let r = this.cellRegions.get(cellId);
    if (!r) {
      // Invalid regions (reported at load time) are skipped rather than breaking lookups.
      r = this.names().filter((n) => {
        try {
          return this.get(n).has(cellId);
        } catch {
          return false;
        }
      });
      this.cellRegions.set(cellId, r);
    }
    return r;
  }

  private automatic(name: string): ReadonlySet<string> {
    const t = this.topo;
    const all = t.allCellIds;
    if (name === "all") return new Set(all);
    if (name === "light" || name === "dark") {
      return new Set(all.filter((id) => {
        const [x, y] = t.coordOf(id)!;
        return ((x + y) % 2 === 0 ? "dark" : "light") === name;
      }));
    }
    if (name === "corners") {
      const existing = all.filter((id) => this.initiallyExisting.has(id));
      const xs = existing.map((id) => t.coordOf(id)![0]);
      const ys = existing.map((id) => t.coordOf(id)![1]);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      return new Set([[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map((c) => t.idAt(c as [number, number])).filter((x): x is string => !!x));
    }
    if (name === "center") {
      const xs = t.width % 2 === 0 ? [t.width / 2 - 1, t.width / 2] : [(t.width - 1) / 2];
      const ys = t.height % 2 === 0 ? [t.height / 2 - 1, t.height / 2] : [(t.height - 1) / 2];
      return new Set(xs.flatMap((x) => ys.map((y) => t.idAt([x, y]))).filter((x): x is string => !!x));
    }
    let m = /^rank_(\d+)$/.exec(name);
    if (m) return this.evaluate({ type: "rank", rank: Number(m[1]) });
    m = /^file_([a-z]+|\d+)$/.exec(name);
    if (m) return this.evaluate({ type: "file", file: /^\d+$/.test(m[1]!) ? Number(m[1]) : m[1]! });
    throw new EngineError("region.unknown", `Unknown region "${name}". Known regions: ${this.names().join(", ")}.`);
  }

  private evaluate(def: RegionDef): ReadonlySet<string> {
    if (typeof def === "string") return this.get(def);
    const t = this.topo;
    const all = t.allCellIds;
    const coord = (id: string) => t.coordOf(id)!;
    switch (def.type) {
      case "rank": {
        const y = (def.rank as number) - 1;
        return new Set(all.filter((id) => coord(id)[1] === y));
      }
      case "file": {
        const f = def.file;
        const x = typeof f === "number" ? f - 1 : fileIndex(f as string);
        return new Set(all.filter((id) => coord(id)[0] === x));
      }
      case "diagonal": {
        const [cx, cy] = t.resolve(def.through as string);
        const anti = def.direction === "anti";
        return new Set(all.filter((id) => {
          const [x, y] = coord(id);
          return anti ? x + y === cx + cy : x - y === cx - cy;
        }));
      }
      case "cells":
        return new Set((def.cells as (string | [number, number])[]).map((c) => t.resolveId(c)));
      case "rect": {
        const [ax, ay] = t.resolve(def.from as string);
        const [bx, by] = t.resolve(def.to as string);
        return new Set(all.filter((id) => {
          const [x, y] = coord(id);
          return x >= Math.min(ax, bx) && x <= Math.max(ax, bx) && y >= Math.min(ay, by) && y <= Math.max(ay, by);
        }));
      }
      case "union": {
        const out = new Set<string>();
        for (const r of def.regions as RegionDef[]) for (const c of this.evaluate(r)) out.add(c);
        return out;
      }
      case "intersection": {
        const sets = (def.regions as RegionDef[]).map((r) => this.evaluate(r));
        if (sets.length === 0) return new Set();
        return new Set([...sets[0]!].filter((c) => sets.every((s) => s.has(c))));
      }
      case "difference": {
        const base = this.evaluate(def.base as RegionDef);
        const subs = (def.subtract as RegionDef[]).map((r) => this.evaluate(r));
        return new Set([...base].filter((c) => !subs.some((s) => s.has(c))));
      }
    }
    throw new EngineError("region.unknown-type", `Unknown region type "${def.type}".`);
  }
}
