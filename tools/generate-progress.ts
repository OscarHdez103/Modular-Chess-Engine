/** Regenerates PROGRESS.md.  npm run progress */
import { readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { renderProgress } from "./progress-lib.js";

const root = path.resolve(import.meta.dirname, "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");
const md = renderProgress(JSON.parse(read("docs/requirements/requirements.json")), JSON.parse(read("docs/requirements/status.json")), read("docs/progress/notes.md"));
writeFileSync(path.join(root, "PROGRESS.md"), md + "\n");
console.log("PROGRESS.md written.");
