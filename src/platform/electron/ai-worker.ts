/**
 * Utility process of the local AI (Electron utilityProcess): model loading and generation with
 * node-llama-cpp, off the main and renderer processes. Messages from the main process:
 *   { id, type: "load", options } · { id, type: "generate", request } · { type: "cancel", id }
 *   { id, type: "unload" } · { id, type: "info" }
 * Answers: { id, type: "result", value } · { id, type: "error", message } · { id, type: "progress", text, tokens }.
 */
import { LlamaEngine, type GenerateRequest, type LoadOptions } from "./llama-engine.js";

interface ParentPort {
  on(ev: "message", fn: (e: { data: unknown }) => void): void;
  postMessage(m: unknown): void;
}
// Electron's utility process has parentPort; a plain Node child process (tests, tools) uses its IPC channel.
const port: ParentPort = (process as unknown as { parentPort?: ParentPort }).parentPort ?? {
  on: (_ev, fn) => void process.on("message", (m) => fn({ data: m })),
  postMessage: (m) => void process.send?.(m),
};
const engine = new LlamaEngine(String(process.env.MC_LOCAL_AI_DIR ?? ""));
const jobs = new Map<string, AbortController>();
let queue: Promise<void> = Promise.resolve();

type Msg = { id: string; type: "load"; options: LoadOptions } | { id: string; type: "generate"; request: GenerateRequest } | { id: string; type: "cancel" } | { id: string; type: "unload" } | { id: string; type: "info" };

port.on("message", (e) => {
  const m = e.data as Msg;
  const reply = (v: unknown) => port.postMessage({ id: m.id, type: "result", value: v });
  const fail = (err: unknown) => port.postMessage({ id: m.id, type: "error", message: (err as Error)?.name === "AbortError" ? "cancelled" : String((err as Error)?.message ?? err) });
  if (m.type === "cancel") return void jobs.get(m.id)?.abort();
  if (m.type === "load") return void engine.load(m.options).then(reply, fail);
  if (m.type === "unload") return void engine.unload().then(() => reply(null), fail);
  if (m.type === "info") return void engine.info().then(reply, fail);
  if (m.type === "generate") {
    const ac = new AbortController();
    jobs.set(m.id, ac);
    let last = 0;
    // One generation at a time: the model has one sequence, and a cancelled generation may still
    // be finishing its prompt when the next request arrives ("No sequences left" otherwise).
    const run = () => {
      if (ac.signal.aborted) return Promise.reject(Object.assign(new Error("cancelled"), { name: "AbortError" }));
      return engine.generate(
        m.request,
        (text, tokens) => {
          // Progress at most ~8 times a second (the renderer shows it while the model writes).
          const now = Date.now();
          if (now - last < 120) return;
          last = now;
          port.postMessage({ id: m.id, type: "progress", text, tokens });
        },
        ac.signal,
      );
    };
    const job = queue.then(run, run);
    queue = job.then(() => undefined, () => undefined);
    void job.then(reply, fail).finally(() => jobs.delete(m.id));
  }
});
