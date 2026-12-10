/** Repository paths used by the Node CLI tools. */
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { ReadOnlyFileSystem } from "../content/fs.js";
import type { ContentSource } from "../content/loader.js";
import { reportBuiltinIntegrity } from "../platform/builtin-guard.js";
import { NodeFileSystem } from "../platform/node-fs.js";

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Built-in packs are mounted read-only (after integrity restoration); custom packs are writable. */
export function defaultSources(): ContentSource[] {
  // CLI tools only report: an intentional edit of content/builtin must be followed by `npm run content:protect`.
  reportBuiltinIntegrity(PROJECT_ROOT, (m) => console.warn(m));
  return [
    { fs: new ReadOnlyFileSystem(new NodeFileSystem(path.join(PROJECT_ROOT, "content/builtin"))), builtin: true },
    { fs: new NodeFileSystem(path.join(PROJECT_ROOT, "content/custom")), builtin: false },
  ];
}
