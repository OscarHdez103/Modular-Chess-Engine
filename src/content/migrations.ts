/**
 * Schema migrations (spec §3 "Automatic migrations between supported schema versions").
 * Each migration upgrades one definition kind from version N to N+1. The loader applies the chain
 * up to CURRENT_SCHEMA_VERSION and reports an info diagnostic. The original file is not modified
 * unless the editor saves it.
 */
import type { DefinitionKind } from "../core/ids.js";
import type { JsonObject } from "../core/json.js";

export interface Migration {
  kind: DefinitionKind | "*";
  from: number;
  description: string;
  migrate(def: JsonObject): JsonObject;
}

/**
 * A same-version fix-up for a setting that was merged into another or removed: applied on every
 * load (files keep working; the editor saves the new form).
 */
export interface Fixup {
  kind: DefinitionKind | "*";
  description: string;
  /** Returns the fixed definition, or null when nothing applies. */
  fix(def: JsonObject): JsonObject | null;
}

export class MigrationRegistry {
  private readonly list: Migration[] = [];
  private readonly fixups: Fixup[] = [];

  registerFixup(f: Fixup): void {
    this.fixups.push(f);
  }
  constructor(readonly currentVersion: number) {}

  register(m: Migration): void {
    if (m.from >= this.currentVersion) throw new Error(`Migration from v${m.from} is not below the current version ${this.currentVersion}`);
    this.list.push(m);
  }

  /** Upgrades `def`; returns the applied migration descriptions or an error message. */
  upgrade(kind: DefinitionKind, def: JsonObject): { def: JsonObject; applied: string[] } | { error: string } {
    let version = typeof def.schemaVersion === "number" ? def.schemaVersion : 1;
    if (version > this.currentVersion) {
      return { error: `uses schemaVersion ${version}, but this engine supports up to ${this.currentVersion}. Update the application.` };
    }
    const applied: string[] = [];
    let cur = def;
    while (version < this.currentVersion) {
      const m = this.list.find((x) => x.from === version && (x.kind === kind || x.kind === "*"));
      if (!m) return { error: `has schemaVersion ${version} and no migration to ${version + 1} exists` };
      cur = { ...m.migrate(cur), schemaVersion: version + 1 };
      applied.push(m.description);
      version++;
    }
    for (const f of this.fixups) {
      if (f.kind !== "*" && f.kind !== kind) continue;
      const next = f.fix(cur);
      if (next) {
        cur = next;
        applied.push(f.description);
      }
    }
    return { def: cur, applied };
  }
}
