/**
 * Writes the protected copy of the built-in packs (resources/protected/builtin-content.json).
 * Run after intentionally changing content/builtin: `npm run content:protect`.
 * Without it, the next start restores the previous originals (backing up your edit).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { createProtectedCopy } from "../src/platform/builtin-guard.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const copy = createProtectedCopy(path.join(ROOT, "content", "builtin"));
mkdirSync(path.join(ROOT, "resources", "protected"), { recursive: true });
writeFileSync(path.join(ROOT, "resources", "protected", "builtin-content.json"), JSON.stringify(copy));
console.log(`Protected copy written: ${Object.keys(copy.files).length} files.`);
