/**
 * Variable declarations by scope (spec §13). Built once per game from the rule snapshot.
 * Piece- and player-scoped declarations are keyed by the owning piece type / player.
 */
import { parseType, type ExprType } from "../expressions/types.js";

export type VariableScope = "game" | "player" | "team" | "piece" | "pieceType" | "cell" | "turn" | "event" | "trigger" | "engine" | "temporary";

export interface VariableDecl {
  key: string;
  scope: VariableScope;
  type: ExprType;
  typeText: string;
  default: unknown;
  min?: number;
  max?: number;
  bounds: "clamp" | "error";
  readOnly: boolean;
  visibility: "all" | "owner" | "team" | "none";
  resetOn?: string;
  persistence: "game" | "transient";
  derived?: unknown;
  label?: string;
  description?: string;
  display?: { location?: string; format?: string; icon?: string };
  /** Where it was declared (definition ID), for messages and the editor. */
  source: string;
}

export function normaliseDecl(raw: Record<string, unknown>, scope: VariableScope, source: string): VariableDecl {
  const typeText = typeof raw.type === "string" ? raw.type : "integer";
  return {
    key: String(raw.key),
    scope: (raw.scope as VariableScope | undefined) ?? scope,
    type: parseType(typeText),
    typeText,
    default: raw.default ?? defaultFor(typeText),
    min: raw.min as number | undefined,
    max: raw.max as number | undefined,
    bounds: (raw.bounds as "clamp" | "error" | undefined) ?? "clamp",
    readOnly: raw.readOnly === true,
    visibility: (raw.visibility as VariableDecl["visibility"] | undefined) ?? "all",
    resetOn: raw.resetOn as string | undefined,
    persistence: (raw.persistence as VariableDecl["persistence"] | undefined) ?? "game",
    derived: raw.derived,
    label: raw.label as string | undefined,
    description: raw.description as string | undefined,
    display: raw.display as VariableDecl["display"],
    source,
  };
}

function defaultFor(typeText: string): unknown {
  if (typeText === "integer" || typeText === "number") return 0;
  if (typeText === "boolean") return false;
  if (typeText === "string") return "";
  if (typeText.startsWith("list")) return [];
  return null;
}

export class VariableCatalog {
  /** scope → owner key ("" for global scopes) → var key → decl */
  private readonly decls = new Map<string, Map<string, Map<string, VariableDecl>>>();

  declare(decl: VariableDecl, owner = ""): string | null {
    let byOwner = this.decls.get(decl.scope);
    if (!byOwner) this.decls.set(decl.scope, (byOwner = new Map()));
    let byKey = byOwner.get(owner);
    if (!byKey) byOwner.set(owner, (byKey = new Map()));
    const existing = byKey.get(decl.key);
    if (existing && existing.source !== decl.source) {
      return `Variable "${decl.key}" (${decl.scope}${owner ? ` of ${owner}` : ""}) is declared twice: in ${existing.source} and ${decl.source}.`;
    }
    byKey.set(decl.key, decl);
    return null;
  }

  lookup(scope: VariableScope, key: string, owner = ""): VariableDecl | undefined {
    return this.decls.get(scope)?.get(owner)?.get(key) ?? this.decls.get(scope)?.get("")?.get(key);
  }

  list(scope: VariableScope, owner = ""): VariableDecl[] {
    const byOwner = this.decls.get(scope);
    if (!byOwner) return [];
    const out = new Map<string, VariableDecl>();
    for (const d of byOwner.get("")?.values() ?? []) out.set(d.key, d);
    if (owner) for (const d of byOwner.get(owner)?.values() ?? []) out.set(d.key, d);
    return [...out.values()];
  }

  all(): VariableDecl[] {
    const out: VariableDecl[] = [];
    for (const byOwner of this.decls.values()) for (const byKey of byOwner.values()) out.push(...byKey.values());
    return out;
  }
}
