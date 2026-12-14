/**
 * Built-in expression operators. Each is a generic primitive; content composes them.
 * Adding an operator: register an OperatorSpec here (or from another module) — the checker,
 * evaluator, JSON schema export and editor pick it up automatically.
 */
import { TAG_MATCH_SCHEMA, tagsMatch, type TagMatch } from "../core/tags.js";
import type { EvalApi, ExpressionHost, OperatorRegistry, OperatorSpec } from "./registry.js";
import { T, arithmeticResult, elementType, isComparable, isNumeric, normaliseType, typeToString, withoutNull, type ExprType } from "./types.js";
import { isCoordinate, isRef, makeRef, refId, valuesEqual, type Ref } from "./values.js";

const NUM = T.number;
const ANY = T.any;
const BOOL = T.boolean;

function num(api: EvalApi, v: unknown, what: string): number {
  if (typeof v !== "number" || Number.isNaN(v)) api.fail(`${what} must be a number (received ${JSON.stringify(v)})`);
  return v;
}
function list(api: EvalApi, v: unknown, what: string): unknown[] {
  if (!Array.isArray(v)) api.fail(`${what} must be a list`);
  return v;
}
function truthy(api: EvalApi, v: unknown, what: string): boolean {
  if (typeof v !== "boolean") api.fail(`${what} must be a boolean (received ${JSON.stringify(v)})`);
  return v;
}
function toCoord(api: EvalApi, v: unknown, what: string): [number, number] {
  if (isCoordinate(v)) return v;
  if (isRef(v, "cell")) {
    const c = api.host.getField(v, "coordinate");
    if (isCoordinate(c)) return c;
  }
  api.fail(`${what} must be a coordinate [x, y] or a cell`);
}
function compareValues(a: unknown, b: unknown): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  const sa = JSON.stringify(a);
  const sb = JSON.stringify(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

const argsNumbers = (description: string, min = 1, max?: number) =>
  ({ kind: "exprList", type: NUM, required: true, description, minItems: min, ...(max ? { maxItems: max } : {}) }) as const;

const lambdaParams = (bodyName: string, bodyType: ExprType, required: boolean, description: string) => ({
  list: { kind: "expr", type: T.list(), required: true, description: "The collection." } as const,
  as: { kind: "literal", schema: { type: "string", pattern: "^[A-Za-z_][A-Za-z0-9_]*$" }, description: 'Name bound to each element (default "item"; "$index" is also bound).', default: "item" } as const,
  [bodyName]: { kind: "body", type: bodyType, required, description, bindsElementOf: "list" } as const,
});

function eachElement(api: EvalApi, fn: (item: unknown, index: number, value: unknown) => void, body: string): void {
  const items = list(api, api.arg("list"), "list");
  const as = (api.literal("as") as string) ?? "item";
  items.forEach((item, index) => {
    api.step();
    fn(item, index, api.has(body) ? api.evalBody(body, { [as]: item, index }) : true);
  });
}

export const CORE_OPERATORS: OperatorSpec[] = [
  // ───────────── literal / meta ─────────────
  {
    op: "literal",
    category: "literal",
    description: "Returns its value verbatim without evaluating it (use for objects containing an \"op\" key or strings starting with $).",
    purity: "pure",
    params: { value: { kind: "literal", schema: {}, required: true, description: "Any JSON value." } },
    result: () => ANY,
    evaluate: (api) => api.literal("value"),
    example: { op: "literal", value: { op: "not-an-operator" } },
  },
  {
    op: "let",
    category: "meta",
    description: "Binds named intermediate values (temporary scope) and evaluates `in` with them. Bindings are evaluated in order and may refer to earlier ones.",
    purity: "pure",
    params: {
      bindings: { kind: "literal", schema: { type: "object" }, required: true, description: "Name → expression." },
      in: { kind: "literal", schema: { "x-expression": "any" }, required: true, description: "Expression using the bindings as $name." },
    },
    result: () => ANY, // refined by the checker's special handling
    evaluate: (api) => {
      const extra: Record<string, unknown> = {};
      for (const [k, v] of Object.entries((api.literal("bindings") ?? {}) as Record<string, unknown>)) {
        extra[k] = api.evalWith(v, extra);
      }
      return api.evalWith(api.literal("in"), extra);
    },
    example: { op: "let", bindings: { d: 2 }, in: { op: "multiply", args: ["$d", 3] } },
  },
  {
    op: "call",
    category: "meta",
    description: "Calls a reusable, parameterised expression definition.",
    purity: "pure",
    params: {
      expression: { kind: "literal", schema: { type: "string" }, required: true, description: "ID of an expression or condition definition.", refKind: "expression|condition" },
      args: { kind: "literal", schema: { type: "object" }, description: "Argument expressions by parameter name." },
    },
    result: () => ANY,
    evaluate: (api) => {
      const args: Record<string, unknown> = {};
      for (const [k, v] of Object.entries((api.literal("args") ?? {}) as Record<string, unknown>)) args[k] = api.evalWith(v, {});
      return api.callExpression(api.literal("expression") as string, args);
    },
    example: { op: "call", expression: "examples:expression/pieces_left", args: { player: "$player" } },
  },
  {
    op: "once",
    category: "meta",
    description:
      "Evaluates `value` the first time it is reached for the given scope/target and remembers the result (stored in the game state). " +
      "Makes 'once per game / per player / per piece / per turn' evaluation explicit.",
    purity: "stateful",
    params: {
      key: { kind: "literal", schema: { type: "string" }, required: true, description: "Memo key, unique within the scope." },
      scope: { kind: "literal", schema: { type: "string", enum: ["game", "player", "piece", "turn"] }, description: "Memo scope.", default: "game" },
      target: { kind: "expr", type: ANY, description: "Player or piece the value belongs to (player/piece scopes)." },
      value: { kind: "literal", schema: { "x-expression": "any" }, required: true, description: "Expression evaluated once." },
    },
    result: () => ANY,
    evaluate: (api) => {
      const scope = api.literal("scope") as string;
      let scoped = `${scope}:`;
      if (scope === "player" || scope === "piece") {
        const id = refId(api.arg("target"));
        if (!id) api.fail(`scope "${scope}" needs a target`);
        scoped += `${id}:`;
      } else if (scope === "turn") {
        scoped += `${api.host.getField(makeRef("state", "state"), "turnNumber")}:`;
      }
      scoped += api.literal("key") as string;
      const hit = api.host.memoGet(scoped);
      if (hit.found) return hit.value;
      const value = api.evalWith(api.literal("value"), {});
      api.host.memoSet(scoped, value);
      return value;
    },
    example: { op: "once", key: "bonus", value: { op: "randomInt", min: 1, max: 6 } },
  },

  // ───────────── math ─────────────
  {
    op: "add", category: "math", purity: "pure", description: "Sum of all arguments.",
    params: { args: argsNumbers("Numbers to add.") },
    result: (c) => arithmeticResult(c.typesOf("args")),
    evaluate: (api) => api.args("args").reduce<number>((s, v, i) => s + num(api, v, `args[${i}]`), 0),
    example: { op: "add", args: [1, { op: "variable", scope: "piece", key: "level" }] },
  },
  {
    op: "subtract", category: "math", purity: "pure", description: "First argument minus all following arguments.",
    params: { args: argsNumbers("Minuend followed by subtrahends.") },
    result: (c) => arithmeticResult(c.typesOf("args")),
    evaluate: (api) => {
      const xs = api.args("args").map((v, i) => num(api, v, `args[${i}]`));
      return xs.slice(1).reduce((s, v) => s - v, xs[0]!);
    },
  },
  {
    op: "multiply", category: "math", purity: "pure", description: "Product of all arguments.",
    params: { args: argsNumbers("Factors.") },
    result: (c) => arithmeticResult(c.typesOf("args")),
    evaluate: (api) => api.args("args").reduce<number>((s, v, i) => s * num(api, v, `args[${i}]`), 1),
  },
  {
    op: "divide", category: "math", purity: "pure", description: "args[0] / args[1]. Division by zero is an error. Use `round` for integer division.",
    params: { args: argsNumbers("[dividend, divisor]", 2, 2) },
    result: () => NUM,
    evaluate: (api) => {
      const [a, b] = api.args("args").map((v, i) => num(api, v, `args[${i}]`));
      if (b === 0) api.fail("division by zero");
      return a! / b!;
    },
  },
  {
    op: "mod", category: "math", purity: "pure", description: "Mathematical modulo: result has the sign of the divisor (e.g. -1 mod 8 = 7).",
    params: { args: argsNumbers("[dividend, divisor]", 2, 2) },
    result: (c) => arithmeticResult(c.typesOf("args")),
    evaluate: (api) => {
      const [a, b] = api.args("args").map((v, i) => num(api, v, `args[${i}]`));
      if (b === 0) api.fail("modulo by zero");
      return ((a! % b!) + b!) % b!;
    },
  },
  {
    op: "min", category: "math", purity: "pure", description: "Smallest argument.",
    params: { args: argsNumbers("Numbers (or one list expression).") },
    result: (c) => arithmeticResult(c.typesOf("args")),
    evaluate: (api) => {
      const xs = api.args("args").map((v, i) => num(api, v, `args[${i}]`));
      if (xs.length === 0) api.fail("needs at least one value");
      return Math.min(...xs);
    },
  },
  {
    op: "max", category: "math", purity: "pure", description: "Largest argument.",
    params: { args: argsNumbers("Numbers (or one list expression).") },
    result: (c) => arithmeticResult(c.typesOf("args")),
    evaluate: (api) => {
      const xs = api.args("args").map((v, i) => num(api, v, `args[${i}]`));
      if (xs.length === 0) api.fail("needs at least one value");
      return Math.max(...xs);
    },
  },
  {
    op: "clamp", category: "math", purity: "pure", description: "Restricts `value` to [min, max].",
    params: {
      value: { kind: "expr", type: NUM, required: true, description: "Value to clamp." },
      min: { kind: "expr", type: NUM, required: true, description: "Lower bound." },
      max: { kind: "expr", type: NUM, required: true, description: "Upper bound." },
    },
    result: (c) => arithmeticResult([c.typeOf("value"), c.typeOf("min"), c.typeOf("max")]),
    evaluate: (api) => {
      const v = num(api, api.arg("value"), "value");
      const lo = num(api, api.arg("min"), "min");
      const hi = num(api, api.arg("max"), "max");
      if (lo > hi) api.fail(`min (${lo}) is greater than max (${hi})`);
      return Math.min(hi, Math.max(lo, v));
    },
    example: { op: "clamp", value: { op: "subtract", args: [3000, 50] }, min: 0, max: 3000 },
  },
  {
    op: "abs", category: "math", purity: "pure", description: "Absolute value.",
    params: { value: { kind: "expr", type: NUM, required: true, description: "Number." } },
    result: (c) => arithmeticResult([c.typeOf("value")]),
    evaluate: (api) => Math.abs(num(api, api.arg("value"), "value")),
  },
  {
    op: "round", category: "math", purity: "pure", description: "Rounds to an integer.",
    params: {
      value: { kind: "expr", type: NUM, required: true, description: "Number." },
      mode: { kind: "literal", schema: { type: "string", enum: ["nearest", "floor", "ceil", "trunc"] }, description: "Rounding mode.", default: "nearest" },
    },
    result: () => T.integer,
    evaluate: (api) => {
      const v = num(api, api.arg("value"), "value");
      const mode = api.literal("mode");
      return mode === "floor" ? Math.floor(v) : mode === "ceil" ? Math.ceil(v) : mode === "trunc" ? Math.trunc(v) : Math.round(v);
    },
  },

  // ───────────── logic ─────────────
  {
    op: "and", category: "logic", purity: "pure", description: "True if every argument is true (short-circuits).",
    params: { args: { kind: "exprList", type: BOOL, required: true, description: "Booleans." } },
    result: () => BOOL,
    evaluate: (api) => {
      const raw = api.node.args;
      if (!Array.isArray(raw)) return api.args("args").every((v, i) => truthy(api, v, `args[${i}]`));
      for (let i = 0; i < raw.length; i++) if (!truthy(api, api.evalWith(raw[i], {}), `args[${i}]`)) return false;
      return true;
    },
  },
  {
    op: "or", category: "logic", purity: "pure", description: "True if any argument is true (short-circuits).",
    params: { args: { kind: "exprList", type: BOOL, required: true, description: "Booleans." } },
    result: () => BOOL,
    evaluate: (api) => {
      const raw = api.node.args;
      if (!Array.isArray(raw)) return api.args("args").some((v, i) => truthy(api, v, `args[${i}]`));
      for (let i = 0; i < raw.length; i++) if (truthy(api, api.evalWith(raw[i], {}), `args[${i}]`)) return true;
      return false;
    },
  },
  {
    op: "xor", category: "logic", purity: "pure", description: "True if an odd number of arguments are true.",
    params: { args: { kind: "exprList", type: BOOL, required: true, description: "Booleans.", minItems: 2 } },
    result: () => BOOL,
    evaluate: (api) => api.args("args").reduce<boolean>((acc, v, i) => acc !== truthy(api, v, `args[${i}]`), false),
  },
  {
    op: "not", category: "logic", purity: "pure", description: "Negation.",
    params: { value: { kind: "expr", type: BOOL, required: true, description: "Boolean." } },
    result: () => BOOL,
    evaluate: (api) => !truthy(api, api.arg("value"), "value"),
  },
  {
    op: "if", category: "logic", purity: "pure", description: "Conditional: `then` if `condition` is true, else `else`.",
    params: {
      condition: { kind: "expr", type: BOOL, required: true, description: "Boolean." },
      then: { kind: "expr", type: ANY, required: true, description: "Value when true." },
      else: { kind: "expr", type: ANY, description: "Value when false (default null)." },
    },
    result: (c) => (c.typeOf("then").t === c.typeOf("else").t ? c.typeOf("then") : T.union(c.typeOf("then"), c.typeOf("else"))),
    evaluate: (api) => (truthy(api, api.arg("condition"), "condition") ? api.arg("then") : api.arg("else")),
    example: { op: "if", condition: { op: "eq", args: ["$piece.moveCount", 0] }, then: 2, else: 1 },
  },
  {
    op: "coalesce", category: "logic", purity: "pure", description: "First argument that is not null.",
    params: { args: { kind: "exprList", type: ANY, required: true, description: "Candidates." } },
    result: (c) => {
      const ts = c.typesOf("args");
      if (ts.length === 0) return ANY;
      // If a later candidate can never be null, the result is never null.
      const last = ts[ts.length - 1]!;
      const neverNull = !(last.t === "null" || (last.t === "union" && last.of.some((t) => t.t === "null")));
      return neverNull ? normaliseType({ t: "union", of: ts.map(withoutNull) }) : normaliseType({ t: "union", of: ts });
    },
    evaluate: (api) => {
      for (const x of Array.isArray(api.node.args) ? api.node.args : api.args("args")) {
        const v = api.evalWith(x, {});
        if (v !== null && v !== undefined) return v;
      }
      return null;
    },
  },

  // ───────────── comparison ─────────────
  ...(
    [
      ["eq", "Equal (references equal a string with their id).", (a: unknown, b: unknown) => valuesEqual(a, b)],
      ["neq", "Not equal.", (a: unknown, b: unknown) => !valuesEqual(a, b)],
    ] as const
  ).map(
    ([op, description, fn]): OperatorSpec => ({
      op, category: "compare", purity: "pure", description,
      params: { args: { kind: "exprList", type: ANY, required: true, description: "[left, right]", minItems: 2, maxItems: 2 } },
      result: (c) => {
        const [a, b] = c.typesOf("args");
        if (a && b && !isComparable(a, b)) c.warn(`comparing ${typeToString(a)} with ${typeToString(b)} is always ${op === "eq" ? "false" : "true"}`);
        return BOOL;
      },
      evaluate: (api) => {
        const [a, b] = api.args("args");
        return fn(a, b);
      },
    }),
  ),
  ...(
    [
      ["gt", "Greater than.", (d: number) => d > 0],
      ["gte", "Greater than or equal.", (d: number) => d >= 0],
      ["lt", "Less than.", (d: number) => d < 0],
      ["lte", "Less than or equal.", (d: number) => d <= 0],
    ] as const
  ).map(
    ([op, description, fn]): OperatorSpec => ({
      op, category: "compare", purity: "pure", description,
      params: { args: { kind: "exprList", type: NUM, required: true, description: "[left, right]", minItems: 2, maxItems: 2 } },
      result: () => BOOL,
      evaluate: (api) => {
        const [a, b] = api.args("args").map((v, i) => num(api, v, `args[${i}]`));
        return fn(a! - b!);
      },
    }),
  ),
  {
    op: "compare", category: "compare", purity: "pure",
    description: "Compares `left` and `right` with a named operator (the form used by the visual condition builder).",
    params: {
      left: { kind: "expr", type: ANY, required: true, description: "Left operand." },
      operator: { kind: "literal", schema: { type: "string", enum: ["equal", "notEqual", "greater", "greaterOrEqual", "less", "lessOrEqual"] }, required: true, description: "Comparison." },
      right: { kind: "expr", type: ANY, required: true, description: "Right operand." },
    },
    result: (c) => {
      const o = c.literal("operator");
      if (o !== "equal" && o !== "notEqual") {
        if (!isNumeric(c.typeOf("left"))) c.error("ordered comparison needs a numeric left operand", "left");
        if (!isNumeric(c.typeOf("right"))) c.error("ordered comparison needs a numeric right operand", "right");
      }
      return BOOL;
    },
    evaluate: (api) => {
      const a = api.arg("left");
      const b = api.arg("right");
      switch (api.literal("operator")) {
        case "equal": return valuesEqual(a, b);
        case "notEqual": return !valuesEqual(a, b);
        case "greater": return num(api, a, "left") > num(api, b, "right");
        case "greaterOrEqual": return num(api, a, "left") >= num(api, b, "right");
        case "less": return num(api, a, "left") < num(api, b, "right");
        case "lessOrEqual": return num(api, a, "left") <= num(api, b, "right");
      }
      return api.fail("unknown comparison operator");
    },
    example: { op: "compare", left: "$piece.moveCount", operator: "equal", right: 0 },
  },

  // ───────────── collections ─────────────
  {
    op: "count", category: "collection", purity: "pure", description: "Number of elements (optionally only those matching `where`).",
    params: lambdaParams("where", BOOL, false, "Optional predicate."),
    result: () => T.integer,
    evaluate: (api) => {
      let n = 0;
      eachElement(api, (_i, _x, ok) => { if (truthy(api, ok, "where")) n++; }, "where");
      return n;
    },
  },
  {
    op: "filter", category: "collection", purity: "pure", description: "Elements for which `where` is true.",
    params: lambdaParams("where", BOOL, true, "Predicate."),
    result: (c) => c.typeOf("list"),
    evaluate: (api) => {
      const out: unknown[] = [];
      eachElement(api, (item, _i, ok) => { if (truthy(api, ok, "where")) out.push(item); }, "where");
      return out;
    },
    example: { op: "filter", list: "$owner.pieces", as: "p", where: { op: "eq", args: ["$p.type", "standard:piece/pawn"] } },
  },
  {
    op: "map", category: "collection", purity: "pure", description: "Transforms each element with `value`.",
    params: lambdaParams("value", ANY, true, "Transformation."),
    result: (c) => T.list(c.typeOf("value")),
    evaluate: (api) => {
      const out: unknown[] = [];
      eachElement(api, (_item, _i, v) => out.push(v), "value");
      return out;
    },
  },
  {
    op: "any", category: "collection", purity: "pure", description: "True if some element satisfies `where`.",
    params: lambdaParams("where", BOOL, true, "Predicate."),
    result: () => BOOL,
    evaluate: (api) => {
      let r = false;
      eachElement(api, (_x, _i, ok) => { if (truthy(api, ok, "where")) r = true; }, "where");
      return r;
    },
  },
  {
    op: "all", category: "collection", purity: "pure", description: "True if every element satisfies `where` (true for an empty list).",
    params: lambdaParams("where", BOOL, true, "Predicate."),
    result: () => BOOL,
    evaluate: (api) => {
      let r = true;
      eachElement(api, (_x, _i, ok) => { if (!truthy(api, ok, "where")) r = false; }, "where");
      return r;
    },
  },
  {
    op: "select", category: "collection", purity: "pure", description: "First element satisfying `where`, or null.",
    params: lambdaParams("where", BOOL, true, "Predicate."),
    result: (c) => T.nullable(elementType(c.typeOf("list"))),
    evaluate: (api) => {
      let found: unknown = null;
      let done = false;
      eachElement(api, (item, _i, ok) => { if (!done && truthy(api, ok, "where")) { found = item; done = true; } }, "where");
      return found;
    },
  },
  {
    op: "sort", category: "collection", purity: "pure", description: "Stable sort by `by` (default: the element itself).",
    params: {
      ...lambdaParams("by", ANY, false, "Sort key."),
      order: { kind: "literal", schema: { type: "string", enum: ["ascending", "descending"] }, description: "Order.", default: "ascending" },
    },
    result: (c) => c.typeOf("list"),
    evaluate: (api) => {
      const keyed: { item: unknown; key: unknown; i: number }[] = [];
      const hasBy = api.has("by");
      eachElement(api, (item, i, key) => keyed.push({ item, key: hasBy ? key : item, i }), "by");
      const dir = api.literal("order") === "descending" ? -1 : 1;
      keyed.sort((a, b) => dir * compareValues(a.key, b.key) || a.i - b.i);
      return keyed.map((k) => k.item);
    },
  },
  {
    op: "first", category: "collection", purity: "pure", description: "First element or null.",
    params: { list: { kind: "expr", type: T.list(), required: true, description: "Collection." } },
    result: (c) => T.nullable(elementType(c.typeOf("list"))),
    evaluate: (api) => list(api, api.arg("list"), "list")[0] ?? null,
  },
  {
    op: "last", category: "collection", purity: "pure", description: "Last element or null.",
    params: { list: { kind: "expr", type: T.list(), required: true, description: "Collection." } },
    result: (c) => T.nullable(elementType(c.typeOf("list"))),
    evaluate: (api) => {
      const xs = list(api, api.arg("list"), "list");
      return xs[xs.length - 1] ?? null;
    },
  },
  {
    op: "at", category: "collection", purity: "pure", description: "Element at a zero-based index (negative counts from the end) or null.",
    params: {
      list: { kind: "expr", type: T.list(), required: true, description: "Collection." },
      index: { kind: "expr", type: T.integer, required: true, description: "Index." },
    },
    result: (c) => T.nullable(elementType(c.typeOf("list"))),
    evaluate: (api) => {
      const xs = list(api, api.arg("list"), "list");
      const i = num(api, api.arg("index"), "index");
      return xs[i < 0 ? xs.length + i : i] ?? null;
    },
  },
  {
    op: "slice", category: "collection", purity: "pure", description: "Sub-list from `start` (inclusive) to `end` (exclusive).",
    params: {
      list: { kind: "expr", type: T.list(), required: true, description: "Collection." },
      start: { kind: "expr", type: T.integer, description: "Start index.", default: 0 },
      end: { kind: "expr", type: T.integer, description: "End index (default: length)." },
    },
    result: (c) => c.typeOf("list"),
    evaluate: (api) => {
      const xs = list(api, api.arg("list"), "list");
      const end = api.arg("end");
      return xs.slice(num(api, api.arg("start"), "start"), end === null ? undefined : num(api, end, "end"));
    },
  },
  {
    op: "contains", category: "collection", purity: "pure", description: "True if the list contains the value.",
    params: {
      list: { kind: "expr", type: T.list(), required: true, description: "Collection." },
      value: { kind: "expr", type: ANY, required: true, description: "Value to look for." },
    },
    result: () => BOOL,
    evaluate: (api) => {
      const v = api.arg("value");
      return list(api, api.arg("list"), "list").some((x) => valuesEqual(x, v));
    },
  },
  {
    op: "indexOf", category: "collection", purity: "pure", description: "Index of the value in the list, or -1.",
    params: {
      list: { kind: "expr", type: T.list(), required: true, description: "Collection." },
      value: { kind: "expr", type: ANY, required: true, description: "Value." },
    },
    result: () => T.integer,
    evaluate: (api) => {
      const v = api.arg("value");
      return list(api, api.arg("list"), "list").findIndex((x) => valuesEqual(x, v));
    },
  },
  {
    op: "sum", category: "collection", purity: "pure", description: "Sum of a list of numbers.",
    params: { list: { kind: "expr", type: T.list(NUM), required: true, description: "Numbers." } },
    result: (c) => arithmeticResult([elementType(c.typeOf("list"))]),
    evaluate: (api) => list(api, api.arg("list"), "list").reduce<number>((s, v, i) => s + num(api, v, `list[${i}]`), 0),
  },
  {
    op: "unique", category: "collection", purity: "pure", description: "Removes duplicates, keeping first occurrences (set semantics).",
    params: { list: { kind: "expr", type: T.list(), required: true, description: "Collection." } },
    result: (c) => c.typeOf("list"),
    evaluate: (api) => {
      const out: unknown[] = [];
      for (const x of list(api, api.arg("list"), "list")) if (!out.some((y) => valuesEqual(x, y))) out.push(x);
      return out;
    },
  },
  ...(
    [
      ["union", "Elements in any list (no duplicates)."],
      ["intersection", "Elements present in every list."],
      ["difference", "Elements of the first list not present in any other list."],
    ] as const
  ).map(
    ([op, description]): OperatorSpec => ({
      op, category: "collection", purity: "pure", description,
      params: { lists: { kind: "exprList", type: T.list(), required: true, description: "Lists.", minItems: 1 } },
      result: (c) => c.typesOf("lists")[0] ?? T.list(),
      evaluate: (api) => {
        const ls = api.args("lists").map((l, i) => list(api, l, `lists[${i}]`));
        const has = (xs: unknown[], v: unknown) => xs.some((x) => valuesEqual(x, v));
        const out: unknown[] = [];
        if (op === "union") for (const l of ls) for (const x of l) { if (!has(out, x)) out.push(x); }
        if (op === "intersection") for (const x of ls[0]!) { if (!has(out, x) && ls.every((l) => has(l, x))) out.push(x); }
        if (op === "difference") for (const x of ls[0]!) { if (!has(out, x) && !ls.slice(1).some((l) => has(l, x))) out.push(x); }
        api.checkCollectionSize(out.length);
        return out;
      },
    }),
  ),
  {
    op: "concat", category: "collection", purity: "pure", description: "Concatenates lists (keeps duplicates).",
    params: { lists: { kind: "exprList", type: T.list(), required: true, description: "Lists." } },
    result: (c) => c.typesOf("lists")[0] ?? T.list(),
    evaluate: (api) => {
      const out = api.args("lists").flatMap((l, i) => list(api, l, `lists[${i}]`));
      api.checkCollectionSize(out.length);
      return out;
    },
  },
  {
    op: "range", category: "collection", purity: "pure", description: "Integers from `from` (inclusive) to `to` (exclusive) by `step`.",
    params: {
      from: { kind: "expr", type: T.integer, description: "Start.", default: 0 },
      to: { kind: "expr", type: T.integer, required: true, description: "End (exclusive)." },
      step: { kind: "expr", type: T.integer, description: "Step (non-zero).", default: 1 },
    },
    result: () => T.list(T.integer),
    evaluate: (api) => {
      const from = num(api, api.arg("from"), "from");
      const to = num(api, api.arg("to"), "to");
      const step = num(api, api.arg("step"), "step");
      if (step === 0) api.fail("step must not be zero");
      const n = Math.max(0, Math.ceil((to - from) / step));
      api.checkCollectionSize(n);
      return Array.from({ length: n }, (_, i) => from + i * step);
    },
  },
  {
    op: "get", category: "collection", purity: "pure", description: "Reads a field of an object or reference by (dynamic) name.",
    params: {
      object: { kind: "expr", type: ANY, required: true, description: "Object or reference." },
      key: { kind: "expr", type: T.string, required: true, description: "Field name." },
    },
    result: () => ANY,
    evaluate: (api) => {
      const o = api.arg("object");
      const k = api.arg("key");
      if (typeof k !== "string") return api.fail("key must be a string");
      if (o === null) return null;
      if (isRef(o)) return api.host.getField(o, k);
      if (typeof o === "object" && !Array.isArray(o)) return (o as Record<string, unknown>)[k] ?? null;
      return api.fail("object must be an object or reference");
    },
  },

  // ───────────── random (effectful contexts only) ─────────────
  {
    op: "randomInt", category: "random", purity: "random", description: "Uniform random integer in [min, max].",
    params: {
      min: { kind: "expr", type: T.integer, required: true, description: "Minimum (inclusive)." },
      max: { kind: "expr", type: T.integer, required: true, description: "Maximum (inclusive)." },
    },
    result: () => T.integer,
    evaluate: (api) => api.rng().int(num(api, api.arg("min"), "min"), num(api, api.arg("max"), "max")),
  },
  {
    op: "randomFloat", category: "random", purity: "random", description: "Uniform random decimal in [min, max).",
    params: {
      min: { kind: "expr", type: NUM, description: "Minimum.", default: 0 },
      max: { kind: "expr", type: NUM, description: "Maximum.", default: 1 },
    },
    result: () => NUM,
    evaluate: (api) => {
      const lo = num(api, api.arg("min"), "min");
      const hi = num(api, api.arg("max"), "max");
      return lo + api.rng().float() * (hi - lo);
    },
  },
  {
    op: "chance", category: "random", purity: "random", description: "True with the given probability (0–1).",
    params: { probability: { kind: "expr", type: NUM, required: true, description: "Probability between 0 and 1." } },
    result: () => BOOL,
    evaluate: (api) => api.rng().chance(num(api, api.arg("probability"), "probability")),
    example: { op: "chance", probability: 0.05 },
  },
  {
    op: "randomBool", category: "random", purity: "random", description: "Fair coin flip.",
    params: {},
    result: () => BOOL,
    evaluate: (api) => api.rng().chance(0.5),
  },
  {
    op: "choice", category: "random", purity: "random", description: "Uniformly selects one element of `values`.",
    params: { values: { kind: "exprList", type: ANY, required: true, description: "Candidates (or one list expression)." } },
    result: (c) => c.typesOf("values")[0] ?? ANY,
    evaluate: (api) => {
      const xs = api.args("values");
      if (xs.length === 0) api.fail("cannot choose from an empty list");
      return api.rng().pick(xs);
    },
    example: { op: "choice", values: ["white", "black"] },
  },
  {
    op: "weightedChoice", category: "random", purity: "random", description: "Selects a value with probability proportional to its weight.",
    params: { choices: { kind: "literal", schema: { type: "array", items: { type: "object", required: ["value", "weight"], properties: { value: { "x-expression": "any", description: "The value (may be an expression)." }, weight: { "x-expression": "number", description: "Relative weight (may be an expression)." } } } }, required: true, description: "[{ value, weight }] (both may be expressions)." } },
    result: () => ANY,
    evaluate: (api) => {
      const raw = (api.literal("choices") ?? []) as { value: unknown; weight: unknown }[];
      const items = raw.map((c, i) => ({ value: api.evalWith(c.value, {}), weight: num(api, api.evalWith(c.weight, {}), `choices[${i}].weight`) }));
      if (items.some((i) => i.weight < 0)) api.fail("weights must not be negative");
      return api.rng().weightedPick(items);
    },
    example: { op: "weightedChoice", choices: [{ value: "white", weight: 50 }, { value: "black", weight: 50 }] },
  },
  {
    op: "shuffle", category: "random", purity: "random", description: "Returns the list in random order.",
    params: { list: { kind: "expr", type: T.list(), required: true, description: "Collection." } },
    result: (c) => c.typeOf("list"),
    evaluate: (api) => api.rng().shuffle(list(api, api.arg("list"), "list")),
  },
  {
    op: "sample", category: "random", purity: "random", description: "Selects `count` distinct elements at random.",
    params: {
      list: { kind: "expr", type: T.list(), required: true, description: "Collection." },
      count: { kind: "expr", type: T.integer, required: true, description: "Number of unique items." },
    },
    result: (c) => c.typeOf("list"),
    evaluate: (api) => {
      const xs = list(api, api.arg("list"), "list");
      const n = num(api, api.arg("count"), "count");
      if (n > xs.length) api.fail(`cannot select ${n} unique items from ${xs.length}`);
      return api.rng().sample(xs, n);
    },
  },

  // ───────────── state / board access ─────────────
  {
    op: "variable", category: "state", purity: "pure", description: "Reads a variable from a scope (game, player, team, piece, pieceType, cell, turn, event, trigger, engine).",
    params: {
      scope: { kind: "literal", schema: { type: "string", enum: ["game", "player", "team", "piece", "pieceType", "cell", "turn", "event", "trigger", "engine"] }, required: true, description: "Variable scope." },
      key: { kind: "literal", schema: { type: "string" }, required: true, description: "Variable key." },
      target: { kind: "expr", type: ANY, description: "Owner of the variable for player/team/piece/pieceType/cell/engine scopes. Defaults from context ($piece, $player, …)." },
    },
    result: () => ANY,
    evaluate: (api) => api.host.readVariable(api.literal("scope") as string, api.literal("key") as string, api.has("target") ? api.arg("target") : null, api.bindings),
    example: { op: "variable", scope: "piece", key: "level" },
  },
  {
    op: "cell", category: "board", purity: "pure", description: "Cell at a coordinate or with an ID; null if it does not exist.",
    params: {
      at: { kind: "expr", type: T.coordinate, description: "[x, y] coordinate." },
      id: { kind: "expr", type: T.string, description: "Cell ID (e.g. \"e4\")." },
    },
    result: () => T.nullable(T.cell),
    evaluate: (api) => {
      if (api.has("id")) {
        const id = api.arg("id");
        if (typeof id !== "string") return api.fail("id must be a string");
        return api.host.cellById(id);
      }
      return api.host.cellAt(toCoord(api, api.arg("at"), "at"));
    },
  },
  {
    op: "player", category: "state", purity: "pure", description: "Reference to a player by ID.",
    params: { id: { kind: "expr", type: T.string, required: true, description: "Player ID." } },
    result: () => T.player,
    evaluate: (api) => makeRef("player", String(refId(api.arg("id")))),
  },
  {
    op: "pieceType", category: "state", purity: "pure", description: "Reference to a piece type definition.",
    params: { id: { kind: "literal", schema: { type: "string" }, required: true, description: "Piece definition ID.", refKind: "piece" } },
    result: () => T.pieceType,
    evaluate: (api) => makeRef("pieceType", api.literal("id") as string),
  },
  {
    op: "pieces", category: "state", purity: "pure", description: "Pieces on the board matching all given filters, in allocation order.",
    params: {
      owner: { kind: "expr", type: T.nullable(T.player), description: "Owner filter." },
      type: { kind: "expr", type: T.nullable(T.pieceType), description: "Piece-type filter." },
      tag: { kind: "expr", type: T.nullable(T.string), description: "Tag filter (one tag; a trailing * matches a prefix)." },
      tags: { kind: "literal", schema: TAG_MATCH_SCHEMA as never, description: "Tag match: a list (any) or {all, any, none}." },
      region: { kind: "expr", type: T.nullable(T.string), description: "Region filter (owner-relative role names allowed when owner is given)." },
    },
    result: () => T.list(T.piece),
    example: { op: "pieces", owner: "$player" },
    examples: [
      { label: "One player's pawns", value: { op: "pieces", owner: "$player", type: { op: "pieceType", id: "standard:piece/pawn" } } },
      { label: "Royal pieces of everyone (by tag)", value: { op: "pieces", tag: "royal" } },
      { label: "Tag match: pieces that are pawns or knights but not royal", value: { op: "pieces", tags: { any: ["pawn", "knight"], none: ["royal"] } } },
      { label: "Pieces in a region (a role, resolved through the owner)", value: { op: "pieces", owner: "$player", region: "promotion" } },
      { label: "Pieces in a named board region", value: { op: "pieces", region: "center" } },
    ],
    evaluate: (api) =>
      api.host.pieces({
        owner: refId(api.arg("owner")),
        type: refId(api.arg("type")),
        tag: api.arg("tag") as string | null,
        tags: (api.literal("tags") as TagMatch | undefined) ?? null,
        region: api.arg("region") as string | null,
      }),
  },
  {
    op: "matchTags", category: "state", purity: "pure", description: "True if a tag list satisfies a tag match (a list = any; {all, any, none}; trailing * = prefix).",
    params: {
      tags: { kind: "expr", type: T.list(T.string), required: true, description: "Tags to test, e.g. $piece.tags." },
      match: { kind: "literal", schema: TAG_MATCH_SCHEMA as never, required: true, description: "Tag match." },
    },
    result: () => T.boolean,
    evaluate: (api) => {
      const tags = api.arg("tags");
      return Array.isArray(tags) && tagsMatch(api.literal("match") as TagMatch, tags as string[]);
    },
  },
  {
    op: "regionCells", category: "board", purity: "pure", description: "Cells of a named board region. With `player`, role names (e.g. \"promotion\") are resolved through the player's region mapping.",
    params: {
      region: { kind: "expr", type: T.string, required: true, description: "Region name or player role." },
      player: { kind: "expr", type: T.nullable(T.player), description: "Player for role-name resolution." },
    },
    result: () => T.list(T.cell),
    evaluate: (api) => {
      const p = api.arg("player");
      return api.host.regionCells(String(api.arg("region")), isRef(p) ? p : typeof p === "string" ? makeRef("player", p) : null);
    },
  },
  {
    op: "inRegion", category: "board", purity: "pure", description: "True if the cell belongs to the region (role names resolved via `player`).",
    params: {
      cell: { kind: "expr", type: T.nullable(T.cell), required: true, description: "Cell." },
      region: { kind: "expr", type: T.string, required: true, description: "Region name or player role." },
      player: { kind: "expr", type: T.nullable(T.player), description: "Player for role-name resolution." },
    },
    result: () => BOOL,
    evaluate: (api) => {
      const c = api.arg("cell");
      if (c === null) return false;
      const p = api.arg("player");
      const pr = isRef(p) ? p : typeof p === "string" ? makeRef("player", p) : null;
      const cell = isRef(c) ? c : makeRef("cell", String(c));
      if (api.host.cellInRegion) return api.host.cellInRegion(cell, String(api.arg("region")), pr);
      return api.host.regionCells(String(api.arg("region")), pr).some((x) => valuesEqual(x, cell));
    },
  },
  {
    op: "offset", category: "board", purity: "pure", description: "Cell reached from `cell` by an absolute vector (respecting wrapping and links); null if none.",
    params: {
      cell: { kind: "expr", type: T.cell, required: true, description: "Origin cell." },
      vector: { kind: "expr", type: T.coordinate, required: true, description: "[dx, dy]." },
    },
    result: () => T.nullable(T.cell),
    evaluate: (api) => {
      const c = api.arg("cell");
      if (!isRef(c, "cell")) return api.fail("cell must be a cell");
      return api.host.offsetCell(c, toCoord(api, api.arg("vector"), "vector"));
    },
  },
  {
    op: "relativeVector", category: "board", purity: "pure", description: "Converts a [right, forward] vector in a player's orientation to an absolute [dx, dy].",
    params: {
      player: { kind: "expr", type: T.player, required: true, description: "Player whose orientation is used." },
      vector: { kind: "expr", type: T.coordinate, required: true, description: "[right, forward]." },
    },
    result: () => T.coordinate,
    evaluate: (api) => {
      const p = api.arg("player");
      const pr = isRef(p) ? p : makeRef("player", String(p));
      const [r, f] = toCoord(api, api.arg("vector"), "vector");
      const right = api.host.getField(pr, "right") as [number, number];
      const fwd = api.host.getField(pr, "forward") as [number, number];
      return [r * right[0] + f * fwd[0], r * right[1] + f * fwd[1]];
    },
  },
  ...rotateAsOperators(),
  ...textOperators(),
  {
    op: "distance", category: "board", purity: "pure", description: "Distance between two cells/coordinates (geometric, ignoring wrapping).",
    params: {
      from: { kind: "expr", type: T.union(T.cell, T.coordinate), required: true, description: "First cell or coordinate." },
      to: { kind: "expr", type: T.union(T.cell, T.coordinate), required: true, description: "Second cell or coordinate." },
      metric: { kind: "literal", schema: { type: "string", enum: ["chebyshev", "manhattan", "euclidean", "file", "rank"] }, description: "Metric (chebyshev = king steps).", default: "chebyshev" },
    },
    result: (c) => (c.literal("metric") === "euclidean" ? NUM : T.integer),
    evaluate: (api) => {
      const [ax, ay] = toCoord(api, api.arg("from"), "from");
      const [bx, by] = toCoord(api, api.arg("to"), "to");
      const dx = Math.abs(ax - bx);
      const dy = Math.abs(ay - by);
      switch (api.literal("metric")) {
        case "manhattan": return dx + dy;
        case "euclidean": return Math.hypot(dx, dy);
        case "file": return dx;
        case "rank": return dy;
        default: return Math.max(dx, dy);
      }
    },
  },
  {
    op: "coordinate", category: "board", purity: "pure", description: "[x, y] of a cell.",
    params: { cell: { kind: "expr", type: T.cell, required: true, description: "Cell." } },
    result: () => T.coordinate,
    evaluate: (api) => toCoord(api, api.arg("cell"), "cell"),
  },
];

export function registerCoreOperators(registry: OperatorRegistry): void {
  for (const spec of CORE_OPERATORS) registry.register(spec);
}

export type { Ref };

/** The 8 symmetries of the square grid, rotations first (identity, 90°, 180°, 270°, then mirrors). */
const GRID_TURNS: ((x: number, y: number) => [number, number])[] = [
  (x, y) => [x, y], (x, y) => [-y, x], (x, y) => [-x, -y], (x, y) => [y, -x],
  (x, y) => [-x, y], (x, y) => [x, -y], (x, y) => [y, x], (x, y) => [-y, -x],
];

/** Whether `to` is one of the 8 rotations/reflections of `from`. */
export function isGridTurnOf(from: readonly number[], to: readonly number[]): boolean {
  return GRID_TURNS.some((t) => {
    const [a, b] = t(from[0]!, from[1]!);
    return a === to[0] && b === to[1];
  });
}

const literalCoord = (v: unknown): [number, number] | null => (Array.isArray(v) && v.length === 2 && v.every((x) => Number.isInteger(x)) ? [v[0], v[1]] : null);

/**
 * rotateAs (and its old name turnLike): turns a vector the way one vector was turned into another.
 * The result is null only when `to` is not a rotation/reflection of `from`; the checker proves it
 * is not null when both are literals that match, or when `to` is $vector inside a movement rule
 * whose every vector is a rotation/reflection of `from` (then every candidate move matches).
 */
function rotateAsOperators(): OperatorSpec[] {
  const make = (op: string, fromKey: string, toKey: string, deprecated: boolean): OperatorSpec => ({
    op, category: "board", purity: "pure",
    description: deprecated
      ? `Old name of rotateAs (\`${fromKey}\` = from, \`${toKey}\` = to); prefer rotateAs.`
      : "Rotates (or mirrors) `vector` exactly the way `from` is rotated (or mirrored) to give `to`. In a symmetric movement rule $vector is the move being made, so with `from` = the vector as written in the rule and `to` = $vector, this turns a vector you write once — e.g. [0, 1], \"one step ahead\" — to point the same way as each move. Xiangqi horse: the leg cell is offset($origin, rotateAs([0, 1], from: [1, 2], to: $vector)) for a leap written as [1, 2]. The result is null only if `to` is not a rotation or mirror image of `from`; inside a movement rule where every vector is one of those images, it is never null (no warning).",
    params: {
      vector: { kind: "expr", type: T.coordinate, required: true, description: "The vector to turn, written the same way as `from` (e.g. [0, 1] = one step in the rule's own direction)." },
      [fromKey]: { kind: "expr", type: T.coordinate, required: true, description: "A vector as written in the rule (e.g. [1, 2])." },
      [toKey]: { kind: "expr", type: T.coordinate, required: true, description: "The same vector after the rule's symmetry turned it — usually $vector, the move being made." },
    },
    result: (c) => {
      const f = literalCoord(c.literal(fromKey));
      const t = literalCoord(c.literal(toKey));
      if (f && t) return isGridTurnOf(f, t) ? T.coordinate : T.null;
      if (f && c.literal(toKey) === "$vector") {
        const vs = c.fact?.("movementVectors") as number[][] | undefined;
        if (vs?.length && vs.every((v) => isGridTurnOf(f, v))) return T.coordinate;
      }
      return T.nullable(T.coordinate);
    },
    evaluate: (api) => {
      const [vx, vy] = toCoord(api, api.arg("vector"), "vector");
      const [lx, ly] = toCoord(api, api.arg(fromKey), fromKey);
      const [ix, iy] = toCoord(api, api.arg(toKey), toKey);
      for (const t of GRID_TURNS) {
        const [a, b] = t(lx, ly);
        if (a === ix && b === iy) return t(vx, vy);
      }
      return null;
    },
    example: { op: "rotateAs", vector: [0, 1], from: [1, 2], to: [-2, 1] },
    ...(deprecated ? { deprecated: "rotateAs" } : {}),
  });
  return [make("rotateAs", "from", "to", false), make("turnLike", "like", "into", true)];
}

/**
 * Human-readable text for any value: a piece is "White Queen", a cell "a4", a piece type
 * "Knight", a player "White", lists are joined with commas.
 */
export function describeValue(host: ExpressionHost, v: unknown): string {
  if (v === null || v === undefined) return "nothing";
  if (Array.isArray(v)) return v.map((x) => describeValue(host, x)).join(", ");
  if (isRef(v)) {
    const r = v as Ref;
    const f = (ref: Ref, field: string) => { try { return host.getField(ref, field); } catch { return null; } };
    switch (r.ref) {
      case "piece": {
        const owner = f(r, "owner") as Ref | null;
        const type = f(r, "type") as Ref | null;
        return `${owner ? String(f(owner, "name") ?? owner.id) : ""} ${type ? String(f(type, "name") ?? type.id) : r.id}`.trim();
      }
      case "cell": return String(f(r, "id") ?? r.id);
      case "player": case "pieceType": case "team": return String(f(r, "name") ?? r.id);
      default: return String(f(r, "name") ?? r.id);
    }
  }
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "object") return JSON.stringify(v);
  // A piece type written as its id ("standard:piece/knight") reads as its name.
  if (typeof v === "string" && /^[\w-]+:piece\/[\w-]+$/.test(v)) {
    try {
      const n = host.getField(makeRef("pieceType", v), "name");
      if (typeof n === "string") return n;
    } catch {
      /* not a known piece type */
    }
  }
  return String(v);
}

function textOperators(): OperatorSpec[] {
  return [
    {
      op: "notNull", category: "logic", purity: "pure",
      description: "The value, when you know it cannot be null here (e.g. the cell of a piece that is on the board): its type loses the null, so no \"may be null\" warning. If it is null after all, the expression stops with an error (the action is undone and the message says where). Use coalesce instead when null is possible and has a sensible fallback.",
      params: { value: { kind: "expr", type: ANY, required: true, description: "A value that may be null in general." }, message: { kind: "literal", schema: { type: "string" }, description: "Error message if it is null." } },
      result: (c) => withoutNull(c.typeOf("value")),
      evaluate: (api) => {
        const v = api.arg("value");
        if (v === null || v === undefined) api.fail(String(api.literal("message") ?? "a value that should be present is missing (null)"));
        return v;
      },
      example: { op: "notNull", value: "$piece.cell" },
    },
    {
      op: "format", category: "text", purity: "pure",
      description: "Builds a text from a template: each {name} is replaced by the value of `values.name`, described for people (a piece reads \"White Queen\", a cell \"a4\", a piece type \"Knight\", a player \"White\", a list \"a, b\"). Use {name.field} for a field of a value.",
      params: {
        text: { kind: "literal", schema: { type: "string" }, required: true, description: "Template, e.g. \"{piece} ({cell}) became a {type}\"." },
        values: { kind: "literal", schema: { type: "object", additionalProperties: { "x-expression": "any" }, "x-free-expressions": true }, description: "Name → expression for each {name} in the template." },
      },
      result: () => T.string,
      evaluate: (api) => {
        const vals: Record<string, unknown> = {};
        for (const [k, e] of Object.entries((api.literal("values") ?? {}) as Record<string, unknown>)) vals[k] = api.evalWith(e, {});
        return String(api.literal("text") ?? "").replace(/\{([A-Za-z_][\w.]*)\}/g, (_m, path: string) => {
          const [head, ...rest] = path.split(".");
          let v: unknown = head! in vals ? vals[head!] : api.bindings[head!];
          for (const f of rest) v = isRef(v) ? api.host.getField(v as Ref, f) : v && typeof v === "object" ? (v as Record<string, unknown>)[f] : undefined;
          return describeValue(api.host, v);
        });
      },
      example: { op: "format", text: "{piece} ({cell}) transformed into a {type}", values: { piece: "$piece", cell: "$piece.cell", type: "standard:piece/knight" } },
    },
    {
      op: "describe", category: "text", purity: "pure",
      description: "A value as text for people (a piece reads \"White Queen\", a cell \"a4\", a piece type \"Knight\", a player \"White\").",
      params: { value: { kind: "expr", type: ANY, required: true, description: "Any value." } },
      result: () => T.string,
      evaluate: (api) => describeValue(api.host, api.arg("value")),
      example: { op: "describe", value: "$piece" },
    },
  ];
}
