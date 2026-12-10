/**
 * Root-scoped filesystem abstraction for content (spec §36: no path traversal, no access outside
 * the content roots). Paths are POSIX-style and relative to the filesystem's root.
 * Implementations live in src/platform (Node, in-memory; Electron IPC in phase 3).
 */
import { EngineError } from "../core/errors.js";

export interface DirEntry {
  name: string;
  kind: "file" | "dir";
  size?: number;
}

export interface ContentFileSystem {
  readonly readOnly: boolean;
  /** Human-readable description of the root (for messages only). */
  readonly label: string;
  list(dir: string): Promise<DirEntry[]>;
  readText(path: string): Promise<string>;
  /** Binary files as base64 (optional; memory file systems store binaries as base64 text). */
  readBase64?(path: string): Promise<string>;
  writeText(path: string, text: string): Promise<void>;
  remove(path: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  /** Replaces all contents with a fresh copy from storage, without writing back (editor reload). */
  resetTo?(files: Record<string, string>): void;
}

export class PathSecurityError extends EngineError {
  constructor(path: string, reason: string) {
    super("fs.path-rejected", `Path "${path}" rejected: ${reason}`, { path });
  }
}

/**
 * Normalises a relative path and rejects anything that could escape the root:
 * absolute paths, drive letters, backslashes, "..", NUL bytes.
 */
export function safeRelativePath(path: string): string {
  if (typeof path !== "string") throw new PathSecurityError(String(path), "not a string");
  if (path.includes("\0")) throw new PathSecurityError(path, "contains NUL");
  if (path.includes("\\")) throw new PathSecurityError(path, "backslashes are not allowed");
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) throw new PathSecurityError(path, "absolute paths are not allowed");
  const parts: string[] = [];
  for (const seg of path.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") throw new PathSecurityError(path, '".." is not allowed');
    parts.push(seg);
  }
  return parts.join("/");
}

export function joinPath(...parts: string[]): string {
  return safeRelativePath(parts.filter(Boolean).join("/"));
}

/** Wraps a filesystem so every write fails: used to mount protected built-in content (§4). */
export class ReadOnlyFileSystem implements ContentFileSystem {
  readonly readOnly = true;
  constructor(private readonly inner: ContentFileSystem) {}
  get label(): string {
    return `${this.inner.label} (read-only)`;
  }
  list(dir: string) {
    return this.inner.list(dir);
  }
  readText(path: string) {
    return this.inner.readText(path);
  }
  readBase64(path: string): Promise<string> {
    return this.inner.readBase64 ? this.inner.readBase64(path) : this.inner.readText(path);
  }
  exists(path: string) {
    return this.inner.exists(path);
  }
  private deny(path: string): never {
    throw new EngineError("fs.read-only", `"${path}" is protected built-in content and cannot be modified. Duplicate it into a custom pack to edit it.`, { path });
  }
  async writeText(path: string, _text?: string): Promise<void> {
    this.deny(path);
  }
  async remove(path: string): Promise<void> {
    this.deny(path);
  }
  async mkdir(path: string): Promise<void> {
    this.deny(path);
  }
}

/** A view of a sub-directory of another filesystem. */
export class SubFileSystem implements ContentFileSystem {
  private readonly prefix: string;
  constructor(private readonly inner: ContentFileSystem, prefix: string) {
    this.prefix = safeRelativePath(prefix);
  }
  get readOnly() {
    return this.inner.readOnly;
  }
  get label() {
    return `${this.inner.label}/${this.prefix}`;
  }
  private p(path: string) {
    return joinPath(this.prefix, safeRelativePath(path));
  }
  list(dir: string) {
    return this.inner.list(this.p(dir));
  }
  readText(path: string) {
    return this.inner.readText(this.p(path));
  }
  readBase64(path: string): Promise<string> {
    return this.inner.readBase64 ? this.inner.readBase64(this.p(path)) : this.inner.readText(this.p(path));
  }
  writeText(path: string, text: string) {
    return this.inner.writeText(this.p(path), text);
  }
  remove(path: string) {
    return this.inner.remove(this.p(path));
  }
  mkdir(path: string) {
    return this.inner.mkdir(this.p(path));
  }
  exists(path: string) {
    return this.inner.exists(this.p(path));
  }
}

/**
 * Read-only view of a file system with some files replaced or added (the editor validates and
 * tests unsaved documents this way without writing them).
 */
export class OverlayFileSystem implements ContentFileSystem {
  readonly readOnly = true;
  private readonly files: Map<string, string>;
  constructor(
    private readonly inner: ContentFileSystem,
    overrides: Record<string, string>,
  ) {
    this.files = new Map(Object.entries(overrides).map(([p, t]) => [safeRelativePath(p), t]));
  }
  get label(): string {
    return `${this.inner.label} (with unsaved changes)`;
  }
  async list(dir: string): Promise<DirEntry[]> {
    const d = safeRelativePath(dir);
    let base: DirEntry[] = [];
    try {
      base = await this.inner.list(d);
    } catch {
      base = [];
    }
    const out = new Map(base.map((e) => [e.name, e]));
    const prefix = d ? `${d}/` : "";
    for (const f of this.files.keys()) {
      if (!f.startsWith(prefix)) continue;
      const rest = f.slice(prefix.length);
      const name = rest.split("/")[0]!;
      if (!out.has(name)) out.set(name, { name, kind: rest.includes("/") ? "dir" : "file" });
    }
    if (!out.size && !base.length && d && ![...this.files.keys()].some((f) => f.startsWith(prefix))) return this.inner.list(d);
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  async readText(path: string): Promise<string> {
    const p = safeRelativePath(path);
    return this.files.get(p) ?? this.inner.readText(p);
  }
  async readBase64(path: string): Promise<string> {
    // Same rules as the file system underneath: memory file systems keep binaries as base64 text.
    const p = safeRelativePath(path);
    const own = this.files.get(p);
    if (own !== undefined) return own.trim();
    return this.inner.readBase64 ? this.inner.readBase64(p) : (await this.inner.readText(p)).trim();
  }
  async writeText(): Promise<void> {
    throw new EngineError("fs.read-only", "This view is read-only");
  }
  async remove(): Promise<void> {
    throw new EngineError("fs.read-only", "This view is read-only");
  }
  async mkdir(): Promise<void> {
    throw new EngineError("fs.read-only", "This view is read-only");
  }
  async exists(path: string): Promise<boolean> {
    const p = safeRelativePath(path);
    if (this.files.has(p) || [...this.files.keys()].some((f) => f.startsWith(`${p}/`))) return true;
    return this.inner.exists(p);
  }
}
