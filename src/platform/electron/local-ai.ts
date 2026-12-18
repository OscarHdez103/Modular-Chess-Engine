/**
 * Local AI in the desktop app (main process side): the optional runtime (node-llama-cpp, installed
 * on request with npm into the user's data folder — never into the repository), model downloads
 * (resumable, with progress and cancellation), and the utility process that runs the model.
 * Everything lives under <userData>/local-ai (or MODULAR_CHESS_AI_DIR): runtime/ and models/.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { CUDA_LIBS_LABEL, cudaLibWheels as pinnedCudaWheels, runtimePackages, type Acceleration, type CudaLibWheel } from "../../authoring/models.js";
import { extractZipEntries } from "./zip-extract.js";
import { LlamaEngine, type GenerateRequest, type GpuChoice, type LoadOptions } from "./llama-engine.js";

export type LocalAiEvent =
  | { kind: "install"; line?: string; done?: boolean; error?: string }
  | { kind: "download"; id: string; received: number; total: number | null; done?: boolean; error?: string; file?: string }
  | { kind: "progress"; id: string; text: string; tokens: number }
  | { kind: "worker"; state: "started" | "exited" | "crashed"; code?: number };

/** A request ended because the model process was stopped on purpose (closing, unloading, reinstalling). */
export class ModelStoppedError extends Error {
  readonly intentional = true;
  constructor(reason: string) {
    super(`The model was stopped (${reason})`);
  }
}

/** An NVIDIA GPU as reported by the driver (nvidia-smi), independent of the AI runtime. */
export interface NvidiaGpu {
  name: string;
  driver: string;
  memTotalMb: number;
  memUsedMb: number;
  utilization: number | null;
}

export interface LocalAiStatus {
  dir: string;
  runtime: { installed: boolean; version: string | null; acceleration: Acceleration | null };
  /** NVIDIA's CUDA libraries the CUDA backend links (installed here or from a CUDA Toolkit). */
  cudaLibs: { needed: boolean; installed: boolean; toolkit: string | null; label: string; bytes: number };
  models: { file: string; path: string; bytes: number; external?: boolean }[];
  downloads: string[];
  hardware: { platform: string; arch: string; cpus: number; totalMemGb: number; freeMemGb: number; nvidia: NvidiaGpu[] | null };
  engine: unknown;
}

interface WorkerLike {
  postMessage(m: unknown): void;
  on(ev: "message", fn: (m: unknown) => void): void;
  on(ev: "exit", fn: (code: number) => void): void;
  kill(): boolean;
}

export class LocalAiHost {
  readonly runtimeDir: string;
  readonly modelsDir: string;
  private install: ChildProcess | null = null;
  private downloads = new Map<string, AbortController>();
  private worker: WorkerLike | null = null;
  private pending = new Map<string, { resolve(v: unknown): void; reject(e: Error): void }>();
  /** Workers being stopped on purpose (their exit is not a crash). */
  private stopping = new Set<WorkerLike>();
  private seq = 0;

  constructor(
    readonly dir: string,
    private readonly emit: (e: LocalAiEvent) => void,
    private readonly forkWorker: (env: Record<string, string>) => WorkerLike,
    /** Tests: other library wheels than NVIDIA's pinned ones. */
    private readonly wheels: CudaLibWheel[] | null | undefined = undefined,
  ) {
    this.runtimeDir = path.join(dir, "runtime");
    this.modelsDir = path.join(dir, "models");
    mkdirSync(this.runtimeDir, { recursive: true });
    mkdirSync(this.modelsDir, { recursive: true });
  }

  private externalFile = () => path.join(this.dir, "external-models.json");
  private externals(): string[] {
    try {
      return (JSON.parse(readFileSync(this.externalFile(), "utf8")) as string[]).filter((p) => existsSync(p));
    } catch {
      return [];
    }
  }
  /** Registers a model file chosen by the user (kept where it is). */
  addExternal(file: string): void {
    if (!/\.gguf$/i.test(file) || !existsSync(file)) throw new Error("Choose a .gguf model file");
    writeFileSync(this.externalFile(), JSON.stringify([...new Set([...this.externals(), path.resolve(file)])], null, 2));
  }

  async status(): Promise<LocalAiStatus> {
    const version = LlamaEngine.installedVersion(this.runtimeDir);
    let acceleration: Acceleration | null = null;
    try {
      acceleration = (JSON.parse(readFileSync(path.join(this.runtimeDir, "acceleration.json"), "utf8")) as { acceleration: Acceleration }).acceleration;
    } catch {
      acceleration = null;
    }
    const models = readdirSync(this.modelsDir)
      .filter((f) => /\.gguf$/i.test(f))
      .map((f) => ({ file: f, path: path.join(this.modelsDir, f), bytes: statSync(path.join(this.modelsDir, f)).size }));
    for (const p of this.externals()) models.push({ file: path.basename(p), path: p, bytes: statSync(p).size, external: true } as never);
    return {
      dir: this.dir,
      runtime: { installed: !!version, version, acceleration },
      cudaLibs: this.cudaLibs(),
      models,
      downloads: [...this.downloads.keys()],
      hardware: { platform: process.platform, arch: process.arch, cpus: os.cpus().length, totalMemGb: Math.round((os.totalmem() / 2 ** 30) * 10) / 10, freeMemGb: Math.round((os.freemem() / 2 ** 30) * 10) / 10, nvidia: await nvidiaGpus() },
      engine: this.worker ? await this.call("info", {}).catch(() => null) : null,
    };
  }

  /** Installs node-llama-cpp with the chosen acceleration (npm; progress lines as events). */
  installRuntime(accel: Acceleration, npm = process.platform === "win32" ? "npm.cmd" : "npm"): Promise<void> {
    if (this.install) throw new Error("An installation is already running");
    this.stopWorker("reinstalling the runtime");
    const pkgs = runtimePackages(accel, process.platform, process.arch);
    writeFileSync(path.join(this.runtimeDir, "package.json"), JSON.stringify({ name: "modular-chess-local-ai", private: true, description: "Local AI runtime of Modular Chess (installed on request)." }, null, 2));
    return new Promise((resolve, reject) => {
      const child = spawn(npm, ["install", "--no-audit", "--no-fund", "--omit=optional", "--no-save", ...pkgs], { cwd: this.runtimeDir, shell: process.platform === "win32", env: { ...process.env, NODE_LLAMA_CPP_SKIP_DOWNLOAD: "true" } });
      this.install = child;
      const lines = (b: Buffer) => b.toString().split(/\r?\n/).filter(Boolean).forEach((line) => this.emit({ kind: "install", line }));
      child.stdout?.on("data", lines);
      child.stderr?.on("data", lines);
      child.on("error", (e) => {
        this.install = null;
        this.emit({ kind: "install", error: e.message });
        reject(e);
      });
      child.on("exit", (code) => {
        this.install = null;
        if (code === 0) {
          writeFileSync(path.join(this.runtimeDir, "acceleration.json"), JSON.stringify({ acceleration: accel, packages: pkgs }));
          // CUDA also needs NVIDIA's libraries (unless a CUDA Toolkit provides them).
          const libs = this.cudaLibs();
          if (accel === "cuda" && libs.needed && !libs.installed && !libs.toolkit) {
            this.emit({ kind: "install", line: "The CUDA backend needs NVIDIA's CUDA libraries (cuBLAS); getting them…" });
            this.installCudaLibs().then(resolve, reject);
            return;
          }
          this.emit({ kind: "install", done: true });
          resolve();
        } else {
          const error = code === null ? "cancelled" : `npm exited with code ${code}`;
          this.emit({ kind: "install", error });
          reject(new Error(error));
        }
      });
    });
  }
  cancelInstall(): void {
    this.install?.kill();
  }
  removeRuntime(): void {
    this.stopWorker("removing the runtime");
    rmSync(path.join(this.runtimeDir, "node_modules"), { recursive: true, force: true });
    rmSync(path.join(this.runtimeDir, "acceleration.json"), { force: true });
    rmSync(this.cudaLibsDir, { recursive: true, force: true });
  }

  /** Downloads a model (https only), resuming a partial download; returns the file path. */
  async downloadModel(id: string, url: string, file: string): Promise<string> {
    if (!/^https:\/\//.test(url)) throw new Error("Models are downloaded over https only");
    if (!/^[\w.-]+\.gguf$/i.test(file)) throw new Error("Invalid model file name");
    if (this.downloads.has(id)) throw new Error("This model is already downloading");
    const dest = path.join(this.modelsDir, file);
    const part = `${dest}.part`;
    const ac = new AbortController();
    this.downloads.set(id, ac);
    try {
      const { received, total } = await this.fetchToFile(id, url, part, ac.signal);
      renameSync(part, dest);
      this.emit({ kind: "download", id, received, total, done: true, file: dest });
      return dest;
    } catch (e) {
      const error = (e as Error).name === "AbortError" ? "cancelled (the partial file is kept to resume)" : (e as Error).message;
      this.emit({ kind: "download", id, received: 0, total: null, error });
      throw new Error(error);
    } finally {
      this.downloads.delete(id);
    }
  }
  /** Streams a URL into a file, resuming what is there; progress as download events. */
  private async fetchToFile(id: string, url: string, part: string, signal: AbortSignal): Promise<{ received: number; total: number | null }> {
    const have = existsSync(part) ? statSync(part).size : 0;
    const res = await fetch(url, { signal, headers: have ? { Range: `bytes=${have}-` } : {}, redirect: "follow" });
    if (res.status === 416 && have) return { received: have, total: have }; // already complete
    if (!res.ok || !res.body) throw new Error(`Download failed: HTTP ${res.status}`);
    const resumed = res.status === 206;
    const length = Number(res.headers.get("content-length") ?? 0) || null;
    const total = length === null ? null : length + (resumed ? have : 0);
    let received = resumed ? have : 0;
    const out = createWriteStream(part, { flags: resumed ? "a" : "w" });
    let lastEmit = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      received += value.length;
      if (!out.write(value)) await new Promise<void>((r) => out.once("drain", () => r()));
      const now = Date.now();
      if (now - lastEmit > 250) {
        lastEmit = now;
        this.emit({ kind: "download", id, received, total });
      }
    }
    await new Promise<void>((r, j) => out.end((e?: Error | null) => (e ? j(e) : r())));
    if (total !== null && received !== total) throw new Error(`Download incomplete (${received} of ${total} bytes); try again to resume`);
    return { received, total };
  }

  // ───────────── NVIDIA CUDA libraries ─────────────

  private cudaLibWheels(): CudaLibWheel[] | null {
    return this.wheels !== undefined ? this.wheels : pinnedCudaWheels(process.platform, process.arch);
  }
  get cudaLibsDir(): string {
    return path.join(this.runtimeDir, "cuda-libs");
  }
  /**
   * Whether the CUDA backend has the NVIDIA libraries it links: installed here, or found in a
   * CUDA Toolkit (PATH / CUDA_PATH on Windows; LD_LIBRARY_PATH / /usr/local/cuda on Linux).
   */
  cudaLibs(): { needed: boolean; installed: boolean; toolkit: string | null; label: string; bytes: number } {
    const wheels = this.cudaLibWheels();
    const files = wheels ? wheels.flatMap((w) => Object.values(w.files)) : [];
    const installed = files.length > 0 && files.every((f) => existsSync(path.join(this.cudaLibsDir, f)));
    let toolkit: string | null = null;
    if (files.length && !installed) {
      const env = process.env;
      const dirs = [
        ...(env[pathKey()] ?? "").split(path.delimiter),
        ...(process.platform === "win32" ? Object.keys(env).filter((k) => /^CUDA_PATH/i.test(k)).map((k) => path.join(env[k]!, "bin")) : [...(env.LD_LIBRARY_PATH ?? "").split(":"), "/usr/local/cuda/lib64", "/usr/lib/x86_64-linux-gnu"]),
      ].filter(Boolean);
      toolkit = dirs.find((d) => files.every((f) => existsSync(path.join(d, f)))) ?? null;
    }
    return { needed: !!wheels && this.installedAcceleration() === "cuda", installed, toolkit, label: CUDA_LIBS_LABEL, bytes: wheels?.reduce((n, w) => n + w.bytes, 0) ?? 0 };
  }
  private installedAcceleration(): Acceleration | null {
    try {
      return (JSON.parse(readFileSync(path.join(this.runtimeDir, "acceleration.json"), "utf8")) as { acceleration: Acceleration }).acceleration;
    } catch {
      return null;
    }
  }
  /**
   * Downloads NVIDIA's CUDA libraries (pinned wheels from PyPI, checked by SHA-256) and extracts
   * only the libraries into the runtime; the model process is restarted so it finds them.
   */
  async installCudaLibs(): Promise<void> {
    const wheels = this.cudaLibWheels();
    if (!wheels) throw new Error("NVIDIA's CUDA libraries are only needed on Windows and Linux (x64)");
    if (this.downloads.has("cuda-libs")) throw new Error("The CUDA libraries are already downloading");
    const ac = new AbortController();
    this.downloads.set("cuda-libs", ac);
    mkdirSync(this.cudaLibsDir, { recursive: true });
    try {
      for (const w of wheels) {
        if (Object.values(w.files).every((f) => existsSync(path.join(this.cudaLibsDir, f)))) continue;
        this.emit({ kind: "install", line: `Downloading ${w.name} from NVIDIA's PyPI package (${Math.round(w.bytes / 2 ** 20)} MB)…` });
        const part = path.join(this.cudaLibsDir, `${w.sha256.slice(0, 16)}.whl.part`);
        await this.fetchToFile("cuda-libs", w.url, part, ac.signal);
        this.emit({ kind: "install", line: "Checking the download (SHA-256)…" });
        const hash = await sha256File(part);
        if (hash !== w.sha256) {
          rmSync(part, { force: true });
          throw new Error(`The download of ${w.name} is damaged (checksum mismatch); try again`);
        }
        this.emit({ kind: "install", line: `Extracting ${Object.values(w.files).join(", ")}…` });
        await extractZipEntries(part, Object.fromEntries(Object.entries(w.files).map(([from, to]) => [from, path.join(this.cudaLibsDir, to)])));
        rmSync(part, { force: true });
      }
      writeFileSync(path.join(this.cudaLibsDir, "cuda-libs.json"), JSON.stringify({ label: CUDA_LIBS_LABEL, wheels: wheels.map((w) => ({ name: w.name, sha256: w.sha256 })) }, null, 2));
      this.stopWorker("CUDA libraries installed");
      this.emit({ kind: "download", id: "cuda-libs", received: 1, total: 1, done: true, file: this.cudaLibsDir });
      this.emit({ kind: "install", line: `${CUDA_LIBS_LABEL} installed.`, done: true });
    } catch (e) {
      const error = (e as Error).name === "AbortError" ? "cancelled (the partial download is kept to resume)" : (e as Error).message;
      this.emit({ kind: "download", id: "cuda-libs", received: 0, total: null, error });
      this.emit({ kind: "install", error });
      throw new Error(error);
    } finally {
      this.downloads.delete("cuda-libs");
    }
  }
  /** Environment for the model process: the CUDA libraries' folder first on the library path. */
  private workerEnv(): Record<string, string> {
    const env: Record<string, string> = { MC_LOCAL_AI_DIR: this.runtimeDir };
    if (existsSync(path.join(this.cudaLibsDir, "cuda-libs.json"))) {
      const key = process.platform === "win32" ? pathKey() : "LD_LIBRARY_PATH";
      env[key] = [this.cudaLibsDir, process.env[key]].filter(Boolean).join(path.delimiter);
    }
    return env;
  }

  cancelDownload(id: string): void {
    this.downloads.get(id)?.abort();
  }
  deleteModel(file: string): void {
    const p = path.resolve(file);
    if (path.dirname(p) === this.modelsDir) rmSync(p, { force: true });
    writeFileSync(this.externalFile(), JSON.stringify(this.externals().filter((x) => x !== p), null, 2));
  }

  // ───────────── the model (utility process) ─────────────

  private ensureWorker(): WorkerLike {
    if (this.worker) return this.worker;
    if (!LlamaEngine.installedVersion(this.runtimeDir)) throw new Error("The local AI runtime is not installed");
    const w = this.forkWorker(this.workerEnv());
    w.on("message", (m) => {
      const msg = m as { id: string; type: string; value?: unknown; message?: string; text?: string; tokens?: number };
      if (msg.type === "progress") {
        this.progressListeners.get(msg.id)?.(msg.tokens ?? 0);
        return this.emit({ kind: "progress", id: msg.id, text: msg.text ?? "", tokens: msg.tokens ?? 0 });
      }
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.type === "result") p.resolve(msg.value);
      else p.reject(new Error(msg.message ?? "failed"));
    });
    w.on("exit", (code) => {
      if (this.worker === w) this.worker = null;
      // Requests of a process stopped on purpose were already ended by stopWorker().
      const intentional = this.stopping.has(w);
      this.stopping.delete(w);
      for (const p of this.pending.values()) p.reject(intentional ? new ModelStoppedError("stopped") : new Error(code ? `The model process stopped unexpectedly (code ${code}; out of memory?)` : "The model process stopped unexpectedly"));
      this.pending.clear();
      this.emit({ kind: "worker", state: intentional ? "exited" : "crashed", code });
    });
    this.worker = w;
    this.emit({ kind: "worker", state: "started" });
    return w;
  }
  private call(type: string, body: Record<string, unknown>, id = `c${++this.seq}`): Promise<unknown> {
    const w = this.ensureWorker();
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      w.postMessage({ id, type, ...body });
    });
  }
  /** Loads a model: only from the models folder or a file the user added. */
  async load(o: LoadOptions): Promise<unknown> {
    const p = path.resolve(o.modelPath);
    if (path.dirname(p) !== this.modelsDir && !this.externals().includes(p)) throw new Error("Unknown model file");
    return this.call("load", { options: { ...o, modelPath: p, gpu: o.gpu ?? this.gpuChoice() } });
  }
  /**
   * The backend to ask node-llama-cpp for: the one that was installed (by name — its "auto" skips
   * CUDA unless the CUDA Toolkit is on the PATH, even though the bundled CUDA libraries work).
   */
  gpuChoice(): GpuChoice {
    let accel: Acceleration | null = null;
    try {
      accel = (JSON.parse(readFileSync(path.join(this.runtimeDir, "acceleration.json"), "utf8")) as { acceleration: Acceleration }).acceleration;
    } catch {
      accel = null;
    }
    if (accel === "cuda" || accel === "vulkan") return accel;
    if (accel === "cpu") return process.platform === "darwin" && process.arch === "arm64" ? "auto" : false;
    return "auto";
  }
  /**
   * Tests the acceleration with the model: loads it as configured, generates a short answer and
   * reports where it ran (backend, layers on the GPU, memory) and how fast.
   */
  async testAcceleration(o: LoadOptions): Promise<{ info: unknown; tokens: number; seconds: number; tokensPerSecond: number; nvidia: NvidiaGpu[] | null }> {
    const info = await this.load(o);
    const t0 = Date.now();
    let tokens = 0;
    const id = `gpu-test-${++this.seq}`;
    const off = this.listenProgress(id, (n) => (tokens = n));
    try {
      await this.generate(id, { messages: [{ role: "user", content: "Count from 1 to 40, separated by spaces." }], maxTokens: 64, temperature: 0 });
    } finally {
      off();
    }
    const seconds = Math.max(0.001, (Date.now() - t0) / 1000);
    return { info: (await this.call("info", {}).catch(() => info)) ?? info, tokens, seconds: Math.round(seconds * 100) / 100, tokensPerSecond: Math.round((tokens / seconds) * 10) / 10, nvidia: await nvidiaGpus() };
  }
  private progressListeners = new Map<string, (tokens: number) => void>();
  private listenProgress(id: string, f: (tokens: number) => void): () => void {
    this.progressListeners.set(id, f);
    return () => void this.progressListeners.delete(id);
  }
  generate(id: string, request: GenerateRequest): Promise<unknown> {
    return this.call("generate", { request }, id);
  }
  cancel(id: string): void {
    this.worker?.postMessage({ id, type: "cancel" });
  }
  async unload(): Promise<void> {
    if (this.worker) await this.call("unload", {}).catch(() => undefined);
    this.stopWorker("unloaded");
  }
  /**
   * Stops the model process on purpose: running requests end as cancelled (not as a crash), and
   * the process is killed so no model keeps running in the background.
   */
  stopWorker(reason = "stopped"): void {
    const w = this.worker;
    if (!w) return;
    this.worker = null;
    this.stopping.add(w);
    for (const p of this.pending.values()) p.reject(new ModelStoppedError(reason));
    this.pending.clear();
    w.kill();
  }
}

/**
 * NVIDIA GPUs from the driver's nvidia-smi (installed with the driver on Windows and Linux): name,
 * driver, memory in use and load — independent of the AI runtime, to show what is really used.
 * null when there is no NVIDIA driver.
 */
export function nvidiaGpus(): Promise<NvidiaGpu[] | null> {
  if (process.platform === "darwin") return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile("nvidia-smi", ["--query-gpu=name,driver_version,memory.total,memory.used,utilization.gpu", "--format=csv,noheader,nounits"], { timeout: 4000, windowsHide: true }, (err, out) => {
      if (err) return resolve(null);
      resolve(
        String(out)
          .split(/\r?\n/)
          .filter((l) => l.trim())
          .map((l) => {
            const [name, driver, total, used, util] = l.split(",").map((x) => x.trim());
            return { name: name ?? "NVIDIA GPU", driver: driver ?? "", memTotalMb: Number(total) || 0, memUsedMb: Number(used) || 0, utilization: Number.isFinite(Number(util)) ? Number(util) : null };
          }),
      );
    });
  });
}

/** The name of the PATH variable in this process (Windows keeps "Path"). */
function pathKey(): string {
  return Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
}

function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(file)
      .on("data", (b) => h.update(b))
      .on("end", () => resolve(h.digest("hex")))
      .on("error", reject);
  });
}
