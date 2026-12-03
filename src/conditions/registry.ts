/**
 * Conditions (spec §14): reusable boolean definitions with JSON-configured parameters.
 *
 * Design: every condition primitive is a documented macro that *expands into the expression
 * language*. Conditions therefore inherit static type checking, purity (side-effect-free by
 * construction: only pure operators are produced) and bounded evaluation. A condition node is
 * `{ "type": "<primitive>", …params }`; any boolean expression is also accepted wherever a
 * condition is expected.
 */
import type { Diagnostic } from "../core/diagnostics.js";
import { isPlainObject } from "../core/json.js";
import { SchemaValidator } from "../content/validation.js";

export interface ConditionPrimitive {
  type: string;
  category: "piece" | "board" | "game" | "logic";
  description: string;
  /** JSON Schema of the condition object (including "type"). */
  schema: Record<string, unknown>;
  /** Builds the equivalent expression. `sub` expands nested conditions. */
  expand(node: Record<string, unknown>, sub: (c: unknown) => unknown): unknown;
  example?: Record<string, unknown>;
}

export class ConditionRegistry {
  private readonly prims = new Map<string, ConditionPrimitive>();
  private readonly validator = new SchemaValidator();
  private readonly cache = new WeakMap<object, { expression: unknown; diagnostics: Diagnostic[] }>();

  register(p: ConditionPrimitive): void {
    if (this.prims.has(p.type)) throw new Error(`Condition "${p.type}" already registered`);
    this.prims.set(p.type, p);
  }
  get(type: string): ConditionPrimitive | undefined {
    return this.prims.get(type);
  }
  list(): ConditionPrimitive[] {
    return [...this.prims.values()].sort((a, b) => a.type.localeCompare(b.type));
  }

  /** True if the node is written in condition syntax ({ "type": … }). */
  isConditionNode(node: unknown): node is Record<string, unknown> {
    return isPlainObject(node) && typeof node.type === "string" && node.op === undefined;
  }

  /**
   * Expands a condition (or passes an expression through) into an expression, validating each
   * condition primitive against its schema. Never throws: problems become diagnostics.
   */
  expand(node: unknown, pointer = ""): { expression: unknown; diagnostics: Diagnostic[] } {
    if (isPlainObject(node)) {
      const hit = this.cache.get(node);
      if (hit && pointer === "") return hit;
    }
    const diagnostics: Diagnostic[] = [];
    const go = (n: unknown, ptr: string): unknown => {
      if (Array.isArray(n)) return { op: "and", args: n.map((x, i) => go(x, `${ptr}/${i}`)) }; // a list of conditions means "all"
      if (!this.isConditionNode(n)) return n;
      const p = this.prims.get(String(n.type));
      if (!p) {
        diagnostics.push({ severity: "error", code: "condition.unknown", message: `Unknown condition type "${String(n.type)}". Known: ${[...this.prims.keys()].sort().join(", ")}.`, pointer: `${ptr}/type` });
        return false;
      }
      const v = this.validator.validate(p.schema, n, ptr);
      diagnostics.push(...v.diagnostics);
      if (!v.valid) return false;
      return p.expand(coerceShorthands(p, n), (c) => {
        // Nested conditions keep a pointer to their parameter where possible.
        return go(c, ptr);
      });
    };
    const expression = go(node, pointer);
    const result = { expression, diagnostics };
    if (isPlainObject(node) && pointer === "") this.cache.set(node, result);
    return result;
  }

  /** Runtime expansion (content is already validated). */
  expandOrThrow(node: unknown): unknown {
    const r = this.expand(node);
    const err = r.diagnostics.find((d) => d.severity === "error");
    if (err) throw new Error(err.message);
    return r.expression;
  }
}

/**
 * Cell parameters accept a cell id ("e4") or a coordinate ([4, 3]) as shorthand for
 * { "op": "cell", "id" | "at": … }, and player parameters a player id ("white") for
 * { "op": "player", "id": … } — content authors write them the way they read them.
 */
function coerceShorthands(p: ConditionPrimitive, n: Record<string, unknown>): Record<string, unknown> {
  const props = (p.schema as { properties?: Record<string, { "x-expression"?: string }> }).properties ?? {};
  let out: Record<string, unknown> | null = null;
  for (const [k, sch] of Object.entries(props)) {
    const t = sch?.["x-expression"];
    const v = n[k];
    if ((t === "player" || t === "player|null") && typeof v === "string" && !v.startsWith("$")) {
      (out ??= { ...n })[k] = { op: "player", id: v };
      continue;
    }
    if (t !== "cell" && t !== "cell|null") continue;
    let c: unknown;
    if (typeof v === "string" && !v.startsWith("$")) c = { op: "cell", id: v };
    else if (Array.isArray(v) && v.length === 2 && v.every((x) => Number.isInteger(x))) c = { op: "cell", at: v };
    else continue;
    (out ??= { ...n })[k] = c;
  }
  return out ?? n;
}
