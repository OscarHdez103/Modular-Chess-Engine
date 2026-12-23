/**
 * Editor workspace (spec §31): open documents, file operations on the user's packs, references,
 * validation of unsaved changes and sandboxes for testing them. UI-independent (unit-tested);
 * the editor screen renders it.
 *
 * Built-in packs are read-only: they can be opened, inspected and duplicated into a custom pack.
 * Writes go to the pack's file system (the platform persists custom content to disk or storage).
 */
import { strToU8, zipSync } from "fflate";
import { findInJson, type SearchHit, type SearchOptions } from "./search.js";
import { KIND_FOLDERS, type DefinitionKind } from "../../core/ids.js";
import type { Diagnostic } from "../../core/diagnostics.js";
import type { JsonObject } from "../../core/json.js";
import { OverlayFileSystem, type ContentFileSystem } from "../../content/fs.js";
import { DEFINITION_SCHEMAS } from "../../content/schema/definitions.js";
import { generateId, type ContentSource } from "../../content/loader.js";
import { readPackInput } from "../../authoring/bundle.js";
import { cleanPath } from "../../authoring/repairs.js";
import { createArchive, planInstall, type InstallPlan } from "../../persistence/archive.js";
import { safeRelativePath } from "../../content/fs.js";
import type { ContentRegistry, DefinitionEntry, PackInfo } from "../../content/registry.js";
import { Runtime } from "../../runtime/bootstrap.js";

export interface EditorDoc {
  /** `${packId}/${file}` */
  key: string;
  packId: string;
  file: string;
  text: string;
  saved: string;
  readOnly: boolean;
  /** Definition id when the file is a loaded definition (may change while editing). */
  id: string | null;
  kind: DefinitionKind | null;
  /** Undo/redo stacks of earlier texts (edits within 600 ms are merged). */
  undo: string[];
  redo: string[];
  lastEdit: number;
  /** A draft kept for this file (in the pack's `.drafts` folder, which is never loaded as content). */
  draft?: string | null;
}

/** Where a file's draft is kept: `.drafts/<file>` inside its pack (dot-folders are ignored by the loader). */
export const draftPath = (file: string) => `.drafts/${file}`;

export type Parsed = { value: JsonObject; error: null } | { value: null; error: { message: string; line: number; column: number } };

/** JSON.parse with a line/column for the error (for the raw editor's error indicator). */
export function parseDoc(text: string): Parsed {
  try {
    const v = JSON.parse(text) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return { value: null, error: { message: "A definition must be a JSON object", line: 1, column: 1 } };
    return { value: v as JsonObject, error: null };
  } catch (e) {
    const msg = (e as Error).message;
    const pos = Number(/position (\d+)/.exec(msg)?.[1] ?? NaN);
    let line = Number(/line (\d+)/.exec(msg)?.[1] ?? NaN);
    let column = Number(/column (\d+)/.exec(msg)?.[1] ?? NaN);
    if (Number.isNaN(line) && !Number.isNaN(pos)) {
      const before = text.slice(0, pos).split("\n");
      line = before.length;
      column = before.at(-1)!.length + 1;
    }
    return { value: null, error: { message: msg, line: Number.isNaN(line) ? 1 : line, column: Number.isNaN(column) ? 1 : column } };
  }
}

export const stringify = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

/** File name slug from a display name. */
export const slug = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^(\d)/, "_$1") || "untitled";

export interface DeepSearchResult {
  packId: string;
  file: string;
  id?: string;
  name: string;
  hits: SearchHit[];
}

export class EditorWorkspace {
  readonly docs = new Map<string, EditorDoc>();
  /** UI state kept while the editor is closed (e.g. during a test game). */
  view: { active: string | null; mode: Record<string, "visual" | "json">; open: Record<string, boolean>; scroll: Record<string, number>; collapsed: Record<string, boolean>; /** The AI panel is open. */ aiOpen?: boolean } = { active: null, mode: {}, open: {}, scroll: {}, collapsed: {} };
  registry: ContentRegistry;
  /** All files of each pack (definitions, assets, folders' contents), refreshed on reload. */
  files = new Map<string, string[]>();
  /** Empty folders created in the editor (kept until something is stored in them). */
  folders = new Map<string, Set<string>>();
  /** Clipboard for cut/copy and paste in the content tree. */
  clipboard: { mode: "cut" | "copy"; packId: string; paths: string[] } | null = null;
  /** Problems of the last validation (saved files plus unsaved changes). */
  problems: Diagnostic[] = [];
  private listeners = new Set<() => void>();
  version = 0;

  constructor(
    readonly runtime: Runtime,
    registry: ContentRegistry,
    /** Root of the user's custom content (pack folders inside); null = read-only session. */
    readonly custom: ContentFileSystem | null,
  ) {
    this.registry = registry;
    this.problems = [...registry.diagnostics];
    void this.indexFiles();
  }

  /** Takes the given storage contents (after externalChanges was confirmed) and reloads. */
  async applyExternal(fresh: Record<string, string>, keepEdits: boolean): Promise<void> {
    this.custom?.resetTo?.(fresh);
    for (const d of this.docs.values()) {
      if (d.readOnly || d.text === d.saved) continue;
      if (keepEdits) d.saved = fresh[d.key] ?? d.saved;
      else d.text = d.saved = fresh[d.key] ?? d.saved;
    }
    await this.reload();
  }

  subscribe(f: () => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }
  protected changed(): void {
    this.version++;
    for (const l of this.listeners) l();
  }

  // ───────────── packs and entries ─────────────

  packs(): PackInfo[] {
    return [...this.registry.packs.values()].sort((a, b) => Number(a.builtin) - Number(b.builtin) || a.id.localeCompare(b.id));
  }
  editablePacks(): PackInfo[] {
    return this.packs().filter((p) => !p.builtin && !p.fs.readOnly);
  }
  entries(packId?: string): DefinitionEntry[] {
    return this.registry.list(undefined, { includeInvalid: true }).filter((e) => !packId || e.packId === packId);
  }
  entryFor(packId: string, file: string): DefinitionEntry | undefined {
    return this.entries(packId).find((e) => e.file === file);
  }

  /** Searches by name, id, file, kind or tag (`tag:x`, `kind:piece`). */
  search(q: string): DefinitionEntry[] {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return this.entries().filter((e) =>
      terms.every((t) => {
        if (t.startsWith("kind:")) return e.kind === t.slice(5);
        if (t.startsWith("tag:")) return ((e.raw.tags as string[] | undefined) ?? []).some((x) => x.toLowerCase().includes(t.slice(4)));
        return `${e.id} ${String(e.raw.name ?? "")} ${e.file}`.toLowerCase().includes(t);
      }),
    );
  }

  /**
   * Deep search: every place a text appears inside any definition or pack manifest (keys and
   * values, at any depth), including unsaved changes. Packs in `skipPacks` are left out.
   */
  findEverywhere(query: string, opts: SearchOptions = {}, skipPacks: ReadonlySet<string> = new Set()): DeepSearchResult[] {
    if (!query) return [];
    const out: DeepSearchResult[] = [];
    const value = (packId: string, file: string, fallback: unknown): unknown => {
      const d = this.docs.get(`${packId}/${file}`);
      if (!d) return fallback;
      try {
        return JSON.parse(d.text) as unknown;
      } catch {
        return d.text; // unparsable while editing: search the raw text
      }
    };
    for (const p of this.packs()) {
      if (skipPacks.has(p.id)) continue;
      const files: { file: string; id?: string; name: string; v: unknown }[] = [];
      if (p.manifest) files.push({ file: "manifest.json", name: `${String(p.manifest.name ?? p.id)} (manifest)`, v: value(p.id, "manifest.json", p.manifest) });
      for (const e of this.entries(p.id)) files.push({ file: e.file, id: e.id, name: String(e.raw.name ?? e.id), v: value(p.id, e.file, e.raw) });
      for (const f of files) {
        const hits = typeof f.v === "string" ? findInJson({ text: f.v }, query, opts) : findInJson(f.v, query, opts);
        if (hits.length) out.push({ packId: p.id, file: f.file, ...(f.id ? { id: f.id } : {}), name: f.name, hits });
      }
    }
    return out;
  }

  /** Definitions referencing `id` (with the JSON pointer of each reference). */
  references(id: string): { from: string; pointer: string }[] {
    return this.registry.referencesTo(id);
  }

  // ───────────── documents ─────────────

  async open(packId: string, file: string): Promise<EditorDoc> {
    const key = `${packId}/${file}`;
    const have = this.docs.get(key);
    if (have) return have;
    const pack = this.registry.packs.get(packId);
    if (!pack) throw new Error(`Unknown pack "${packId}"`);
    const text = await pack.fs.readText(file);
    const e = this.entryFor(packId, file) ?? identify(packId, file, text);
    let draft: string | null = null;
    if (!pack.builtin && !pack.fs.readOnly) draft = await pack.fs.readText(draftPath(file)).catch(() => null);
    const doc: EditorDoc = { key, packId, file, text, saved: text, readOnly: pack.builtin || pack.fs.readOnly, id: e?.id ?? null, kind: e?.kind ?? null, undo: [], redo: [], lastEdit: 0, draft };
    this.docs.set(key, doc);
    this.changed();
    return doc;
  }

  update(key: string, text: string, now = Date.now()): void {
    const d = this.docs.get(key);
    if (!d || d.readOnly || d.text === text) return;
    if (now - d.lastEdit > 600 || !d.undo.length) d.undo.push(d.text);
    if (d.undo.length > 200) d.undo.shift();
    d.redo = [];
    d.lastEdit = now;
    d.text = text;
    this.changed();
  }

  undo(key: string): void {
    const d = this.docs.get(key);
    const prev = d?.undo.pop();
    if (!d || prev === undefined) return;
    d.redo.push(d.text);
    d.text = prev;
    d.lastEdit = 0;
    this.changed();
  }

  redo(key: string): void {
    const d = this.docs.get(key);
    const next = d?.redo.pop();
    if (!d || next === undefined) return;
    d.undo.push(d.text);
    d.text = next;
    d.lastEdit = 0;
    this.changed();
  }

  /** Applies a change to the parsed value (visual editing); unknown fields are kept as they are. */
  updateValue(key: string, value: JsonObject): void {
    this.update(key, stringify(value));
  }

  /** Moves an open tab before another one (or to the end). */
  reorder(key: string, before: string | null): void {
    const doc = this.docs.get(key);
    if (!doc || key === before) return;
    const list = [...this.docs.values()].filter((d) => d.key !== key);
    const at = before ? list.findIndex((d) => d.key === before) : -1;
    list.splice(at < 0 ? list.length : at, 0, doc);
    this.docs.clear();
    for (const d of list) this.docs.set(d.key, d);
    this.changed();
  }

  close(key: string): void {
    this.docs.delete(key);
    this.changed();
  }

  dirty(key?: string): EditorDoc[] {
    return [...this.docs.values()].filter((d) => d.text !== d.saved && (!key || d.key === key));
  }

  /**
   * Declares the packs a text references (ids of other namespaces) as dependencies of `packId`'s
   * manifest, so copies of built-in content keep loading. Returns the packs added.
   */
  async ensureDependencies(packId: string, text: string): Promise<string[]> {
    const pack = this.registry.packs.get(packId);
    if (!pack || pack.builtin || pack.fs.readOnly) return [];
    const namespaces = new Set([...text.matchAll(/"([a-z][a-z0-9_]*):[a-z_]+\/[a-z0-9_/]+"/g)].map((m) => m[1]!).filter((n) => n !== packId && this.registry.packs.has(n)));
    if (!namespaces.size) return [];
    let manifest: JsonObject;
    try {
      manifest = JSON.parse(await pack.fs.readText("manifest.json")) as JsonObject;
    } catch {
      return [];
    }
    const deps = { ...((manifest.dependencies as Record<string, string> | undefined) ?? {}) };
    const added: string[] = [];
    for (const n of namespaces) {
      if (deps[n] || (manifest.optionalDependencies as Record<string, string> | undefined)?.[n]) continue;
      const v = String(this.registry.packs.get(n)?.manifest?.version ?? "1.0.0");
      deps[n] = `^${v.split(".")[0]}.0.0`;
      added.push(n);
    }
    if (added.length) await pack.fs.writeText("manifest.json", stringify({ ...manifest, dependencies: deps }));
    return added;
  }

  async save(key: string): Promise<void> {
    const d = this.docs.get(key);
    if (!d || d.readOnly) return;
    const pack = this.registry.packs.get(d.packId)!;
    await this.ensureDependencies(d.packId, d.text);
    await pack.fs.writeText(d.file, d.text);
    d.saved = d.text;
    // Saving supersedes a draft of the same file.
    if (d.draft != null) await this.discardDraft(key);
    await this.reload();
  }

  /**
   * Keeps the current text as a draft without touching the saved file (spec §38: invalid drafts are
   * preserved separately). The saved version stays the one the game uses.
   */
  async saveDraft(key: string): Promise<void> {
    const d = this.docs.get(key);
    if (!d || d.readOnly) return;
    await this.registry.packs.get(d.packId)!.fs.writeText(draftPath(d.file), d.text);
    d.draft = d.text;
    this.changed();
  }

  /** Loads the draft into the editor (as an unsaved change). */
  restoreDraft(key: string): void {
    const d = this.docs.get(key);
    if (d?.draft != null) this.update(key, d.draft);
  }

  async discardDraft(key: string): Promise<void> {
    const d = this.docs.get(key);
    if (!d || d.readOnly || d.draft == null) return;
    const fs = this.registry.packs.get(d.packId)!.fs;
    await fs.remove(draftPath(d.file)).catch(() => undefined);
    d.draft = null;
    this.changed();
  }

  /** Errors that the current (unsaved) text of a document has, from the last validation. */
  errorsIn(key: string, problems: Diagnostic[] = this.problems): Diagnostic[] {
    const d = this.docs.get(key);
    if (!d) return [];
    // Undeclared dependencies are not counted: saving adds them to the manifest.
    return problems.filter((p) => p.severity === "error" && p.code !== "content.undeclared-dependency" && p.packId === d.packId && p.file === d.file);
  }

  /** Validates the document's current text now (independently of background validation runs). */
  async errorsNow(key: string): Promise<Diagnostic[]> {
    const rt = new Runtime({ sources: await this.overlaySources() });
    const reg = await rt.content.reload();
    return this.errorsIn(key, [...reg.diagnostics]);
  }

  async saveAll(): Promise<void> {
    for (const d of this.dirty()) {
      if (d.readOnly) continue;
      await this.ensureDependencies(d.packId, d.text);
      await this.registry.packs.get(d.packId)!.fs.writeText(d.file, d.text);
      d.saved = d.text;
    }
    await this.reload();
  }

  /** Re-reads all content from storage; open unchanged documents follow the files. */
  async reload(): Promise<void> {
    this.registry = await this.runtime.content.reload();
    await this.indexFiles();
    for (const d of this.docs.values()) {
      const pack = this.registry.packs.get(d.packId);
      if (!pack) continue;
      if (d.text === d.saved) {
        try {
          const t = await pack.fs.readText(d.file);
          d.text = d.saved = t;
        } catch {
          this.docs.delete(d.key);
          continue;
        }
      }
      const e = this.entryFor(d.packId, d.file) ?? identify(d.packId, d.file, d.text);
      d.id = e?.id ?? d.id;
      d.kind = e?.kind ?? d.kind;
    }
    await this.validate();
  }

  /** Lists every file of every pack (for the folder tree and the asset browser). */
  async indexFiles(): Promise<void> {
    this.files.clear();
    for (const p of this.registry.packs.values()) this.files.set(p.id, Object.keys(await listAll(p.fs)));
    this.changed();
  }

  /** Folders of a pack (derived from its files, plus empty folders made in the editor). */
  foldersOf(packId: string): string[] {
    const out = new Set<string>(this.folders.get(packId) ?? []);
    for (const f of this.files.get(packId) ?? []) {
      const parts = f.split("/");
      for (let i = 1; i < parts.length; i++) out.add(parts.slice(0, i).join("/"));
    }
    return [...out].sort();
  }

  // ───────────── file operations (custom packs) ─────────────

  private writable(packId: string): PackInfo {
    const p = this.registry.packs.get(packId);
    if (!p) throw new Error(`Unknown pack "${packId}"`);
    if (p.builtin || p.fs.readOnly) throw new Error(`"${packId}" is a built-in pack and cannot be changed; duplicate the definition into one of your packs.`);
    return p;
  }

  /** Path for a new definition of a kind: `<kind folder>/<slug>.json`, made unique. */
  async freePath(packId: string, kind: DefinitionKind, name: string, folder?: string): Promise<string> {
    const p = this.registry.packs.get(packId)!;
    const dir = folder ?? KIND_FOLDERS[kind];
    const base = slug(name);
    for (let i = 0; ; i++) {
      const f = `${dir}/${base}${i ? `_${i + 1}` : ""}.json`;
      if (!(await p.fs.exists(f)) && !this.docs.has(`${packId}/${f}`)) return f;
    }
  }

  /**
   * Creates a definition, optionally starting from an existing one (copied without its id, so the
   * new file gets an identifier generated from its pack, folder and name).
   */
  async create(packId: string, kind: DefinitionKind, name: string, from?: string, folder?: string, inherit = false): Promise<EditorDoc> {
    const pack = this.writable(packId);
    const file = await this.freePath(packId, kind, name, folder || undefined);
    const src = from ? this.registry.entry(from)?.raw : undefined;
    // inherit: a definition that extends `from` and only names itself (everything else inherited).
    const value: JsonObject = src && inherit ? { schemaVersion: 1, name, description: "", extends: from! } : src ? { ...structuredClone(src), name } : { ...skeleton(DEFINITION_SCHEMAS[kind] as unknown as SchemaNode), schemaVersion: 1, name, description: "" };
    delete value.id;
    await this.ensureDependencies(packId, `${JSON.stringify(value)} "${from ?? ""}"`);
    await pack.fs.writeText(file, stringify(value));
    await this.reload();
    return this.open(packId, file);
  }

  /** Copies a definition (built-in or custom) into a custom pack; references keep pointing where they did. */
  async duplicate(id: string, packId: string, name?: string): Promise<EditorDoc> {
    const e = this.registry.entry(id);
    if (!e) throw new Error(`Unknown definition "${id}"`);
    return this.create(packId, e.kind, name ?? `${String(e.raw.name ?? "Copy")} (copy)`, id);
  }

  async createFolder(packId: string, folder: string): Promise<void> {
    await this.writable(packId).fs.mkdir(folder);
    if (!this.folders.has(packId)) this.folders.set(packId, new Set());
    this.folders.get(packId)!.add(folder.replace(/\/+$/, ""));
    this.changed();
  }

  /**
   * Moves a file within a pack. Definitions keep their identifier: a generated id that the new
   * path would change is written into the file (so every reference stays valid). Relative asset
   * file paths are rewritten to stay correct. Open documents follow the file.
   */
  async moveFile(packId: string, from: string, to: string, opts: { keepIds?: boolean; reload?: boolean } = {}): Promise<string> {
    const pack = this.writable(packId);
    if (from === to) return to;
    if (await pack.fs.exists(to)) throw new Error(`${to} exists already`);
    const doc = this.docs.get(`${packId}/${from}`);
    let text = doc && doc.text !== doc.saved ? doc.saved : await pack.fs.readText(from);
    if (from.endsWith(".json") && from !== "manifest.json") {
      const e = this.entryFor(packId, from);
      const v = parseDoc(text).value;
      if (v) {
        let changed = false;
        if (opts.keepIds !== false && e && v.id === undefined) {
          v.id = e.id;
          changed = true;
        }
        if (e?.kind === "asset" && typeof v.file === "string" && !v.file.startsWith("/")) {
          const dir = from.includes("/") ? from.slice(0, from.lastIndexOf("/")) : "";
          v.file = `/${normalize(dir ? `${dir}/${v.file}` : v.file)}`;
          changed = true;
        }
        if (changed) text = stringify(v);
      }
    }
    await pack.fs.writeText(to, text);
    await pack.fs.remove(from);
    if (doc) {
      this.docs.delete(doc.key);
      const moved = { ...doc, key: `${packId}/${to}`, file: to, saved: text, text: doc.text === doc.saved ? text : doc.text };
      this.docs.set(moved.key, moved);
      if (this.view.active === doc.key) this.view.active = moved.key;
    }
    if (opts.reload !== false) await this.reload();
    return to;
  }

  /** Moves every file of a folder (and the folder itself) to another folder of the pack. */
  async moveFolder(packId: string, folder: string, to: string): Promise<void> {
    if (to === folder || to.startsWith(`${folder}/`)) throw new Error("A folder cannot be moved into itself");
    for (const f of (this.files.get(packId) ?? []).filter((x) => x.startsWith(`${folder}/`))) await this.moveFile(packId, f, `${to}/${f.slice(folder.length + 1)}`, { reload: false });
    this.folders.get(packId)?.delete(folder);
    await this.reload();
  }

  /** Copies a file (to another folder or pack). Copied definitions get a new generated id. */
  async copyFile(fromPack: string, from: string, toPack: string, to: string): Promise<string> {
    const src = this.registry.packs.get(fromPack)!;
    const dst = this.writable(toPack);
    let target = to;
    for (let i = 2; await dst.fs.exists(target); i++) target = to.replace(/(\.[a-z0-9]+)$/i, `_${i}$1`);
    let text = await src.fs.readText(from);
    if (from.endsWith(".json")) {
      const v = parseDoc(text).value;
      if (v) {
        delete v.id;
        if (fromPack !== toPack) await this.ensureDependencies(toPack, `${text} "${fromPack}:x/y"`);
        text = stringify(v);
      }
    }
    await dst.fs.writeText(target, text);
    await this.reload();
    return target;
  }

  /** Pastes the clipboard into a folder of a pack. */
  async paste(packId: string, folder: string): Promise<string[]> {
    const c = this.clipboard;
    if (!c) return [];
    const out: string[] = [];
    for (const p of c.paths) {
      const name = p.split("/").pop()!;
      // Definitions pasted at a pack's root go to their kind folder (identifiers come from it).
      const kind = this.entryFor(c.packId, p)?.kind;
      const to = folder ? `${folder}/${name}` : kind ? `${KIND_FOLDERS[kind]}/${name}` : name;
      if (c.mode === "cut" && c.packId === packId) {
        const isFolder = !(this.files.get(packId) ?? []).includes(p);
        if (isFolder) await this.moveFolder(packId, p, to);
        else out.push(await this.moveFile(packId, p, to));
      } else out.push(await this.copyFile(c.packId, p, packId, to));
    }
    if (c.mode === "cut") this.clipboard = null;
    return out;
  }

  /** Stores an imported file (image, SVG, sound) in the pack's assets and creates its asset definition. */
  async importAsset(packId: string, fileName: string, content: { base64?: string; text?: string }, folder = "assets"): Promise<string> {
    const pack = this.writable(packId);
    const ext = (fileName.split(".").pop() ?? "").toLowerCase();
    const type = ext === "svg" ? "svg" : ["wav", "ogg", "mp3"].includes(ext) ? "sound" : ["png", "jpg", "jpeg", "gif", "webp"].includes(ext) ? "image" : null;
    if (!type) throw new Error(`Unsupported file type .${ext} (use svg, png, jpg, gif, webp, wav, ogg or mp3)`);
    const base = slug(fileName.replace(/\.[^.]+$/, ""));
    let file = `${folder}/${base}.${ext}`;
    for (let i = 2; await pack.fs.exists(file); i++) file = `${folder}/${base}_${i}.${ext}`;
    await pack.fs.writeText(file, content.text ?? content.base64 ?? "");
    const defPath = await this.freePath(packId, "asset", file.split("/").pop()!.replace(/\.[^.]+$/, ""), folder);
    const name = fileName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
    await pack.fs.writeText(defPath, stringify({ schemaVersion: 1, name, description: `Imported from ${fileName}`, type, file: file.split("/").pop(), ...(type === "svg" ? { recolor: /currentColor|var\(--/.test(content.text ?? "") } : {}) }));
    await this.reload();
    return this.entryFor(packId, defPath)?.id ?? "";
  }

  /**
   * Compares storage with what the editor last loaded: files changed, added or removed outside the
   * editor, and whether an open document with unsaved edits would be overwritten.
   */
  async externalChanges(fresh: Record<string, string>): Promise<{ path: string; change: "added" | "changed" | "removed"; conflict: boolean }[]> {
    if (!this.custom) return [];
    const now = await readAll(this.custom);
    const out: { path: string; change: "added" | "changed" | "removed"; conflict: boolean }[] = [];
    const dirty = new Set(this.dirty().map((d) => d.key));
    for (const [p, t] of Object.entries(fresh)) {
      if (!(p in now)) out.push({ path: p, change: "added", conflict: false });
      else if (now[p] !== t) out.push({ path: p, change: "changed", conflict: dirty.has(p) });
    }
    for (const p of Object.keys(now)) if (!(p in fresh)) out.push({ path: p, change: "removed", conflict: dirty.has(p) });
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  /** Creates a custom pack (folder with a manifest depending on the standard pack). */
  async createPack(id: string, name: string, author = ""): Promise<void> {
    if (!this.custom) throw new Error("Custom content is not available here");
    if (!/^[a-z][a-z0-9_]*$/.test(id)) throw new Error("Pack ids use lower-case letters, digits and _ (starting with a letter)");
    if (this.registry.packs.has(id)) throw new Error(`A pack "${id}" exists already`);
    await this.custom.writeText(`${id}/manifest.json`, stringify({ schemaVersion: 1, id, name, version: "1.0.0", engineVersion: ">=0.1.0 <1.0.0", description: "", author, dependencies: { standard: "^1.0.0" } }));
    await this.reload();
  }

  /** Packs (other than `packId`) whose manifest depends on it or whose content refers to its ids. */
  async packDependents(packId: string): Promise<{ pack: string; builtin: boolean; references: number }[]> {
    const out: { pack: string; builtin: boolean; references: number }[] = [];
    for (const p of this.registry.packs.values()) {
      if (p.id === packId) continue;
      const deps = Object.keys((p.manifest as { dependencies?: Record<string, string> }).dependencies ?? {});
      const refs = this.registry.list(undefined, { includeInvalid: true }).filter((e) => e.packId === p.id && JSON.stringify(e.raw).includes(`"${packId}:`)).length;
      if (deps.includes(packId) || refs) out.push({ pack: p.id, builtin: p.builtin, references: refs });
    }
    return out;
  }

  /** Rewrites `"old:…"` ids to `"new:…"` in a JSON text (whole strings starting with the namespace). */
  static renameNamespace(text: string, oldId: string, newId: string): string {
    return text.split(`"${oldId}:`).join(`"${newId}:`);
  }

  /**
   * Gives a custom pack a new id (and optionally a new name): its folder moves, every id in it
   * (generated or explicit) changes namespace, and references in the user's other packs and their
   * manifest dependencies follow. Unsaved edits in the pack must be saved first.
   */
  async renamePack(oldId: string, newId: string, name?: string): Promise<{ updated: string[] }> {
    if (!this.custom) throw new Error("Custom content is not available here");
    this.writable(oldId);
    if (!/^[a-z][a-z0-9_]*$/.test(newId)) throw new Error("Pack ids use lower-case letters, digits and _ (starting with a letter)");
    if (newId !== oldId && this.registry.packs.has(newId)) throw new Error(`A pack "${newId}" exists already`);
    if (this.dirty().some((d) => d.packId === oldId)) throw new Error("Save or discard the pack's unsaved changes first");
    const files = await this.exportPack(oldId);
    const updated: string[] = [];
    for (const [f, t] of Object.entries(files)) {
      let next = f.endsWith(".json") ? EditorWorkspace.renameNamespace(t, oldId, newId) : t;
      if (f === "manifest.json") {
        const m = parseDoc(next).value ?? {};
        next = stringify({ ...m, id: newId, ...(name ? { name } : {}) });
      }
      await this.custom.writeText(`${newId}/${f}`, next);
    }
    if (newId !== oldId) {
      for (const p of this.registry.packs.values()) {
        if (p.id === oldId || p.builtin || p.fs.readOnly) continue;
        const theirs = await readAll(p.fs);
        for (const [f, t] of Object.entries(theirs)) {
          if (!f.endsWith(".json")) continue;
          let next = EditorWorkspace.renameNamespace(t, oldId, newId);
          if (f === "manifest.json") {
            const m = parseDoc(next).value;
            const deps = m?.dependencies as Record<string, string> | undefined;
            if (m && deps && oldId in deps) {
              m.dependencies = Object.fromEntries(Object.entries(deps).map(([k, v]) => [k === oldId ? newId : k, v]));
              next = stringify(m);
            }
          }
          if (next !== t) {
            await p.fs.writeText(f, next);
            updated.push(`${p.id}/${f}`);
            const od = this.docs.get(`${p.id}/${f}`);
            if (od) od.text = od.saved = next;
          }
        }
      }
      await this.custom.remove(oldId);
      for (const d of [...this.docs.values()].filter((x) => x.packId === oldId)) this.docs.delete(d.key);
      if (this.view.active?.startsWith(`${oldId}/`)) this.view.active = null;
    }
    await this.reload();
    return { updated };
  }

  /** Copies a pack (built-in packs too) into a new custom pack with its own namespace. */
  async duplicatePack(fromId: string, newId: string, name: string): Promise<void> {
    if (!this.custom) throw new Error("Custom content is not available here");
    if (!/^[a-z][a-z0-9_]*$/.test(newId)) throw new Error("Pack ids use lower-case letters, digits and _ (starting with a letter)");
    if (this.registry.packs.has(newId)) throw new Error(`A pack "${newId}" exists already`);
    const files = await this.exportPack(fromId);
    for (const [f, t] of Object.entries(files)) {
      let next = f.endsWith(".json") ? EditorWorkspace.renameNamespace(t, fromId, newId) : t;
      if (f === "manifest.json") {
        const m = parseDoc(next).value ?? {};
        const deps = { ...((m.dependencies ?? {}) as Record<string, string>) };
        delete deps[newId];
        next = stringify({ ...m, id: newId, name, dependencies: deps });
      }
      await this.custom.writeText(`${newId}/${f}`, next);
    }
    await this.reload();
  }

  /** Deletes a custom pack and everything in it. Callers warn first using packDependents(). */
  async deletePack(packId: string): Promise<void> {
    if (!this.custom) throw new Error("Custom content is not available here");
    this.writable(packId);
    await this.custom.remove(packId);
    for (const d of [...this.docs.values()].filter((x) => x.packId === packId)) this.docs.delete(d.key);
    if (this.view.active?.startsWith(`${packId}/`)) this.view.active = null;
    await this.reload();
  }

  /** Renames or moves a file inside its pack. Generated ids change with the path; explicit ids stay. */
  async move(key: string, newFile: string, keepIds = true): Promise<EditorDoc> {
    const packId = key.split("/")[0]!;
    const file = key.split("/").slice(1).join("/");
    if (!newFile.endsWith(".json")) newFile += ".json";
    await this.moveFile(packId, file, newFile, { keepIds });
    return this.open(packId, newFile);
  }

  /**
   * Changes a definition's id (explicit `id` field) and, if asked, every reference to it in the
   * user's packs (built-in packs cannot change; their references are reported).
   */
  async changeId(oldId: string, newId: string, updateReferences: boolean): Promise<{ updated: string[]; blocked: string[] }> {
    const e = this.registry.entry(oldId);
    if (!e) throw new Error(`Unknown definition "${oldId}"`);
    const pack = this.writable(e.packId);
    const doc = await this.open(e.packId, e.file);
    const v = parseDoc(doc.text).value;
    if (!v) throw new Error("Fix the JSON syntax first");
    v.id = newId;
    await pack.fs.writeText(e.file, stringify(v));
    doc.text = doc.saved = stringify(v);
    const updated: string[] = [];
    const blocked: string[] = [];
    if (updateReferences) {
      for (const r of this.references(oldId)) {
        const from = this.registry.entry(r.from);
        if (!from) continue;
        const p = this.registry.packs.get(from.packId)!;
        if (p.builtin || p.fs.readOnly) {
          blocked.push(r.from);
          continue;
        }
        const text = await p.fs.readText(from.file);
        const next = replaceIdInJson(text, oldId, newId);
        if (next !== text) {
          await p.fs.writeText(from.file, next);
          updated.push(r.from);
          const od = this.docs.get(`${from.packId}/${from.file}`);
          if (od && od.text === od.saved) od.text = od.saved = next;
        }
      }
    }
    await this.reload();
    return { updated: [...new Set(updated)], blocked: [...new Set(blocked)] };
  }

  /** Deletes a file of a custom pack. Callers warn first when `references()` is not empty. */
  async remove(key: string): Promise<void> {
    const [packId, ...rest] = key.split("/");
    const pack = this.writable(packId!);
    await pack.fs.remove(rest.join("/"));
    this.docs.delete(key);
    await this.reload();
  }

  // ───────────── validation and sandboxes ─────────────

  /** Sources with the unsaved documents applied (built-in packs unchanged). */
  async overlaySources(): Promise<ContentSource[]> {
    const base = await this.baseSources();
    const dirty = this.dirty().filter((d) => !d.readOnly);
    if (!dirty.length) return base;
    const overrides = Object.fromEntries(dirty.map((d) => [`${d.packId}/${d.file}`, d.text]));
    return base.map((src) => (src.builtin ? src : { ...src, fs: new OverlayFileSystem(src.fs, overrides) }));
  }

  private async baseSources(): Promise<ContentSource[]> {
    return [...this.runtime.content.sources];
  }

  /** Validates saved content plus unsaved changes; problems feed the editor's bottom panel. */
  async validate(): Promise<Diagnostic[]> {
    const rt = new Runtime({ sources: await this.overlaySources() });
    const reg = await rt.content.reload();
    this.problems = [...reg.diagnostics];
    this.changed();
    return this.problems;
  }

  /** A runtime with the unsaved changes (Test Gamemode sandbox). */
  async sandbox(): Promise<{ runtime: Runtime; registry: ContentRegistry }> {
    const runtime = new Runtime({ sources: await this.overlaySources() });
    const registry = await runtime.content.reload();
    return { runtime, registry };
  }

  /** Bundle of a pack's files (path → text) for export; binary assets are kept as stored. */
  async exportPack(packId: string): Promise<Record<string, string>> {
    const p = this.registry.packs.get(packId);
    if (!p) throw new Error(`Unknown pack "${packId}"`);
    return readAll(p.fs);
  }

  /**
   * The pack's folder as a plain zip (`<pack>/manifest.json`, `<pack>/pieces/…`): to keep, edit
   * with other tools, put under version control or give to an AI; importable again.
   */
  async exportZip(packId: string): Promise<Uint8Array> {
    const files = await this.exportPack(packId);
    const entries: Record<string, Uint8Array> = {};
    for (const [f, t] of Object.entries(files)) entries[`${packId}/${f}`] = strToU8(t);
    return zipSync(entries, { level: 6 });
  }

  /**
   * A portable archive of a pack with the custom packs it depends on (built-in dependencies are
   * present everywhere and are not included).
   */
  async exportArchive(packId: string): Promise<Uint8Array> {
    const order: string[] = [];
    const visit = (id: string) => {
      const p = this.registry.packs.get(id);
      if (!p || order.includes(id) || (p.builtin && id !== packId)) return;
      order.push(id);
      for (const dep of Object.keys((p.manifest?.dependencies ?? {}) as Record<string, string>)) visit(dep);
    };
    visit(packId);
    const packs = [];
    for (const id of order) packs.push({ id, files: await readAll(this.registry.packs.get(id)!.fs) });
    return createArchive(packs);
  }

  /**
   * Installs an archive's packs into custom content: new packs are added; existing custom packs are
   * replaced only with `update`; built-in packs are never written. Returns what was done.
   */
  async importArchive(data: Uint8Array, opts: { update?: boolean; name?: string } = {}): Promise<InstallPlan & { problems: string[] }> {
    if (!this.custom) throw new Error("Custom content is not available here");
    // .mcpack archives, plain zips with a manifest.json, and JSON bundles (AI-authored packs).
    const packs = readPackInput(opts.name ?? "pack.mcpack", data);
    const existing = new Map([...this.registry.packs.values()].map((p) => [p.id, { builtin: p.builtin }]));
    const plan = planInstall(packs, existing, { allowUpdate: !!opts.update });
    for (const id of [...plan.install, ...plan.update]) {
      const p = packs.find((x) => x.id === id)!;
      if (plan.update.includes(id)) await this.custom.remove(id);
      for (const [f, t] of Object.entries(p.files)) await this.custom.writeText(`${id}/${safeRelativePath(f)}`, t);
    }
    await this.reload();
    const problems: string[] = [];
    for (const id of [...plan.install, ...plan.update]) {
      const errs = this.registry.list(undefined, { includeInvalid: true }).filter((e) => e.packId === id && e.status !== "valid").length;
      const st = this.registry.packs.get(id);
      if (st && st.status !== "loaded" && st.status !== "disabled") problems.push(`${id}: ${st.reason ?? st.status}`);
      else if (errs) problems.push(`${id}: ${errs} definition(s) with errors (open the pack in the editor to fix them)`);
    }
    return { ...plan, problems };
  }

  /**
   * Imports a JSON bundle: what exportPack writes ({ path: text }) or { "files": { path: JSON or
   * text } } (the AI's download, other tools). Paths are made safe (a "pack:" prefix is dropped);
   * definitions with errors are imported too, to be fixed in the editor. Returns the pack id and
   * how many of its definitions have errors.
   */
  async importBundle(bundle: unknown): Promise<{ id: string; errors: number }> {
    const raw = (bundle && typeof bundle === "object" && "files" in bundle && (bundle as { files: unknown }).files && typeof (bundle as { files: unknown }).files === "object" ? (bundle as { files: Record<string, unknown> }).files : bundle) as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error('A JSON bundle is { "manifest.json": …, "<folder>/<name>.json": … } (or the same inside "files")');
    const m = raw["manifest.json"];
    const manifest = (typeof m === "string" ? parseDoc(m).value : m) as Record<string, unknown> | null | undefined;
    if (!manifest || typeof manifest !== "object") throw new Error("The bundle has no manifest.json (or it is not valid JSON)");
    const id = String(manifest.id ?? "");
    const files: Record<string, string> = {};
    for (const [p, v] of Object.entries(raw)) {
      const clean = cleanPath(p, id);
      files[safeRelativePath(clean)] = typeof v === "string" ? v : `${JSON.stringify(v, null, 2)}\n`;
    }
    const pack = await this.importPack(files);
    const errors = new Set(this.registry.diagnostics.filter((d) => d.packId === pack && d.severity === "error").map((d) => d.file ?? d.definitionId ?? "")).size;
    return { id: pack, errors };
  }

  /** Imports a bundle produced by exportPack as a new custom pack folder. */
  async importPack(files: Record<string, string>, as?: string): Promise<string> {
    if (!this.custom) throw new Error("Custom content is not available here");
    const manifest = parseDoc(files["manifest.json"] ?? "").value;
    const id = as ?? String(manifest?.id ?? "");
    if (!manifest) throw new Error("The bundle has no manifest.json (or it is not valid JSON)");
    if (!/^[a-z][a-z0-9_]*$/.test(id)) throw new Error(`The manifest's "id" ("${id}") must be lower-case letters, digits and _ (starting with a letter)`);
    if (this.registry.packs.has(id)) throw new Error(`A pack "${id}" exists already`);
    for (const [f, t] of Object.entries(files)) await this.custom.writeText(`${id}/${f}`, f === "manifest.json" ? stringify({ ...manifest, id }) : t);
    await this.reload();
    return id;
  }
}

type SchemaNode = { type?: string | string[]; properties?: Record<string, SchemaNode>; required?: string[]; default?: unknown; minimum?: number; minLength?: number; anyOf?: SchemaNode[]; const?: unknown; enum?: unknown[]; "x-ref"?: unknown };

/** The smallest value that satisfies a schema's required properties (new definitions start valid where possible). */
function skeleton(s: SchemaNode): JsonObject {
  const value = (n: SchemaNode, key: string): unknown => {
    if (n.default !== undefined) return structuredClone(n.default);
    if (n.const !== undefined) return n.const;
    if (n.enum?.length) return n.enum[0];
    if (n.anyOf?.length) return value(n.anyOf[0]!, key);
    const t = Array.isArray(n.type) ? n.type[0] : n.type;
    if (t === "string") return n["x-ref"] ? "" : key === "symbol" ? "X" : n.minLength ? "x".repeat(n.minLength) : "";
    if (t === "number" || t === "integer") return n.minimum ?? (key === "materialValue" ? 1 : 0);
    if (t === "boolean") return false;
    if (t === "array") return [];
    if (t === "object") return skeleton(n);
    return "";
  };
  const out: JsonObject = {};
  for (const r of s.required ?? []) if (s.properties?.[r] && r !== "schemaVersion") out[r] = value(s.properties[r]!, r) as JsonObject[string];
  return out;
}

const normalize = (p: string) => {
  const out: string[] = [];
  for (const x of p.split("/")) {
    if (x === "..") out.pop();
    else if (x && x !== ".") out.push(x);
  }
  return out.join("/");
};

/** Paths of every file under a directory (contents not read). */
async function listAll(fs: ContentFileSystem, dir = ""): Promise<Record<string, true>> {
  const out: Record<string, true> = {};
  let entries;
  try {
    entries = await fs.list(dir);
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = dir ? `${dir}/${e.name}` : e.name;
    if (e.kind === "dir") Object.assign(out, await listAll(fs, p));
    else out[p] = true;
  }
  return out;
}

async function readAll(fs: ContentFileSystem, dir = ""): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  let entries;
  try {
    entries = await fs.list(dir);
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = dir ? `${dir}/${e.name}` : e.name;
    if (e.kind === "dir") Object.assign(out, await readAll(fs, p));
    else out[p] = await fs.readText(p);
  }
  return out;
}

/** Replaces string values equal to `oldId` (whole JSON strings only) keeping the file's layout. */
export function replaceIdInJson(text: string, oldId: string, newId: string): string {
  return text.split(JSON.stringify(oldId)).join(JSON.stringify(newId));
}

/**
 * Identifier and kind of a file the registry has no entry for (its pack is switched off, so it was
 * not loaded): the explicit "id", else the one generated from pack, folder and file name.
 */
export function identify(packId: string, file: string, text: string): { id: string; kind: DefinitionKind } | undefined {
  let id: string | undefined;
  try {
    const v = JSON.parse(text) as { id?: unknown };
    if (typeof v?.id === "string") id = v.id;
  } catch { /* not JSON yet */ }
  if (!id) {
    const g = generateId(packId, file);
    if (!("id" in g)) return undefined;
    id = g.id;
  }
  const kind = /^[^:]+:([a-z_]+)\//.exec(id)?.[1] as DefinitionKind | undefined;
  return kind && kind in DEFINITION_SCHEMAS ? { id, kind } : undefined;
}
