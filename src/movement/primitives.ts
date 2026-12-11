/**
 * Built-in movement primitives: leap, ray, path, teleport, coordinated (castling-style moves of
 * several pieces) and multiStage.
 */
import { tagsMatch, type TagMatch } from "../core/tags.js";
import { fileIndex, type Vec } from "../board/topology.js";
import { EngineError } from "../core/errors.js";
import { isDynamic } from "../expressions/syntax.js";
import type { CellId } from "../state/types.js";
import { compileRule, isRefCell, resolveDestination, type CandidateInput, type MovementPrimitiveImpl, type MovementRegistry, type PrimitiveContext } from "./generator.js";
import type { CompiledRule } from "./types.js";

function tryEmit(rule: CompiledRule, ctx: PrimitiveContext, to: CellId, path: CellId[], steps: number, vector: Vec): void {
  const r = resolveDestination(rule, ctx, to, path);
  if (!r.ok) return;
  ctx.emit({ from: ctx.origin, to, path, steps, vector, captures: r.captures, occupant: r.occupant, occupantRelation: r.relation });
}

const unusable = (s: string) => s === "nonexistent" || s === "blocked" || s === "inaccessible";

/** Single jump by each vector. Intervening cells are ignored (that is what a leap is). */
export const leap: MovementPrimitiveImpl = {
  type: "leap",
  generate(rule, ctx) {
    for (const v of ctx.vectors) {
      const to = ctx.step(ctx.origin, v);
      if (!to || to === ctx.origin) continue;
      if (unusable(ctx.status(to))) continue;
      tryEmit(rule, ctx, to, [], 1, v);
    }
  },
};

/**
 * Repeated steps along each vector between minSteps and maxSteps.
 *  - stops at board edges; at holes unless path.jumpMissingCells
 *  - stops at blocked/inaccessible cells
 *  - occupied cells: counted as screens first (if configured), then a potential destination,
 *    then continue only if passThrough allows that relation (premove mode ignores blockers)
 *  - revisiting a cell (wrapped/cyclic boards) ends the ray; rayLength bounds it absolutely
 */
export const ray: MovementPrimitiveImpl = {
  type: "ray",
  generate(rule, ctx) {
    const min = ctx.intParam(rule.minSteps, 1);
    const base = rule.maxSteps === "unlimited" && rule.maxStepsDelta !== 0 ? ctx.world.topology.span : ctx.intParam(rule.maxSteps, 1);
    const max = Math.min(base + rule.maxStepsDelta, rule.maxStepsCap ?? Infinity, ctx.world.limits.rayLength);
    if (max < 1 || min > max) return;
    const screensNeeded = rule.path.screens?.count ?? 0;
    const premove = ctx.mode === "premoves";
    const passMin = premove ? 0 : ctx.passMin();
    for (const v of ctx.vectors) {
      if (v[0] === 0 && v[1] === 0) continue;
      let cur = ctx.origin;
      let steps = 0;
      let screens = 0;
      let passed = 0;
      const path: CellId[] = [];
      let visited: Set<CellId> | null = null;
      while (steps < max) {
        const next = ctx.step(cur, v);
        if (!next) break;
        steps++;
        if (next === ctx.origin) break;
        if (steps > 8) {
          visited ??= new Set([ctx.origin, ...path]);
          if (visited.has(next)) break;
          visited.add(next);
        } else if (path.includes(next)) break;
        const st = ctx.status(next);
        if (st === "nonexistent") {
          if (!rule.path.jumpMissingCells) break;
          cur = next;
          continue;
        }
        if (st === "blocked" || st === "inaccessible") break;
        if (st === "occupied" && !premove) {
          const occ = ctx.occupant(next)!;
          const rel = ctx.relationTo(occ);
          if (screens < screensNeeded) {
            if (!rule.path.screens!.relations.includes(rel)) break;
            screens++;
            path.push(next);
            cur = next;
            continue;
          }
          if (steps >= min && passed >= passMin) tryEmit(rule, ctx, next, path.slice(), steps, v);
          if (!rule.path.passThrough[rel] || !ctx.canPass(occ, passed)) break;
          passed++;
          path.push(next);
          cur = next;
          continue;
        }
        if (steps >= min && (premove || (screens >= screensNeeded && passed >= passMin))) tryEmit(rule, ctx, next, path.slice(), steps, v);
        path.push(next);
        cur = next;
      }
    }
  },
};

/** Fixed sequence of steps; intermediate cells must exist (unless jumpMissingCells) and be passable. */
export const pathPrimitive: MovementPrimitiveImpl = {
  type: "path",
  generate(rule, ctx) {
    const raw = (rule.raw.steps ?? []) as Vec[];
    const symmetry = (rule.raw.symmetry as string) ?? "none";
    const transforms: ((v: Vec) => Vec)[] = [(v) => v];
    if (symmetry === "mirror") transforms.push(([x, y]) => [-x, y]);
    if (symmetry === "rotate4" || symmetry === "rotate8") transforms.push(([x, y]) => [-y, x], ([x, y]) => [-x, -y], ([x, y]) => [y, -x]);
    if (symmetry === "rotate8") transforms.push(([x, y]) => [-x, y], ([x, y]) => [-y, -x], ([x, y]) => [x, -y], ([x, y]) => [y, x]);
    const seen = new Set<string>();
    for (const t of transforms) {
      const steps = raw.map((s) => ctx.absolute(t(s)));
      const key = JSON.stringify(steps);
      if (seen.has(key)) continue;
      seen.add(key);
      let cur = ctx.origin;
      const path: CellId[] = [];
      let ok = true;
      let passed = 0;
      for (let i = 0; i < steps.length; i++) {
        const next = ctx.step(cur, steps[i]!);
        if (!next) {
          ok = false;
          break;
        }
        const last = i === steps.length - 1;
        const st = ctx.status(next);
        if (!last) {
          if (st === "nonexistent" && !rule.path.jumpMissingCells) ok = false;
          else if (st === "blocked" || st === "inaccessible") ok = false;
          else if (st === "occupied" && ctx.mode !== "premoves") {
            const occ = ctx.occupant(next)!;
            if (!rule.path.passThrough[ctx.relationTo(occ)] || !ctx.canPass(occ, passed)) ok = false;
            else passed++;
          }
          if (!ok) break;
          path.push(next);
        } else if (unusable(st)) ok = false;
        cur = next;
      }
      if (ok && cur !== ctx.origin && (ctx.mode === "premoves" || passed >= ctx.passMin())) {
        const total: Vec = steps.reduce<Vec>((a, s) => [a[0] + s[0], a[1] + s[1]], [0, 0]);
        tryEmit(rule, ctx, cur, path.filter((c) => c !== cur), steps.length, total);
      }
    }
  },
};

/** Any cell of a region (role names resolve through the owner) or an expression's cell list. */
export const teleport: MovementPrimitiveImpl = {
  type: "teleport",
  generate(rule, ctx) {
    let cells: CellId[] = [];
    if (typeof rule.raw.region === "string") {
      const owner = ctx.piece.owner;
      const name = owner ? ctx.state.players[owner]?.regions[rule.raw.region] ?? rule.raw.region : rule.raw.region;
      const set = ctx.world.regionSet(name);
      if (!set) throw new EngineError("movement.region", `Teleport rule of "${ctx.piece.type}" uses unknown region "${name}".`);
      cells = ctx.world.topology.allCellIds.filter((c) => set.has(c));
    } else if (rule.raw.targets !== undefined) {
      const v = isDynamic(rule.raw.targets) ? ctx.evaluator.evaluate(rule.raw.targets, ctx.baseBindings) : rule.raw.targets;
      if (!Array.isArray(v)) throw new EngineError("movement.teleport", `Teleport targets of "${ctx.piece.type}" must be a list of cells.`);
      cells = v.map((c) => (isRefCell(c) ? c.id : typeof c === "string" ? c : Array.isArray(c) ? ctx.world.topology.idAt(c as [number, number]) ?? "" : ""));
    }
    const o = ctx.world.topology.coordOf(ctx.origin)!;
    for (const to of cells) {
      if (!to || to === ctx.origin) continue;
      if (unusable(ctx.status(to))) continue;
      const d = ctx.world.topology.coordOf(to)!;
      tryEmit(rule, ctx, to, [], 1, [d[0] - o[0], d[1] - o[1]]);
    }
  },
};

/**
 * Coordinated movement of the piece and a partner (castling, including Chess960 placements).
 *  - partner: first piece along `direction` (absolute) owned by the same player matching
 *    tags/types; requireUnmoved applies to both pieces
 *  - moverTo / partnerTo: target file (letter or 1-based number) on the mover's rank, or an
 *    offset from the mover's origin
 *  - every cell spanned by the four squares must be empty except the two pieces
 *  - requireUnthreatened: the mover's origin, the cells it crosses and its destination must not
 *    be attacked by hostile players (attack-based restrictions; disabled by King Capture)
 */
export const coordinated: MovementPrimitiveImpl = {
  type: "coordinated",
  generate(rule, ctx) {
    const raw = rule.raw as {
      direction: Vec;
      partner?: { tags?: TagMatch; types?: string[] };
      moverTo: { file?: string | number; offset?: Vec };
      partnerTo: { file?: string | number; offset?: Vec };
      requireUnmoved?: boolean;
      requireEmpty?: boolean;
      requireUnthreatened?: boolean;
    };
    if (ctx.mode === "threats") return;
    const premove = ctx.mode === "premoves";
    const piece = ctx.piece;
    if (raw.requireUnmoved !== false && piece.moveCount > 0) return;
    const topo = ctx.world.topology;
    const o = topo.coordOf(ctx.origin)!;
    const dir = ctx.absolute(raw.direction);
    // Find partner.
    let cur = ctx.origin;
    let partner = null as ReturnType<PrimitiveContext["occupant"]>;
    for (let i = 0; i < ctx.world.limits.rayLength; i++) {
      const next = ctx.step(cur, dir);
      if (!next || next === ctx.origin) break;
      cur = next;
      const p = ctx.state.occupancy[next] !== undefined ? ctx.state.pieces[ctx.state.occupancy[next]!]! : null;
      if (!p || p.owner !== piece.owner) continue;
      const t = ctx.world.pieceType(p.type);
      const tagOk = tagsMatch(raw.partner?.tags, t.tags);
      const typeOk = !raw.partner?.types || raw.partner.types.includes(p.type);
      if (tagOk && typeOk) {
        partner = p;
        break;
      }
    }
    if (!partner || !partner.cell) return;
    if (raw.requireUnmoved !== false && partner.moveCount > 0) return;
    const target = (spec: { file?: string | number; offset?: Vec }, base: [number, number]): CellId | undefined => {
      if (spec.file !== undefined) {
        const x = typeof spec.file === "number" ? spec.file - 1 : fileIndex(spec.file);
        return topo.idAt([x, base[1]]);
      }
      const off = spec.offset ? ctx.absolute(spec.offset) : [0, 0];
      return topo.idAt([base[0] + off[0], base[1] + off[1]]);
    };
    const moverTo = target(raw.moverTo, o);
    const partnerTo = target(raw.partnerTo, o);
    if (!moverTo || !partnerTo) return;
    const pc = topo.coordOf(partner.cell)!;
    const mt = topo.coordOf(moverTo)!;
    const ptc = topo.coordOf(partnerTo)!;
    if (!premove && raw.requireEmpty !== false) {
      const xs = [o[0], pc[0], mt[0], ptc[0]];
      const ys = [o[1], pc[1], mt[1], ptc[1]];
      for (let y = Math.min(...ys); y <= Math.max(...ys); y++) {
        for (let x = Math.min(...xs); x <= Math.max(...xs); x++) {
          const id = topo.idAt([x, y]);
          if (!id) return;
          if (id === ctx.origin || id === partner.cell) continue;
          if (ctx.status(id) !== "empty") return;
        }
      }
      for (const c of [moverTo, partnerTo]) if (c !== ctx.origin && c !== partner.cell && ctx.status(c) !== "empty") return;
    }
    if (!premove && raw.requireUnthreatened !== false) {
      const services = ctx.world.servicesFor(ctx.state);
      if (!services) throw new EngineError("movement.services", "Castling-style attack checks need a game session");
      const cellsToCheck: CellId[] = [];
      const sx = Math.sign(mt[0] - o[0]);
      const sy = Math.sign(mt[1] - o[1]);
      let c: [number, number] = [o[0], o[1]];
      for (let i = 0; i < 64; i++) {
        cellsToCheck.push(topo.idAt(c)!);
        if (c[0] === mt[0] && c[1] === mt[1]) break;
        c = [c[0] + sx, c[1] + sy];
      }
      for (const cell of cellsToCheck) if (services.isThreatened(cell, null, piece.owner)) return;
    }
    ctx.emit({
      from: ctx.origin,
      to: moverTo,
      path: [],
      steps: Math.abs(mt[0] - o[0]) + Math.abs(mt[1] - o[1]),
      vector: [mt[0] - o[0], mt[1] - o[1]],
      captures: [],
      occupant: null,
      occupantRelation: null,
      partners: [{ pieceId: partner.id, from: partner.cell, to: partnerTo }],
    });
  },
};

/**
 * Multi-stage movement: each stage is an inline movement rule applied from the previous stage's
 * destination (the moving piece's origin counts as vacated). Captures accumulate; intermediate
 * cells are recorded in `stages`. Intermediate stages may not end on occupied cells unless the
 * stage captures there.
 */
export const multiStage: MovementPrimitiveImpl = {
  type: "multiStage",
  generate(rule, ctx) {
    const stages = ((rule.raw.stages ?? []) as Record<string, unknown>[]).map((s, i) =>
      compileRule({ frame: rule.frame, ...s, id: `${rule.id}_stage${i}` }, i, rule.source, ctx.world.expandCondition),
    );
    if (stages.length === 0) return;
    const results: CandidateInput[] = [];
    const walk = (stageIndex: number, from: CellId, acc: { path: CellId[]; captures: string[]; stages: CellId[]; steps: number; vector: Vec }) => {
      ctx.generateFrom(stages[stageIndex]!, from, (c) => {
        if (acc.captures.some((x) => c.captures.includes(x))) return;
        const next = {
          path: [...acc.path, ...c.path],
          captures: [...acc.captures, ...c.captures],
          stages: stageIndex < stages.length - 1 ? [...acc.stages, c.to] : acc.stages,
          steps: acc.steps + c.steps,
          vector: [acc.vector[0] + c.vector[0], acc.vector[1] + c.vector[1]] as Vec,
        };
        if (stageIndex < stages.length - 1) {
          if (c.occupant && !c.captures.includes(c.occupant)) return;
          walk(stageIndex + 1, c.to, { ...next, path: [...next.path, c.to] });
        } else results.push({ from: ctx.origin, to: c.to, path: next.path.filter((p) => p !== c.to), steps: next.steps, vector: next.vector, captures: next.captures, occupant: c.occupant, occupantRelation: c.occupantRelation, stages: next.stages });
      });
    };
    walk(0, ctx.origin, { path: [], captures: [], stages: [], steps: 0, vector: [0, 0] });
    const seen = new Set<string>();
    for (const r of results) {
      const k = `${r.to}|${r.captures.slice().sort().join(",")}|${(r.stages ?? []).join(",")}`;
      if (seen.has(k)) continue;
      seen.add(k);
      if (r.to === ctx.origin && r.captures.length === 0) continue;
      ctx.emit(r);
    }
  },
};

export function registerMovementPrimitives(registry: MovementRegistry): void {
  for (const p of [leap, ray, pathPrimitive, teleport, coordinated, multiStage]) registry.register(p);
}
