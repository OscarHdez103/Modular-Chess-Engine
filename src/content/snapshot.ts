/**
 * Immutable rule snapshots (spec §4 "Existing games must retain the exact ruleset version they
 * started with", §33). A snapshot is the transitive closure of resolved definitions a game needs,
 * deep-frozen and content-hashed. Games, saves and network peers refer to rules by snapshot hash.
 */
import type { Diagnostic } from "../core/diagnostics.js";
import { hashJson } from "../core/hash.js";
import { deepClone, deepFreeze, type JsonObject } from "../core/json.js";
import { ENGINE_VERSION } from "../core/version.js";
import type { ContentRegistry } from "./registry.js";
import { extendGamemode } from "./gamemode-extensions.js";

export interface RuleSnapshot {
  readonly formatVersion: 1;
  readonly engineVersion: string;
  readonly roots: readonly string[];
  readonly packs: Readonly<Record<string, { version: string; builtin: boolean }>>;
  readonly definitions: Readonly<Record<string, JsonObject>>;
  readonly hash: string;
}

/**
 * `extend`: gamemode id → gamemode_extension ids merged into that gamemode's definition (the
 * extensions and everything they reference join the snapshot).
 */
export function compileSnapshot(registry: ContentRegistry, roots: string[], extend: Record<string, string[]> = {}): { snapshot: RuleSnapshot } | { diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  roots = [...roots, ...Object.values(extend).flat().filter((x) => !roots.includes(x))];
  const definitions: Record<string, JsonObject> = {};
  const queue = [...roots];
  const seen = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const entry = registry.entry(id);
    if (!entry) {
      diagnostics.push({ severity: "error", code: "snapshot.missing", message: `"${id}" is not available.`, definitionId: id });
      continue;
    }
    if (entry.status !== "valid" || !entry.resolved) {
      diagnostics.push({ severity: "error", code: "snapshot.invalid", message: `"${id}" is invalid and cannot be used in a game. See its diagnostics.`, definitionId: id });
      continue;
    }
    definitions[id] = deepClone(entry.resolved);
    for (const r of entry.references) queue.push(r.id);
  }
  if (diagnostics.length) return { diagnostics };
  for (const [gm, ids] of Object.entries(extend)) {
    if (!ids.length || !definitions[gm]) continue;
    definitions[gm] = extendGamemode(definitions[gm]!, ids.map((id) => ({ ...definitions[id]!, id })));
  }
  const packs: Record<string, { version: string; builtin: boolean }> = {};
  for (const id of Object.keys(definitions)) {
    const e = registry.entry(id)!;
    const p = registry.packs.get(e.packId)!;
    packs[e.packId] = { version: p.manifest?.version ?? "0.0.0", builtin: p.builtin };
  }
  const sortedRoots = [...roots];
  const hash = hashJson({ formatVersion: 1, roots: sortedRoots, definitions });
  return {
    snapshot: deepFreeze({ formatVersion: 1, engineVersion: ENGINE_VERSION, roots: sortedRoots, packs, definitions, hash }),
  };
}

/** Restores a snapshot from serialised data, verifying its integrity hash. */
export function restoreSnapshot(data: unknown): RuleSnapshot {
  const s = data as RuleSnapshot;
  if (!s || s.formatVersion !== 1 || typeof s.hash !== "string" || typeof s.definitions !== "object") {
    throw new Error("Not a rule snapshot");
  }
  const actual = hashJson({ formatVersion: 1, roots: s.roots, definitions: s.definitions });
  if (actual !== s.hash) throw new Error("Rule snapshot integrity check failed (content was modified)");
  return deepFreeze(deepClone(s));
}

export function snapshotGet<T = JsonObject>(snapshot: RuleSnapshot, id: string): T {
  const d = snapshot.definitions[id];
  if (!d) throw new Error(`Definition "${id}" is not part of this game's rule snapshot`);
  return d as unknown as T;
}
