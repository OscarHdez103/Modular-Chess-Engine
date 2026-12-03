// Bundles CLI tools for timing-sensitive runs (no dev loader). Output: .build/tools/*.mjs (git-ignored; two levels deep so PROJECT_ROOT resolves).
import { build } from "esbuild";
const entries = { perft: "tools/perft-suite.ts" };
for (const [name, entry] of Object.entries(entries)) {
  await build({ entryPoints: [entry], bundle: true, platform: "node", format: "esm", target: "node22", outfile: `.build/tools/${name}.mjs`, packages: "external", logLevel: "warning" });
}
