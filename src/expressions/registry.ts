/**
 * Operator registry. Every expression operator is a registered primitive with documented
 * parameters, a static type rule, a purity class and an evaluator (spec §6, §44 checklist).
 * The editor builds its expression builder from these specs.
 */
import type { TagMatch } from "../core/tags.js";
import type { Limits } from "../core/limits.js";
import type { Rng } from "../core/rng.js";
import type { DefinitionKind } from "../core/ids.js";
import type { ExprType } from "./types.js";
import type { Ref } from "./values.js";

/**
 * pure     – deterministic, reads state only (allowed everywhere)
 * random   – consumes the authoritative RNG (effectful contexts only)
 * stateful – writes memo/state (effectful contexts only)
 */
export type Purity = "pure" | "random" | "stateful";

export type ParamSpec =
  | { kind: "expr"; type: ExprType; required?: boolean; description: string; default?: unknown }
  | { kind: "exprList"; type: ExprType; required?: boolean; description: string; minItems?: number; maxItems?: number }
  /** Expression evaluated once per collection element with the element bound to the `as` name. */
  | { kind: "body"; type: ExprType; required?: boolean; description: string; bindsElementOf: string }
  /** A plain JSON value validated by schema, not evaluated. */
  | { kind: "literal"; schema: Record<string, unknown>; required?: boolean; description: string; default?: unknown; refKind?: DefinitionKind | `${DefinitionKind}|${DefinitionKind}` };

export interface CheckApi {
  /** Static type of a parameter's expression (any for missing optional params). */
  typeOf(param: string): ExprType;
  /** Element types of an exprList parameter. */
  typesOf(param: string): ExprType[];
  literal(param: string): unknown;
  /** What the surrounding content tells the checker (e.g. "movementVectors": the enclosing rule's vectors after symmetry). */
  fact?(name: string): unknown;
  error(message: string, param?: string): void;
  warn(message: string, param?: string): void;
}

export interface EvalApi {
  readonly node: Record<string, unknown>;
  readonly host: ExpressionHost;
  readonly limits: Limits;
  readonly bindings: Readonly<Record<string, unknown>>;
  /** Evaluates an `expr` parameter (lazy, so operators can short-circuit). */
  arg(param: string): unknown;
  has(param: string): boolean;
  args(param: string): unknown[];
  literal(param: string): unknown;
  /** Evaluates a `body` parameter with extra bindings. */
  evalBody(param: string, extra: Record<string, unknown>): unknown;
  /** Evaluates an arbitrary sub-expression with extra bindings. */
  evalWith(expr: unknown, extra: Record<string, unknown>): unknown;
  /** The authoritative RNG. Throws in pure contexts. */
  rng(): Rng;
  /** Throws an ExpressionError located at this operator. */
  fail(message: string): never;
  /** Records one unit of work against the step budget (for loops inside operators). */
  step(n?: number): void;
  callExpression(id: string, args: Record<string, unknown>): unknown;
  checkCollectionSize(n: number): void;
}

export interface OperatorSpec {
  op: string;
  category: "literal" | "math" | "logic" | "compare" | "collection" | "random" | "state" | "board" | "meta" | "text";
  description: string;
  purity: Purity;
  params: Record<string, ParamSpec>;
  result(api: CheckApi): ExprType;
  evaluate(api: EvalApi): unknown;
  example?: unknown;
  /** Kept for old content under a former name: hidden from the editor's palette (value = the new name). */
  deprecated?: string;
  /** More examples, each demonstrating other parameters or combinations (shown in the editor). */
  examples?: { label: string; value: unknown }[];
}

/**
 * Bridge from the expression language to game data. Implemented by the state layer; a NullHost is
 * used where no game exists (e.g. evaluating literal defaults at load time).
 */
export interface ExpressionHost {
  getField(ref: Ref, field: string): unknown;
  readVariable(scope: string, key: string, target: unknown, bindings: Readonly<Record<string, unknown>>): unknown;
  cellAt(coordinate: [number, number]): Ref | null;
  cellById(id: string): Ref | null;
  offsetCell(cell: Ref, vector: [number, number]): Ref | null;
  regionCells(region: string, player: Ref | null): Ref[];
  pieces(filter: { owner?: string | null; type?: string | null; tag?: string | null; tags?: TagMatch | null; region?: string | null }): Ref[];
  memoGet(key: string): { found: boolean; value?: unknown };
  memoSet(key: string, value: unknown): void;
  /** Evaluate a registered engine-evaluation reading (Phase 4); null when unavailable. */
  engineValue?(name: string, bindings: Readonly<Record<string, unknown>>): unknown;
  /** O(1) region membership (role names resolved through `player`). */
  cellInRegion?(cell: Ref, region: string, player: Ref | null): boolean;
  /** Rule-level services (threats, legal actions, repetition, clocks); absent outside a game session. */
  services?: GameServices;
}

/**
 * Queries that need the rules layer. Implemented by src/rules and injected into the host, so the
 * expression language can read them without depending on higher layers.
 */
export interface GameServices {
  /** Is the cell attacked by any piece of `byPlayers` (null = every player hostile to `perspective`)? */
  isThreatened(cell: string, byPlayers: string[] | null, perspective: string | null): boolean;
  /** Pieces attacking the cell. */
  attackers(cell: string, byPlayers: string[] | null, perspective: string | null): string[];
  /** Is any royal piece of the player attacked (per the game's check definition)? */
  inCheck(player: string): boolean;
  /** Legal action summaries of a player (default: the player to act). */
  legalActions(player: string | null): Record<string, unknown>[];
  /** Occurrences of the current position (repetition). */
  positionCount(): number;
  /** Remaining clock time in milliseconds, or null without a clock. */
  clockRemaining(player: string): number | null;
  /** Material value of a piece including effect modifiers (optional: hosts without effects use the type's value). */
  materialValue?(pieceId: string): number;
}

export class OperatorRegistry {
  private readonly ops = new Map<string, OperatorSpec>();

  register(spec: OperatorSpec): void {
    if (this.ops.has(spec.op)) throw new Error(`Operator "${spec.op}" is already registered`);
    this.ops.set(spec.op, spec);
  }
  get(op: string): OperatorSpec | undefined {
    return this.ops.get(op);
  }
  has(op: string): boolean {
    return this.ops.has(op);
  }
  list(): OperatorSpec[] {
    return [...this.ops.values()].sort((a, b) => a.op.localeCompare(b.op));
  }
}
