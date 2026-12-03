/** Repository paths used by the Node CLI tools. */
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { ReadOnlyFileSystem } from "../content/fs.js";
import type { ContentSource } from "../content/loader.js";
import { NodeFileSystem } from "../platform/node-fs.js";

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Built-in packs are mounted read-only; custom packs are writable. */
export function defaultSources(): ContentSource[] {
  return [
    { fs: new ReadOnlyFileSystem(new NodeFileSystem(path.join(PROJECT_ROOT, "content/builtin"))), builtin: true },
    { fs: new NodeFileSystem(path.join(PROJECT_ROOT, "content/custom")), builtin: false },
  ];
}
