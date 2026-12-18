/**
 * Standalone pack validator (mc-validate.mjs): the app's own validation, bundled with the
 * built-in packs into one file that runs on Node.js 20+ without installing anything.
 *
 *   node mc-validate.mjs <pack folder | pack.zip | pack.mcpack | pack.json> [--json] [--plies N]
 *
 *   --strict  warnings fail too (recommended before delivering a pack)
 * Exit code 0 when the pack is valid, 1 when it is not, 2 for usage errors.
 */
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { readPackInput } from "./bundle.js";
import { formatReport, validatePacks } from "./validate.js";
import type { ArchivedPack } from "../persistence/archive.js";

declare const __MC_BUILTIN__: Record<string, string>;
// Filled in when the app exports the validator (see kit.ts): the custom packs included and the
// app version / reference fingerprint the validator belongs to. Plain strings, so they survive bundling.
const EXTRA_JSON: string = "__MC_EXTRA_PACKS__";
const INFO_JSON: string = "__MC_INFO__";
const EXTRA: ArchivedPack[] = EXTRA_JSON.startsWith("__MC") ? [] : (JSON.parse(EXTRA_JSON) as ArchivedPack[]);
const __MC_INFO__: { app: string; fingerprint: string } = INFO_JSON.startsWith("__MC") ? { app: "development build", fingerprint: "unknown" } : (JSON.parse(INFO_JSON) as { app: string; fingerprint: string });

async function readFolder(dir: string, base = dir, out: Record<string, string> = {}): Promise<Record<string, string>> {
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!e.name.startsWith(".") && e.name !== "node_modules") await readFolder(p, base, out);
    } else if (/\.(json|md|txt|svg)$/i.test(e.name)) out[path.relative(base, p).split(path.sep).join("/")] = await fs.readFile(p, "utf8");
  }
  return out;
}

async function load(target: string): Promise<ArchivedPack[]> {
  const st = await fs.stat(target);
  if (!st.isDirectory()) return readPackInput(target, new Uint8Array(await fs.readFile(target)));
  // A pack folder, or a folder of pack folders.
  const files = await readFolder(target);
  if (files["manifest.json"]) return readPackInput("bundle.json", new TextEncoder().encode(JSON.stringify({ files })));
  const roots = [...new Set(Object.keys(files).filter((f) => /^[^/]+\/manifest\.json$/.test(f)).map((f) => f.split("/")[0]!))];
  if (!roots.length) throw new Error(`No manifest.json in ${target} (or in its sub-folders)`);
  return roots.flatMap((r) => readPackInput("bundle.json", new TextEncoder().encode(JSON.stringify({ files: Object.fromEntries(Object.entries(files).filter(([f]) => f.startsWith(`${r}/`)).map(([f, t]) => [f.slice(r.length + 1), t])) }))));
}

async function main() {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const strict = args.includes("--strict");
  const pi = args.indexOf("--plies");
  const plies = pi >= 0 ? Number(args[pi + 1]) : undefined;
  const target = args.find((a, i) => !a.startsWith("--") && !(pi >= 0 && i === pi + 1));
  if (!target || args.includes("--help")) {
    console.log(`Modular Chess pack validator (app ${__MC_INFO__.app}, reference ${__MC_INFO__.fingerprint})\n\nUsage: node mc-validate.mjs <pack folder | pack.zip | pack.mcpack | pack.json> [--strict] [--json] [--plies N]\n\nChecks a content pack exactly as Modular Chess does (the same rules as the app and its editor), then plays each of its gamemodes briefly.\n--strict  warnings (e.g. a definition in a misspelt folder) also fail; use it before delivering a pack.\nExit code 0 = valid, 1 = problems to fix.${EXTRA.length ? `\nIncludes the custom packs: ${EXTRA.map((p) => p.id).join(", ")}.` : ""}`);
    process.exit(target ? 0 : 2);
  }
  let packs: ArchivedPack[];
  try {
    packs = await load(path.resolve(target));
  } catch (e) {
    const msg = `ERROR [input] ${(e as Error).message}`;
    console.log(json ? JSON.stringify({ valid: false, summary: msg, problems: [{ severity: "error", code: "input", message: (e as Error).message }] }, null, 2) : msg);
    process.exit(1);
  }
  const r = await validatePacks(packs, { builtin: __MC_BUILTIN__, extra: EXTRA, strict, ...(plies !== undefined && Number.isFinite(plies) ? { smokePlies: plies } : {}) });
  const { runtime: _rt, registry: _reg, ...report } = r;
  console.log(json ? JSON.stringify({ ...report, validator: __MC_INFO__ }, null, 2) : formatReport(r));
  process.exit(r.valid ? 0 : 1);
}

void main();
