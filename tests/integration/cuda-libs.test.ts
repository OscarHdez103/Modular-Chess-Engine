/**
 * NVIDIA's CUDA libraries for the CUDA backend (2026-12-18): node-llama-cpp's prebuilt CUDA
 * binaries link cuBLAS dynamically, so without a CUDA Toolkit "CUDA could not start". The app
 * downloads NVIDIA's pinned wheels, checks them, extracts only the libraries and puts their folder
 * on the model process's library path. Here with a small wheel served locally.
 */
import { createServer, type Server } from "node:http";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { zipSync, strToU8 } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LocalAiHost, type LocalAiEvent } from "../../src/platform/electron/local-ai.js";
import { extractZipEntries } from "../../src/platform/electron/zip-extract.js";
import { cudaLibWheels } from "../../src/authoring/models.js";

const big = new Uint8Array(3_000_000).map((_, i) => (i * 7919) % 251);
const wheel = zipSync({
  "nvidia/cu13/bin/x86_64/cublas64_13.dll": [big, { level: 6 }],
  "nvidia/cu13/bin/x86_64/cublasLt64_13.dll": [strToU8("lt".repeat(1000)), { level: 0 }],
  "nvidia/cu13/include/cublas.h": strToU8("// header"),
});
const sha = createHash("sha256").update(wheel).digest("hex");
let server: Server;
let url = "";
let requests: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    requests.push(String(req.headers.range ?? "full"));
    const m = /bytes=(\d+)-/.exec(String(req.headers.range ?? ""));
    const from = m ? Number(m[1]) : 0;
    res.writeHead(m ? 206 : 200, { "Content-Length": wheel.length - from, "Accept-Ranges": "bytes" });
    res.end(Buffer.from(wheel.subarray(from)));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}/w.whl`;
});
afterAll(() => server.close());

function host(sha256 = sha) {
  const dir = mkdtempSync(path.join(tmpdir(), "mc-cudalibs-"));
  const events: LocalAiEvent[] = [];
  const envs: Record<string, string>[] = [];
  const h = new LocalAiHost(dir, (e) => events.push(e), (env) => (envs.push(env), { postMessage() {}, on() {}, kill() {} }) as never, [
    { name: "test-cublas", url, sha256, bytes: wheel.length, files: { "nvidia/cu13/bin/x86_64/cublas64_13.dll": "cublas64_13.dll", "nvidia/cu13/bin/x86_64/cublasLt64_13.dll": "cublasLt64_13.dll" } },
  ]);
  const rt = (h as unknown as { runtimeDir: string }).runtimeDir;
  mkdirSync(rt, { recursive: true });
  writeFileSync(path.join(rt, "acceleration.json"), JSON.stringify({ acceleration: "cuda" }));
  return { h, rt, events, envs };
}

describe("NVIDIA CUDA libraries", () => {
  it("extracts only the chosen files from a wheel (deflated and stored entries)", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "mc-zip-"));
    writeFileSync(path.join(dir, "w.whl"), wheel);
    await extractZipEntries(path.join(dir, "w.whl"), { "nvidia/cu13/bin/x86_64/cublas64_13.dll": path.join(dir, "a.dll"), "nvidia/cu13/bin/x86_64/cublasLt64_13.dll": path.join(dir, "b.dll") });
    expect(Buffer.compare(readFileSync(path.join(dir, "a.dll")), Buffer.from(big))).toBe(0);
    expect(readFileSync(path.join(dir, "b.dll"), "utf8")).toBe("lt".repeat(1000));
    await expect(extractZipEntries(path.join(dir, "w.whl"), { "missing.dll": path.join(dir, "c.dll") })).rejects.toThrow(/not in/);
  });

  it("is reported missing for a CUDA runtime, installs from the wheel, and goes on the model process's library path", async () => {
    const { h, rt, envs } = await Promise.resolve(host());
    expect(h.cudaLibs()).toMatchObject({ needed: true, installed: false, toolkit: null });
    requests = [];
    await h.installCudaLibs();
    expect(existsSync(path.join(rt, "cuda-libs", "cublas64_13.dll"))).toBe(true);
    expect(existsSync(path.join(rt, "cuda-libs", "cublasLt64_13.dll"))).toBe(true);
    expect(existsSync(path.join(rt, "cuda-libs", "cublas.h"))).toBe(false); // only the libraries
    expect(h.cudaLibs().installed).toBe(true);
    const env = (h as unknown as { workerEnv(): Record<string, string> }).workerEnv();
    const key = process.platform === "win32" ? Object.keys(env).find((k) => k.toUpperCase() === "PATH")! : "LD_LIBRARY_PATH";
    expect(env[key]!.split(path.delimiter)[0]).toBe(path.join(rt, "cuda-libs"));
    void envs;
  });

  it("refuses a damaged download (checksum) and keeps nothing of it", async () => {
    const { h, rt } = host("0".repeat(64));
    await expect(h.installCudaLibs()).rejects.toThrow(/checksum/);
    expect(existsSync(path.join(rt, "cuda-libs", "cublas64_13.dll"))).toBe(false);
    expect(h.cudaLibs().installed).toBe(false);
  });

  it("pins NVIDIA's packages for Windows and Linux (x64) with checksums", () => {
    for (const [p, libs] of [["win32", ["cublas64_13.dll", "cublasLt64_13.dll"]], ["linux", ["libcublas.so.13", "libcublasLt.so.13", "libcudart.so.13"]]] as const) {
      const w = cudaLibWheels(p, "x64")!;
      expect(w.flatMap((x) => Object.values(x.files)).sort()).toEqual([...libs].sort());
      for (const x of w) {
        expect(x.url).toMatch(/^https:\/\/files\.pythonhosted\.org\/.+\.whl$/);
        expect(x.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
    }
    expect(cudaLibWheels("darwin", "arm64")).toBeNull();
  });
});
