import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const ROOT = __dirname;

function walk(dir: string, base = dir): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of readdirSync(dir)) {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) Object.assign(out, walk(p, base));
    else out[path.relative(base, p).split(path.sep).join("/")] = readFileSync(p, "utf8");
  }
  return out;
}

/** Bundles the protected built-in packs and the documentation into the renderer. */
function restoreBuiltinFolder(): void {
  try {
    execFileSync(process.execPath, ["--import", "tsx", path.join(ROOT, "tools/guard-builtin.ts")], { cwd: ROOT, stdio: "inherit" });
  } catch {
    /* the bundle uses the protected copy regardless */
  }
}

function bundledContent(): Plugin {
  const ids = { "virtual:builtin-content": "\0builtin-content", "virtual:docs": "\0docs" } as Record<string, string>;
  return {
    name: "modular-chess-bundled-content",
    resolveId: (id) => ids[id],
    load(id) {
      if (id === "\0builtin-content") {
        // Built-in packs come from the protected copy (resources/protected); the folder is restored from it.
        const copy = JSON.parse(readFileSync(path.join(ROOT, "resources/protected/builtin-content.json"), "utf8")) as { files: Record<string, string> };
        restoreBuiltinFolder();
        this.addWatchFile(path.join(ROOT, "resources/protected/builtin-content.json"));
        return `export default ${JSON.stringify(copy.files)};`;
      }
      if (id === "\0docs") {
        const docs: Record<string, string> = {};
        for (const f of ["README.md", "docs/guides/content-basics.md", "docs/guides/rules-and-gamemodes.md", "docs/guides/extending.md", "docs/guides/engines-and-bots.md", "docs/guides/editor.md", "docs/guides/saves-and-sharing.md", "docs/guides/visuals-and-interactions.md", "docs/guides/ai-authoring.md", "docs/ARCHITECTURE.md"]) {
          try {
            docs[f] = readFileSync(path.join(ROOT, f), "utf8");
          } catch {
            /* optional */
          }
        }
        return `export default ${JSON.stringify(docs)};`;
      }
      return null;
    },
  };
}

/** The standalone pack validator for the AI-authoring kit, built from the current sources (a lazily loaded chunk). */
function aiValidator(): Plugin {
  return {
    name: "modular-chess-ai-validator",
    resolveId: (id) => (id === "virtual:ai-validator" ? "\0ai-validator" : undefined),
    async load(id) {
      if (id !== "\0ai-validator") return null;
      const { buildValidatorSource } = (await import(pathToFileURL(path.join(ROOT, "tools/validator-build.mjs")).href)) as { buildValidatorSource(): Promise<string> };
      return `export default ${JSON.stringify(await buildValidatorSource())};`;
    },
  };
}

/**
 * Ships the WebAssembly engines (GPL-3, see docs/licenses/THIRD_PARTY.md) under /engines:
 * Stockfish 19 lite (single-threaded) and Fairy-Stockfish (multi-threaded; needs cross-origin
 * isolation, hence the COOP/COEP headers below).
 */
function engineBinaries(): Plugin {
  const files: Record<string, string> = {
    "engines/stockfish-19-lite-single.js": path.join(ROOT, "node_modules/stockfish/bin/stockfish-19-lite-single.js"),
    "engines/stockfish-19-lite-single.wasm": path.join(ROOT, "node_modules/stockfish/bin/stockfish-19-lite-single.wasm"),
    "engines/fairy/stockfish.js": path.join(ROOT, "node_modules/fairy-stockfish-nnue.wasm/stockfish.js"),
    "engines/fairy/stockfish.wasm": path.join(ROOT, "node_modules/fairy-stockfish-nnue.wasm/stockfish.wasm"),
    "engines/fairy/stockfish.worker.js": path.join(ROOT, "node_modules/fairy-stockfish-nnue.wasm/stockfish.worker.js"),
    "engines/fairy/fairy-worker.js": path.join(ROOT, "src/platform/web/engines/fairy-worker.js"),
  };
  return {
    name: "modular-chess-engines",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const f = Object.keys(files).find((x) => req.url?.split("?")[0]?.endsWith(`/${x}`));
        if (!f) return next();
        res.setHeader("Content-Type", f.endsWith(".wasm") ? "application/wasm" : "text/javascript");
        res.end(readFileSync(files[f]!));
      });
    },
    generateBundle() {
      for (const [name, src] of Object.entries(files)) this.emitFile({ type: "asset", fileName: name, source: readFileSync(src) });
    },
  };
}

/** Cross-origin isolation (SharedArrayBuffer for the multi-threaded Fairy-Stockfish build). */
const ISOLATION = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };

/** The project's online service (worker/), filled in after its first deployment. */
const ONLINE = (() => {
  try {
    return String((JSON.parse(readFileSync(path.join(ROOT, "online.config.json"), "utf8")) as { serviceUrl?: string }).serviceUrl ?? "");
  } catch {
    return "";
  }
})();

export default defineConfig({
  root: path.join(ROOT, "src/platform/web"),
  define: { __MC_ONLINE_SERVICE__: JSON.stringify(ONLINE) },
  base: "./",
  plugins: [react(), bundledContent(), engineBinaries(), aiValidator()],
  build: { outDir: path.join(ROOT, "dist/renderer"), emptyOutDir: true, chunkSizeWarningLimit: 4000 },
  server: { port: 5173, strictPort: true, headers: ISOLATION },
  preview: { headers: ISOLATION },
  worker: { format: "es" },
});
