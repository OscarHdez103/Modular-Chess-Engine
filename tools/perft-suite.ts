/**
 * Perft verification suite (spec §40). Splits root moves across worker threads.
 *
 *   npm run perft                       # depth 5 where ≤ 20M nodes, else depth 4
 *   npm run perft -- --max-nodes 2e8    # include the large depth-5 counts too
 *   npm run perft -- --depth 3          # quick
 *   npm run perft -- --only kiwipete
 *
 * Runs from an esbuild bundle (.build/tools/perft.mjs) so the dev-time TypeScript loader does not
 * distort timing.
 */
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import * as os from "node:os";
import { fileURLToPath } from "node:url";
import { Runtime } from "../src/runtime/bootstrap.js";
import { defaultSources } from "../src/cli/paths.js";
import { perft } from "../src/session/perft.js";
import { PERFT_POSITIONS } from "../tests/perft-positions.js";

async function session(fen: string) {
  const r = new Runtime({ sources: defaultSources() });
  await r.content.reload();
  return r.createSessionFromFen("standard:gamemode/classic", fen, { seed: "perft" });
}

if (!isMainThread) {
  const { fen, keys, depth } = workerData as { fen: string; keys: string[]; depth: number };
  const s = await session(fen);
  let nodes = 0;
  for (const key of keys) {
    const a = s.rules.legal(s.state.control.currentPlayer!).find((x) => x.key === key)!;
    s.writer.simulate(() => {
      s.applyForSearch(a);
      nodes += perft(s, depth - 1);
    });
  }
  parentPort!.postMessage(nodes);
} else {
  const arg = (name: string) => {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  const maxDepth = Number(arg("depth") ?? 5);
  const maxNodes = Number(arg("max-nodes") ?? 2e7);
  const only = arg("only");
  const threads = Number(arg("threads") ?? Math.max(1, os.availableParallelism?.() ?? os.cpus().length));
  const self = fileURLToPath(import.meta.url);
  let failures = 0;
  for (const pos of PERFT_POSITIONS) {
    if (only && pos.name !== only) continue;
    const s = await session(pos.fen);
    const line: string[] = [];
    for (let d = 1; d <= Math.min(maxDepth, pos.counts.length); d++) {
      const expected = pos.counts[d - 1]!;
      if (expected > maxNodes) {
        line.push(`d${d} skipped (${expected.toLocaleString()} > --max-nodes)`);
        break;
      }
      const t = performance.now();
      let n: number;
      if (d <= 3 || threads === 1) n = perft(s, d);
      else {
        const keys = s.rules.legal(s.state.control.currentPlayer!).map((a) => a.key);
        const chunks: string[][] = Array.from({ length: threads }, () => []);
        keys.forEach((k, i) => chunks[i % threads]!.push(k));
        const parts = await Promise.all(
          chunks.filter((c) => c.length).map(
            (c) =>
              new Promise<number>((resolve, reject) => {
                const w = new Worker(self, { workerData: { fen: pos.fen, keys: c, depth: d } });
                w.once("message", resolve);
                w.once("error", reject);
              }),
          ),
        );
        n = parts.reduce((x, y) => x + y, 0);
      }
      const ms = performance.now() - t;
      const ok = n === expected;
      if (!ok) failures++;
      line.push(`d${d}=${n.toLocaleString()}${ok ? "✓" : `✗(expected ${expected.toLocaleString()})`} ${(ms / 1000).toFixed(1)}s`);
    }
    console.log(`${pos.name.padEnd(19)} ${line.join("  ")}`);
  }
  if (failures) {
    console.error(`${failures} perft count(s) wrong`);
    process.exit(1);
  }
  console.log("perft: all counts exact");
}
