/**
 * Model runtimes for the AI pack creator:
 *   - DesktopLlamaBackend: the built-in runtime of the desktop app (node-llama-cpp in a utility
 *     process, through the preload bridge);
 *   - OpenAiCompatibleBackend: any OpenAI-compatible local server (Ollama, LM Studio, llama.cpp
 *     server, Jan…) — works in the browser build too. No API keys or accounts are involved.
 */
import type { GenerateOptions, LlmBackend } from "./assistant.js";

/** The preload bridge of the desktop app (window.modularChess.localAi). */
export interface LocalAiBridge {
  status(): Promise<unknown>;
  installRuntime(accel: string): Promise<void>;
  cancelInstall(): Promise<void>;
  removeRuntime(): Promise<void>;
  downloadModel(m: { id: string; url: string; file: string }): Promise<string>;
  cancelDownload(id: string): Promise<void>;
  deleteModel(file: string): Promise<void>;
  addModel(): Promise<string | null>;
  load(o: unknown): Promise<unknown>;
  unload(): Promise<void>;
  /** The answer, or `{ stopped }` when the model process was stopped on purpose (closing, unloading). */
  generate(id: string, req: unknown): Promise<string | { stopped: true; message: string }>;
  cancel(id: string): Promise<void>;
  /** Loads the model as configured, generates a little and reports where it ran and how fast. */
  testAcceleration?(o: unknown): Promise<unknown>;
  /** Downloads NVIDIA's CUDA libraries (cuBLAS) the CUDA backend needs. */
  installCudaLibs?(): Promise<void>;
  onEvent(fn: (e: unknown) => void): void;
}

let seq = 0;
const listeners = new Map<string, (text: string, tokens: number) => void>();
let hooked: LocalAiBridge | null = null;

export class DesktopLlamaBackend implements LlmBackend {
  readonly label = "Built-in (llama.cpp)";
  constructor(private readonly bridge: LocalAiBridge) {
    if (hooked !== bridge) {
      hooked = bridge;
      bridge.onEvent((e) => {
        const ev = e as { kind?: string; id?: string; text?: string; tokens?: number };
        if (ev.kind === "progress" && ev.id) listeners.get(ev.id)?.(ev.text ?? "", ev.tokens ?? 0);
      });
    }
  }
  async generate(o: GenerateOptions): Promise<string> {
    const id = `g${Date.now().toString(36)}${++seq}`;
    if (o.onText) listeners.set(id, o.onText);
    const abort = () => void this.bridge.cancel(id);
    o.signal.addEventListener("abort", abort);
    try {
      const r = await this.bridge.generate(id, { messages: o.messages, maxTokens: o.maxTokens, temperature: o.temperature, json: o.json });
      if (typeof r !== "string") {
        if (o.signal.aborted) throw new DOMException("cancelled", "AbortError");
        throw new Error(r.message);
      }
      return r;
    } catch (e) {
      if (o.signal.aborted) throw new DOMException("cancelled", "AbortError");
      throw new Error(String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
    } finally {
      listeners.delete(id);
      o.signal.removeEventListener("abort", abort);
    }
  }
}

/** Chat completions with streaming (server-sent events), JSON mode when asked. */
export class OpenAiCompatibleBackend implements LlmBackend {
  readonly label: string;
  constructor(private readonly baseUrl: string, private readonly model: string, private readonly fetchImpl: typeof fetch = (...a) => fetch(...a)) {
    this.label = `Local server (${model})`;
  }
  async generate(o: GenerateOptions): Promise<string> {
    const url = `${this.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: this.model, messages: o.messages, max_tokens: o.maxTokens, temperature: o.temperature, stream: true, ...(o.json ? { response_format: { type: "json_object" } } : {}) }),
        signal: o.signal,
      });
    } catch (e) {
      if (o.signal.aborted) throw e;
      throw new Error(`Cannot reach ${url} (${(e as Error).message}). Is the local server running? For Ollama in a browser, allow this page's origin (OLLAMA_ORIGINS).`);
    }
    if (!res.ok || !res.body) throw new Error(`The local server answered HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let text = "";
    let tokens = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") return text;
        try {
          const j = JSON.parse(data) as { choices?: { delta?: { content?: string }; message?: { content?: string } }[] };
          const piece = j.choices?.[0]?.delta?.content ?? j.choices?.[0]?.message?.content ?? "";
          if (piece) {
            text += piece;
            tokens++;
            o.onText?.(text, tokens);
          }
        } catch {
          /* keep-alive or partial line */
        }
      }
    }
    return text;
  }
}
