/**
 * Schema validation (Ajv) and the schema-driven walker that finds polymorphic primitives,
 * definition references and expressions inside definitions.
 */
import AjvModule, { type ErrorObject, type ValidateFunction } from "ajv";
import type { Diagnostic } from "../core/diagnostics.js";
import { isPlainObject, pointer as ptr } from "../core/json.js";

// ajv ships CommonJS; normalise default export under ESM/bundlers.
const Ajv = ((AjvModule as unknown as { default?: typeof AjvModule }).default ?? AjvModule) as typeof AjvModule;

export class SchemaValidator {
  private readonly ajv = new Ajv({ allErrors: true, strict: false, useDefaults: false });
  private readonly cache = new WeakMap<object, ValidateFunction>();

  /** Validates data; unknown properties become warnings (data is preserved, never stripped). */
  validate(schema: object, data: unknown, basePointer = ""): { valid: boolean; diagnostics: Diagnostic[] } {
    let fn = this.cache.get(schema);
    if (!fn) {
      const { $id: _ignored, ...rest } = schema as Record<string, unknown>;
      fn = this.ajv.compile(rest);
      this.cache.set(schema, fn);
    }
    if (fn(data)) return { valid: true, diagnostics: [] };
    return { ...convertErrors(fn.errors ?? [], basePointer) };
  }
}

function convertErrors(errors: ErrorObject[], base: string): { valid: boolean; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const anyOfPaths = new Set(errors.filter((e) => e.keyword === "anyOf" || e.keyword === "oneOf").map((e) => e.instancePath));
  const seen = new Set<string>();
  let valid = true;
  for (const e of errors) {
    const at = base + e.instancePath;
    if (e.keyword === "additionalProperties") {
      const prop = (e.params as { additionalProperty: string }).additionalProperty;
      const key = `w|${at}|${prop}`;
      if (seen.has(key)) continue;
      seen.add(key);
      diagnostics.push({
        severity: "warning",
        code: "schema.unknown-property",
        message: `Unknown property "${prop}" — it is preserved but ignored by the engine.`,
        pointer: `${at}/${prop}`,
      });
      continue;
    }
    // Inside a union, branch-specific errors are noise; keep the union error only.
    if (e.keyword !== "anyOf" && e.keyword !== "oneOf" && anyOfPaths.has(e.instancePath)) continue;
    if (e.keyword === "if") continue;
    valid = false;
    let message = e.message ?? "is invalid";
    if (e.keyword === "required") message = `missing required property "${(e.params as { missingProperty: string }).missingProperty}"`;
    if (e.keyword === "enum") message = `must be one of ${(e.params as { allowedValues: unknown[] }).allowedValues.map((v) => JSON.stringify(v)).join(", ")}`;
    if (e.keyword === "anyOf") message = "does not match any allowed form";
    const key = `e|${at}|${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    diagnostics.push({ severity: "error", code: "schema.invalid", message: `${at || "(root)"} ${message}`, pointer: at });
  }
  return { valid, diagnostics };
}

// ───────────────────────────── walker ─────────────────────────────

export interface WalkVisitor {
  ref(id: string, info: { kind: string; composition?: boolean }, pointer: string): void;
  expression(value: unknown, type: string, literals: unknown[] | undefined, context: string | undefined, pointer: string): void;
  /** A condition (condition syntax or boolean expression). */
  condition?(value: unknown, context: string | undefined, pointer: string): void;
  /** Returns the schema to continue walking with, or undefined if the primitive is unknown. */
  primitive(category: string, value: Record<string, unknown>, pointer: string): Record<string, unknown> | undefined;
}

type S = Record<string, unknown>;

function jsonType(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (Number.isInteger(v)) return "integer";
  return typeof v;
}

function typeMatches(schema: S, v: unknown): boolean {
  const t = schema.type;
  const jt = jsonType(v);
  if (t === undefined) {
    if (schema.const !== undefined) return schema.const === v;
    return true;
  }
  const ts = Array.isArray(t) ? t : [t];
  return ts.some((x) => x === jt || (x === "number" && jt === "integer"));
}

export function walkSchema(schema: S, data: unknown, path: (string | number)[], context: string | undefined, v: WalkVisitor): void {
  if (!schema || typeof schema !== "object") return;
  const here = ptr(path);
  const ctx = (schema["x-context"] as string | undefined) ?? context;

  if (schema["x-condition"] !== undefined && v.condition) {
    v.condition(data, ctx, here);
    return;
  }
  if (schema["x-expression"] !== undefined) {
    v.expression(data, schema["x-expression"] as string, schema["x-literals"] as unknown[] | undefined, ctx, here);
    return;
  }
  const refInfo = schema["x-ref"] as { kind: string; composition?: boolean } | undefined;
  if (refInfo && typeof data === "string") {
    v.ref(data, refInfo, here);
    return;
  }
  if (typeof schema["x-primitive"] === "string" && isPlainObject(data)) {
    const sub = v.primitive(schema["x-primitive"] as string, data, here);
    if (sub) walkSchema(sub, data, path, ctx, v);
    return;
  }
  for (const key of ["anyOf", "oneOf"] as const) {
    const branches = schema[key] as S[] | undefined;
    if (branches) {
      const branch = branches.find((b) => typeMatches(b, data) && (b.const === undefined || b.const === data));
      if (branch) walkSchema(branch, data, path, ctx, v);
      return;
    }
  }
  if (isPlainObject(data)) {
    const props = (schema.properties ?? {}) as Record<string, S>;
    const addl = schema.additionalProperties;
    for (const [k, val] of Object.entries(data)) {
      if (props[k]) walkSchema(props[k]!, val, [...path, k], ctx, v);
      else if (addl && typeof addl === "object") walkSchema(addl as S, val, [...path, k], ctx, v);
      else {
        const pattern = schema.patternProperties as Record<string, S> | undefined;
        if (pattern) for (const ps of Object.values(pattern)) walkSchema(ps, val, [...path, k], ctx, v);
      }
    }
    return;
  }
  if (Array.isArray(data)) {
    const items = schema.items;
    const prefix = schema.prefixItems as S[] | undefined;
    if (Array.isArray(items)) data.forEach((x, i) => items[i] && walkSchema(items[i] as S, x, [...path, i], ctx, v));
    else if (prefix) data.forEach((x, i) => prefix[i] && walkSchema(prefix[i]!, x, [...path, i], ctx, v));
    else if (items && typeof items === "object") data.forEach((x, i) => walkSchema(items as S, x, [...path, i], ctx, v));
  }
}
