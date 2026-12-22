/**
 * Gamemode extensions (definition kind gamemode_extension, 2026-12-22): a pack extends gamemodes of
 * other packs without changing them.
 *
 *  - addition: new compatible options (clocks, starting boards, bots, books, review concepts) —
 *    always offered while the pack is enabled; the rules change only if the player picks one.
 *  - option: rules the player switches on when starting the game (rulesets, triggers, effects,
 *    abilities, parameters appended to the gamemode's own).
 *  - override: like an option, but meant to replace behaviour (its rule entries come after the
 *    gamemode's, so entries with the same key win); shown as a rule change.
 *
 * The extended gamemode is merged into the game's rule snapshot, so a game keeps exactly the rules
 * it started with even if the extension pack is later changed, disabled or deleted.
 */
import type { JsonObject, JsonValue } from "../core/json.js";
import type { ContentRegistry } from "./registry.js";

export type ExtensionMode = "addition" | "option" | "override";

export interface ExtensionInfo {
  id: string;
  name: string;
  description: string;
  mode: ExtensionMode;
  enabledByDefault: boolean;
  requires: string[];
  conflicts: string[];
  packId: string;
  /** What it adds, for the setup screen ("2 clocks, 1 ruleset"). */
  summary: string;
}

const LISTS = ["clocks", "startingBoards", "botProfiles", "openingBooks", "cellAppearances"] as const;
const RULE_LISTS = ["rulesets", "triggers", "effects", "abilities"] as const;

function infoOf(registry: ContentRegistry, id: string): ExtensionInfo | null {
  const e = registry.entry(id);
  if (!e || e.status !== "valid" || !e.resolved) return null;
  const d = e.resolved as JsonObject;
  const adds = (d.adds ?? {}) as Record<string, JsonValue[] | undefined>;
  const parts: string[] = [];
  for (const [k, v] of Object.entries(adds)) if (Array.isArray(v) && v.length) parts.push(`${v.length} ${k.replace(/([A-Z])/g, " $1").toLowerCase()}`);
  return {
    id,
    name: String(d.name ?? id),
    description: String(d.description ?? ""),
    mode: (d.mode as ExtensionMode | undefined) ?? "addition",
    enabledByDefault: d.enabledByDefault === true,
    requires: (d.requires as string[] | undefined) ?? [],
    conflicts: (d.conflicts as string[] | undefined) ?? [],
    packId: e.packId,
    summary: parts.join(", "),
  };
}

/** Valid extensions of enabled packs that extend `gamemodeId` (directly or through `inherits`). */
export function extensionsFor(registry: ContentRegistry, gamemodeId: string): ExtensionInfo[] {
  const out: ExtensionInfo[] = [];
  for (const e of registry.list("gamemode_extension")) {
    const d = (e.resolved ?? e.raw) as JsonObject;
    if (!((d.extends as string[] | undefined) ?? []).includes(gamemodeId)) continue;
    const info = infoOf(registry, e.id);
    if (info) out.push(info);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Which extensions apply to a new game: every addition, plus the chosen options / overrides and
 * what they require. Unknown, invalid, unrelated or conflicting choices are reported and dropped.
 */
export function resolveExtensions(registry: ContentRegistry, gamemodeId: string, chosen: string[] | null): { applied: string[]; problems: string[] } {
  const available = new Map(extensionsFor(registry, gamemodeId).map((x) => [x.id, x]));
  const problems: string[] = [];
  const want = chosen ?? [...available.values()].filter((x) => x.mode !== "addition" && x.enabledByDefault).map((x) => x.id);
  const applied = new Set([...available.values()].filter((x) => x.mode === "addition").map((x) => x.id));
  const queue = [...want];
  while (queue.length) {
    const id = queue.shift()!;
    if (applied.has(id)) continue;
    const x = available.get(id);
    if (!x) {
      problems.push(`The extension "${id}" is not available for this gamemode (pack disabled, deleted or invalid).`);
      continue;
    }
    applied.add(id);
    queue.push(...x.requires);
  }
  for (const id of applied) {
    for (const c of available.get(id)?.conflicts ?? []) {
      if (applied.has(c)) {
        problems.push(`"${available.get(id)!.name}" cannot be used together with "${available.get(c)?.name ?? c}".`);
        applied.delete(available.get(id)!.mode === "addition" ? c : id);
      }
    }
  }
  return { applied: [...applied].sort(), problems };
}

/** The gamemode definition with extensions merged in (lists appended without duplicates). */
export function extendGamemode(gm: JsonObject, extensions: JsonObject[]): JsonObject {
  const out = JSON.parse(JSON.stringify(gm)) as JsonObject;
  const add = (key: string, ids: JsonValue[] | undefined) => {
    if (!ids?.length) return;
    const cur = (out[key] as JsonValue[] | undefined) ?? [];
    out[key] = [...cur, ...ids.filter((x) => !cur.includes(x))];
  };
  const applied: string[] = [];
  for (const x of extensions) {
    const adds = (x.adds ?? {}) as Record<string, JsonValue[] | undefined>;
    const rules = x.mode === "option" || x.mode === "override";
    for (const k of LISTS) add(k, adds[k]);
    if (adds.reviewConcepts?.length) {
      const review = ((out.review as JsonObject | undefined) ?? {}) as JsonObject;
      const cur = (review.concepts as JsonValue[] | undefined) ?? [];
      out.review = { ...review, concepts: [...cur, ...adds.reviewConcepts.filter((c) => !cur.includes(c))] };
    }
    if (rules) {
      for (const k of RULE_LISTS) add(k, adds[k]);
      if (adds.parameters?.length) {
        const cur = (out.parameters as JsonObject[] | undefined) ?? [];
        out.parameters = [...cur, ...(adds.parameters as JsonObject[]).filter((p) => !cur.some((c) => c.key === p.key))];
      }
    }
    if (typeof x.defaultClock === "string") out.defaultClock = x.defaultClock;
    applied.push(String(x.id));
  }
  if (applied.length) out.extensions = applied;
  return out;
}

/** The gamemode as a new game would see it (setup screens: time controls, boards, bots). */
export function effectiveGamemode(registry: ContentRegistry, gamemodeId: string, chosen: string[] | null): JsonObject | null {
  const e = registry.entry(gamemodeId);
  const gm = (e?.resolved ?? e?.raw) as JsonObject | undefined;
  if (!gm) return null;
  const { applied } = resolveExtensions(registry, gamemodeId, chosen);
  const defs = applied.map((id) => ({ ...(registry.entry(id)!.resolved as JsonObject), id }));
  return extendGamemode({ ...gm, id: gamemodeId }, defs);
}
