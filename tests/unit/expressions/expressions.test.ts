import { describe, expect, it } from "vitest";
import { LimitExceededError } from "../../../src/core/errors.js";
import { makeLimits } from "../../../src/core/limits.js";
import { Rng, createRngState } from "../../../src/core/rng.js";
import { Evaluator, NullHost, checkExpression, createOperatorRegistry, T, parseType, typeToString } from "../../../src/expressions/index.js";

const ops = createOperatorRegistry();
const pure = (expr: unknown, bindings: Record<string, unknown> = {}) => new Evaluator(ops, new NullHost(), { purity: "pure" }).evaluate(expr, bindings);
const effectful = (seed: string) => new Evaluator(ops, new NullHost(), { purity: "effectful", rng: new Rng(createRngState(seed)) });
const check = (expr: unknown, expected = T.any, bindings = {}, purity: "pure" | "effectful" = "pure") =>
  checkExpression(ops, expr, expected, { bindings, purity });

describe("expression evaluation (spec §6)", () => {
  it("supports the spec example: 1 + piece level", () => {
    const expr = { op: "add", args: [1, "$level"] };
    expect(pure(expr, { level: 2 })).toBe(3);
  });

  it("arithmetic, modulo, min/max, clamp, abs, rounding", () => {
    expect(pure({ op: "subtract", args: [10, 3, 2] })).toBe(5);
    expect(pure({ op: "multiply", args: [2, 3, 4] })).toBe(24);
    expect(pure({ op: "divide", args: [7, 2] })).toBe(3.5);
    expect(pure({ op: "mod", args: [-1, 8] })).toBe(7);
    expect(pure({ op: "min", args: [4, 2, 9] })).toBe(2);
    expect(pure({ op: "max", args: [4, 2, 9] })).toBe(9);
    expect(pure({ op: "clamp", value: { op: "subtract", args: [3000, 3500] }, min: 0, max: 3000 })).toBe(0);
    expect(pure({ op: "abs", value: -3 })).toBe(3);
    expect(pure({ op: "round", value: 2.5, mode: "floor" })).toBe(2);
    expect(pure({ op: "round", value: 2.5 })).toBe(3);
    expect(() => pure({ op: "divide", args: [1, 0] })).toThrow(/division by zero/);
  });

  it("logic with short-circuit, xor, if, coalesce", () => {
    expect(pure({ op: "and", args: [false, { op: "divide", args: [1, 0] }] })).toBe(false);
    expect(pure({ op: "or", args: [true, "$missing"] })).toBe(true);
    expect(pure({ op: "xor", args: [true, true, true] })).toBe(true);
    expect(pure({ op: "not", value: false })).toBe(true);
    expect(pure({ op: "if", condition: { op: "gt", args: [3, 2] }, then: "yes", else: "no" })).toBe("yes");
    expect(pure({ op: "coalesce", args: [null, null, 5] })).toBe(5);
  });

  it("comparisons including the named compare form and reference/id equality", () => {
    expect(pure({ op: "compare", left: "$n", operator: "greaterOrEqual", right: 3 }, { n: 3 })).toBe(true);
    expect(pure({ op: "eq", args: [{ op: "literal", value: { ref: "player", id: "black" } }, "black"] })).toBe(true);
    expect(pure({ op: "neq", args: [[1, 2], [1, 2]] })).toBe(false);
  });

  it("collections: count/filter/map/sort/select/any/all/contains/sets/range", () => {
    const xs = [5, 3, 8, 1];
    expect(pure({ op: "count", list: "$xs", as: "x", where: { op: "gt", args: ["$x", 2] } }, { xs })).toBe(3);
    expect(pure({ op: "filter", list: "$xs", as: "x", where: { op: "lt", args: ["$x", 5] } }, { xs })).toEqual([3, 1]);
    expect(pure({ op: "map", list: "$xs", as: "x", value: { op: "multiply", args: ["$x", "$index"] } }, { xs })).toEqual([0, 3, 16, 3]);
    expect(pure({ op: "sort", list: "$xs", order: "descending" }, { xs })).toEqual([8, 5, 3, 1]);
    expect(pure({ op: "sort", list: [{ n: "b", v: 2 }, { n: "a", v: 1 }], as: "o", by: "$o.v" })).toEqual([{ n: "a", v: 1 }, { n: "b", v: 2 }]);
    expect(pure({ op: "select", list: "$xs", as: "x", where: { op: "gt", args: ["$x", 6] } }, { xs })).toBe(8);
    expect(pure({ op: "any", list: "$xs", as: "x", where: { op: "eq", args: ["$x", 1] } }, { xs })).toBe(true);
    expect(pure({ op: "all", list: [], as: "x", where: false })).toBe(true);
    expect(pure({ op: "contains", list: "$xs", value: 8 }, { xs })).toBe(true);
    expect(pure({ op: "union", lists: [[1, 2], [2, 3]] })).toEqual([1, 2, 3]);
    expect(pure({ op: "intersection", lists: [[1, 2, 3], [2, 3, 4]] })).toEqual([2, 3]);
    expect(pure({ op: "difference", lists: [[1, 2, 3], [2]] })).toEqual([1, 3]);
    expect(pure({ op: "range", to: 4 })).toEqual([0, 1, 2, 3]);
    expect(pure({ op: "sum", list: "$xs" }, { xs })).toBe(17);
    expect(pure({ op: "at", list: "$xs", index: -1 }, { xs })).toBe(1);
  });

  it("let bindings (temporary values) and literal escapes", () => {
    expect(pure({ op: "let", bindings: { a: 2, b: { op: "multiply", args: ["$a", 5] } }, in: { op: "add", args: ["$a", "$b"] } })).toBe(12);
    expect(pure("$$notARef")).toBe("$notARef");
    expect(pure({ op: "literal", value: { op: "add" } })).toEqual({ op: "add" });
    expect(pure({ a: { op: "add", args: [1, 1] } })).toEqual({ a: 2 });
  });

  it("reusable parameterised expressions via call", () => {
    const ev = new Evaluator(ops, new NullHost(), {
      purity: "pure",
      expressions: (id) => (id === "x:expression/double" ? { id, parameters: [{ name: "v" }], body: { op: "multiply", args: ["$v", 2] } } : undefined),
    });
    expect(ev.evaluate({ op: "call", expression: "x:expression/double", args: { v: 21 } })).toBe(42);
  });

  it("refuses randomness in pure contexts (previews cannot consume RNG)", () => {
    expect(() => pure({ op: "randomInt", min: 1, max: 6 })).toThrow(/pure|deterministic/);
  });

  it("random operators are reproducible with the same seed", () => {
    const expr = [
      { op: "randomInt", min: 1, max: 6 },
      { op: "weightedChoice", choices: [{ value: "white", weight: 50 }, { value: "black", weight: 50 }] },
      { op: "shuffle", list: [1, 2, 3, 4, 5] },
      { op: "sample", list: ["a", "b", "c", "d"], count: 2 },
      { op: "chance", probability: 0.5 },
      { op: "choice", values: ["x", "y", "z"] },
      { op: "randomFloat", min: 0, max: 10 },
    ];
    expect(effectful("s1").evaluate(expr)).toEqual(effectful("s1").evaluate(expr));
    expect(effectful("s1").evaluate(expr)).not.toEqual(effectful("s2").evaluate(expr));
  });

  it("once memoises a random value", () => {
    const host = new NullHost();
    const ev = new Evaluator(ops, host, { purity: "effectful", rng: new Rng(createRngState("memo")) });
    const expr = { op: "once", key: "roll", value: { op: "randomInt", min: 1, max: 1000000 } };
    const first = ev.evaluate(expr);
    expect(ev.evaluate(expr)).toBe(first);
  });

  it("enforces the step budget (malformed content cannot freeze the app)", () => {
    const ev = new Evaluator(ops, new NullHost(), { purity: "pure", limits: makeLimits({ expressionSteps: 50 }) });
    expect(() => ev.evaluate({ op: "map", list: { op: "range", to: 1000 }, as: "x", value: "$x" })).toThrow(LimitExceededError);
  });

  it("enforces collection size and recursion limits", () => {
    const small = new Evaluator(ops, new NullHost(), { purity: "pure", limits: makeLimits({ collectionSize: 10 }) });
    expect(() => small.evaluate({ op: "range", to: 100 })).toThrow(LimitExceededError);
    const recursive = new Evaluator(ops, new NullHost(), {
      purity: "pure",
      expressions: (id) => ({ id, parameters: [], body: { op: "call", expression: id } }),
    });
    expect(() => recursive.evaluate({ op: "call", expression: "x:expression/loop" })).toThrow(LimitExceededError);
  });
});

describe("expression type checking (spec §6 'type-checked')", () => {
  it("accepts well-typed expressions", () => {
    expect(check({ op: "add", args: [1, 2] }, T.integer).diagnostics).toEqual([]);
    expect(check({ op: "gt", args: ["$n", 3] }, T.boolean, { n: T.integer }).diagnostics).toEqual([]);
  });
  it("reports wrong operand types with a readable message", () => {
    const r = check({ op: "add", args: [1, "three"] }, T.number);
    expect(r.diagnostics[0]!.message).toMatch(/expects number but received string/);
  });
  it("reports unknown references and operators", () => {
    expect(check("$nope", T.any, { piece: T.piece }).diagnostics[0]!.message).toMatch(/Unknown reference "\$nope".*Available: \$piece/);
    expect(check({ op: "frobnicate" }).diagnostics[0]!.message).toMatch(/Unknown operator/);
  });
  it("types fields of game objects via the read-only catalogue", () => {
    expect(check("$piece.moveCount", T.integer, { piece: T.piece }).diagnostics).toEqual([]);
    expect(check("$piece.colour", T.any, { piece: T.piece }).diagnostics[0]!.message).toMatch(/piece has no field "colour"/);
    expect(check("$piece.owner.regions.promotion", T.any, { piece: T.piece }).diagnostics).toEqual([]);
  });
  it("forbids random operators in pure contexts", () => {
    const r = check({ op: "chance", probability: 0.05 }, T.boolean, {}, "pure");
    expect(r.diagnostics[0]!.message).toMatch(/random.*not allowed/);
    expect(check({ op: "chance", probability: 0.05 }, T.boolean, {}, "effectful").diagnostics).toEqual([]);
  });
  it("checks the expected result type", () => {
    expect(check({ op: "eq", args: [1, 1] }, T.integer).diagnostics[0]!.message).toMatch(/Expected integer but this expression produces boolean/);
  });
  it("checks let bindings and lambda element types", () => {
    expect(check({ op: "let", bindings: { x: 2 }, in: { op: "add", args: ["$x", 1] } }, T.integer).diagnostics).toEqual([]);
    const r = check({ op: "filter", list: "$ps", as: "p", where: { op: "gt", args: ["$p.moveCount", 0] } }, T.list(T.piece), { ps: T.list(T.piece) });
    expect(r.diagnostics).toEqual([]);
  });
  it("possibly-null values where a value is required are warnings, not errors", () => {
    const r = check({ op: "distance", from: "$a", to: "$p.cell" }, T.integer, { a: T.cell, p: T.piece });
    expect(r.diagnostics.map((d) => d.severity)).toEqual(["warning"]);
    expect(r.diagnostics[0]!.message).toMatch(/may be null/);
  });
  it("parses type names", () => {
    expect(typeToString(parseType("list<piece|null>"))).toBe("list<piece|null>");
  });
});
