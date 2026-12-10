/**
 * Node implementation of ContentFileSystem, confined to a root directory.
 * Every resolved path (including symlink targets) must stay inside the root (spec §36).
 */
import { promises as fsp } from "node:fs";
import * as nodePath from "node:path";
import { EngineError } from "../core/errors.js";
import { PathSecurityError, safeRelativePath, type ContentFileSystem, type DirEntry } from "../content/fs.js";

const MAX_FILE_BYTES = 4 * 1024 * 1024;

export class NodeFileSystem implements ContentFileSystem {
  readonly readOnly = false;
  readonly label: string;
  private readonly root: string;

  constructor(root: string) {
    this.root = nodePath.resolve(root);
    this.label = this.root;
  }

  private async resolve(path: string, mustExist: boolean): Promise<string> {
    const rel = safeRelativePath(path);
    const abs = nodePath.resolve(this.root, rel);
    const realRoot = await fsp.realpath(this.root).catch(() => this.root);
    let real = abs;
    try {
      real = await fsp.realpath(abs);
    } catch (e) {
      if (mustExist) throw new EngineError("fs.not-found", `"${path}" not found in ${this.label}`);
      // For new files, check the parent directory instead.
      const parent = await fsp.realpath(nodePath.dirname(abs)).catch(() => nodePath.dirname(abs));
      real = nodePath.join(parent, nodePath.basename(abs));
    }
    if (real !== realRoot && !real.startsWith(realRoot + nodePath.sep)) {
      throw new PathSecurityError(path, "resolves outside the content root");
    }
    return real;
  }

  async list(dir: string): Promise<DirEntry[]> {
    const abs = await this.resolve(dir, true);
    const entries = await fsp.readdir(abs, { withFileTypes: true });
    const out: DirEntry[] = [];
    for (const e of entries) {
      if (e.isDirectory()) out.push({ name: e.name, kind: "dir" });
      else if (e.isFile()) out.push({ name: e.name, kind: "file", size: (await fsp.stat(nodePath.join(abs, e.name))).size });
      else if (e.isSymbolicLink()) {
        // Follow only if the target stays inside the root.
        try {
          const rel = nodePath.relative(this.root, nodePath.join(abs, e.name)).split(nodePath.sep).join("/");
          const target = await this.resolve(rel, true);
          const st = await fsp.stat(target);
          out.push({ name: e.name, kind: st.isDirectory() ? "dir" : "file", size: st.size });
        } catch {
          /* escaping or broken links are skipped */
        }
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  async readText(path: string): Promise<string> {
    const abs = await this.resolve(path, true);
    const st = await fsp.stat(abs);
    if (st.size > MAX_FILE_BYTES) throw new EngineError("fs.too-large", `"${path}" is larger than ${MAX_FILE_BYTES} bytes`);
    return fsp.readFile(abs, "utf8");
  }

  async readBase64(path: string): Promise<string> {
    const abs = await this.resolve(path, true);
    const st = await fsp.stat(abs);
    if (st.size > MAX_FILE_BYTES) throw new EngineError("fs.too-large", `"${path}" is larger than ${MAX_FILE_BYTES} bytes`);
    return (await fsp.readFile(abs)).toString("base64");
  }
  async writeText(path: string, text: string): Promise<void> {
    const abs = await this.resolve(path, false);
    await fsp.mkdir(nodePath.dirname(abs), { recursive: true });
    await fsp.writeFile(abs, text, "utf8");
  }
  async remove(path: string): Promise<void> {
    const abs = await this.resolve(path, true);
    if (abs === this.root) throw new PathSecurityError(path, "cannot remove the root");
    await fsp.rm(abs, { recursive: true });
  }
  async mkdir(path: string): Promise<void> {
    const abs = await this.resolve(path, false);
    await fsp.mkdir(abs, { recursive: true });
  }
  async exists(path: string): Promise<boolean> {
    try {
      await this.resolve(path, true);
      return true;
    } catch (e) {
      if (e instanceof PathSecurityError) throw e;
      return false;
    }
  }
}
