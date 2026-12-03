/**
 * Generated starting positions (spec §12). Placement primitives run after the fixed pieces, in
 * order, using the authoritative RNG at game initialisation (so a seed reproduces the position):
 *
 *   random  – place `count` pieces (fixed type or weighted choice of types) on random empty cells
 *             of a region (role names resolved through the owner) or a cell list
 *   shuffle – assign a multiset of piece types to an ordered list of cells in random order,
 *             retrying until a constraint expression holds (e.g. Chess960)
 *   mirror  – copy one player's pieces to another player with a geometric transform
 */
import type { ContentExtensions, PrimitiveSchema } from "../content/extensions.js";
import { EngineError } from "../core/errors.js";
import type { Evaluator } from "../expressions/evaluator.js";
import type { Rng } from "../core/rng.js";
import { isRef, makeRef } from "../expressions/values.js";
import { createPiece } from "./mutations.js";
import type { GameState } from "./types.js";
import type { GameWorld } from "./world.js";
import type { StateWriter } from "./writer.js";

const transformEnum = { enum: ["flipRank", "flipFile", "rotate180"], default: "flipRank" };

export const PLACEMENT_PRIMITIVES: PrimitiveSchema[] = [
  {
    type: "random",
    description: "Places pieces on random empty cells.",
    status: "implemented",
    schema: {
      type: "object", additionalProperties: false, required: ["type", "owner"],
      properties: {
        type: { const: "random" },
        owner: { type: "string" },
        pieceType: { type: "string", "x-ref": { kind: "piece" } },
        weighted: { type: "array", items: { type: "object", additionalProperties: false, required: ["pieceType", "weight"], properties: { pieceType: { type: "string", "x-ref": { kind: "piece" } }, weight: { type: "number", minimum: 0 } } } },
        count: { "x-expression": "integer", default: 1 },
        region: { type: "string", description: "Region or owner role." },
        cells: { "x-expression": "list<cell>|list<string>" },
        mirror: { type: "object", additionalProperties: false, required: ["owner"], properties: { owner: { type: "string" }, transform: transformEnum } },
      },
    },
  },
  {
    type: "shuffle",
    description: "Assigns piece types to cells in random order until the constraint holds.",
    status: "implemented",
    schema: {
      type: "object", additionalProperties: false, required: ["type", "owner", "pieces", "cells"],
      properties: {
        type: { const: "shuffle" },
        owner: { type: "string" },
        pieces: { type: "array", items: { type: "string", "x-ref": { kind: "piece" } }, minItems: 1 },
        cells: { type: "array", items: { anyOf: [{ type: "string" }, { type: "array", items: { type: "integer" } }] } },
        constraint: { "x-expression": "boolean", "x-context": "generator", description: "Bindings: $assignment (cell id → piece type id), $cells (list<cell>), $order (piece type per cell, in cell order)." },
        maxAttempts: { type: "integer", minimum: 1, maximum: 100000, default: 10000 },
        mirror: { type: "object", additionalProperties: false, required: ["owner"], properties: { owner: { type: "string" }, transform: transformEnum } },
      },
    },
  },
  {
    type: "mirror",
    description: "Copies the pieces placed so far for one player to another player.",
    status: "implemented",
    schema: { type: "object", additionalProperties: false, required: ["type", "from", "to"], properties: { type: { const: "mirror" }, from: { type: "string" }, to: { type: "string" }, transform: transformEnum } },
  },
];

export function registerPlacementPrimitives(ext: ContentExtensions): void {
  for (const p of PLACEMENT_PRIMITIVES) ext.registerPrimitive("placement", p);
}

function transformCell(world: GameWorld, cell: string, t: string): string {
  const [x, y] = world.topology.coordOf(cell)!;
  const W = world.topology.width;
  const H = world.topology.height;
  const c: [number, number] = t === "flipFile" ? [W - 1 - x, y] : t === "rotate180" ? [W - 1 - x, H - 1 - y] : [x, H - 1 - y];
  const id = world.topology.idAt(c);
  if (!id) throw new EngineError("generator.mirror", `Mirroring ${cell} leaves the board`);
  return id;
}

function place(w: StateWriter, state: GameState, type: string, owner: string, cell: string, problems: string[]): string | null {
  const c = state.board.cells[cell];
  if (!c?.exists || state.occupancy[cell] !== undefined) {
    problems.push(`Generator cannot place ${type} on ${cell} (missing or occupied).`);
    return null;
  }
  return createPiece(w, { type, owner, cell });
}

export function runGenerators(world: GameWorld, state: GameState, w: StateWriter, rng: Rng, ev: Evaluator, problems: string[]): void {
  const specs = (world.startingBoard.generator ?? []) as Record<string, unknown>[];
  const regionCells = (owner: string, region: string) => {
    const name = state.players[owner]?.regions[region] ?? region;
    const set = world.regionSet(name);
    if (!set) throw new EngineError("generator.region", `Unknown region "${name}"`);
    return world.topology.allCellIds.filter((id) => set.has(id));
  };
  const cellList = (v: unknown): string[] => (Array.isArray(v) ? v.map((c) => (isRef(c) ? c.id : typeof c === "string" ? c : world.topology.idAt(c as [number, number]) ?? "")) : []);
  for (const spec of specs) {
    const owner = String(spec.owner ?? spec.from);
    if (!state.players[owner]) {
      problems.push(`Generator refers to unknown player "${owner}".`);
      continue;
    }
    const placed: { type: string; cell: string }[] = [];
    if (spec.type === "random") {
      const count = Number(ev.evaluate(spec.count ?? 1, { state: makeRef("state", "state"), params: state.params }));
      let cells = spec.cells !== undefined ? cellList(ev.evaluate(spec.cells, { state: makeRef("state", "state"), params: state.params })) : regionCells(owner, String(spec.region ?? "all"));
      cells = cells.filter((c) => state.board.cells[c]?.exists && state.occupancy[c] === undefined);
      if (cells.length < count) {
        problems.push(`Generator "random" needs ${count} empty cells but only ${cells.length} are available.`);
        continue;
      }
      for (const cell of rng.sample(cells, count)) {
        const type = spec.pieceType ? String(spec.pieceType) : rng.weightedPick(((spec.weighted ?? []) as { pieceType: string; weight: number }[]).map((x) => ({ value: x.pieceType, weight: x.weight })));
        if (place(w, state, type, owner, cell, problems)) placed.push({ type, cell });
      }
    } else if (spec.type === "shuffle") {
      const cells = cellList((spec.cells as unknown[]).map((c) => (Array.isArray(c) ? world.topology.idAt(c as [number, number]) : c)));
      const pieces = spec.pieces as string[];
      if (cells.length !== pieces.length) {
        problems.push(`Generator "shuffle" has ${pieces.length} pieces for ${cells.length} cells.`);
        continue;
      }
      const max = Number(spec.maxAttempts ?? 10000);
      let found: string[] | null = null;
      for (let i = 0; i < max; i++) {
        const order = rng.shuffle(pieces);
        if (spec.constraint === undefined) {
          found = order;
          break;
        }
        const assignment: Record<string, string> = {};
        cells.forEach((c, j) => (assignment[c] = order[j]!));
        const ok = ev.evaluate(spec.constraint, { state: makeRef("state", "state"), params: state.params, assignment, order, cells: cells.map((c) => makeRef("cell", c)) });
        if (ok === true) {
          found = order;
          break;
        }
      }
      if (!found) {
        problems.push(`Generator "shuffle" found no arrangement satisfying its constraint in ${max} attempts.`);
        continue;
      }
      cells.forEach((cell, j) => {
        if (place(w, state, found![j]!, owner, cell, problems)) placed.push({ type: found![j]!, cell });
      });
    } else if (spec.type === "mirror") {
      const to = String(spec.to);
      for (const p of Object.values(state.pieces)) {
        if (p.owner !== owner || p.location !== "board") continue;
        place(w, state, p.type, to, transformCell(world, p.cell!, String(spec.transform ?? "flipRank")), problems);
      }
      continue;
    }
    const mirror = spec.mirror as { owner: string; transform?: string } | undefined;
    if (mirror) for (const p of placed) place(w, state, p.type, mirror.owner, transformCell(world, p.cell, mirror.transform ?? "flipRank"), problems);
  }
}
