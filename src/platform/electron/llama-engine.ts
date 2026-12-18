/**
 * Local model inference with node-llama-cpp (llama.cpp), for the in-app AI pack creator.
 * Runs in a separate utility process (ai-worker.ts) so a long generation, a crash or running out
 * of memory never blocks or takes down the application. node-llama-cpp is not a dependency of the
 * app: it is installed on request into the user's data folder (local-ai.ts), so it is loaded here
 * from that folder.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

export interface LoadOptions {
  modelPath: string;
  /** Layers on the GPU: "auto" (as many as fit), "max", or a number (0 = CPU only). */
  gpuLayers?: "auto" | "max" | number;
  /** CPU threads (0 / undefined = node-llama-cpp's choice). */
  threads?: number;
  /** Context window in tokens (prompt + answer). */
  contextSize?: number;
  /**
   * The backend: "cuda" / "vulkan" / "metal" ask for that one (falling back to the CPU with a
   * recorded reason when it cannot start), "auto" lets node-llama-cpp choose, false = CPU only.
   * Note: node-llama-cpp's "auto" only tries CUDA when the CUDA Toolkit's DLLs are on the PATH, so
   * with just the NVIDIA driver and the bundled CUDA libraries "auto" silently runs on the CPU;
   * the host therefore asks for the installed backend by name.
   */
  gpu?: GpuChoice;
}

export type GpuChoice = "auto" | "cuda" | "vulkan" | "metal" | false;

export interface GenerateRequest {
  messages: { role: "system" | "user" | "assistant"; content: string }[];
  maxTokens: number;
  temperature?: number;
  /** Constrain the answer to valid JSON (llama.cpp grammar). */
  json?: boolean;
}

export interface EngineInfo {
  loaded: string | null;
  /** The backend in use (cuda, vulkan, metal) or false for the CPU; null before loading. */
  gpu: string | false | null;
  contextSize: number | null;
  vram?: { total: number; used: number; free: number } | null;
  /** What was asked for, and why something else is in use (initialisation failure). */
  requested?: GpuChoice | null;
  fallback?: string | null;
  /** GPU devices seen by the backend. */
  devices?: string[];
  /** Model layers on the GPU, of the model's total. */
  gpuLayers?: number | null;
  totalLayers?: number | null;
  /** Where inference runs: "gpu" (all layers), "mixed" (some), "cpu". */
  placement?: "gpu" | "mixed" | "cpu" | null;
  /** Warnings from node-llama-cpp while starting (e.g. "falling back to using CPU"). */
  warnings?: string[];
}

type Llama = { getGrammarFor(t: "json"): Promise<unknown>; gpu: string | false; supportsGpuOffloading?: boolean; getGpuDeviceNames?(): Promise<string[]>; getVramState(): Promise<{ total: number; used: number; free: number }>; loadModel(o: Record<string, unknown>): Promise<Model>; dispose?(): Promise<void> };
type Model = { createContext(o: Record<string, unknown>): Promise<Context>; dispose(): Promise<void>; trainContextSize?: number; gpuLayers?: number; fileInsights?: { totalLayers?: number } };
type Context = { getSequence(): unknown; dispose(): Promise<void>; contextSize: number };
type ChatSessionCtor = new (o: Record<string, unknown>) => { setChatHistory(h: unknown[]): void; prompt(text: string, o: Record<string, unknown>): Promise<string>; dispose(o?: unknown): void };

export class LlamaEngine {
  private mod: { getLlama(o: Record<string, unknown>): Promise<Llama>; LlamaChatSession: ChatSessionCtor } | null = null;
  private llama: Llama | null = null;
  private model: Model | null = null;
  private context: Context | null = null;
  private loadedPath: string | null = null;
  private grammar: unknown = null;
  private gpuSetting: GpuChoice = "auto";
  private fallback: string | null = null;
  private contextOptions: Record<string, unknown> = {};
  /** A generation was cancelled or failed: its sequence may not be free yet, so start a fresh context. */
  private dirty = false;
  private warnings: string[] = [];
  private devices: string[] = [];

  /** `moduleDir`: the folder whose node_modules has node-llama-cpp. */
  constructor(private readonly moduleDir: string) {}

  /** Version of the installed node-llama-cpp, or null when it is not installed. */
  static installedVersion(moduleDir: string): string | null {
    // Its "exports" do not include package.json: read it next to node_modules directly.
    try {
      const text = readFileSync(path.join(moduleDir, "node_modules", "node-llama-cpp", "package.json"), "utf8");
      return String((JSON.parse(text) as { version: string }).version);
    } catch {
      return null;
    }
  }

  private async lib() {
    if (!this.mod) {
      const req = createRequire(path.join(this.moduleDir, "package.json"));
      const entry = req.resolve("node-llama-cpp");
      this.mod = (await import(pathToFileURL(entry).href)) as never;
    }
    return this.mod!;
  }

  async load(o: LoadOptions): Promise<EngineInfo> {
    const lib = await this.lib();
    const gpu: GpuChoice = o.gpuLayers === 0 ? false : (o.gpu ?? "auto");
    if (!this.llama || this.gpuSetting !== gpu) {
      await this.unload();
      this.fallback = null;
      this.warnings = [];
      const start = (g: GpuChoice) => this.capture(() => lib.getLlama({ gpu: g, build: "never", ...(o.threads ? { maxThreads: o.threads } : {}), logLevel: "warn", logger: (level: string, msg: string) => { if (level === "warn" || level === "error" || level === "fatal") this.note(msg); } }));
      try {
        this.llama = await start(gpu);
      } catch (e) {
        if (gpu === false || gpu === "auto") throw e;
        // The asked-for GPU backend could not start: say why, and run on the CPU.
        const why = [...this.warnings].reverse().find((w) => /compatible|not found|failed|error/i.test(w)) ?? String((e as Error).message ?? e).split("\n")[0]!;
        this.fallback = `${gpu.toUpperCase()} could not start — ${why.replace(/^\[node-llama-cpp\]\s*/, "").slice(0, 240)}${gpu === "cuda" ? ". The CUDA backend needs NVIDIA's CUDA libraries (cuBLAS 13) and an NVIDIA driver for CUDA 13 (version 580 or newer)." : ""}`;
        this.llama = await start(false);
      }
      this.gpuSetting = gpu;
      this.grammar = null;
      if (gpu && this.llama.gpu === false && !this.fallback) this.fallback = gpu === "auto" ? "No usable GPU backend was found" : `${gpu.toUpperCase()} is not available`;
      try {
        this.devices = this.llama.gpu ? ((await this.llama.getGpuDeviceNames?.()) ?? []) : [];
      } catch {
        this.devices = [];
      }
    }
    if (this.loadedPath !== o.modelPath || !this.model) {
      await this.context?.dispose();
      await this.model?.dispose();
      this.context = null;
      this.model = await this.llama.loadModel({ modelPath: o.modelPath, gpuLayers: o.gpuLayers ?? "auto" });
      this.loadedPath = o.modelPath;
    }
    await this.context?.dispose();
    this.contextOptions = { contextSize: o.contextSize ?? 8192, ...(o.threads ? { threads: o.threads } : {}) };
    this.context = await this.model.createContext(this.contextOptions);
    this.dirty = false;
    return this.info();
  }

  async info(): Promise<EngineInfo> {
    let vram: EngineInfo["vram"] = null;
    try {
      vram = this.llama ? await this.llama.getVramState() : null;
    } catch {
      vram = null;
    }
    const gpuLayers = this.model?.gpuLayers ?? null;
    const totalLayers = this.model?.fileInsights?.totalLayers ?? null;
    const onGpu = !!this.llama?.gpu && (gpuLayers ?? 0) > 0;
    return {
      loaded: this.loadedPath,
      gpu: this.llama ? this.llama.gpu : null,
      contextSize: this.context?.contextSize ?? null,
      vram,
      requested: this.llama ? this.gpuSetting : null,
      fallback: this.fallback,
      devices: this.devices,
      gpuLayers,
      totalLayers,
      placement: !this.model ? null : !onGpu ? "cpu" : totalLayers !== null && gpuLayers !== null && gpuLayers < totalLayers ? "mixed" : "gpu",
      warnings: this.warnings.slice(-8),
    };
  }

  private note(msg: string): void {
    const m = msg.replace(/\x1b\[[0-9;]*m/g, "").trim(); // no terminal colours
    if (m && !this.warnings.includes(m)) this.warnings.push(m);
  }
  /** node-llama-cpp reports backend fallbacks with console.warn: keep them for the diagnostics. */
  private async capture<T>(f: () => Promise<T>): Promise<T> {
    const warn = console.warn;
    const err = console.error;
    console.warn = (...a: unknown[]) => this.note(a.map(String).join(" "));
    console.error = (...a: unknown[]) => this.note(a.map(String).join(" "));
    try {
      return await f();
    } finally {
      console.warn = warn;
      console.error = err;
    }
  }

  /** Generates one answer; `onText` gets the text so far (streaming); `signal` cancels. */
  async generate(req: GenerateRequest, onText: (text: string, tokens: number) => void, signal: AbortSignal): Promise<string> {
    if (!this.context || !this.model) throw new Error("No model is loaded");
    const lib = await this.lib();
    if (this.dirty) {
      await this.context.dispose().catch(() => undefined);
      this.context = await this.model.createContext(this.contextOptions);
      this.dirty = false;
    }
    if (req.json && !this.grammar) this.grammar = await this.llama!.getGrammarFor("json");
    const system = req.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const turns = req.messages.filter((m) => m.role !== "system");
    const last = turns.at(-1);
    if (!last || last.role !== "user") throw new Error("The last message must be the user's");
    const session = new lib.LlamaChatSession({ contextSequence: this.context.getSequence(), systemPrompt: system || undefined, autoDisposeSequence: true });
    try {
      const history: unknown[] = system ? [{ type: "system", text: system }] : [];
      for (const m of turns.slice(0, -1)) history.push(m.role === "user" ? { type: "user", text: m.content } : { type: "model", response: [m.content] });
      if (history.length) session.setChatHistory(history);
      let text = "";
      let tokens = 0;
      const out = await session.prompt(last.content, {
        maxTokens: req.maxTokens,
        temperature: req.temperature ?? 0.2,
        signal,
        stopOnAbortSignal: false,
        ...(req.json ? { grammar: this.grammar } : {}),
        onTextChunk: (chunk: string) => {
          text += chunk;
          tokens++;
          onText(text, tokens);
        },
      });
      return out;
    } catch (e) {
      this.dirty = true;
      throw e;
    } finally {
      session.dispose({ disposeSequence: true });
    }
  }

  async unload(): Promise<void> {
    await this.context?.dispose().catch(() => undefined);
    await this.model?.dispose().catch(() => undefined);
    await this.llama?.dispose?.().catch(() => undefined);
    this.context = null;
    this.model = null;
    this.loadedPath = null;
    this.llama = null;
    this.grammar = null;
  }
}
