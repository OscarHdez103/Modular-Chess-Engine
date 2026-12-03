/**
 * Runtime evaluation of expressions. Bounded by step budget, call depth and collection size
 * (spec §37). Random/stateful operators are refused in pure contexts (spec §7).
 */
import { ExpressionError, LimitExceededError } from "../core/errors.js";
import { DEFAULT_LIMITS, type Limits } from "../core/limits.js";
import type { Rng } from "../core/rng.js";
import { isPlainObject } from "../core/json.js";
import type { EvalApi, ExpressionHost, OperatorRegistry, OperatorSpec } from "./registry.js";
import { classify } from "./syntax.js";
import { isRef, makeRef, type Ref } from "./values.js";

export type EvalPurity = "pure" | "effectful";

export interface ExpressionDefinitionLike {
  id: string;
  parameters?: { name: string; default?: unknown }[];
  body: unknown;
}

export interface EvaluatorOptions {
  purity: EvalPurity;
  rng?: Rng;
  limits?: Limits;
  /** Lookup for reusable `expression` definitions (op "call"). */
  expressions?: (id: string) => ExpressionDefinitionLike | undefined;
}

export class Evaluator {
  private steps = 0;
  private depth = 0;
  private readonly limits: Limits;
  /**
   * Location of the node being evaluated, as a stack of JSON-pointer segments. Built lazily into a
   * string only when an error is reported, so evaluation does not concatenate paths per node.
   */
  private readonly pathStack: string[] = [];

  constructor(
    private readonly registry: OperatorRegistry,
    private readonly host: ExpressionHost,
    private readonly options: EvaluatorOptions,
  ) {
    this.limits = options.limits ?? DEFAULT_LIMITS;
  }

  /** Top-level entry point: resets the step budget. */
  evaluate(expr: unknown, bindings: Record<string, unknown> = {}): unknown {
    this.steps = 0;
    this.pathStack.length = 0;
    return this.eval(expr, bindings);
  }

  /** Current error location ("" at the root). */
  path(): string {
    return this.pathStack.length ? `/${this.pathStack.join("/")}` : "";
  }

  step(n = 1): void {
    this.steps += n;
    if (this.steps > this.limits.expressionSteps) {
      throw new LimitExceededError("expressionSteps", this.steps, this.limits.expressionSteps);
    }
  }

  /** Evaluates a child node located at `segment` (or a sub-segment pair) below the current node. */
  evalAt(expr: unknown, bindings: Record<string, unknown>, segment: string, sub?: number): unknown {
    const st = this.pathStack;
    const len = st.length;
    st.push(segment);
    if (sub !== undefined) st.push(String(sub));
    const v = this.eval(expr, bindings);
    st.length = len;
    return v;
  }

  private eval(expr: unknown, bindings: Record<string, unknown>): unknown {
    this.step();
    const node = classify(expr);
    switch (node.kind) {
      case "literal":
        return node.value;
      case "list": {
        this.checkSize(node.items.length);
        const out = new Array(node.items.length);
        for (let i = 0; i < node.items.length; i++) out[i] = this.evalAt(node.items[i], bindings, String(i));
        return out;
      }
      case "object": {
        const out: Record<string, unknown> = {};
        for (const k in node.entries) out[k] = this.evalAt(node.entries[k], bindings, k);
        return out;
      }
      case "ref":
        return this.resolveRef(node.name, node.path, bindings);
      case "op":
        return this.evalOp(node.op, node.node, bindings);
    }
  }

  private resolveRef(name: string, fields: string[], bindings: Record<string, unknown>): unknown {
    if (name === "") throw new ExpressionError(`Malformed reference "${fields[0]}"`, this.path());
    if (!(name in bindings)) throw new ExpressionError(`Unknown reference "$${name}"`, this.path());
    let value = bindings[name];
    for (let i = 0; i < fields.length; i++) {
      this.step();
      value = this.getField(value, fields[i]!);
    }
    return value;
  }

  getField(value: unknown, field: string, path?: string): unknown {
    if (value === null || value === undefined) return null; // null-propagation for optional data
    if (isRef(value)) return this.host.getField(value, field);
    if (Array.isArray(value)) {
      if (/^\d+$/.test(field)) return value[Number(field)] ?? null;
      if (field === "length") return value.length;
      throw new ExpressionError(`Lists have no field "${field}"`, path ?? this.path());
    }
    if (isPlainObject(value)) return field in value ? value[field] : null;
    throw new ExpressionError(`Cannot read field "${field}" of a ${typeof value}`, path ?? this.path());
  }

  private evalOp(op: string, node: Record<string, unknown>, bindings: Record<string, unknown>): unknown {
    const spec = this.registry.get(op);
    if (!spec) throw new ExpressionError(`Unknown operator "${op}"`, this.path());
    if (spec.purity !== "pure" && this.options.purity === "pure") {
      throw new ExpressionError(
        `Operator "${op}" is ${spec.purity} and cannot be used here; this value is evaluated in a deterministic (pure) context`,
        this.path(),
      );
    }
    return spec.evaluate(new OpApi(this, spec, node, bindings, this.pathStack.length));
  }

  /** Restores the path stack to an operator's own location (after a child threw and was caught). */
  resetPath(len: number): void {
    this.pathStack.length = len;
  }

  get hostRef(): ExpressionHost {
    return this.host;
  }
  get limitsRef(): Limits {
    return this.limits;
  }
  get rngOrNull(): Rng | null {
    return this.options.purity === "pure" || !this.options.rng ? null : this.options.rng;
  }

  checkSize(n: number): void {
    if (n > this.limits.collectionSize) throw new LimitExceededError("collectionSize", n, this.limits.collectionSize);
  }

  callExpression(id: string, args: Record<string, unknown>): unknown {
    const def = this.options.expressions?.(id);
    if (!def) throw new ExpressionError(`Unknown expression definition "${id}"`, this.path());
    if (this.depth >= this.limits.expressionCallDepth) {
      throw new LimitExceededError("expressionCallDepth", this.depth + 1, this.limits.expressionCallDepth);
    }
    const params: Record<string, unknown> = {};
    for (const p of def.parameters ?? []) {
      params[p.name] = p.name in args ? args[p.name] : (p.default ?? null);
    }
    this.depth++;
    const saved = this.pathStack.splice(0);
    this.pathStack.push(id);
    try {
      // Reusable expressions see only their parameters (lexical isolation) plus $params.
      return this.eval(def.body, { params, ...params });
    } finally {
      this.depth--;
      this.pathStack.length = 0;
      this.pathStack.push(...saved);
    }
  }
}

/** Operator-facing API: one allocation per operator call, methods shared on the prototype. */
class OpApi implements EvalApi {
  constructor(
    private readonly ev: Evaluator,
    private readonly spec: OperatorSpec,
    readonly node: Record<string, unknown>,
    readonly bindings: Record<string, unknown>,
    private readonly at: number,
  ) {}
  get host(): ExpressionHost {
    return this.ev.hostRef;
  }
  get limits(): Limits {
    return this.ev.limitsRef;
  }
  private fix(): void {
    this.ev.resetPath(this.at);
  }
  has(p: string): boolean {
    return this.node[p] !== undefined;
  }
  arg(p: string): unknown {
    const raw = this.node[p];
    if (raw === undefined) {
      const ps = this.spec.params[p];
      if (ps && "default" in ps && ps.default !== undefined) return ps.default;
      if (ps?.required) throw new ExpressionError(`Operator "${this.spec.op}" requires "${p}"`, this.locate());
      return null;
    }
    this.fix();
    return this.ev.evalAt(raw, this.bindings, p);
  }
  args(p: string): unknown[] {
    const raw = this.node[p];
    if (raw === undefined) return [];
    this.fix();
    if (!Array.isArray(raw)) {
      // A single expression that yields a list is also accepted.
      const v = this.ev.evalAt(raw, this.bindings, p);
      if (!Array.isArray(v)) throw new ExpressionError(`"${p}" of "${this.spec.op}" must be a list`, this.ev.path());
      return v;
    }
    this.ev.checkSize(raw.length);
    const out = new Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = this.ev.evalAt(raw[i], this.bindings, p, i);
    return out;
  }
  literal(p: string): unknown {
    const ps = this.spec.params[p];
    if (this.node[p] === undefined && ps && "default" in ps) return ps.default;
    return this.node[p];
  }
  evalBody(p: string, extra: Record<string, unknown>): unknown {
    this.fix();
    return this.ev.evalAt(this.node[p], { ...this.bindings, ...extra }, p);
  }
  evalWith(expr: unknown, extra: Record<string, unknown>): unknown {
    this.fix();
    const v = (this.ev as unknown as { eval(e: unknown, b: Record<string, unknown>): unknown }).eval(expr, { ...this.bindings, ...extra });
    this.fix();
    return v;
  }
  rng(): Rng {
    const r = this.ev.rngOrNull;
    if (!r) throw new ExpressionError(`Operator "${this.spec.op}" needs randomness, which is unavailable in this context`, this.locate());
    return r;
  }
  fail(message: string): never {
    throw new ExpressionError(`${this.spec.op}: ${message}`, this.locate());
  }
  private locate(): string {
    this.fix();
    return this.ev.path();
  }
  step(n?: number): void {
    this.ev.step(n);
  }
  callExpression(id: string, args: Record<string, unknown>): unknown {
    this.fix();
    return this.ev.callExpression(id, args);
  }
  checkCollectionSize(n: number): void {
    this.ev.checkSize(n);
  }
}

/** Host used where no game state exists. Any game access is an error. */
export class NullHost implements ExpressionHost {
  getField(ref: Ref, field: string): unknown {
    throw new ExpressionError(`No game is available to read ${ref.ref}.${field}`);
  }
  readVariable(scope: string, key: string): unknown {
    throw new ExpressionError(`No game is available to read variable ${scope}.${key}`);
  }
  cellAt(): Ref | null {
    throw new ExpressionError("No board is available");
  }
  cellById(id: string): Ref | null {
    return makeRef("cell", id);
  }
  offsetCell(): Ref | null {
    throw new ExpressionError("No board is available");
  }
  regionCells(): Ref[] {
    throw new ExpressionError("No board is available");
  }
  pieces(): Ref[] {
    throw new ExpressionError("No game is available");
  }
  private readonly memo = new Map<string, unknown>();
  memoGet(key: string) {
    return this.memo.has(key) ? { found: true, value: this.memo.get(key) } : { found: false };
  }
  memoSet(key: string, value: unknown): void {
    this.memo.set(key, value);
  }
}
