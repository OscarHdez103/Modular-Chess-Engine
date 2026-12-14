/**
 * Movement generator: interprets compiled movement rules (spec §8).
 *
 * Primitive implementations are registered in a MovementRegistry; adding a primitive means
 * registering { type, generate } plus its schema — no change to content or to this generator.
 *
 * Rules of a piece come from a RuleProvider: by default the piece definition; the rules layer
 * supplies one that adds ruleset movement (castling, en passant, …) and effect modifiers.
 *
 * Determinism: candidates are produced in rule order, then vector order, then distance order.
 * Purity: generation never writes state.
 */
import { tagsMatch } from "../core/tags.js";
import { expandSymmetry, toAbsolute, type Symmetry } from "../board/orientation.js";
import type { Vec } from "../board/topology.js";
import { EngineError, LimitExceededError } from "../core/errors.js";
import { isDynamic } from "../expressions/syntax.js";
import type { Evaluator } from "../expressions/evaluator.js";
import { isRef, makeRef } from "../expressions/values.js";
import { stepCell } from "../state/queries.js";
import { occupantRelation, type OccupantRelation } from "../state/relations.js";
import type { CellId, GameState, PieceInstance } from "../state/types.js";
import type { GameWorld } from "../state/world.js";
import type { CaptureOutcome, CaptureRule, CompiledRule, GenerationMode, MoveCandidate, MoveChoiceSpec, PassThrough, ReserveAs, MoveInteraction } from "./types.js";

export type CellStatusView = "nonexistent" | "blocked" | "inaccessible" | "empty" | "occupied";

export type CandidateInput = Omit<
  MoveCandidate,
  "pieceId" | "ruleId" | "ruleKey" | "ruleIndex" | "ruleType" | "tags" | "consumesTurn" | "mandatory" | "choices" | "notation" | "onExecute" | "relocate" | "captureOutcome" | "captureReserveAs" | "partners" | "stages"
> &
  Partial<Pick<MoveCandidate, "partners" | "stages" | "relocate">>;

export interface PrimitiveContext {
  world: GameWorld;
  state: GameState;
  piece: PieceInstance;
  origin: CellId;
  mode: GenerationMode;
  /** Lazily created pure evaluator. */
  readonly evaluator: Evaluator;
  /** Bindings shared by all candidates of this piece. */
  readonly baseBindings: Record<string, unknown>;
  /** Absolute vectors of the rule for this piece's owner. */
  vectors: Vec[];
  emit(c: CandidateInput): void;
  relationTo(occupant: PieceInstance): OccupantRelation;
  intParam(expr: unknown, fallback: number): number;
  /** Whether the movement may pass this occupant, having passed `passed` pieces already. */
  canPass(occupant: PieceInstance, passed: number): boolean;
  /** Pieces that must have been passed before a destination counts. */
  passMin(): number;
  absolute(v: Vec): Vec;
  /** Cell status treating the moving piece's origin as vacated when generating from elsewhere. */
  status(cell: CellId): CellStatusView;
  occupant(cell: CellId): PieceInstance | null;
  step(cell: CellId, v: Vec): CellId | undefined;
  /** Generates a sub-rule from another origin (multi-stage movement). */
  generateFrom(rule: CompiledRule, origin: CellId, sink: (c: CandidateInput) => void): void;
}

export interface MovementPrimitiveImpl {
  type: string;
  generate(rule: CompiledRule, ctx: PrimitiveContext): void;
}

export class MovementRegistry {
  private readonly impls = new Map<string, MovementPrimitiveImpl>();
  register(impl: MovementPrimitiveImpl): void {
    if (this.impls.has(impl.type)) throw new Error(`Movement primitive "${impl.type}" already registered`);
    this.impls.set(impl.type, impl);
  }
  get(type: string): MovementPrimitiveImpl | undefined {
    return this.impls.get(type);
  }
}

export interface RuleProvider {
  rulesFor(piece: PieceInstance, state: GameState): CompiledRule[];
}

// ───────────────────────────── compilation ─────────────────────────────

export function compileRule(r: Record<string, unknown>, index: number, source: string, expand: (c: unknown) => unknown = (c) => c): CompiledRule {
  const dest = (r.destination ?? {}) as Partial<CompiledRule["destination"]>;
  const path = (r.path ?? {}) as { jumpMissingCells?: boolean; passThrough?: Partial<PassThrough>; screens?: { count: number; relations?: OccupantRelation[] } };
  const pt = path.passThrough ?? {};
  // A filter alone (no relation given) means "any owner".
  const anyRelation = pt.pieces !== undefined && pt.friendly === undefined && pt.enemy === undefined && pt.neutral === undefined;
  const vectorsRaw = (r.vectors ?? []) as Vec[];
  const id = typeof r.id === "string" ? r.id : `rule${index}`;
  const compiled: CompiledRule = {
    index,
    id,
    key: `${source}#${id}`,
    source,
    type: String(r.type),
    frame: r.frame === "absolute" ? "absolute" : "relative",
    vectors: expandSymmetry(vectorsRaw, (r.symmetry as Symmetry) ?? "none"),
    minSteps: r.minSteps ?? 1,
    maxSteps: r.maxSteps ?? 1,
    maxStepsDelta: 0,
    destination: { empty: dest.empty ?? true, enemy: dest.enemy ?? true, friendly: dest.friendly ?? false, neutral: dest.neutral ?? false },
    path: {
      jumpMissingCells: path.jumpMissingCells ?? false,
      passThrough: {
        friendly: pt.friendly ?? anyRelation,
        enemy: pt.enemy ?? anyRelation,
        neutral: pt.neutral ?? anyRelation,
        ...(pt.min !== undefined ? { min: pt.min } : {}),
        ...(pt.max !== undefined ? { max: pt.max } : {}),
        ...(pt.pieces ? { pieces: { ...pt.pieces, ...(pt.pieces.condition !== undefined ? { condition: expand(pt.pieces.condition) } : {}) } } : {}),
      },
      screens: path.screens ? { count: path.screens.count, relations: path.screens.relations ?? ["friendly", "enemy", "neutral"] } : null,
    },
    capture: compileCapture(r.capture),
    relocate: r.relocate !== false,
    threatens: r.threatens !== false,
    when: r.when === undefined ? undefined : expand(r.when),
    enabledWhen: r.enabledWhen === undefined ? undefined : expand(r.enabledWhen),
    tags: (r.tags as string[] | undefined) ?? [],
    ...(r.interaction && typeof r.interaction === "object" ? { interaction: r.interaction as MoveInteraction } : {}),
    consumesTurn: r.consumesTurn !== false,
    mandatory: r.mandatory === true,
    choices: Array.isArray(r.choices) && r.choices.length ? (r.choices as MoveChoiceSpec[]) : null,
    notation: typeof r.notation === "string" ? r.notation : null,
    onExecute: Array.isArray(r.onExecute) ? r.onExecute : null,
    simple: false,
    raw: r,
    absCache: new Map(),
  };
  compiled.simple = isSimple(compiled);
  return compiled;
}

function isSimple(r: CompiledRule): boolean {
  const lit = (v: unknown) => v === "unlimited" || Number.isInteger(v);
  return (
    (r.type === "leap" || r.type === "ray") &&
    r.when === undefined &&
    r.enabledWhen === undefined &&
    lit(r.minSteps) &&
    lit(r.maxSteps) &&
    r.maxStepsDelta === 0 &&
    !r.path.screens &&
    !r.path.jumpMissingCells &&
    !r.path.passThrough.enemy &&
    !r.path.passThrough.friendly &&
    !r.path.passThrough.neutral &&
    r.path.passThrough.min === undefined
  );
}

export function recomputeSimple(r: CompiledRule): void {
  r.simple = isSimple(r);
}

export function compileRules(pieceDef: Record<string, unknown>, expand?: (c: unknown) => unknown): CompiledRule[] {
  const rules = (pieceDef.movementRules ?? []) as Record<string, unknown>[];
  return rules.map((r, i) => compileRule(r, i, String(pieceDef.id ?? "piece"), expand));
}

function compileCapture(c: unknown): CaptureRule {
  const outcome = (o: unknown): CaptureOutcome => (o === "reserve" || o === "convert" ? o : "remove");
  const reserveAs = (r: unknown): { reserveAs?: ReserveAs } => (r === undefined || r === "current" ? {} : r === "original" ? { reserveAs: "original" } : { reserveAs: { expression: r } });
  if (c === undefined || c === "destination") return { target: "destination", required: false, outcome: "remove" };
  if (c === "none") return { target: "none" };
  if (c === "path") return { target: "path", relations: ["enemy"], required: false, outcome: "remove" };
  const o = c as { target: string; offset?: Vec; frame?: "absolute" | "relative"; relations?: OccupantRelation[]; required?: boolean; outcome?: string; reserveAs?: unknown };
  switch (o.target) {
    case "none":
      return { target: "none" };
    case "destination":
      return { target: "destination", required: o.required ?? false, outcome: outcome(o.outcome), ...reserveAs(o.reserveAs) };
    case "path":
      return { target: "path", relations: o.relations ?? ["enemy"], required: o.required ?? false, outcome: outcome(o.outcome), ...reserveAs(o.reserveAs) };
    case "offset":
      return { target: "offset", offset: o.offset ?? [0, 0], frame: o.frame ?? "relative", relations: o.relations ?? ["enemy"], required: o.required ?? false, outcome: outcome(o.outcome), ...reserveAs(o.reserveAs) };
  }
  throw new EngineError("movement.capture", `Unknown capture target "${o.target}"`);
}

/** Default provider: the rules written in the piece definition. */
export class DefinitionRuleProvider implements RuleProvider {
  private readonly cache = new Map<string, CompiledRule[]>();
  constructor(private readonly world: GameWorld) {}
  rulesFor(piece: PieceInstance): CompiledRule[] {
    let r = this.cache.get(piece.type);
    if (!r) {
      r = compileRules(this.world.pieceType(piece.type).def, this.world.expandCondition);
      this.cache.set(piece.type, r);
    }
    return r;
  }
}

// ───────────────────────────── generator ─────────────────────────────

const STATE_REF = makeRef("state", "state");
const EMPTY: never[] = [];

export class MovementGenerator {
  provider: RuleProvider;

  constructor(
    private readonly world: GameWorld,
    private readonly registry: MovementRegistry,
    provider?: RuleProvider,
  ) {
    this.provider = provider ?? new DefinitionRuleProvider(world);
  }

  rulesOf(piece: PieceInstance, state: GameState): CompiledRule[] {
    const rules = this.provider.rulesFor(piece, state);
    for (const rule of rules) {
      if (!this.registry.get(rule.type)) throw new EngineError("movement.unknown-primitive", `Piece "${piece.type}" uses movement type "${rule.type}", which is not registered.`);
    }
    return rules;
  }

  /** Candidates of one piece in the given mode. */
  generate(state: GameState, pieceId: string, mode: GenerationMode = "moves", rulesOverride?: CompiledRule[]): MoveCandidate[] {
    const piece = state.pieces[pieceId];
    if (!piece || piece.location !== "board" || !piece.cell) return [];
    const out: MoveCandidate[] = [];
    const rules = rulesOverride ?? this.rulesOf(piece, state);
    if (rules.length === 0) return out;
    this.run(state, piece, piece.cell, rules, mode, out);
    return out;
  }

  private run(state: GameState, piece: PieceInstance, origin: CellId, rules: CompiledRule[], mode: GenerationMode, out: MoveCandidate[], vacated: CellId | null = null, sinkOverride?: (c: CandidateInput, rule: CompiledRule) => void): void {
    const world = this.world;
    const owner = piece.owner ? state.players[piece.owner] : undefined;
    const fwd = owner?.forward ?? [0, 1];
    const right = owner?.right ?? [1, 0];
    const orientKey = `${fwd[0]},${fwd[1]},${right[0]},${right[1]}`;
    const orientation = { forward: fwd as Vec, right: right as Vec };
    const limit = world.limits.candidatesPerPiece;
    let evaluator: Evaluator | null = null;
    let base: Record<string, unknown> | null = null;
    const getEvaluator = () => (evaluator ??= world.evaluator(state, { purity: "pure" }));
    const getBase = () =>
      (base ??= {
        piece: makeRef("piece", piece.id),
        owner: piece.owner ? makeRef("player", piece.owner) : null,
        origin: makeRef("cell", origin),
        state: STATE_REF,
        params: state.params,
      });
    const occ = state.occupancy;
    const cells = state.board.cells;
    const ply = state.control.ply;
    const pieceTags = world.pieceType(piece.type).tags;
    const status = (cell: CellId): CellStatusView => {
      const c = cells[cell];
      if (!c || !c.exists) return "nonexistent";
      if (c.blocked) return "blocked";
      if (c.occupancy) {
        const o = c.occupancy;
        if ((o.types && !o.types.includes(piece.type)) || (o.tags && !tagsMatch(o.tags, pieceTags)) || (o.players && (!piece.owner || !o.players.includes(piece.owner)))) return "blocked";
      }
      if (c.inaccessibleUntilPly !== null && ply < c.inaccessibleUntilPly) return "inaccessible";
      if (cell === vacated) return "empty";
      return occ[cell] !== undefined ? "occupied" : "empty";
    };
    const occupant = (cell: CellId): PieceInstance | null => {
      if (cell === vacated) return null;
      const id = occ[cell];
      return id === undefined ? null : state.pieces[id]!;
    };

    let rule: CompiledRule = rules[0]!;
    const absolute = (v: Vec): Vec => (rule.frame === "relative" ? toAbsolute(v, orientation) : v);
    const ctx: PrimitiveContext = {
      world,
      state,
      piece,
      origin,
      mode,
      get evaluator() {
        return getEvaluator();
      },
      get baseBindings() {
        return getBase();
      },
      vectors: [],
      absolute,
      relationTo: (o) => occupantRelation(state, piece.owner, o.owner),
      status,
      occupant,
      step: (cell, v) => stepCell(world.topology, state, cell, v),
      intParam: (expr, fallback) => {
        if (expr === "unlimited") return world.limits.rayLength;
        if (typeof expr === "number") return expr;
        const v = isDynamic(expr) ? getEvaluator().evaluate(expr, getBase()) : (expr ?? fallback);
        if (!Number.isInteger(v)) throw new EngineError("movement.parameter", `Movement parameter of "${piece.type}" rule "${rule.id}" must be an integer (got ${JSON.stringify(v)}).`);
        return v as number;
      },
      canPass: (occ, passed) => {
        const pt = rule.path.passThrough;
        if (!pt[occupantRelation(state, piece.owner, occ.owner)]) return false;
        if (pt.max !== undefined && passed >= ctx.intParam(pt.max, Infinity)) return false;
        const f = pt.pieces;
        if (!f) return true;
        if (f.types && !f.types.includes(occ.type)) return false;
        const tags = world.pieceType(occ.type).tags;
        if (f.tags && !tagsMatch(f.tags, tags)) return false;
        if (f.notTags && f.notTags.some((t) => tagsMatch([t], tags))) return false;
        if (f.condition !== undefined) {
          const ok = getEvaluator().evaluate(f.condition, { ...getBase(), passed: makeRef("piece", occ.id), count: passed });
          if (ok !== true) return false;
        }
        return true;
      },
      passMin: () => (rule.path.passThrough.min === undefined ? 0 : ctx.intParam(rule.path.passThrough.min, 0)),
      generateFrom: (sub, from, sink) => this.run(state, piece, from, [sub], mode, [], piece.cell, (c) => sink(c)),
      emit: (c) => {
        if (rule.when !== undefined) {
          const ok = getEvaluator().evaluate(rule.when, {
            ...getBase(),
            destination: makeRef("cell", c.to),
            path: c.path.map((p) => makeRef("cell", p)),
            steps: c.steps,
            vector: c.vector,
            occupant: c.occupant ? makeRef("piece", c.occupant) : null,
            captured: c.captures.map((p) => makeRef("piece", p)),
            rule: { id: rule.id, type: rule.type, tags: rule.tags },
          });
          if (ok !== true) return;
        }
        if (sinkOverride) return sinkOverride(c, rule);
        out.push({
          from: c.from,
          to: c.to,
          path: c.path,
          steps: c.steps,
          vector: c.vector,
          captures: c.captures,
          occupant: c.occupant,
          occupantRelation: c.occupantRelation,
          pieceId: piece.id,
          ruleId: rule.id,
          ruleKey: rule.key,
          ruleIndex: rule.index,
          ruleType: rule.type,
          tags: rule.tags,
          consumesTurn: rule.consumesTurn,
          mandatory: rule.mandatory,
          choices: rule.choices,
          notation: rule.notation,
          ...(rule.interaction ? { interaction: rule.interaction } : {}),
          onExecute: rule.onExecute,
          relocate: c.relocate ?? rule.relocate,
          captureOutcome: rule.capture.target === "none" ? "remove" : rule.capture.outcome,
          ...(rule.capture.target !== "none" && rule.capture.reserveAs ? { captureReserveAs: rule.capture.reserveAs } : {}),
          partners: c.partners ?? EMPTY,
          stages: c.stages ?? EMPTY,
        });
        if (out.length > limit) throw new LimitExceededError("candidatesPerPiece", out.length, limit);
      },
    };
    for (const r of rules) {
      rule = r;
      if (mode === "threats" && !rule.threatens) continue;
      if (rule.enabledWhen !== undefined && getEvaluator().evaluate(rule.enabledWhen, getBase()) !== true) continue;
      let vectors = rule.absCache.get(orientKey);
      if (!vectors) {
        vectors = rule.frame === "relative" ? rule.vectors.map((v) => toAbsolute(v, orientation)) : rule.vectors;
        rule.absCache.set(orientKey, vectors);
      }
      ctx.vectors = vectors;
      this.registry.get(rule.type)!.generate(rule, ctx);
    }
  }

  /** All cells attacked by a player's pieces (pseudo-legal threat map; spec §20 level 3). */
  threatenedCells(state: GameState, playerId: string): Map<CellId, string[]> {
    const map = new Map<CellId, string[]>();
    for (const p of Object.values(state.pieces)) {
      if (p.location !== "board" || p.owner !== playerId) continue;
      for (const c of this.generate(state, p.id, "threats")) {
        const list = map.get(c.to) ?? [];
        if (!list.includes(p.id)) list.push(p.id);
        map.set(c.to, list);
      }
    }
    return map;
  }
}

// ───────────────────────────── shared helpers for primitives ─────────────────────────────

/** Decides whether an occupied/empty destination is acceptable and what it captures. */
export function resolveDestination(
  rule: CompiledRule,
  ctx: PrimitiveContext,
  to: CellId,
  path: CellId[],
): { ok: boolean; captures: string[]; occupant: string | null; relation: OccupantRelation | null } {
  const occ = ctx.occupant(to);
  const relation = occ ? ctx.relationTo(occ) : null;
  if (ctx.mode !== "moves") return { ok: true, captures: [], occupant: occ?.id ?? null, relation };
  if (!occ && !rule.destination.empty) return { ok: false, captures: [], occupant: null, relation };
  if (occ && !rule.destination[relation!]) return { ok: false, captures: [], occupant: occ.id, relation };
  const captures: string[] = [];
  const cap = rule.capture;
  switch (cap.target) {
    case "none":
      if (occ && rule.relocate) return { ok: false, captures, occupant: occ.id, relation }; // cannot share a cell
      break;
    case "destination":
      if (occ) captures.push(occ.id);
      break;
    case "path": {
      if (occ) captures.push(occ.id);
      for (const cell of path) {
        const p = ctx.occupant(cell);
        if (p && cap.relations.includes(ctx.relationTo(p))) captures.push(p.id);
      }
      break;
    }
    case "offset": {
      if (occ) captures.push(occ.id);
      const v = cap.frame === "relative" ? ctx.absolute(cap.offset) : cap.offset;
      const target = ctx.step(to, v);
      const p = target ? ctx.occupant(target) : null;
      if (p && cap.relations.includes(ctx.relationTo(p))) captures.push(p.id);
      break;
    }
  }
  if ("required" in cap && cap.required && captures.length === 0) return { ok: false, captures, occupant: occ?.id ?? null, relation };
  if (!rule.relocate && captures.length === 0) return { ok: false, captures, occupant: occ?.id ?? null, relation }; // nothing to do from a distance
  return { ok: true, captures, occupant: occ?.id ?? null, relation };
}

export function isRefCell(v: unknown): v is { ref: "cell"; id: string } {
  return isRef(v, "cell");
}
