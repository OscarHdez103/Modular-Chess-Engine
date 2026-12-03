/**
 * `extends` resolution (spec §3 "Optional inheritance and explicit overrides").
 *
 * Merge rules (documented in docs/guides/content-basics.md):
 *   - objects merge recursively, child properties win
 *   - arrays and scalars in the child replace the parent's value
 *   - { "$delete": true } removes an inherited property
 *   - metadata (id, name, extends) always comes from the child
 */
import { deepClone, isPlainObject, type JsonObject } from "../core/json.js";

export function isDeleteMarker(v: unknown): boolean {
  return isPlainObject(v) && v.$delete === true && Object.keys(v).length === 1;
}

export function mergeDefinitions(parent: JsonObject, child: JsonObject): JsonObject {
  const out = mergeValue(deepClone(parent), child) as JsonObject;
  out.id = child.id!;
  out.extends = child.extends ?? null;
  return out;
}

function mergeValue(base: unknown, over: unknown): unknown {
  if (isPlainObject(base) && isPlainObject(over)) {
    const out: Record<string, unknown> = { ...base };
    for (const [k, v] of Object.entries(over)) {
      if (isDeleteMarker(v)) delete out[k];
      else out[k] = k in out ? mergeValue(out[k], v) : stripDeleteMarkers(deepClone(v));
    }
    return out;
  }
  return stripDeleteMarkers(deepClone(over));
}

function stripDeleteMarkers(v: unknown): unknown {
  if (isPlainObject(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (!isDeleteMarker(x)) out[k] = stripDeleteMarkers(x);
    return out;
  }
  if (Array.isArray(v)) return v.map(stripDeleteMarkers);
  return v;
}
