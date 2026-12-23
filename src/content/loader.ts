/**
 * Content loading pipeline (docs/ARCHITECTURE.md §4):
 * packs → manifests → dependency/version checks → recursive discovery → parse → migrate →
 * register (duplicates, namespace ownership) → extends → schema → primitives/refs/expressions →
 * composition cycles → quarantine of invalid definitions and their dependents.
 *
 * Fail-soft: problems become diagnostics; nothing throws for bad content.
 */
import { scopeAt, scopesByPointer } from "./scopes.js";
import semver from "semver";
import { DiagnosticBag, type Diagnostic } from "../core/diagnostics.js";
import { KIND_FOLDERS, parseId, type DefinitionKind } from "../core/ids.js";
import { isPlainObject, lineColumnAt, type JsonObject } from "../core/json.js";
import { ENGINE_VERSION } from "../core/version.js";
import { locateJsonError } from "../core/json-locate.js";
import { checkExpression } from "../expressions/checker.js";
import type { OperatorRegistry } from "../expressions/registry.js";
import { isDynamic } from "../expressions/syntax.js";
import { T, parseType, type ExprType } from "../expressions/types.js";
import type { ContentExtensions } from "./extensions.js";
import { SubFileSystem, joinPath, type ContentFileSystem } from "./fs.js";
import { mergeDefinitions } from "./inheritance.js";
import type { MigrationRegistry } from "./migrations.js";
import { ContentRegistry, type DefinitionEntry, type PackInfo, type PackManifest, type ReferenceInfo } from "./registry.js";
import { CURRENT_SCHEMA_VERSION } from "./schema/common.js";
import { DEFINITION_SCHEMAS, IMPLEMENTED_KINDS, manifestSchema } from "./schema/definitions.js";
import { SchemaValidator, walkSchema } from "./validation.js";

export interface ContentSource {
  /** Root containing one folder per pack. */
  fs: ContentFileSystem;
  builtin: boolean;
}

export interface LoadOptions {
  sources: ContentSource[];
  safeMode?: boolean;
  disabledPacks?: string[];
  extensions: ContentExtensions;
  operators: OperatorRegistry;
  migrations: MigrationRegistry;
  maxFilesPerPack?: number;
  maxDepth?: number;
  /**
   * Progress for a startup screen (what is done of what is known): reading packs, then validating
   * definitions. With it, loading pauses briefly now and then so the screen can update.
   */
  onProgress?(stage: "reading" | "validating", done: number, total: number): void;
}

/** Lets the page repaint during long loading (only when progress is reported). */
const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0));

const validator = new SchemaValidator();

export async function loadContent(options: LoadOptions): Promise<ContentRegistry> {
  const diags = new DiagnosticBag();
  const packs = new Map<string, PackInfo>();
  const safeMode = options.safeMode ?? false;
  const disabled = new Set(options.disabledPacks ?? []);

  // ── 1. discover packs and manifests ─────────────────────────────────
  for (const source of options.sources) {
    if (safeMode && !source.builtin) continue;
    let folders: string[];
    try {
      folders = (await source.fs.list("")).filter((e) => e.kind === "dir" && !e.name.startsWith(".")).map((e) => e.name);
    } catch (e) {
      diags.error("content.source-unreadable", `Content folder ${source.fs.label} could not be read: ${(e as Error).message}`);
      continue;
    }
    for (const folder of folders) {
      const info = await readManifest(source, folder, diags);
      if (!info) continue;
      const existing = packs.get(info.id);
      if (existing) {
        diags.error("content.duplicate-pack", `Pack "${info.id}" is defined twice (${existing.fs.label}/${existing.folder} and ${source.fs.label}/${folder}); the second copy is ignored.`, { packId: info.id });
        continue;
      }
      // Any pack can be disabled except a built-in pack marked "required" (Standard Chess).
      if (disabled.has(info.id) && !(info.builtin && (info.manifest as { required?: boolean } | null)?.required)) {
        info.status = "disabled";
        info.reason = "disabled by the user";
      }
      packs.set(info.id, info);
    }
  }

  // ── 2. dependency and version checks (iterate until stable) ─────────
  let changed = true;
  while (changed) {
    changed = false;
    for (const pack of packs.values()) {
      if (pack.status !== "loaded" || !pack.manifest) continue;
      const off = Object.keys(pack.manifest.dependencies ?? {}).find((d) => packs.get(d)?.status === "disabled");
      if (off) {
        // A dependency switched off by the user switches this pack off too (not an error).
        pack.status = "disabled";
        pack.reason = `needs pack "${off}", which is disabled`;
        diags.info("content.pack-dependency-disabled", `Pack "${pack.id}" is not loaded: it needs pack "${off}", which is disabled.`, { packId: pack.id });
        changed = true;
        continue;
      }
      const reason = dependencyProblem(pack, packs);
      if (reason) {
        pack.status = "error";
        pack.reason = reason;
        diags.error("content.pack-dependency", `Pack "${pack.id}" cannot be loaded: ${reason}`, { packId: pack.id });
        changed = true;
      }
    }
  }
  for (const pack of packs.values()) {
    if (pack.status !== "loaded" || !pack.manifest) continue;
    for (const [dep, range] of Object.entries(pack.manifest.optionalDependencies ?? {})) {
      const d = packs.get(dep);
      if (!d || d.status !== "loaded") diags.info("content.optional-dependency-missing", `Optional dependency "${dep}" (${range}) of pack "${pack.id}" is not available.`, { packId: pack.id });
    }
  }

  // ── 3. discover, parse, migrate, register ────────────────────────────
  const byId = new Map<string, DefinitionEntry[]>();
  const loadedPacks = [...packs.values()].filter((p) => p.status === "loaded").length;
  let packsRead = 0;
  for (const pack of packs.values()) {
    if (pack.status !== "loaded") continue;
    if (options.onProgress) {
      options.onProgress("reading", packsRead++, loadedPacks);
      await yieldToUi();
    }
    const roots = pack.manifest?.include?.length ? pack.manifest.include : [""];
    const files: string[] = [];
    for (const r of roots) await discover(pack.fs, r, 0, files, options, diags, pack.id);
    pack.files = files.sort();
    for (const file of pack.files) {
      const entry = await parseDefinition(pack, file, options.migrations, diags);
      if (!entry) continue;
      const list = byId.get(entry.id) ?? [];
      list.push(entry);
      byId.set(entry.id, list);
    }
  }

  const entries = new Map<string, DefinitionEntry>();
  for (const [id, list] of byId) {
    if (list.length > 1) {
      const where = list.map((e) => `${e.packId}/${e.file}`).join(", ");
      for (const e of list) {
        e.status = "invalid";
        e.diagnostics.push({ severity: "error", code: "content.duplicate-id", message: `Identifier "${id}" is defined more than once (${where}). Neither definition is used until the duplicate is renamed.`, packId: e.packId, file: e.file, definitionId: id });
      }
    }
    entries.set(id, list[0]!);
  }

  // ── 4. extends ────────────────────────────────────────────────────────
  for (const e of entries.values()) resolveExtends(e, entries, packs);

  // ── 5. schema, primitives, references, expressions ───────────────────
  const signature = (id: string) => expressionSignature(entries.get(id));
  // Custom events declared by any gamemode (spec §15): triggers may listen to them.
  const customEvents = new Map<string, Record<string, string>>();
  for (const e of entries.values()) {
    if (e.kind !== "gamemode" || !e.resolved || !Array.isArray(e.resolved.customEvents)) continue;
    for (const ce of e.resolved.customEvents as { type?: unknown; payload?: Record<string, string> }[]) if (typeof ce?.type === "string") customEvents.set(ce.type, ce.payload ?? {});
  }
  let validated = 0;
  for (const e of entries.values()) {
    if (options.onProgress && validated % 40 === 0) {
      options.onProgress("validating", validated, entries.size);
      await yieldToUi();
    }
    validated++;
    if (!e.resolved) continue;
    validateEntry(e, options, signature, packs, customEvents);
  }
  options.onProgress?.("validating", entries.size, entries.size);

  // ── 6. composition cycles ────────────────────────────────────────────
  detectCompositionCycles(entries);

  // ── 6b. semantic validators (domain checks registered by higher layers) ─
  const lookup = (id: string) => {
    const t = entries.get(id);
    return t && t.status === "valid" ? (t.resolved ?? undefined) : undefined;
  };
  for (const e of entries.values()) {
    if (e.status !== "valid" || !e.resolved) continue;
    for (const v of options.extensions.validatorsFor(e.kind)) {
      let found: Diagnostic[];
      try {
        found = v(e.resolved, { lookup });
      } catch (err) {
        found = [{ severity: "error", code: "content.semantic", message: `${describe(e)}: ${(err as Error).message}` }];
      }
      for (const d of found) {
        e.diagnostics.push(d);
        if (d.severity === "error") e.status = "invalid";
      }
    }
  }

  // ── 7. reference existence + quarantine propagation ──────────────────
  for (const e of entries.values()) {
    for (const r of e.references) {
      const target = entries.get(r.id);
      if (!target) {
        e.status = "invalid";
        e.diagnostics.push({ severity: "error", code: "content.missing-reference", message: `${describe(e)} references "${r.id}", which does not exist${packOf(r.id, packs)}.`, pointer: r.pointer, packId: e.packId, file: e.file, definitionId: e.id, relatedIds: [r.id] });
      } else if (r.kind !== "*" && !r.kind.split("|").includes(target.kind)) {
        e.status = "invalid";
        e.diagnostics.push({ severity: "error", code: "content.wrong-reference-kind", message: `${describe(e)} expects a ${r.kind} at ${r.pointer} but "${r.id}" is a ${target.kind}.`, pointer: r.pointer, packId: e.packId, file: e.file, definitionId: e.id, relatedIds: [r.id] });
      }
    }
  }
  let propagate = true;
  while (propagate) {
    propagate = false;
    for (const e of entries.values()) {
      if (e.status !== "valid") continue;
      const bad = e.references.find((r) => entries.get(r.id)?.status === "invalid");
      if (bad) {
        e.status = "invalid";
        e.diagnostics.push({ severity: "error", code: "content.invalid-dependency", message: `${describe(e)} depends on "${bad.id}", which is invalid.`, pointer: bad.pointer, packId: e.packId, file: e.file, definitionId: e.id, relatedIds: [bad.id] });
        propagate = true;
      }
    }
  }

  for (const e of entries.values()) {
    if (e.status === "valid" && !e.interpreted) {
      e.diagnostics.push({ severity: "info", code: "content.kind-not-interpreted", message: `${describe(e)} is a ${e.kind}; this kind is validated and preserved but not executed by the current engine phase.`, packId: e.packId, file: e.file, definitionId: e.id });
    }
    for (const d of e.diagnostics) diags.add({ packId: e.packId, file: e.file, definitionId: e.id, ...d });
  }

  return new ContentRegistry(packs, entries, diags.items, safeMode);
}

// ───────────────────────────── helpers ─────────────────────────────

function describe(e: DefinitionEntry): string {
  const name = typeof e.raw.name === "string" ? e.raw.name : e.id;
  const kind = e.kind.replace("_", " ");
  return `${kind[0]!.toUpperCase()}${kind.slice(1)} "${name}"`;
}

function packOf(id: string, packs: Map<string, PackInfo>): string {
  const ns = parseId(id)?.namespace;
  if (!ns) return "";
  const p = packs.get(ns);
  if (!p) return ` (pack "${ns}" is not installed)`;
  if (p.status !== "loaded") return ` (pack "${ns}" is ${p.status === "disabled" ? "disabled" : "not loaded: " + p.reason})`;
  return "";
}

async function readManifest(source: ContentSource, folder: string, diags: DiagnosticBag): Promise<PackInfo | null> {
  const fs = subFs(source.fs, folder);
  if (!(await fs.exists("manifest.json"))) {
    diags.warning("content.no-manifest", `Folder "${folder}" in ${source.fs.label} has no manifest.json and is ignored.`);
    return null;
  }
  const info: PackInfo = { id: folder, folder, manifest: null, builtin: source.builtin, fs, status: "loaded", files: [] };
  let text: string;
  try {
    text = await fs.readText("manifest.json");
  } catch (e) {
    diags.error("content.manifest-unreadable", `manifest.json of "${folder}" could not be read: ${(e as Error).message}`, { packId: folder, file: "manifest.json" });
    return { ...info, status: "error", reason: "unreadable manifest" };
  }
  const parsed = parseJson(text);
  if ("error" in parsed) {
    diags.error("content.json-syntax", `manifest.json of "${folder}": ${parsed.error}`, { packId: folder, file: "manifest.json", line: parsed.line, column: parsed.column });
    return { ...info, status: "error", reason: "invalid manifest" };
  }
  const res = validator.validate(manifestSchema, parsed.value);
  for (const d of res.diagnostics) diags.add({ ...d, packId: folder, file: "manifest.json" });
  if (!res.valid || !isPlainObject(parsed.value)) return { ...info, status: "error", reason: "invalid manifest" };
  const manifest = parsed.value as unknown as PackManifest;
  info.id = manifest.id;
  info.manifest = manifest;
  if (!semver.valid(manifest.version)) {
    diags.error("content.bad-version", `Pack "${manifest.id}" has an invalid version "${manifest.version}" (expected semantic version like 1.0.0).`, { packId: manifest.id, file: "manifest.json" });
    return { ...info, status: "error", reason: "invalid version" };
  }
  if (!semver.validRange(manifest.engineVersion) || !semver.satisfies(ENGINE_VERSION, manifest.engineVersion)) {
    diags.error("content.engine-version", `Pack "${manifest.id}" requires engine ${manifest.engineVersion}, but this is engine ${ENGINE_VERSION}.`, { packId: manifest.id, file: "manifest.json" });
    return { ...info, status: "error", reason: `requires engine ${manifest.engineVersion}` };
  }
  return info;
}

function dependencyProblem(pack: PackInfo, packs: Map<string, PackInfo>): string | null {
  for (const [dep, range] of Object.entries(pack.manifest?.dependencies ?? {})) {
    const d = packs.get(dep);
    if (!d) return `required pack "${dep}" (${range}) is not installed`;
    if (d.status !== "loaded") return `required pack "${dep}" is ${d.status === "disabled" ? "disabled" : "not loadable"}`;
    if (pack.builtin && !d.builtin) return `built-in packs may not depend on custom pack "${dep}"`;
    if (!semver.satisfies(d.manifest!.version, range)) return `requires "${dep}" ${range}, but version ${d.manifest!.version} is installed`;
  }
  return null;
}

async function discover(fs: ContentFileSystem, dir: string, depth: number, out: string[], o: LoadOptions, diags: DiagnosticBag, packId: string): Promise<void> {
  const maxDepth = o.maxDepth ?? 24;
  const maxFiles = o.maxFilesPerPack ?? 20_000;
  if (depth > maxDepth) {
    diags.warning("content.too-deep", `Folder "${dir}" is nested deeper than ${maxDepth} levels and was skipped.`, { packId });
    return;
  }
  let list;
  try {
    list = await fs.list(dir);
  } catch (e) {
    diags.error("content.dir-unreadable", `Folder "${dir}" could not be read: ${(e as Error).message}`, { packId });
    return;
  }
  for (const e of list) {
    if (e.name.startsWith(".")) continue;
    const path = dir ? `${dir}/${e.name}` : e.name;
    if (e.kind === "dir") await discover(fs, path, depth + 1, out, o, diags, packId);
    else if (e.name.endsWith(".json") && path !== "manifest.json") {
      if (out.length >= maxFiles) {
        diags.error("content.too-many-files", `Pack has more than ${maxFiles} definition files; the rest were skipped.`, { packId });
        return;
      }
      out.push(path);
    }
  }
}

export function parseJson(text: string): { value: unknown } | { error: string; line?: number; column?: number } {
  try {
    return { value: JSON.parse(text) };
  } catch (e) {
    const msg = (e as Error).message;
    const pos = locateJsonError(text);
    if (pos >= 0) {
      const { line, column } = lineColumnAt(text, pos);
      return { error: `Invalid JSON at line ${line}, column ${column}: ${msg}`, line, column };
    }
    return { error: `Invalid JSON: ${msg}` };
  }
}

async function parseDefinition(pack: PackInfo, file: string, migrations: MigrationRegistry, diags: DiagnosticBag): Promise<DefinitionEntry | null> {
  const where = { packId: pack.id, file };
  let text: string;
  try {
    text = await pack.fs.readText(file);
  } catch (e) {
    diags.error("content.file-unreadable", `Could not read ${file}: ${(e as Error).message}`, where);
    return null;
  }
  const parsed = parseJson(text);
  if ("error" in parsed) {
    diags.error("content.json-syntax", parsed.error, { ...where, line: parsed.line, column: parsed.column });
    return null;
  }
  if (!isPlainObject(parsed.value)) {
    diags.error("content.not-an-object", `${file} must contain one JSON object (a definition).`, where);
    return null;
  }
  const raw = parsed.value as JsonObject;
  let id = raw.id;
  let generated = false;
  if (id === undefined) {
    // Automatic identifier: <pack>:<kind>/<path inside the kind folder, without .json>.
    const auto = generateId(pack.id, file);
    if ("error" in auto) {
      diags.error("content.missing-id", `${file} has no "id" and none can be generated: ${auto.error} Add an explicit id like "${pack.id}:piece/example", or store the file in a kind folder (pieces/, boards/, …).`, where);
      return null;
    }
    id = auto.id;
    generated = true;
    raw.id = id;
  }
  if (typeof id !== "string") {
    diags.error("content.missing-id", `${file}: "id" must be a string like "${pack.id}:piece/example".`, where);
    return null;
  }
  const pid = parseId(id);
  if (!pid) {
    diags.error("content.bad-id", `"${id}" is not a valid identifier. Expected "namespace:kind/path" with kind one of the definition kinds (piece, board, …).`, { ...where, definitionId: id });
    return null;
  }
  if (pid.namespace !== pack.id) {
    diags.error("content.foreign-namespace", `"${id}" uses namespace "${pid.namespace}", but definitions in pack "${pack.id}" must use "${pack.id}:". Packs cannot define or overwrite other packs' content.`, { ...where, definitionId: id });
    return null;
  }
  const expectedFolder = KIND_FOLDERS[pid.kind];
  const entryDiags: Diagnostic[] = [];
  if (generated) entryDiags.push({ severity: "info", code: "content.generated-id", message: `No "id" given; using the generated identifier "${id}" (from the pack, folder and file name). Give an explicit id if the file may be renamed or moved.` });
  // Folders: any nesting inside the kind's folder is fine ("pieces/fairy/x.json"); a definition
  // in another kind's folder or in an unknown folder is almost always a mistake (e.g. "abilitys/").
  const folderIssue = folderProblem(file, pid.kind);
  if (folderIssue) entryDiags.push({ severity: "warning", code: folderIssue.code, message: folderIssue.message });
  if (pid.kind === "asset" && typeof raw.file === "string" && raw.data === undefined) {
    // Image files inside the pack become data URLs (SVG as markup), so every platform can show them.
    const loaded = await loadAssetFile(pack, file, raw.file);
    if ("data" in loaded) raw.data = loaded.data;
    else entryDiags.push({ severity: "warning", code: "content.asset-file", message: loaded.error });
  }
  const up = migrations.upgrade(pid.kind, raw);
  if ("error" in up) {
    diags.error("content.schema-version", `"${id}" ${up.error}.`, { ...where, definitionId: id });
    return null;
  }
  for (const a of up.applied) entryDiags.push({ severity: "info", code: "content.migrated", message: `Migrated: ${a}` });
  // A gamemode extension's "extends" lists the gamemodes it extends (not inheritance): one id
  // written as a string is read as a list of one.
  if (pid.kind === "gamemode_extension" && typeof up.def.extends === "string") {
    up.def.extends = [up.def.extends];
    entryDiags.push({ severity: "warning", code: "content.extends-list", message: `"extends" of a gamemode extension is a list of gamemodes: read as ["${String(up.def.extends[0])}"].`, pointer: "/extends" });
  }
  return {
    id,
    kind: pid.kind,
    packId: pack.id,
    file,
    builtin: pack.builtin,
    raw: up.def,
    resolved: null,
    status: "valid",
    diagnostics: entryDiags,
    references: [],
    interpreted: IMPLEMENTED_KINDS.includes(pid.kind),
  };
}

function resolveExtends(e: DefinitionEntry, entries: Map<string, DefinitionEntry>, packs: Map<string, PackInfo>): void {
  if (e.resolved) return;
  const chain: DefinitionEntry[] = [e];
  let cur = e;
  while (typeof cur.raw.extends === "string") {
    const parentId = cur.raw.extends;
    const parent = entries.get(parentId);
    const fail = (message: string, code: string) => {
      e.status = "invalid";
      e.diagnostics.push({ severity: "error", code, message, pointer: "/extends", relatedIds: [parentId] });
    };
    if (!parent) return fail(`${describe(cur)} extends "${parentId}", which does not exist${packOf(parentId, packs)}.`, "content.missing-reference");
    if (parent.kind !== cur.kind) return fail(`${describe(cur)} (a ${cur.kind}) cannot extend "${parentId}" (a ${parent.kind}).`, "content.extends-kind");
    if (chain.includes(parent)) return fail(`Circular inheritance: ${[...chain, parent].map((x) => x.id).join(" → ")}.`, "content.circular-extends");
    if (parent.packId !== cur.packId && !declaresDependency(packs.get(cur.packId), parent.packId)) {
      return fail(`${describe(cur)} extends "${parentId}" from pack "${parent.packId}", which pack "${cur.packId}" does not declare as a dependency.`, "content.undeclared-dependency");
    }
    chain.push(parent);
    cur = parent;
  }
  // Merge from the root ancestor down.
  let merged = chain[chain.length - 1]!.raw;
  for (let i = chain.length - 2; i >= 0; i--) merged = mergeDefinitions(merged, chain[i]!.raw);
  e.resolved = merged;
  if (chain.length > 1) {
    e.references.push({ id: String(e.raw.extends), kind: e.kind, composition: true, pointer: "/extends" });
    // Problems in an ancestor make this definition invalid via quarantine propagation.
  }
}

function declaresDependency(pack: PackInfo | undefined, dep: string): boolean {
  const m = pack?.manifest;
  return !!m && (dep in (m.dependencies ?? {}) || dep in (m.optionalDependencies ?? {}));
}

function expressionSignature(e: DefinitionEntry | undefined): { parameters: { name: string; type: ExprType; required?: boolean }[]; returns: ExprType } | undefined {
  if (!e || (e.kind !== "expression" && e.kind !== "condition")) return undefined;
  const d = e.resolved ?? e.raw;
  try {
    const params = (Array.isArray(d.parameters) ? d.parameters : []) as { name: string; type?: string; required?: boolean; default?: unknown }[];
    return {
      parameters: params.map((p) => ({ name: p.name, type: parseType(p.type ?? "any"), required: p.required !== false && p.default === undefined })),
      returns: e.kind === "condition" ? T.boolean : parseType(typeof d.returns === "string" ? d.returns : "any"),
    };
  } catch {
    return undefined;
  }
}

function validateEntry(
  e: DefinitionEntry,
  o: LoadOptions,
  signature: (id: string) => ReturnType<typeof expressionSignature>,
  packs: Map<string, PackInfo>,
  customEvents: Map<string, Record<string, string>> = new Map(),
): void {
  const data = e.resolved!;
  const schema = DEFINITION_SCHEMAS[e.kind] as unknown as Record<string, unknown>;
  const res = validator.validate(schema, data);
  e.diagnostics.push(...res.diagnostics);
  if (!res.valid) e.status = "invalid";
  const pack = packs.get(e.packId);

  const addRef = (r: ReferenceInfo) => {
    e.references.push(r);
    const ns = parseId(r.id)?.namespace;
    if (ns && ns !== e.packId && !declaresDependency(pack, ns)) {
      e.status = "invalid";
      e.diagnostics.push({ severity: "error", code: "content.undeclared-dependency", message: `${describe(e)} references "${r.id}" from pack "${ns}", which is not declared in this pack's manifest dependencies.`, pointer: r.pointer, relatedIds: [r.id] });
    }
  };

  // Names introduced by the logic itself (forEach/repeat/requestChoice/let/createPiece…): lexical, by pointer.
  const scopes = scopesByPointer(data);
  const localNames = (pointer: string): Record<string, ExprType> =>
    Object.fromEntries(Object.entries(scopeAt(scopes, pointer)).map(([k, t]) => {
      try {
        return [k, parseType(t)];
      } catch {
        return [k, T.any];
      }
    }));
  const dynamicNames: Record<string, ExprType> = {};
  // Parameters of reusable action definitions are bound when the definition is called.
  if (e.kind === "action" && Array.isArray(data.parameters)) for (const p of data.parameters as { name?: unknown }[]) if (typeof p?.name === "string") dynamicNames[p.name] = T.any;
  // Ability targets are bound by name for later targets, filters and the ability's actions.
  if (e.kind === "ability" && Array.isArray(data.targets)) {
    const KT: Record<string, ExprType> = { piece: T.piece, cell: T.cell, player: T.player };
    for (const t of data.targets as { name?: unknown; kind?: unknown }[]) if (typeof t?.name === "string") dynamicNames[t.name] = KT[String(t.kind)] ?? T.any;
  }
  let eventTypes: Record<string, ExprType> = {};
  if (e.kind === "trigger" && o.extensions.eventBindings) {
    const CP: Record<string, string> = { gameStart: "game.started", gameEnd: "game.ended", turnStart: "turn.started", turnEnd: "turn.ended", roundStart: "round.started", roundEnd: "round.ended", afterAction: "move.executed", beforeAction: "move.executed" };
    const ev = typeof data.checkpoint === "string" ? CP[data.checkpoint] : typeof data.event === "string" ? data.event : undefined;
    let b = ev ? o.extensions.eventBindings(ev) : null;
    if (!b && ev && customEvents.has(ev)) {
      b = o.extensions.eventBindings("game.started") ?? {}; // common payload (actingPlayer, …)
      for (const [k, t] of Object.entries(customEvents.get(ev)!)) {
        try {
          b = { ...b, [k]: parseType(t) };
        } catch {
          b = { ...b, [k]: T.any };
        }
      }
    }
    if (ev && !b) {
      e.diagnostics.push({ severity: "error", code: "trigger.unknown-event", message: `${describe(e)} listens to unknown event "${ev}".`, pointer: "/event" });
      e.status = "invalid";
    }
    eventTypes = b ?? {};
  }
  const checkExpr = (value: unknown, typeText: string, literals: unknown[] | undefined, contextName: string | undefined, pointer: string, extraBindings?: Record<string, ExprType>, purityOverride?: "pure" | "effectful") => {
    if (literals?.some((l) => l === value)) return;
    if (!isDynamic(value) && typeText === "any") return;
    let expected: ExprType;
    try {
      expected = parseType(typeText);
    } catch {
      expected = T.any;
    }
    const ctx = contextName ? o.extensions.context(contextName) : o.extensions.context("static");
    if (contextName && !ctx) {
      e.diagnostics.push({ severity: "error", code: "expression.unknown-context", message: `Internal: unknown expression context "${contextName}"`, pointer });
      e.status = "invalid";
      return;
    }
    const result = checkExpression(o.operators, value, expected, {
      // A trigger's conditions and actions see only what the trigger binds: its event payload and the trigger basics.
      bindings: {
        ...(e.kind === "trigger" && (contextName === "condition" || contextName === "action") ? (o.extensions.context("trigger")?.bindings ?? ctx?.bindings ?? {}) : (ctx?.bindings ?? {})),
        ...(contextName === "condition" || contextName === "action" || contextName === "endCondition" ? { ...dynamicNames, ...eventTypes, ...localNames(pointer) } : {}),
        ...(extraBindings ?? {}),
      },
      purity: purityOverride ?? ctx?.purity ?? "pure",
      expressionSignature: signature,
      contextName: ctx?.description,
      ...(ctx?.facts ? { facts: ctx.facts(data, pointer) } : {}),
    }, pointer);
    for (const d of result.diagnostics) {
      e.diagnostics.push(d);
      if (d.severity === "error") e.status = "invalid";
    }
    for (const r of result.references) addRef({ id: r.id, kind: r.kind, composition: r.kind.startsWith("expression"), pointer: r.pointer });
  };

  walkSchema(schema, data, [], undefined, {
    ref: (id, info, pointer) => addRef({ id, kind: info.kind, composition: !!info.composition, pointer }),
    condition: (value, context, pointer) => {
      const exp = o.extensions.conditionExpander;
      if (!exp) return checkExpr(value, "boolean", undefined, context, pointer);
      const r = exp(value, pointer);
      for (const d of r.diagnostics) {
        e.diagnostics.push(d);
        if (d.severity === "error") e.status = "invalid";
      }
      // References written in condition syntax (e.g. pieceType ids, ref conditions) are collected
      // by the expression checker from the expanded form.
      checkExpr(r.expression, "boolean", undefined, context, pointer);
      collectConditionRefs(value, pointer, addRef);
    },
    expression: (value, type, literals, context, pointer) => checkExpr(value, type, literals, context, pointer),
    primitive: (category, value, pointer) => {
      const p = o.extensions.primitive(category, String(value.type));
      if (!p) {
        const known = o.extensions.primitiveTypes(category).map((x) => x.type).join(", ") || "none registered";
        e.diagnostics.push({ severity: "error", code: "content.unknown-primitive", message: `${describe(e)} uses an unknown ${category} type "${String(value.type)}". Known types: ${known}.`, pointer: `${pointer}/type` });
        e.status = "invalid";
        return undefined;
      }
      const r = validator.validate(p.schema, value, pointer);
      e.diagnostics.push(...r.diagnostics);
      if (!r.valid) e.status = "invalid";
      if (p.status === "planned") {
        e.diagnostics.push({ severity: "warning", code: "content.primitive-planned", message: `${category} type "${p.type}" is declared but not executable yet.`, pointer });
      }
      return p.schema;
    },
  });

  // Gamemode parameters: defaults within their options, showWhen naming a parameter.
  if (e.kind === "gamemode" && Array.isArray(data.parameters)) {
    const params = data.parameters as { key?: string; type?: string; default?: unknown; options?: { value: unknown }[]; showWhen?: { param?: string } }[];
    const keys = new Set(params.map((p) => p.key));
    params.forEach((p, i) => {
      const at = `/parameters/${i}`;
      if (p.type === "choice" && !p.options?.length) e.diagnostics.push({ severity: "warning", code: "gamemode.parameter-options", message: `Parameter "${p.key}" is a choice without options.`, pointer: at });
      if (p.options?.length && p.default !== undefined && !p.options.some((o) => JSON.stringify(o.value) === JSON.stringify(p.default))) e.diagnostics.push({ severity: "warning", code: "gamemode.parameter-default", message: `Parameter "${p.key}": the default ${JSON.stringify(p.default)} is not one of its options.`, pointer: `${at}/default` });
      if (p.showWhen?.param !== undefined && !keys.has(p.showWhen.param)) e.diagnostics.push({ severity: "warning", code: "gamemode.parameter-showwhen", message: `Parameter "${p.key}": showWhen names an unknown parameter "${p.showWhen.param}".`, pointer: `${at}/showWhen/param` });
    });
  }

  // Reusable expression bodies are checked with their parameters in scope.
  if (e.kind === "expression" && data.body !== undefined) {
    const sig = expressionSignature(e);
    const bindings: Record<string, ExprType> = {};
    for (const p of sig?.parameters ?? []) bindings[p.name] = p.type;
    bindings.params = T.object;
    checkExpr(data.body, typeof data.returns === "string" ? data.returns : "any", undefined, "static", "/body", bindings, data.purity === "effectful" ? "effectful" : "pure");
  }
  if (e.kind === "condition" && data.condition !== undefined) {
    const sig = expressionSignature(e);
    const bindings: Record<string, ExprType> = {};
    for (const p of sig?.parameters ?? []) bindings[p.name] = p.type;
    bindings.params = T.object;
    const exp = o.extensions.conditionExpander;
    const expanded = exp ? exp(data.condition, "/condition") : { expression: data.condition, diagnostics: [] };
    for (const d of expanded.diagnostics) {
      e.diagnostics.push(d);
      if (d.severity === "error") e.status = "invalid";
    }
    checkExpr(expanded.expression, "boolean", undefined, "condition", "/condition", bindings);
  }
  if (e.kind === "expression" && data.purity === "effectful") {
    // Callers in pure contexts are refused at runtime; flag it for authors too.
    e.diagnostics.push({ severity: "info", code: "expression.effectful", message: `${describe(e)} is effectful: it can only be called from effectful contexts (initialisation, triggers, actions).` });
  }
}

/** Names bound by actions for later actions: let bindings, storeAs, as, forEach.as. */
/** References inside condition syntax: "pieceType"/"types" piece ids, "effect", "condition", "definition". */
function collectConditionRefs(node: unknown, pointer: string, add: (r: ReferenceInfo) => void): void {
  if (Array.isArray(node)) {
    node.forEach((n, i) => collectConditionRefs(n, `${pointer}/${i}`, add));
    return;
  }
  if (!isPlainObject(node) || typeof node.type !== "string") return;
  if (typeof node.pieceType === "string") add({ id: node.pieceType, kind: "piece", composition: false, pointer: `${pointer}/pieceType` });
  if (Array.isArray(node.types) && node.type === "pieceType") node.types.forEach((t, i) => typeof t === "string" && add({ id: t, kind: "piece", composition: false, pointer: `${pointer}/types/${i}` }));
  if (typeof node.effect === "string") add({ id: node.effect, kind: "effect", composition: false, pointer: `${pointer}/effect` });
  if (node.type === "ref" && typeof node.condition === "string") add({ id: node.condition, kind: "condition", composition: true, pointer: `${pointer}/condition` });
  if (node.type === "deadPosition" && typeof node.definition === "string") add({ id: node.definition, kind: "condition", composition: true, pointer: `${pointer}/definition` });
  for (const k of ["conditions", "condition"]) if (node[k] !== undefined && typeof node[k] !== "string") collectConditionRefs(node[k], `${pointer}/${k}`, add);
}

function detectCompositionCycles(entries: Map<string, DefinitionEntry>): void {
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const visit = (id: string) => {
    const s = state.get(id);
    if (s === 2) return;
    if (s === 1) {
      const cycle = [...stack.slice(stack.indexOf(id)), id];
      for (const cid of new Set(cycle)) {
        const ce = entries.get(cid);
        if (ce && !ce.diagnostics.some((d) => d.code === "content.circular-reference")) {
          ce.status = "invalid";
          ce.diagnostics.push({ severity: "error", code: "content.circular-reference", message: `Circular reference: ${cycle.join(" → ")}.`, relatedIds: cycle });
        }
      }
      return;
    }
    const e = entries.get(id);
    if (!e) return;
    state.set(id, 1);
    stack.push(id);
    for (const r of e.references) if (r.composition) visit(r.id);
    stack.pop();
    state.set(id, 2);
  };
  for (const id of entries.keys()) visit(id);
}

function subFs(fs: ContentFileSystem, folder: string): ContentFileSystem {
  return new SubFileSystem(fs, folder);
}

export { CURRENT_SCHEMA_VERSION, joinPath };

/** Folder names that imply a definition kind (the conventional plural, the kind itself, and aliases). */
const FOLDER_KINDS: Record<string, DefinitionKind> = (() => {
  const m: Record<string, DefinitionKind> = { bots: "bot_profile" };
  for (const [kind, folder] of Object.entries(KIND_FOLDERS) as [DefinitionKind, string][]) {
    m[folder] = kind;
    m[kind] = kind;
  }
  return m;
})();

/** Edit distance (small strings: folder names). */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
}

/**
 * Where a definition is stored, checked against its kind: inside its kind's folder (at any depth,
 * e.g. "abilities/combat/x.json") is right; another kind's folder, a misspelt or unknown folder,
 * or the pack root is reported with the folder to use. (Ids decide the kind, so such files still
 * load — which is why the mistake went unnoticed before.)
 */
export function folderProblem(file: string, kind: DefinitionKind): { code: string; message: string } | null {
  const parts = file.replace(/\\/g, "/").split("/").slice(0, -1);
  const want = KIND_FOLDERS[kind];
  const kinds = parts.map((p) => FOLDER_KINDS[p]);
  if (kinds.includes(kind)) return null;
  const other = parts.find((p) => FOLDER_KINDS[p] && FOLDER_KINDS[p] !== kind);
  if (other) return { code: "content.folder-kind", message: `This ${kind} is stored in "${other}/", the folder of ${FOLDER_KINDS[other]} definitions. Move it to "${want}/" (subfolders inside it are fine).` };
  if (!parts.length) return { code: "content.folder-missing", message: `This ${kind} is stored at the top of the pack. Move it to "${want}/" (subfolders inside it are fine).` };
  const top = parts[0]!;
  const near = Object.values(KIND_FOLDERS).filter((f) => distance(top.toLowerCase(), f) <= Math.max(2, Math.floor(f.length / 4))).sort((a, b) => distance(top, a) - distance(top, b))[0];
  return { code: "content.folder-unknown", message: `"${top}/" is not a content folder${near ? ` (did you mean "${near}/"?)` : ""}. This ${kind} belongs in "${want}/" (subfolders inside it are fine).` };
}

/**
 * Generated identifier for a definition without an explicit id (predictable: same file → same id).
 * The kind comes from the nearest kind folder in the path; the rest of the path names it:
 * "pieces/fairy/amazon.json" in pack "mine" → "mine:piece/fairy/amazon".
 */
export function generateId(packId: string, file: string): { id: string } | { error: string } {
  const parts = file.replace(/\\/g, "/").split("/");
  const name = parts.pop()!;
  if (!name.endsWith(".json")) return { error: "only .json files are definitions." };
  const i = parts.map((p) => FOLDER_KINDS[p]).findIndex(Boolean);
  if (i < 0) return { error: "the file is not inside a kind folder." };
  const kind = FOLDER_KINDS[parts[i]!]!;
  // File and folder names become id segments: lower case, other characters as "_" ("Ghost Rook-2.json" → "ghost_rook_2").
  const seg = (x: string) => x.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9_]+/g, "_") || "_";
  const path = [...parts.slice(i + 1), name.slice(0, -5)].map(seg).join("/");
  const id = `${packId}:${kind}/${path}`;
  if (!parseId(id)) return { error: `"${id}" would not be a valid identifier (use lowercase letters, digits and _ in folder and file names).` };
  return { id };
}

const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", wav: "audio/wav", ogg: "audio/ogg", mp3: "audio/mpeg" };

/**
 * Reads an asset's `file` (relative to the asset definition's folder, or to the pack root when it
 * starts with "/"). SVG files are inlined as markup; other images/sounds become base64 data URLs.
 */
async function loadAssetFile(pack: PackInfo, defFile: string, ref: string): Promise<{ data: string } | { error: string }> {
  const dir = defFile.includes("/") ? defFile.slice(0, defFile.lastIndexOf("/")) : "";
  const parts = (ref.startsWith("/") ? ref.slice(1) : dir ? `${dir}/${ref}` : ref).split("/");
  const norm: string[] = [];
  for (const p of parts) {
    if (p === "..") norm.pop();
    else if (p && p !== ".") norm.push(p);
  }
  const path = norm.join("/");
  const ext = path.split(".").pop()!.toLowerCase();
  try {
    if (ext === "svg") return { data: await pack.fs.readText(path) };
    const mime = IMAGE_TYPES[ext];
    if (!mime) return { error: `Asset file "${ref}": unsupported type .${ext} (use svg, png, jpg, gif, webp, wav, ogg or mp3).` };
    const fs = pack.fs as ContentFileSystem & { readBase64?(p: string): Promise<string> };
    const b64 = fs.readBase64 ? await fs.readBase64(path) : (await pack.fs.readText(path)).trim();
    if (!/^[A-Za-z0-9+/=\s]+$/.test(b64)) return { error: `Asset file "${ref}" could not be read as binary on this platform.` };
    return { data: `data:${mime};base64,${b64.replace(/\s/g, "")}` };
  } catch {
    return { error: `Asset file "${ref}" was not found (looked for "${path}" in the pack).` };
  }
}
