/**
 * Regenerates docs/requirements/requirements.json from PROJECT_SPEC.md and adds any requirement
 * missing from docs/requirements/status.json as "not_started" (never removes entries).
 *   npm run req:index
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import * as path from "node:path";
import { parseSpec, type StatusEntry } from "./requirements-lib.js";

const root = path.resolve(import.meta.dirname, "..");
const reqs = parseSpec(readFileSync(path.join(root, "PROJECT_SPEC.md"), "utf8"));
writeFileSync(path.join(root, "docs/requirements/requirements.json"), JSON.stringify(reqs, null, 2) + "\n");
const statusPath = path.join(root, "docs/requirements/status.json");
const status: Record<string, StatusEntry> = existsSync(statusPath) ? JSON.parse(readFileSync(statusPath, "utf8")) : {};
let added = 0;
for (const r of reqs) {
  if (!status[r.id]) {
    status[r.id] = { status: "not_started", hash: r.hash };
    added++;
  }
}
writeFileSync(statusPath, JSON.stringify(status, null, 2) + "\n");
console.log(`${reqs.length} requirements indexed; ${added} new status entries.`);
