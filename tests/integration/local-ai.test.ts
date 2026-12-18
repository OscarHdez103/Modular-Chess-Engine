/**
 * The desktop app's local AI runtime (main-process host + model process), with a real
 * node-llama-cpp and a tiny random-weight GGUF model (pipeline test: loading, JSON-constrained
 * streaming generation, cancellation, unloading; the text itself is meaningless). Runs when
 * node-llama-cpp is installed in MC_TEST_LLAMA_DIR (default /tmp/llm) with MC_TEST_LLAMA_MODEL
 * (default /tmp/llm/tiny.gguf); model downloads (resume, progress, cancel) always run against a
 * local HTTP server.
 */
import { fork, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import { LocalAiHost, ModelStoppedError, type LocalAiEvent } from "../../src/platform/electron/local-ai.js";
import { runtimePackages } from "../../src/authoring/models.js";

const LLAMA = process.env.MC_TEST_LLAMA_DIR ?? "/tmp/llm";
const MODEL = process.env.MC_TEST_LLAMA_MODEL ?? "/tmp/llm/tiny.gguf";
const haveLlama = existsSync(path.join(LLAMA, "node_modules/node-llama-cpp")) && existsSync(MODEL);

async function workerScript(): Promise<string> {
  const out = path.join(mkdtempSync(path.join(tmpdir(), "mc-ai-")), "ai-worker.cjs");
  await build({ entryPoints: ["src/platform/electron/ai-worker.ts"], bundle: true, platform: "node", format: "cjs", target: "node20", outfile: out, logLevel: "error" });
  return out;
}

describe("local AI host", () => {
  it("chooses the runtime packages per platform and acceleration", () => {
    expect(runtimePackages("vulkan", "win32", "x64")).toEqual(["node-llama-cpp@3.22.4", "@node-llama-cpp/win-x64@3.22.4", "@node-llama-cpp/win-x64-vulkan@3.22.4"]);
    expect(runtimePackages("cuda", "linux", "x64")).toContain("@node-llama-cpp/linux-x64-cuda-ext@3.22.4");
    expect(runtimePackages("metal", "darwin", "arm64")).toEqual(["node-llama-cpp@3.22.4", "@node-llama-cpp/mac-arm64-metal@3.22.4"]);
  });

  it("downloads models with progress, resumes a partial download and refuses non-https or odd names", async () => {
    const data = Buffer.alloc(300_000, 7);
    let ranges: string[] = [];
    const server = createServer((req, res) => {
      const r = req.headers.range;
      ranges.push(String(r ?? ""));
      const from = r ? Number(/bytes=(\d+)-/.exec(r)![1]) : 0;
      res.writeHead(from ? 206 : 200, { "Content-Length": String(data.length - from) });
      res.end(data.subarray(from));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    const dir = mkdtempSync(path.join(tmpdir(), "mc-ai-dl-"));
    const events: LocalAiEvent[] = [];
    const host = new LocalAiHost(dir, (e) => events.push(e), () => { throw new Error("no worker"); });
    await expect(host.downloadModel("m", `http://127.0.0.1:${port}/m.gguf`, "m.gguf")).rejects.toThrow(/https/);
    await expect(host.downloadModel("m", "https://example.com/x", "../x.gguf")).rejects.toThrow(/name/);
    // Pretend an earlier download stopped after 100 kB (http is allowed through a test-only subclass).
    writeFileSync(path.join(dir, "models", "m.gguf.part"), data.subarray(0, 100_000));
    const plain = Object.create(host) as LocalAiHost;
    const real = globalThis.fetch;
    globalThis.fetch = ((u: string, o: RequestInit) => real(u.replace("https://test.local", `http://127.0.0.1:${port}`), o)) as typeof fetch;
    try {
      const file = await plain.downloadModel("m", "https://test.local/m.gguf", "m.gguf");
      expect(statSync(file).size).toBe(data.length);
      expect(ranges.at(-1)).toBe("bytes=100000-");
      expect(events.some((e) => e.kind === "download" && e.done)).toBe(true);
      expect((await host.status()).models.map((m) => m.file)).toEqual(["m.gguf"]);
      host.deleteModel(file);
      expect((await host.status()).models).toEqual([]);
    } finally {
      globalThis.fetch = real;
      server.close();
    }
  });

  it.skipIf(!haveLlama)("loads a model in its own process, streams JSON-constrained text, cancels and unloads", async () => {
    const script = await workerScript();
    const dir = mkdtempSync(path.join(tmpdir(), "mc-ai-run-"));
    // The runtime folder of this test is the one with node-llama-cpp installed.
    const events: LocalAiEvent[] = [];
    const host = new LocalAiHost(dir, (e) => events.push(e), (env) => {
      const c = fork(script, [], { env: { ...process.env, ...env, MC_LOCAL_AI_DIR: LLAMA }, stdio: "ignore" });
      return { postMessage: (m: unknown) => c.send(m as never), on: (ev: string, fn: (x: never) => void) => void c.on(ev === "exit" ? "exit" : "message", fn as never), kill: () => c.kill() } as never;
    });
    Object.defineProperty(host, "runtimeDir", { value: LLAMA });
    writeFileSync(path.join(dir, "external-models.json"), JSON.stringify([MODEL]));
    const st = await host.status();
    expect(st.runtime.installed).toBe(true);
    expect(st.models.some((m) => m.path === MODEL && m.external)).toBe(true);
    await expect(host.load({ modelPath: "/etc/passwd" })).rejects.toThrow(/Unknown model/);
    const info = (await host.load({ modelPath: MODEL, gpu: false, contextSize: 1024, threads: 2 })) as { loaded: string };
    expect(info.loaded).toBe(MODEL);
    const text = (await host.generate("g1", { messages: [{ role: "system", content: "JSON only" }, { role: "user", content: "a pack" }], maxTokens: 120, json: true })) as string;
    expect(text.trimStart().startsWith("{")).toBe(true);
    expect(events.some((e) => e.kind === "progress" && e.id === "g1")).toBe(true);
    const long = host.generate("g2", { messages: [{ role: "user", content: "long" }], maxTokens: 100_000, json: true });
    setTimeout(() => host.cancel("g2"), 150);
    await expect(long).rejects.toThrow(/cancelled/);
    // After a cancel the next request works (a fresh context; regression: "No sequences left").
    const again = (await host.generate("g3", { messages: [{ role: "user", content: "again" }], maxTokens: 40, json: true })) as string;
    expect(again.trimStart().startsWith("{")).toBe(true);
    // Two requests at once are served one after the other.
    const [a, b] = await Promise.all([host.generate("g4", { messages: [{ role: "user", content: "a" }], maxTokens: 20 }), host.generate("g5", { messages: [{ role: "user", content: "b" }], maxTokens: 20 })]);
    expect(typeof a).toBe("string");
    expect(typeof b).toBe("string");
    await host.unload();
    for (let i = 0; i < 40 && !events.some((e) => e.kind === "worker" && e.state === "exited"); i++) await new Promise((r) => setTimeout(r, 50));
    expect(events.some((e) => e.kind === "worker" && e.state === "exited")).toBe(true);
    expect(readFileSync(script, "utf8")).toContain("parentPort");
  }, 120_000);

  /** A host whose model process is a forked Node child (the test's stand-in for Electron's utility process). */
  async function testHost(accel?: string) {
    const script = await workerScript();
    const dir = mkdtempSync(path.join(tmpdir(), "mc-ai-run-"));
    const events: LocalAiEvent[] = [];
    const children: ChildProcess[] = [];
    const host = new LocalAiHost(dir, (e) => events.push(e), (env) => {
      const c = fork(script, [], { env: { ...process.env, ...env, MC_LOCAL_AI_DIR: LLAMA }, stdio: "ignore" });
      children.push(c);
      return { postMessage: (m: unknown) => c.send(m as never), on: (ev: string, fn: (x: never) => void) => void c.on(ev === "exit" ? "exit" : "message", fn as never), kill: () => c.kill() } as never;
    });
    const rt = mkdtempSync(path.join(tmpdir(), "mc-ai-rt-"));
    if (accel) writeFileSync(path.join(rt, "acceleration.json"), JSON.stringify({ acceleration: accel }));
    // node-llama-cpp from the test folder, acceleration from this one.
    Object.defineProperty(host, "runtimeDir", { value: LLAMA });
    Object.defineProperty(host, "gpuChoice", { value: () => (accel === "cuda" || accel === "vulkan" ? accel : accel === "cpu" ? false : "auto") });
    writeFileSync(path.join(dir, "external-models.json"), JSON.stringify([MODEL]));
    const alive = (c: ChildProcess) => c.exitCode === null && c.signalCode === null;
    return { host, events, children, alive };
  }
  const until = async (f: () => boolean) => {
    for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 50));
  };

  it.skipIf(!haveLlama)("closing the app during a generation stops the model on purpose: no crash error, no process left", async () => {
    const { host, events, children, alive } = await testHost("cpu");
    await host.load({ modelPath: MODEL, contextSize: 1024, threads: 2 });
    const long = host.generate("g", { messages: [{ role: "user", content: "long" }], maxTokens: 100_000 });
    await until(() => events.some((e) => e.kind === "progress" && e.id === "g"));
    host.stopWorker("the app is closing");
    const err = await long.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ModelStoppedError);
    expect((err as ModelStoppedError).intentional).toBe(true);
    await until(() => !alive(children[0]!));
    expect(alive(children[0]!)).toBe(false);
    expect(events.some((e) => e.kind === "worker" && e.state === "exited")).toBe(true);
    expect(events.some((e) => e.kind === "worker" && e.state === "crashed")).toBe(false);
  }, 120_000);

  it.skipIf(!haveLlama)("an unexpected end of the model process is reported as a crash", async () => {
    const { host, events, children } = await testHost("cpu");
    await host.load({ modelPath: MODEL, contextSize: 1024, threads: 2 });
    const long = host.generate("g", { messages: [{ role: "user", content: "long" }], maxTokens: 100_000 });
    await until(() => events.some((e) => e.kind === "progress" && e.id === "g"));
    children[0]!.kill("SIGKILL");
    const err = await long.catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(ModelStoppedError);
    expect(String((err as Error).message)).toMatch(/stopped unexpectedly/);
    await until(() => events.some((e) => e.kind === "worker" && e.state === "crashed"));
    expect(events.some((e) => e.kind === "worker" && e.state === "crashed")).toBe(true);
  }, 120_000);

  it.skipIf(!haveLlama)("acceleration: CUDA is asked for by name; when it cannot start, the fallback to the CPU is reported, with where inference runs", async () => {
    const { host } = await testHost("cuda");
    const r = (await host.testAcceleration({ modelPath: MODEL, contextSize: 1024, threads: 2 })) as { info: { gpu: unknown; requested: unknown; fallback: string | null; placement: string; gpuLayers: number | null; totalLayers: number | null }; tokens: number; tokensPerSecond: number };
    // This test machine has no NVIDIA GPU: CUDA cannot start, and that is said rather than hidden.
    expect(r.info.requested).toBe("cuda");
    expect(r.info.gpu).toBe(false);
    expect(r.info.fallback).toMatch(/CUDA/);
    expect(r.info.placement).toBe("cpu");
    expect(r.info.totalLayers).toBeGreaterThan(0);
    expect(r.tokens).toBeGreaterThan(0);
    expect(r.tokensPerSecond).toBeGreaterThan(0);
    host.stopWorker("test done");
  }, 180_000);
});
