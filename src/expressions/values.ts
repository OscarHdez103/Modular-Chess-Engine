/**
 * Runtime value representation for the expression language.
 *
 * Game objects are referenced by tagged, JSON-serialisable objects so values can be stored in
 * variables, saved, and compared structurally:
 *   { "ref": "piece", "id": "p12" }   { "ref": "player", "id": "white" }
 *   { "ref": "cell", "id": "e4" }     { "ref": "pieceType", "id": "standard:piece/queen" }
 *   { "ref": "team", "id": "north" }
 */
import { deepEqual, isPlainObject } from "../core/json.js";

export type RefKind = "piece" | "player" | "cell" | "pieceType" | "team" | "state" | "event";

export interface Ref {
  ref: RefKind;
  id: string;
}

const interned = new Map<string, Map<string, Ref>>();

/**
 * References are immutable value objects, interned per (kind, id) so hot paths (movement
 * conditions, event payloads) do not allocate a new object for every binding.
 */
export function makeRef(ref: RefKind, id: string): Ref {
  let byId = interned.get(ref);
  if (!byId) interned.set(ref, (byId = new Map()));
  let r = byId.get(id);
  if (!r) {
    if (byId.size > 100_000) byId.clear(); // bounded memory for very long sessions
    byId.set(id, (r = Object.freeze({ ref, id }) as Ref));
  }
  return r;
}

export function isRef(value: unknown, kind?: RefKind): value is Ref {
  return (
    isPlainObject(value) &&
    typeof value.ref === "string" &&
    typeof value.id === "string" &&
    (kind === undefined || value.ref === kind)
  );
}

export function refId(value: unknown): string | null {
  if (isRef(value)) return value.id;
  if (typeof value === "string") return value;
  return null;
}

/** Equality with friendly coercion: a reference equals a string equal to its id. */
export function valuesEqual(a: unknown, b: unknown): boolean {
  if (isRef(a) && typeof b === "string") return a.id === b;
  if (isRef(b) && typeof a === "string") return b.id === a;
  if (isRef(a) && isRef(b)) return a.ref === b.ref && a.id === b.id;
  return deepEqual(a, b);
}

export function describeValue(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "list";
  if (isRef(value)) return `${value.ref} reference`;
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

export function isCoordinate(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    Number.isInteger(value[0]) &&
    Number.isInteger(value[1])
  );
}
