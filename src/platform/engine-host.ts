/**
 * Runs the built-in (generic) engine off the interface thread (spec §37, R27.42): the host lives
 * in a Web Worker (or any message port) and rebuilds games from their self-contained rule
 * snapshot + state; the client is an EngineProvider that forwards searches to it. Searches are
 * cancellable (abort message), bounded by the request's limits, and one host serves every game.
 */
import type { JsonObject } from "../core/json.js";
import type { RuleSnapshot } from "../content/snapshot.js";
import { GenericEngine } from "../engines/generic.js";
import { EngineAbortedError, type EngineProvider, type SearchRequest, type SearchResult } from "../engines/types.js";
import { Runtime, resumeSession } from "../runtime/bootstrap.js";
import type { GameState } from "../state/types.js";

export interface Port {
  postMessage(message: unknown): void;
  onmessage: ((e: { data: unknown }) => void) | null;
}

type ToHost =
  | { t: "analyse"; id: number; engineId: string; engine: JsonObject; game: { key: string; snapshot?: RuleSnapshot; gamemodeId: string; startingBoard: string }; state: GameState; req: Omit<SearchRequest, "session" | "signal" | "onProgress">; progress?: boolean }
  | { t: "abort"; id: number };
type FromHost = { t: "result"; id: number; result: SearchResult } | { t: "progress"; id: number; result: SearchResult } | { t: "error"; id: number; message: string; aborted?: boolean };

/** Worker side. */
export function serveEngines(port: Port, runtime: Runtime = new Runtime({ sources: [] })): void {
  const games = new Map<string, { snapshot: RuleSnapshot; gamemodeId: string; startingBoard: string }>();
  const running = new Map<number, AbortController>();
  port.onmessage = (e) => {
    const m = e.data as ToHost;
    if (m.t === "abort") return void running.get(m.id)?.abort();
    if (m.game.snapshot) games.set(m.game.key, { snapshot: m.game.snapshot, gamemodeId: m.game.gamemodeId, startingBoard: m.game.startingBoard });
    const g = games.get(m.game.key);
    if (!g) return port.postMessage({ t: "error", id: m.id, message: "Unknown game (snapshot missing)" } satisfies FromHost);
    const ac = new AbortController();
    running.set(m.id, ac);
    void (async () => {
      try {
        const session = resumeSession(runtime, g.snapshot, g.gamemodeId, g.startingBoard, m.state);
        const result = await new GenericEngine(m.engineId, m.engine).analyse({
          ...m.req,
          session,
          signal: ac.signal,
          ...(m.progress ? { onProgress: (r: SearchResult) => port.postMessage({ t: "progress", id: m.id, result: r } satisfies FromHost) } : {}),
        });
        port.postMessage({ t: "result", id: m.id, result } satisfies FromHost);
      } catch (err) {
        port.postMessage({ t: "error", id: m.id, message: err instanceof Error ? err.message : String(err), aborted: err instanceof EngineAbortedError } satisfies FromHost);
      } finally {
        running.delete(m.id);
      }
    })();
  };
}

/** Interface side: an EngineProvider whose searches run in the host. */
export class RemoteGenericEngine implements EngineProvider {
  private seq = 0;
  private pending = new Map<number, { resolve: (r: SearchResult) => void; reject: (e: Error) => void; progress?: (r: SearchResult) => void }>();
  private sent = new WeakSet<RuleSnapshot>();
  private keys = new WeakMap<RuleSnapshot, string>();
  private static nextKey = 0;

  constructor(
    readonly id: string,
    private readonly def: JsonObject,
    private readonly port: Port & { terminate?(): void },
  ) {
    port.onmessage = (e) => {
      const m = e.data as FromHost;
      const p = this.pending.get(m.id);
      if (!p) return;
      if (m.t === "progress") return void p.progress?.(m.result);
      this.pending.delete(m.id);
      if (m.t === "result") p.resolve(m.result);
      else p.reject(m.aborted ? new EngineAbortedError() : new Error(m.message));
    };
  }

  analyse(req: SearchRequest): Promise<SearchResult> {
    if (req.signal.aborted) return Promise.reject(new EngineAbortedError());
    const id = ++this.seq;
    const w = req.session.world;
    let key = this.keys.get(w.snapshot);
    if (!key) this.keys.set(w.snapshot, (key = `g${++RemoteGenericEngine.nextKey}`));
    const first = !this.sent.has(w.snapshot);
    this.sent.add(w.snapshot);
    const { session, signal, onProgress, ...rest } = req;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, ...(onProgress ? { progress: onProgress } : {}) });
      signal.addEventListener("abort", () => this.port.postMessage({ t: "abort", id } satisfies ToHost), { once: true });
      this.port.postMessage({
        t: "analyse",
        id,
        engineId: this.id,
        engine: this.def,
        game: { key: key!, ...(first ? { snapshot: w.snapshot } : {}), gamemodeId: String(w.gamemode!.id), startingBoard: String(w.startingBoard.id) },
        state: session.state,
        req: rest,
        progress: !!onProgress,
      } satisfies ToHost);
    });
  }

  dispose(): void {
    for (const p of this.pending.values()) p.reject(new EngineAbortedError());
    this.pending.clear();
    this.port.terminate?.();
  }
}
