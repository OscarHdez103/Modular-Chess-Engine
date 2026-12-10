/** UCI transports for Node (tests, tools, batch simulations): run the bundled WebAssembly engines in-process. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import type { UciTransport } from "../engines/types.js";

const require = createRequire(import.meta.url);

export function nodeUciTransport(binary: string): UciTransport {
  if (binary === "stockfish-lite") return stockfishLite();
  if (binary === "fairy-stockfish") return fairy();
  throw new Error(`Unknown UCI engine build "${binary}"`);
}

/** Each Stockfish instance runs in its own worker thread (the build keeps module-level state). */
function stockfishLite(): UciTransport {
  const listeners: ((line: string) => void)[] = [];
  const entry = require.resolve("stockfish");
  const worker = new Worker(
    `const { parentPort } = require("node:worker_threads");
     const sf = require(${JSON.stringify(entry)})("lite-single", (l) => parentPort.postMessage(String(l)));
     parentPort.on("message", (c) => { if (c !== "quit") sf.processCommand(c); });`,
    { eval: true },
  );
  worker.unref();
  worker.on("message", (line: string) => {
    for (const l of listeners) for (const part of line.split("\n")) if (part) l(part);
  });
  return { send: (c) => worker.postMessage(c), onLine: (l) => void listeners.push(l), terminate: () => void worker.terminate() };
}

interface FairyModule {
  postMessage(c: string): void;
  addMessageListener(l: (line: string) => void): void;
  terminate(): void;
  FS: { writeFile(path: string, data: string): void };
}

function fairy(): UciTransport {
  const listeners: ((line: string) => void)[] = [];
  const dir = require.resolve("fairy-stockfish-nnue.wasm/stockfish.js").replace(/stockfish\.js$/, "");
  const factory = require("fairy-stockfish-nnue.wasm/stockfish.js") as (opts: object) => Promise<FairyModule>;
  const queue: (() => void)[] = [];
  let mod: FairyModule | null = null;
  let dead = false;
  void factory({ wasmBinary: readFileSync(`${dir}stockfish.wasm`) }).then((m) => {
    if (dead) return m.terminate();
    mod = m;
    m.addMessageListener((line) => {
      for (const l of listeners) for (const part of String(line).split("\n")) if (part) l(part);
    });
    for (const f of queue.splice(0)) f();
  });
  const run = (f: () => void) => (mod ? f() : queue.push(f));
  return {
    // "quit" would exit the whole Node process (Emscripten runtime exit); terminate() stops the engine instead.
    send: (c) => (c === "quit" ? undefined : run(() => mod!.postMessage(c))),
    writeFile: (path, content) => run(() => mod!.FS.writeFile(path, content)),
    onLine: (l) => void listeners.push(l),
    terminate: () => {
      dead = true;
      mod?.terminate();
    },
  };
}
