/** In-memory ContentFileSystem (tests, browser sessions, imported packs before installation). */
import { EngineError } from "../core/errors.js";
import { safeRelativePath, type ContentFileSystem, type DirEntry } from "../content/fs.js";

export class MemoryFileSystem implements ContentFileSystem {
  readonly readOnly = false;
  private readonly files = new Map<string, string>();
  private readonly dirs = new Set<string>([""]);

  constructor(readonly label = "memory", initial: Record<string, string | object> = {}) {
    for (const [path, content] of Object.entries(initial)) {
      this.writeSync(path, typeof content === "string" ? content : JSON.stringify(content, null, 2));
    }
  }

  writeSync(path: string, text: string): void {
    const p = safeRelativePath(path);
    this.files.set(p, text);
    const parts = p.split("/");
    for (let i = 1; i < parts.length; i++) this.dirs.add(parts.slice(0, i).join("/"));
  }

  async list(dir: string): Promise<DirEntry[]> {
    const d = safeRelativePath(dir);
    if (!this.dirs.has(d)) throw new EngineError("fs.not-found", `Directory "${dir}" not found`);
    const prefix = d === "" ? "" : `${d}/`;
    const out = new Map<string, DirEntry>();
    for (const [f, text] of this.files) {
      if (!f.startsWith(prefix)) continue;
      const rest = f.slice(prefix.length);
      const name = rest.split("/")[0]!;
      if (rest.includes("/")) out.set(name, { name, kind: "dir" });
      else out.set(name, { name, kind: "file", size: text.length });
    }
    for (const sub of this.dirs) {
      if (sub !== d && sub.startsWith(prefix) && !sub.slice(prefix.length).includes("/")) {
        const name = sub.slice(prefix.length);
        if (!out.has(name)) out.set(name, { name, kind: "dir" });
      }
    }
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  async readText(path: string): Promise<string> {
    const p = safeRelativePath(path);
    const t = this.files.get(p);
    if (t === undefined) throw new EngineError("fs.not-found", `File "${path}" not found`);
    return t;
  }
  async writeText(path: string, text: string): Promise<void> {
    this.writeSync(path, text);
  }
  async remove(path: string): Promise<void> {
    const p = safeRelativePath(path);
    this.files.delete(p);
    for (const f of [...this.files.keys()]) if (f.startsWith(`${p}/`)) this.files.delete(f);
    for (const d of [...this.dirs]) if (d === p || d.startsWith(`${p}/`)) this.dirs.delete(d);
  }
  async mkdir(path: string): Promise<void> {
    const p = safeRelativePath(path);
    const parts = p.split("/");
    for (let i = 1; i <= parts.length; i++) this.dirs.add(parts.slice(0, i).join("/"));
  }
  async exists(path: string): Promise<boolean> {
    const p = safeRelativePath(path);
    return this.files.has(p) || this.dirs.has(p);
  }
}
