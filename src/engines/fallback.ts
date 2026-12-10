/**
 * Fallback composition (spec §26 R26.27, R26.45): asks the primary engine (e.g. Fairy-Stockfish on
 * a partially compatible gamemode) and, when it fails, times out internally or suggests nothing
 * legal, asks a fully compatible engine (the built-in one). Cancellation is never retried.
 */
import { EngineAbortedError, type EngineProvider, type SearchRequest, type SearchResult } from "./types.js";

export class FallbackEngine implements EngineProvider {
  constructor(
    readonly id: string,
    private readonly primary: EngineProvider,
    private readonly fallback: EngineProvider,
    private readonly onFallback?: (reason: string) => void,
  ) {}

  async analyse(req: SearchRequest): Promise<SearchResult> {
    try {
      const r = await this.primary.analyse(req);
      if (r.ranked.length) return r;
      this.onFallback?.("no legal suggestion");
    } catch (e) {
      if (e instanceof EngineAbortedError || req.signal.aborted) throw e;
      this.onFallback?.(e instanceof Error ? e.message : String(e));
    }
    const r = await this.fallback.analyse(req);
    return { ...r, fallback: this.fallback.id };
  }

  dispose(): void {
    this.primary.dispose();
    this.fallback.dispose();
  }
}
