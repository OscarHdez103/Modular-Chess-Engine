/**
 * Surface syntax of expressions (see docs/ARCHITECTURE.md §6.3):
 *   - literals: number, boolean, null, plain strings
 *   - reference strings: "$name.field.sub" ("$$text" is the literal string "$text")
 *   - lists: arrays whose elements are expressions
 *   - operations: objects with an "op" key
 *   - literal objects: objects without "op" (values are expressions)
 */
import { isPlainObject } from "../core/json.js";

export type ExprNode =
  | { kind: "literal"; value: unknown }
  | { kind: "ref"; name: string; path: string[] }
  | { kind: "list"; items: unknown[] }
  | { kind: "object"; entries: Record<string, unknown> }
  | { kind: "op"; op: string; node: Record<string, unknown> };

const REF_PATTERN = /^\$([A-Za-z_][A-Za-z0-9_]*)((?:\.[A-Za-z0-9_]+)*)$/;

const objectCache = new WeakMap<object, ExprNode>();
const stringCache = new Map<string, ExprNode>();

/** Classifies an expression node. Results are cached (content data is immutable once loaded). */
export function classify(expr: unknown): ExprNode {
  if (typeof expr === "string") {
    let hit = stringCache.get(expr);
    if (!hit) {
      hit = classifyUncached(expr);
      if (stringCache.size < 50_000) stringCache.set(expr, hit);
    }
    return hit;
  }
  if (expr !== null && typeof expr === "object") {
    let hit = objectCache.get(expr);
    if (!hit) {
      hit = classifyUncached(expr);
      objectCache.set(expr, hit);
    }
    return hit;
  }
  return { kind: "literal", value: expr };
}

function classifyUncached(expr: unknown): ExprNode {
  if (typeof expr === "string") {
    if (expr.startsWith("$$")) return { kind: "literal", value: expr.slice(1) };
    if (expr.startsWith("$")) {
      const m = REF_PATTERN.exec(expr);
      if (!m) return { kind: "ref", name: "", path: [expr] }; // malformed; checker reports
      const path = m[2] ? m[2].slice(1).split(".") : [];
      return { kind: "ref", name: m[1]!, path };
    }
    return { kind: "literal", value: expr };
  }
  if (Array.isArray(expr)) return { kind: "list", items: expr };
  if (isPlainObject(expr)) {
    if (typeof expr.op === "string") return { kind: "op", op: expr.op, node: expr };
    return { kind: "object", entries: expr };
  }
  return { kind: "literal", value: expr };
}

export function isMalformedRef(node: ExprNode): boolean {
  return node.kind === "ref" && node.name === "";
}

/** True if the value is (syntactically) a dynamic expression rather than a plain literal. */
export function isDynamic(expr: unknown): boolean {
  const n = classify(expr);
  if (n.kind === "ref" || n.kind === "op") return true;
  if (n.kind === "list") return n.items.some(isDynamic);
  if (n.kind === "object") return Object.values(n.entries).some(isDynamic);
  return false;
}
