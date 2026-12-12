/**
 * Ruleset compilation (spec §20).
 *
 * A gamemode lists rulesets in order. Each ruleset may `include` other rulesets and contains
 * keyed rule entries. Entries are merged by key: a later entry with the same key replaces the
 * earlier one, and `{ "key": …, "type": "disable" }` removes it. This lets a gamemode such as
 * King Capture reuse standard chess and override only royal safety, castling restrictions and
 * end conditions — no engine code per gamemode.
 */
import { tagsMatch, type TagMatch } from "../core/tags.js";
import { EngineError } from "../core/errors.js";
import type { JsonObject } from "../core/json.js";
import type { RuleSnapshot } from "../content/snapshot.js";

export interface PieceSelector {
  types?: string[];
  tags?: TagMatch;
  players?: string[];
}

export interface RuleEntryBase {
  key: string;
  type: string;
  /** Ruleset that (last) defined the entry. */
  source: string;
  raw: JsonObject;
  /** Conditions added by "amend" entries: the entry only applies while all of them hold. */
  when?: unknown[];
  /** Keys of the "amend" entries that changed this entry (for display). */
  amendedBy?: string[];
}

export interface CompiledRuleset {
  /** Entries in effective order (by first definition order; replacements keep the slot). */
  entries: RuleEntryBase[];
  byType(type: string): RuleEntryBase[];
  get(key: string): RuleEntryBase | undefined;
  /** Rulesets in resolution order (for display/debugging). */
  rulesets: string[];
  /** Extra conditions that "amend" entries add to triggers (trigger id → conditions, all must hold). */
  triggerConditions: Map<string, unknown[]>;
}

export function compileRulesets(snapshot: RuleSnapshot, rulesetIds: string[]): CompiledRuleset {
  const order: string[] = [];
  const entries = new Map<string, RuleEntryBase>();
  const visiting = new Set<string>();
  const visit = (id: string) => {
    if (order.includes(id)) return;
    if (visiting.has(id)) throw new EngineError("rules.cycle", `Ruleset "${id}" includes itself.`);
    const def = snapshot.definitions[id];
    if (!def) throw new EngineError("rules.missing", `Ruleset "${id}" is not part of this game's rules.`);
    visiting.add(id);
    for (const inc of (def.includes ?? []) as string[]) visit(inc);
    visiting.delete(id);
    order.push(id);
    for (const raw of (def.rules ?? []) as JsonObject[]) {
      const key = String(raw.key);
      if (raw.type === "disable") {
        entries.delete(key);
        continue;
      }
      if (entries.has(key)) entries.delete(key); // re-insert keeps "latest wins" with stable relative order
      entries.set(key, { key, type: String(raw.type), source: id, raw });
    }
  };
  for (const id of rulesetIds) visit(id);
  const triggerConditions = applyAmendments(snapshot, entries);
  const list = [...entries.values()];
  return {
    entries: list,
    rulesets: order,
    triggerConditions,
    byType: (type) => list.filter((e) => e.type === type),
    get: (key) => entries.get(key),
  };
}

/**
 * "amend" entries change other entries without replacing them: they name entries by key (`rules`)
 * and/or whole rulesets (`rulesets`: every entry defined in those files) and add a condition
 * (`when`: the targets only apply while it holds) and/or merge properties (`set`). `triggers`
 * adds the same condition to triggers. Amendments are applied after all rulesets are merged, in
 * order, and are not rules themselves.
 */
function applyAmendments(snapshot: RuleSnapshot, entries: Map<string, RuleEntryBase>): Map<string, unknown[]> {
  const triggers = new Map<string, unknown[]>();
  const amends = [...entries.values()].filter((e) => e.type === "amend");
  if (!amends.length) return triggers;
  for (const a of amends) entries.delete(a.key);
  for (const a of amends) {
    if (a.raw.when !== undefined) for (const t of (a.raw.triggers ?? []) as string[]) triggers.set(t, [...(triggers.get(t) ?? []), a.raw.when]);
    const keys = new Set((a.raw.rules ?? []) as string[]);
    for (const rs of (a.raw.rulesets ?? []) as string[]) {
      const def = snapshot.definitions[rs];
      if (!def) throw new EngineError("rules.missing", `Rule entry "${a.key}" amends ruleset "${rs}", which is not part of this game's rules.`);
      for (const r of (def.rules ?? []) as JsonObject[]) keys.add(String(r.key));
    }
    for (const key of keys) {
      const e = entries.get(key);
      if (!e) continue; // not in this game (or disabled): nothing to amend
      const next: RuleEntryBase = { ...e, raw: a.raw.set ? { ...e.raw, ...(a.raw.set as JsonObject), key: e.key, type: e.raw.type } as JsonObject : e.raw, amendedBy: [...(e.amendedBy ?? []), a.key] };
      if (a.raw.when !== undefined) {
        next.when = [...(e.when ?? []), a.raw.when];
        // Triggers activated by a ruleset are gated through the trigger system.
        if (e.type === "triggers") for (const t of (e.raw.triggers ?? []) as string[]) triggers.set(t, [...(triggers.get(t) ?? []), a.raw.when]);
      }
      entries.set(key, next);
    }
  }
  return triggers;
}

export function matchesSelector(sel: PieceSelector | undefined, piece: { type: string; owner: string | null }, tags: readonly string[]): boolean {
  if (!sel) return true;
  if (sel.types && !sel.types.includes(piece.type)) return false;
  if (sel.tags && !tagsMatch(sel.tags, tags)) return false;
  if (sel.players && (!piece.owner || !sel.players.includes(piece.owner))) return false;
  return true;
}
