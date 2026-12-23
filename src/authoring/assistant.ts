/**
 * The in-app AI pack creator's core, independent of the model runtime (llama.cpp in the desktop
 * app, an OpenAI-compatible local server, or a scripted backend in tests):
 *
 *   request → (plan: which sections it needs) → retrieve reference + examples from the knowledge
 *   → the model writes files as JSON → deterministic fixes (ids, folders, schemaVersion,
 *   dependencies, manifest) → the app's own validation (validate.ts, incl. playing the gamemodes)
 *   → on errors the model is shown them and writes the files again, up to `attempts` times.
 *
 * A proposal is only called valid when the real validation passed. Nothing is written here:
 * applying, rejecting and undoing are the caller's (see the AI screen), which never touches
 * built-in packs and never overwrites a file without showing the change first.
 */
import { KIND_FOLDERS, parseId, type DefinitionKind } from "../core/ids.js";
import type { ArchivedPack } from "../persistence/archive.js";
import type { Knowledge } from "./knowledge.js";
import { cleanPath, fixIdSpelling, fixReferences, repairDefinition } from "./repairs.js";
import { catalogue, retrieve, type Plan } from "./retrieval.js";
import { validatePacks, type ValidationEnv, type ValidationProblem, type ValidationReport } from "./validate.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface GenerateOptions {
  messages: ChatMessage[];
  maxTokens: number;
  temperature: number;
  json: boolean;
  signal: AbortSignal;
  onText?: (text: string, tokens: number) => void;
}

/** A model runtime. */
export interface LlmBackend {
  readonly label: string;
  generate(o: GenerateOptions): Promise<string>;
}

export interface AssistantTarget {
  packId: string;
  /** Display name for a new pack. */
  name: string;
  /** Current files of the pack (empty for a new pack). */
  files: Record<string, string>;
  isNew: boolean;
}

export interface Proposal {
  summary: string;
  /** An answer to a question (no files changed). */
  answer?: string;
  /** Files written or changed (path → text), relative to the pack. */
  files: Record<string, string>;
  /** Those files before this request (null = new file), for the review's diff. */
  before: Record<string, string | null>;
  deleted: string[];
  /** The whole pack after the proposal (what validation checked). */
  merged: Record<string, string>;
  report: Omit<ValidationReport, "runtime" | "registry">;
  valid: boolean;
  attempts: number;
  /** Fixes applied without the model (ids, folders, dependencies…). */
  autoFixes: string[];
}

export type Stage =
  | { stage: "planning" }
  | { stage: "writing"; attempt: number; of: number; tokens: number; text: string }
  | { stage: "validating"; attempt: number; of: number }
  | { stage: "fixing"; attempt: number; of: number; errors: number };

export interface AssistantOptions {
  backend: LlmBackend;
  knowledge: Knowledge;
  env: ValidationEnv;
  target: AssistantTarget;
  attempts?: number;
  maxTokens?: number;
  temperature?: number;
  /** Context window of the model in tokens (sizes the reference excerpt). */
  contextTokens?: number;
  plan?: boolean;
}

/** First JSON object in a model's answer (tolerates code fences and text around it). */
export function extractJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "");
  const start = t.indexOf("{");
  if (start < 0) throw new Error("The answer contains no JSON object");
  let depth = 0;
  let inStr = false;
  for (let i = start; i < t.length; i++) {
    const c = t[i]!;
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return JSON.parse(t.slice(start, i + 1));
  }
  throw new Error("The answer's JSON is incomplete (the model may have run out of tokens: raise “Answer length”)");
}

const FOLDER_KIND = new Map(Object.entries(KIND_FOLDERS).map(([k, f]) => [f, k as DefinitionKind]));
const slug = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9_/-]+/g, "_").replace(/^_+|_+$/g, "") || "item";

/**
 * Fixes what a model commonly gets wrong but has one right answer: the pack namespace of ids,
 * missing schemaVersion/id/name, files outside their kind's folder, references to the pack's own
 * ids under another namespace, missing dependencies and the manifest. Returns the fixes made.
 */
export function normalisePack(packId: string, name: string, files: Record<string, unknown>, known: Map<string, string>): { files: Record<string, string>; fixes: string[] } {
  const fixes: string[] = [];
  const out: Record<string, unknown> = {};
  const renames = new Map<string, string>();
  for (const [rawPath, content] of Object.entries(files)) {
    let p = cleanPath(rawPath, packId);
    if (!p.endsWith(".json")) p += ".json";
    if (p !== rawPath && p !== `${rawPath}.json`) fixes.push(`file "${rawPath}" → "${p}"`);
    let v: unknown = content;
    if (typeof v === "string") {
      try {
        v = JSON.parse(v);
      } catch {
        out[p] = content;
        continue;
      }
    }
    if (p === "manifest.json" || !v || typeof v !== "object" || Array.isArray(v)) {
      out[p] = v;
      continue;
    }
    const d = v as Record<string, unknown>;
    if (typeof d.id === "string") {
      const spelled = fixIdSpelling(d.id);
      if (spelled) {
        renames.set(d.id, spelled);
        d.id = spelled;
      }
    }
    const folder = p.split("/")[0]!;
    let kind: DefinitionKind | undefined;
    const parsed = typeof d.id === "string" ? parseId(d.id) : null;
    if (parsed) kind = parsed.kind;
    kind ??= FOLDER_KIND.get(folder);
    if (!kind && typeof d.kind === "string" && d.kind in KIND_FOLDERS) kind = d.kind as DefinitionKind;
    if (d.schemaVersion === undefined) {
      d.schemaVersion = 1;
      fixes.push(`${p}: added "schemaVersion": 1`);
    }
    if (kind) {
      const base = slug(parsed?.path ?? p.split("/").slice(FOLDER_KIND.has(folder) ? 1 : 0).join("/").replace(/\.json$/, ""));
      const id = `${packId}:${kind}/${base}`;
      if (d.id !== id) {
        if (typeof d.id === "string") renames.set(d.id, id);
        fixes.push(`${p}: id ${typeof d.id === "string" ? `"${d.id}" → ` : ""}"${id}"`);
        d.id = id;
      }
      const want = `${KIND_FOLDERS[kind]}/${base}.json`;
      if (p !== want) {
        fixes.push(`moved ${p} → ${want}`);
        p = want;
      }
      if (d.kind === kind) delete d.kind;
      repairDefinition(kind, d, p, fixes);
    }
    if (typeof d.name !== "string" || !d.name) {
      d.name = String(p.split("/").pop()!.replace(/\.json$/, "").replace(/_/g, " ")).replace(/^./, (c) => c.toUpperCase());
      fixes.push(`${p}: added a name`);
    }
    out[p] = d;
  }
  // References to the pack's own definitions written with another namespace / old id.
  const replaceRefs = (x: unknown): unknown => {
    if (typeof x === "string") {
      let y = x;
      for (let i = 0; i < 3 && renames.has(y); i++) y = renames.get(y)!;
      return y;
    }
    if (Array.isArray(x)) return x.map(replaceRefs);
    if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, replaceRefs(v)]));
    return x;
  };
  if (renames.size) for (const p of Object.keys(out)) out[p] = replaceRefs(out[p]);
  // Identifiers written with the folder name instead of the kind ("standard:gamemodes/classic").
  for (const p of Object.keys(out)) if (p !== "manifest.json" && out[p] && typeof out[p] === "object") out[p] = fixReferences(out[p], fixes, p);
  // Dependencies: every namespace referenced, at the version it is installed in.
  const namespaces = new Set<string>();
  const scan = (x: unknown) => {
    if (typeof x === "string") {
      const m = /^([a-z][a-z0-9_]*):[a-z_]+\//.exec(x);
      if (m && m[1] !== packId) namespaces.add(m[1]!);
    } else if (Array.isArray(x)) x.forEach(scan);
    else if (x && typeof x === "object") Object.values(x).forEach(scan);
  };
  for (const [p, v] of Object.entries(out)) if (p !== "manifest.json") scan(v);
  let manifest = (out["manifest.json"] as Record<string, unknown> | undefined) ?? null;
  if (!manifest || typeof manifest !== "object") {
    manifest = { schemaVersion: 1, id: packId, name, version: "1.0.0", engineVersion: ">=0.1.0 <1.0.0", dependencies: {} };
    fixes.push("added manifest.json");
  }
  if (manifest.id !== packId) {
    fixes.push(`manifest id "${String(manifest.id)}" → "${packId}"`);
    manifest.id = packId;
  }
  manifest.schemaVersion ??= 1;
  manifest.name ??= name;
  manifest.version ??= "1.0.0";
  manifest.engineVersion ??= ">=0.1.0 <1.0.0";
  const deps = { ...((manifest.dependencies as Record<string, string> | undefined) ?? {}) };
  for (const ns of namespaces) if (!deps[ns] && known.has(ns)) {
    deps[ns] = `^${known.get(ns)}`;
    fixes.push(`added dependency ${ns}`);
  }
  manifest.dependencies = deps;
  out["manifest.json"] = manifest;
  return { files: Object.fromEntries(Object.entries(out).map(([p, v]) => [p, typeof v === "string" ? v : JSON.stringify(v, null, 2) + "\n"])), fixes };
}

const problemText = (p: ValidationProblem) => `- ${p.severity.toUpperCase()} ${p.file ? `${p.file}${p.pointer ? ` at ${p.pointer}` : ""}` : p.pack ?? ""}: ${p.message}`;

/** The conversation with one pack: each request builds on the previous proposal (refinement). */
export class AuthoringAssistant {
  /** The pack as the next request sees it (the last proposal, or the target files). */
  base: Record<string, string>;
  /** Earlier requests and the summaries of their answers. */
  readonly turns: { request: string; summary: string; valid: boolean }[] = [];

  constructor(private readonly o: AssistantOptions) {
    this.base = { ...o.target.files };
  }

  get target(): AssistantTarget {
    return this.o.target;
  }

  /** Forget the last proposal (rejected): the next request starts from the given files again. */
  reset(files: Record<string, string>): void {
    this.base = { ...files };
  }

  private system(reference: string): string {
    const t = this.o.target;
    const folders = Object.entries(KIND_FOLDERS).map(([k, f]) => `${k} → ${f}/`).join(", ");
    return [
      "You write content packs for Modular Chess, a data-driven chess engine where every rule, piece, board and gamemode is JSON.",
      'Answer with ONE JSON object and nothing else: {"summary": "<one sentence>", "files": {"<path in the pack>": <file content as JSON>, ...}, "delete": ["<path>", ...]}',
      'If the user only asks a question (nothing to create or change), answer {"answer": "<your answer, plain text>"} with no files.',
      `The pack id is "${t.packId}". Every definition needs "schemaVersion": 1, "id": "${t.packId}:<kind>/<name>" and "name". Folders by kind: ${folders}.`,
      "Use ONLY the kinds, fields, primitive types, condition types, operators, bindings and events listed below. Never invent other names: the pack is checked by a validator and anything unknown is rejected.",
      'Reuse what exists: "extends" a definition of the same kind and change only what differs (e.g. a gamemode extending "standard:gamemode/classic" with other rulesets or starting boards; a piece extending "standard:piece/knight"), or reference ids directly.',
      "To add choices (clocks, starting boards, bots, opening books) or a switchable rule to an EXISTING gamemode without changing it, write a gamemode_extension, not a new gamemode.",
      "Give the complete content of every file you add or change; files you leave out stay as they are. A playable game needs a gamemode.",
      "",
      reference,
    ].join("\n");
  }

  private packText(files: Record<string, string>): string {
    const list = Object.entries(files);
    if (!list.length) return "The pack is new and empty.";
    return `Current files of the pack:\n${list.map(([p, t]) => `--- ${p}\n${t.length > 6000 ? `${t.slice(0, 6000)}\n…(truncated)` : t}`).join("\n")}`;
  }

  /** Runs one request to a proposal (valid or not); throws when cancelled. */
  async request(text: string, signal: AbortSignal, onStage: (s: Stage) => void = () => {}, extra: { context?: string } = {}): Promise<Proposal> {
    const o = this.o;
    const attempts = Math.max(1, o.attempts ?? 4);
    const maxTokens = o.maxTokens ?? 4096;
    const ctxChars = Math.max(6000, ((o.contextTokens ?? 16384) - maxTokens - 1500) * 3.2);
    const packChars = Math.min(ctxChars * 0.35, JSON.stringify(this.base).length);
    let plan: Plan | null = null;
    if (o.plan !== false) {
      onStage({ stage: "planning" });
      try {
        const raw = await o.backend.generate({
          messages: [
            { role: "system", content: `You plan a Modular Chess content pack. From these names only:\n${catalogue(o.knowledge)}\nAnswer with JSON {"kinds": [], "primitives": [], "conditions": [], "operators": [], "events": [], "reuse": [<ids of existing definitions to extend or reference>]} listing what the request needs.` },
            { role: "user", content: text },
          ],
          maxTokens: 400,
          temperature: 0.1,
          json: true,
          signal,
        });
        plan = extractJson(raw) as Plan;
      } catch (e) {
        if (signal.aborted) throw e;
        plan = null; // planning is a help, not a requirement
      }
    }
    const ref = retrieve(o.knowledge, text, plan, ctxChars - packChars, o.target.packId);
    const known = new Map(o.knowledge.packs.map((p) => [p.id, p.version]));
    const history = this.turns.slice(-3).map((t) => `Earlier request: ${t.request}\n(answered: ${t.summary})`).join("\n");
    const messages: ChatMessage[] = [
      { role: "system", content: this.system(ref.text) },
      { role: "user", content: `${this.packText(this.base)}${extra.context ? `\n\n${extra.context}` : ""}${history ? `\n\n${history}` : ""}\n\nRequest: ${text}` },
    ];
    let last = null as Proposal | null;
    // Repairs build on the previous attempt (the model resends only what it fixes).
    let working = { ...this.base };
    const fixes: string[] = [];
    for (let attempt = 1; attempt <= attempts; attempt++) {
      if (signal.aborted) throw new DOMException("cancelled", "AbortError");
      const raw = await o.backend.generate({ messages, maxTokens, temperature: o.temperature ?? 0.2, json: true, signal, onText: (t, n) => onStage({ stage: "writing", attempt, of: attempts, tokens: n, text: t }) });
      type Answer = { summary?: unknown; files?: unknown; delete?: unknown; answer?: unknown };
      let parsed = null as Answer | null;
      let parseError: string | null = null;
      try {
        parsed = extractJson(raw) as Answer | null;
        // A question answered: nothing to change or validate.
        if (parsed && typeof parsed.answer === "string" && (!parsed.files || (typeof parsed.files === "object" && !Object.keys(parsed.files as object).length))) {
          const okReport = { valid: true, packs: [], problems: [], gamemodes: [], summary: "No changes." };
          const p: Proposal = { summary: String(parsed.summary ?? "Answer"), answer: parsed.answer, files: {}, before: {}, deleted: [], merged: { ...this.base }, report: okReport, valid: true, attempts: attempt, autoFixes: [] };
          this.turns.push({ request: text, summary: `answered: ${parsed.answer.slice(0, 200)}`, valid: true });
          return p;
        }
        if (!parsed || typeof parsed.files !== "object" || parsed.files === null || Array.isArray(parsed.files)) throw new Error('The answer has no "files" object');
      } catch (e) {
        parseError = (e as Error).message;
      }
      if (!parsed || parseError) {
        messages.push({ role: "assistant", content: raw.slice(0, 4000) }, { role: "user", content: `That answer could not be used: ${parseError}. Answer again with exactly one JSON object {"summary": …, "files": {…}}.` });
        onStage({ stage: "fixing", attempt, of: attempts, errors: 1 });
        continue;
      }
      const deleted = Array.isArray(parsed.delete) ? parsed.delete.filter((x): x is string => typeof x === "string" && x !== "manifest.json") : [];
      const norm = normalisePack(o.target.packId, o.target.name, { ...Object.fromEntries(Object.entries(working).filter(([p]) => !deleted.includes(p))), ...(parsed.files as Record<string, unknown>) }, known);
      working = norm.files;
      for (const f of norm.fixes) if (!fixes.includes(f)) fixes.push(f);
      const changed = Object.fromEntries(Object.entries(norm.files).filter(([p, t]) => this.base[p] !== t));
      onStage({ stage: "validating", attempt, of: attempts });
      const pack: ArchivedPack = { id: o.target.packId, files: norm.files };
      const r = await validatePacks([pack], o.env);
      const { runtime: _r, registry: _g, ...report } = r;
      last = { summary: String(parsed.summary ?? "").slice(0, 300) || last?.summary || "Changes to the pack", files: changed, before: Object.fromEntries(Object.keys(changed).map((f) => [f, this.base[f] ?? null])), deleted: Object.keys(this.base).filter((p) => !(p in norm.files)), merged: norm.files, report, valid: r.valid, attempts: attempt, autoFixes: [...fixes] };
      if (r.valid) break;
      const errors = report.problems.filter((p) => p.severity === "error");
      onStage({ stage: "fixing", attempt, of: attempts, errors: errors.length });
      // Show the model what it wrote (after the automatic fixes) and exactly what is wrong.
      messages.push(
        { role: "assistant", content: JSON.stringify({ summary: last.summary, files: Object.fromEntries(Object.entries(changed).map(([p, t]) => [p, JSON.parse(t)])) }).slice(0, 12000) },
        { role: "user", content: `The validator rejected the pack:\n${errors.slice(0, 25).map(problemText).join("\n")}\nUse only names from the reference. Answer again with the complete JSON object (every file you add or change).` },
      );
    }
    if (!last) throw new Error("The model gave no usable answer");
    this.base = last.merged;
    this.turns.push({ request: text, summary: last.summary, valid: last.valid });
    return last;
  }
}
