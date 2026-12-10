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
}

export interface CompiledRuleset {
  /** Entries in effective order (by first definition order; replacements keep the slot). */
  entries: RuleEntryBase[];
  byType(type: string): RuleEntryBase[];
  get(key: string): RuleEntryBase | undefined;
  /** Rulesets in resolution order (for display/debugging). */
  rulesets: string[];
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
  const list = [...entries.values()];
  return {
    entries: list,
    rulesets: order,
    byType: (type) => list.filter((e) => e.type === type),
    get: (key) => entries.get(key),
  };
}

export function matchesSelector(sel: PieceSelector | undefined, piece: { type: string; owner: string | null }, tags: readonly string[]): boolean {
  if (!sel) return true;
  if (sel.types && !sel.types.includes(piece.type)) return false;
  if (sel.tags && !tagsMatch(sel.tags, tags)) return false;
  if (sel.players && (!piece.owner || !sel.players.includes(piece.owner))) return false;
  return true;
}
