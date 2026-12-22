/**
 * Namespaced definition identifiers: `namespace:kind/path` (spec §3).
 */

export const DEFINITION_KINDS = [
  "piece",
  "board",
  "starting_board",
  "gamemode",
  "condition",
  "trigger",
  "action",
  "control",
  "clock",
  "variable",
  "expression",
  "ruleset",
  "player",
  "effect",
  "ability",
  "engine",
  "bot_profile",
  "notation",
  "theme",
  "asset",
  "glyph",
  "visual",
  "cell_appearance",
  "tag_group",
  "opening_book",
  "review_concept",
  "gamemode_extension",
] as const;

export type DefinitionKind = (typeof DEFINITION_KINDS)[number];

/** Folder name conventionally used for each kind (organisational hint only). */
export const KIND_FOLDERS: Record<DefinitionKind, string> = {
  piece: "pieces",
  board: "boards",
  starting_board: "starting_boards",
  gamemode: "gamemodes",
  condition: "conditions",
  trigger: "triggers",
  action: "actions",
  control: "control",
  clock: "clocks",
  variable: "variables",
  expression: "expressions",
  ruleset: "rulesets",
  player: "players",
  effect: "effects",
  ability: "abilities",
  engine: "engines",
  bot_profile: "bot_profiles",
  notation: "notation",
  theme: "themes",
  asset: "assets",
  glyph: "glyphs",
  visual: "visuals",
  cell_appearance: "cell_appearances",
  tag_group: "tag_groups",
  review_concept: "review_concepts",
  gamemode_extension: "gamemode_extensions",
  opening_book: "opening_books",
};

export type DefinitionId = string;

export interface ParsedId {
  namespace: string;
  kind: DefinitionKind;
  path: string;
}

export const NAMESPACE_PATTERN = /^[a-z][a-z0-9_]*$/;
export const ID_PATTERN = /^([a-z][a-z0-9_]*):([a-z_]+)\/([a-z0-9_]+(?:\/[a-z0-9_]+)*)$/;
export const ID_PATTERN_SOURCE = "^[a-z][a-z0-9_]*:[a-z_]+/[a-z0-9_]+(/[a-z0-9_]+)*$";

export function isDefinitionKind(value: string): value is DefinitionKind {
  return (DEFINITION_KINDS as readonly string[]).includes(value);
}

export function parseId(id: string): ParsedId | null {
  const m = ID_PATTERN.exec(id);
  if (!m) return null;
  const [, namespace, kind, path] = m;
  if (!isDefinitionKind(kind!)) return null;
  return { namespace: namespace!, kind: kind as DefinitionKind, path: path! };
}

export function formatId(namespace: string, kind: DefinitionKind, path: string): DefinitionId {
  return `${namespace}:${kind}/${path}`;
}

export function kindOf(id: string): DefinitionKind | null {
  return parseId(id)?.kind ?? null;
}

export function namespaceOf(id: string): string | null {
  return parseId(id)?.namespace ?? null;
}
