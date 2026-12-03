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
  writeText(path: string, text: string): Promise<void>;
  remove(path: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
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
