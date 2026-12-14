/**
 * Static type checker for expressions (spec §6 "type-checked", §7 evaluation timing).
 * Runs at content load time and in the editor. Produces diagnostics; never throws.
 */
import type { Diagnostic } from "../core/diagnostics.js";
import { FIELD_CATALOG } from "./catalog.js";
import type { CheckApi, OperatorRegistry, ParamSpec } from "./registry.js";
import { classify } from "./syntax.js";
import { T, elementType, isAssignable as isAssignableStrict, normaliseType, typeToString, withoutNull, type ExprType } from "./types.js";
import type { EvalPurity } from "./evaluator.js";

export interface CheckEnvironment {
  /** Names available as `$name`, with their static types. */
  bindings: Record<string, ExprType>;
  purity: EvalPurity;
  /** Parameter signature of reusable expressions (for op "call"). */
  expressionSignature?: (id: string) => { parameters: { name: string; type: ExprType; required?: boolean }[]; returns: ExprType } | undefined;
  /** Human-readable description of the context, used in messages. */
  contextName?: string;
  /** Facts about the surrounding content that operators may use to refine types (CheckApi.fact). */
  facts?: Record<string, unknown>;
}

export interface CheckResult {
  type: ExprType;
  diagnostics: Diagnostic[];
  /** Definition IDs referenced by literal params with refKind (e.g. call targets). */
  references: { id: string; kind: string; pointer: string }[];
  usesRandom: boolean;
}

export function checkExpression(
  registry: OperatorRegistry,
  expr: unknown,
  expected: ExprType,
  env: CheckEnvironment,
  basePointer = "",
): CheckResult {
  const diagnostics: Diagnostic[] = [];
  const references: CheckResult["references"] = [];
  let usesRandom = false;

  const report = (severity: "error" | "warning", message: string, ptr: string) =>
    diagnostics.push({ severity, code: "expression.type", message, pointer: ptr });

  // Gradual null handling: a value that *may* be null where a non-null value is expected is a
  // warning (the evaluator rejects an actual null safely at runtime); other mismatches are errors.
  const isAssignable = (from: ExprType, to: ExprType) => isAssignableStrict(normaliseType(from), to) || isAssignableStrict(withoutNull(normaliseType(from)), to);
  const nullOnly = (from: ExprType, to: ExprType) => !isAssignableStrict(normaliseType(from), to) && isAssignableStrict(withoutNull(normaliseType(from)), to);
  const mismatch = (from: ExprType, to: ExprType, what: string, ptr: string) => {
    if (nullOnly(from, to)) report("warning", `${what} may be null here (expected ${typeToString(to)})`, ptr);
    else report("error", `${what} expects ${typeToString(to)} but received ${typeToString(normaliseType(from))}`, ptr);
  };

  function fieldType(base: ExprType, field: string, ptr: string): ExprType {
    if (base.t === "any" || base.t === "object") return T.any;
    if (base.t === "union") {
      const nonNull = base.of.filter((t) => t.t !== "null");
      if (nonNull.length === 1) return T.nullable(fieldType(nonNull[0]!, field, ptr));
      return T.any;
    }
    if (base.t === "list") {
      if (field === "length") return T.integer;
      if (/^\d+$/.test(field)) return T.nullable(base.of);
      report("error", `Lists have no field "${field}"`, ptr);
      return T.any;
    }
    const table = FIELD_CATALOG[base.t];
    if (table) {
      const info = table[field];
      if (!info) {
        report("error", `${base.t} has no field "${field}". Available: ${Object.keys(table).join(", ")}`, ptr);
        return T.any;
      }
      return info.type;
    }
    report("error", `Cannot read field "${field}" of a ${typeToString(base)}`, ptr);
    return T.any;
  }

  function infer(e: unknown, bindings: Record<string, ExprType>, ptr: string): ExprType {
    const node = classify(e);
    switch (node.kind) {
      case "literal": {
        const v = node.value;
        if (v === null) return T.null;
        if (typeof v === "boolean") return T.boolean;
        if (typeof v === "number") return Number.isInteger(v) ? T.integer : T.number;
        if (typeof v === "string") return T.string;
        return T.any;
      }
      case "list": {
        const types = node.items.map((x, i) => infer(x, bindings, `${ptr}/${i}`));
        if (types.length === 2 && types.every((t) => t.t === "integer")) return T.list(T.integer);
        if (types.length === 0) return T.list();
        const first = types[0]!;
        return T.list(types.every((t) => isAssignable(t, first) && isAssignable(first, t)) ? first : T.any);
      }
      case "object": {
        for (const [k, v] of Object.entries(node.entries)) infer(v, bindings, `${ptr}/${k}`);
        return T.object;
      }
      case "ref": {
        if (node.name === "") {
          report("error", `Malformed reference "${node.path[0]}"`, ptr);
          return T.any;
        }
        let type = bindings[node.name];
        if (!type) {
          const avail = Object.keys(bindings).map((n) => `$${n}`).join(", ") || "none";
          report("error", `Unknown reference "$${node.name}"${env.contextName ? ` in ${env.contextName}` : ""}. Available: ${avail}`, ptr);
          return T.any;
        }
        for (const f of node.path) type = fieldType(type, f, ptr);
        return type;
      }
      case "op":
        return inferOp(node.op, node.node, bindings, ptr);
    }
  }

  function inferOp(op: string, n: Record<string, unknown>, bindings: Record<string, ExprType>, ptr: string): ExprType {
    const spec = registry.get(op);
    if (!spec) {
      report("error", `Unknown operator "${op}"`, ptr);
      return T.any;
    }
    if (spec.purity !== "pure") {
      usesRandom = usesRandom || spec.purity === "random";
      if (env.purity === "pure") {
        report(
          "error",
          `Operator "${op}" is ${spec.purity === "random" ? "random" : "state-changing"} and is not allowed ${env.contextName ? `in ${env.contextName}` : "here"}. ` +
            `Evaluate it at a declared moment (initialisation, trigger, action) and store the result in a variable.`,
          ptr,
        );
      }
    }
    // Operators whose literal parameters contain nested expressions with their own scoping.
    if (op === "let") {
      const scope = { ...bindings };
      const bs = n.bindings;
      if (bs === null || typeof bs !== "object" || Array.isArray(bs)) {
        report("error", `"bindings" of "let" must be an object`, `${ptr}/bindings`);
      } else {
        for (const [k, v] of Object.entries(bs as Record<string, unknown>)) scope[k] = infer(v, scope, `${ptr}/bindings/${k}`);
      }
      if (n.in === undefined) {
        report("error", `Operator "let" requires parameter "in"`, ptr);
        return T.any;
      }
      return infer(n.in, scope, `${ptr}/in`);
    }
    if (op === "once" && n.value !== undefined) infer(n.value, bindings, `${ptr}/value`);
    if (op === "format" && n.values && typeof n.values === "object" && !Array.isArray(n.values)) {
      for (const [k, v] of Object.entries(n.values as Record<string, unknown>)) infer(v, bindings, `${ptr}/values/${k}`);
    }
    if (op === "weightedChoice" && Array.isArray(n.choices)) {
      n.choices.forEach((c, i) => {
        if (c && typeof c === "object" && !Array.isArray(c)) {
          const cc = c as Record<string, unknown>;
          infer(cc.value, bindings, `${ptr}/choices/${i}/value`);
          const wt = infer(cc.weight, bindings, `${ptr}/choices/${i}/weight`);
          if (!isAssignable(wt, T.number)) report("error", `weight must be a number`, `${ptr}/choices/${i}/weight`);
        } else report("error", `choices[${i}] must be { "value": …, "weight": … }`, `${ptr}/choices/${i}`);
      });
    }
    if (op === "call" && n.args && typeof n.args === "object" && !env.expressionSignature?.(String(n.expression))) {
      for (const [k, v] of Object.entries(n.args as Record<string, unknown>)) infer(v, bindings, `${ptr}/args/${k}`);
    }
    for (const key of Object.keys(n)) {
      if (key !== "op" && key !== "comment" && !(key in spec.params)) {
        report("warning", `Operator "${op}" has no parameter "${key}" (it will be ignored)`, `${ptr}/${key}`);
      }
    }
    const types = new Map<string, ExprType>();
    const listTypes = new Map<string, ExprType[]>();
    // Evaluate non-body params first so body params can bind element types.
    const entries = Object.entries(spec.params) as [string, ParamSpec][];
    for (const [name, ps] of entries) {
      const raw = n[name];
      const pptr = `${ptr}/${name}`;
      if (raw === undefined) {
        if (ps.required) report("error", `Operator "${op}" requires parameter "${name}"`, ptr);
        continue;
      }
      if (ps.kind === "expr") {
        const t = infer(raw, bindings, pptr);
        if (!isAssignable(t, ps.type) || nullOnly(t, ps.type)) mismatch(t, ps.type, `"${name}" of "${op}"`, pptr);
        types.set(name, t);
      } else if (ps.kind === "exprList") {
        if (Array.isArray(raw)) {
          const ts = raw.map((x, i) => {
            const t = infer(x, bindings, `${pptr}/${i}`);
            if (!isAssignable(t, ps.type) || nullOnly(t, ps.type)) mismatch(t, ps.type, `"${name}[${i}]" of "${op}"`, `${pptr}/${i}`);
            return t;
          });
          if (ps.minItems !== undefined && raw.length < ps.minItems) report("error", `"${name}" of "${op}" needs at least ${ps.minItems} items`, pptr);
          if (ps.maxItems !== undefined && raw.length > ps.maxItems) report("error", `"${name}" of "${op}" accepts at most ${ps.maxItems} items`, pptr);
          listTypes.set(name, ts);
        } else {
          const t = infer(raw, bindings, pptr);
          if (!isAssignable(t, T.list(ps.type))) report("error", `"${name}" of "${op}" must be a list`, pptr);
          listTypes.set(name, [elementType(t)]);
        }
      } else if (ps.kind === "literal") {
        if (ps.refKind && typeof raw === "string") references.push({ id: raw, kind: ps.refKind, pointer: pptr });
        const sType = ps.schema.type;
        if (sType === "string" && typeof raw !== "string") report("error", `"${name}" of "${op}" must be a string`, pptr);
        if (sType === "integer" && !Number.isInteger(raw)) report("error", `"${name}" of "${op}" must be an integer`, pptr);
        const en = ps.schema.enum as unknown[] | undefined;
        if (en && !en.includes(raw)) report("error", `"${name}" of "${op}" must be one of ${en.map((x) => JSON.stringify(x)).join(", ")}`, pptr);
      }
    }
    for (const [name, ps] of entries) {
      if (ps.kind !== "body" || n[name] === undefined) continue;
      const listT = types.get(ps.bindsElementOf) ?? T.any;
      const asName = typeof n.as === "string" ? n.as : "item";
      const inner = { ...bindings, [asName]: elementType(listT), index: T.integer };
      const t = infer(n[name], inner, `${ptr}/${name}`);
      if (!isAssignable(t, ps.type) || nullOnly(t, ps.type)) mismatch(t, ps.type, `"${name}" of "${op}"`, `${ptr}/${name}`);
      types.set(name, t);
    }
    if (op === "call" && typeof n.expression === "string") {
      const sig = env.expressionSignature?.(n.expression);
      if (sig) {
        const args = (n.args ?? {}) as Record<string, unknown>;
        for (const p of sig.parameters) {
          if (p.required && !(p.name in args)) report("error", `Expression "${n.expression}" requires argument "${p.name}"`, ptr);
          if (p.name in args) {
            const t = infer(args[p.name], bindings, `${ptr}/args/${p.name}`);
            if (!isAssignable(t, p.type)) {
              report("error", `Argument "${p.name}" expects ${typeToString(p.type)} but received ${typeToString(t)}`, `${ptr}/args/${p.name}`);
            }
          }
        }
        for (const k of Object.keys(args)) {
          if (!sig.parameters.some((p) => p.name === k)) report("warning", `Expression "${n.expression}" has no parameter "${k}"`, `${ptr}/args/${k}`);
        }
        return sig.returns;
      }
    }
    const api: CheckApi = {
      typeOf: (p) => types.get(p) ?? T.any,
      typesOf: (p) => listTypes.get(p) ?? [],
      literal: (p) => n[p],
      fact: (name) => env.facts?.[name],
      error: (m, p) => report("error", `${op}: ${m}`, p ? `${ptr}/${p}` : ptr),
      warn: (m, p) => report("warning", `${op}: ${m}`, p ? `${ptr}/${p}` : ptr),
    };
    return spec.result(api);
  }

  const type = normaliseType(infer(expr, env.bindings, basePointer));
  if (nullOnly(type, expected)) report("warning", `This value may be null (expected ${typeToString(expected)})`, basePointer);
  else if (!isAssignable(type, expected)) {
    report("error", `Expected ${typeToString(expected)} but this expression produces ${typeToString(type)}`, basePointer);
  }
  return { type, diagnostics, references, usesRandom };
}
