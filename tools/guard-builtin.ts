/** Restores content/builtin from the protected copy if files are missing or modified (see src/platform/builtin-guard.ts). */
import * as path from "node:path";
import { guardAppContent } from "../src/platform/builtin-guard.js";

const r = guardAppContent(path.resolve(import.meta.dirname, ".."), (m) => console.warn(m));
if (r && !r.restored.length && !r.removedExtra.length) console.log("Built-in content intact.");
