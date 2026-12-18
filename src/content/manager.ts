/**
 * ContentManager: owns the content sources and the current registry; supports reloading without
 * restarting (spec §3), safe mode and disabling packs (spec §4).
 */
import { loadContent, type ContentSource, type LoadOptions } from "./loader.js";
import type { ContentRegistry } from "./registry.js";
import { compileSnapshot, type RuleSnapshot } from "./snapshot.js";
import type { Diagnostic } from "../core/diagnostics.js";

export type ContentManagerOptions = Omit<LoadOptions, "sources" | "safeMode" | "disabledPacks"> & {
  sources: ContentSource[];
  safeMode?: boolean;
  disabledPacks?: string[];
};

export class ContentManager {
  private current: ContentRegistry | null = null;
  private readonly listeners = new Set<(r: ContentRegistry) => void>();
  private safeMode: boolean;
  private disabled: Set<string>;

  constructor(private readonly options: ContentManagerOptions) {
    this.safeMode = options.safeMode ?? false;
    this.disabled = new Set(options.disabledPacks ?? []);
  }

  /** The content sources (the editor validates unsaved changes against copies of them). */
  get sources(): readonly ContentSource[] {
    return this.options.sources;
  }

  get registry(): ContentRegistry {
    if (!this.current) throw new Error("Content has not been loaded yet; call reload() first");
    return this.current;
  }

  /** (Re)loads all content. Running games are unaffected: they hold their own snapshots. */
  async reload(onProgress?: LoadOptions["onProgress"]): Promise<ContentRegistry> {
    this.current = await loadContent({
      ...this.options,
      sources: this.options.sources,
      safeMode: this.safeMode,
      disabledPacks: [...this.disabled],
      ...(onProgress ? { onProgress } : {}),
    });
    for (const l of this.listeners) l(this.current);
    return this.current;
  }

  setSafeMode(on: boolean): void {
    this.safeMode = on;
  }
  get isSafeMode(): boolean {
    return this.safeMode;
  }
  setPackEnabled(packId: string, enabled: boolean): void {
    if (enabled) this.disabled.delete(packId);
    else this.disabled.add(packId);
  }

  onReload(listener: (r: ContentRegistry) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  snapshot(roots: string[]): { snapshot: RuleSnapshot } | { diagnostics: Diagnostic[] } {
    return compileSnapshot(this.registry, roots);
  }
}
