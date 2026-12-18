// Bundles the Electron main and preload scripts (CommonJS, electron external) into dist/electron.
import { build } from "esbuild";
for (const [entry, out] of [["src/platform/electron/main.ts", "dist/electron/main.cjs"], ["src/platform/electron/preload.ts", "dist/electron/preload.cjs"], ["src/platform/electron/ai-worker.ts", "dist/electron/ai-worker.cjs"]]) {
  await build({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", target: "node20", outfile: out, external: ["electron"], logLevel: "warning" });
}
