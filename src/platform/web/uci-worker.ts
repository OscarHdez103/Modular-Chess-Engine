/** Browser/Electron-renderer UCI transport: runs the bundled Stockfish WebAssembly build in a Web Worker. */
import type { UciTransport } from "../../engines/types.js";

const BUILDS: Record<string, string> = { "stockfish-lite": "engines/stockfish-19-lite-single.js", "fairy-stockfish": "engines/fairy/fairy-worker.js" };

export function workerUciTransport(binary: string): UciTransport {
  const file = BUILDS[binary];
  if (!file) throw new Error(`Unknown UCI engine build "${binary}"`);
  const worker = new Worker(new URL(file, document.baseURI));
  const listeners: ((line: string) => void)[] = [];
  worker.onmessage = (e: MessageEvent) => {
    for (const part of String(e.data).split("\n")) if (part) for (const l of listeners) l(part);
  };
  worker.onerror = (e) => {
    for (const l of listeners) l(`info string error ${e.message}`);
  };
  return {
    send: (c) => worker.postMessage(c),
    writeFile: (path, content) => worker.postMessage({ path, content }),
    onLine: (l) => void listeners.push(l),
    terminate: () => worker.terminate(),
  };
}
