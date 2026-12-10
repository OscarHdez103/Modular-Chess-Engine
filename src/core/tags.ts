/**
 * Tag matching (spec: tags as gameplay selectors). Tags are plain strings, optionally namespaced
 * ("role:rook", "mypack:flying"). A tag only matters where a selector references it.
 *
 * A match is either a list (any of the tags — the original, backward-compatible form) or an
 * object combining `all`, `any` and `none` (AND / OR / NOT). Patterns ending in `*` match by
 * prefix, e.g. "role:*" or "mypack:*".
 */

export type TagMatch = readonly string[] | { all?: readonly string[]; any?: readonly string[]; none?: readonly string[] };

const has = (tags: readonly string[], pattern: string): boolean =>
  pattern.endsWith("*") ? tags.some((t) => t.startsWith(pattern.slice(0, -1))) : tags.includes(pattern);

export function tagsMatch(match: TagMatch | undefined | null, tags: readonly string[]): boolean {
  if (!match) return true;
  if (Array.isArray(match)) return (match as readonly string[]).some((p) => has(tags, p));
  const m = match as Exclude<TagMatch, readonly string[]>;
  if (m.all && !m.all.every((p) => has(tags, p))) return false;
  if (m.any && m.any.length && !m.any.some((p) => has(tags, p))) return false;
  if (m.none && m.none.some((p) => has(tags, p))) return false;
  return true;
}

const TAG_PATTERN = "^[a-z0-9_:-]+\\*?$";

/** JSON Schema for a tag match (shared by every selector that filters by tags). */
export const TAG_MATCH_SCHEMA = {
  description: 'Tags to match. A list matches any of them; an object combines "all" (AND), "any" (OR) and "none" (NOT). A trailing * matches a prefix ("role:*").',
  anyOf: [
    { type: "array", items: { type: "string", pattern: TAG_PATTERN } },
    {
      type: "object",
      additionalProperties: false,
      properties: {
        all: { type: "array", items: { type: "string", pattern: TAG_PATTERN } },
        any: { type: "array", items: { type: "string", pattern: TAG_PATTERN } },
        none: { type: "array", items: { type: "string", pattern: TAG_PATTERN } },
      },
    },
  ],
} as const;

/**
 * Derived tags from tag groups: a group adds its `tag` to every tag set satisfying its `match`
 * (applied until nothing changes, so groups may build on each other).
 */
export function deriveTags(declared: readonly string[], groups: readonly { tag: string; match: TagMatch }[]): string[] {
  const out = [...declared];
  for (let changed = true, guard = 0; changed && guard <= groups.length; guard++) {
    changed = false;
    for (const g of groups) {
      if (!out.includes(g.tag) && tagsMatch(g.match, out)) {
        out.push(g.tag);
        changed = true;
      }
    }
  }
  return out;
}
