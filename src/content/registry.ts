/**
 * The result of loading content: packs, definitions (valid and quarantined), diagnostics and the
 * reference graph. Immutable once built; reloading produces a new registry.
 */
import type { Diagnostic } from "../core/diagnostics.js";
import type { DefinitionKind } from "../core/ids.js";
import type { JsonObject } from "../core/json.js";
import type { ContentFileSystem } from "./fs.js";

export interface PackManifest {
  schemaVersion: number;
  id: string;
  name: string;
  description?: string;
  author?: string;
  version: string;
  engineVersion: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  include?: string[];
  preview?: string;
  license?: string;
  changelog?: { version: string; date?: string; changes: string[] }[];
}

export interface PackInfo {
  id: string;
  /** Folder name of the pack under its source root. */
  folder: string;
  manifest: PackManifest | null;
  builtin: boolean;
  fs: ContentFileSystem;
  status: "loaded" | "disabled" | "error";
  reason?: string;
  files: string[];
}

export interface ReferenceInfo {
  id: string;
  kind: string;
  composition: boolean;
  pointer: string;
}

export interface DefinitionEntry {
  id: string;
  kind: DefinitionKind;
  packId: string;
  file: string;
  builtin: boolean;
  /** As written in the file (after schema migration). */
  raw: JsonObject;
  /** After `extends` resolution. */
  resolved: JsonObject | null;
  status: "valid" | "invalid";
  diagnostics: Diagnostic[];
  references: ReferenceInfo[];
  /** True if the engine interprets this kind already. */
  interpreted: boolean;
}

export class ContentRegistry {
  constructor(
    readonly packs: ReadonlyMap<string, PackInfo>,
    private readonly entries: ReadonlyMap<string, DefinitionEntry>,
    readonly diagnostics: readonly Diagnostic[],
    readonly safeMode: boolean,
  ) {}

  /** Resolved data of a VALID definition. */
  get(id: string): JsonObject | undefined {
    const e = this.entries.get(id);
    return e && e.status === "valid" ? (e.resolved ?? undefined) : undefined;
  }
  /** Entry regardless of status (for inspection in the editor). */
  entry(id: string): DefinitionEntry | undefined {
    return this.entries.get(id);
  }
  has(id: string): boolean {
    return this.get(id) !== undefined;
  }
  list(kind?: DefinitionKind, opts: { includeInvalid?: boolean } = {}): DefinitionEntry[] {
    return [...this.entries.values()]
      .filter((e) => (!kind || e.kind === kind) && (opts.includeInvalid || e.status === "valid"))
      .sort((a, b) => a.id.localeCompare(b.id));
  }
  /** "Find all references" (spec §31). */
  referencesTo(id: string): { from: string; pointer: string }[] {
    const out: { from: string; pointer: string }[] = [];
    for (const e of this.entries.values()) for (const r of e.references) if (r.id === id) out.push({ from: e.id, pointer: r.pointer });
    return out.sort((a, b) => a.from.localeCompare(b.from) || a.pointer.localeCompare(b.pointer));
  }
  errors(): Diagnostic[] {
    return this.diagnostics.filter((d) => d.severity === "error");
  }
  isBuiltin(id: string): boolean {
    return this.entries.get(id)?.builtin ?? false;
  }
}
