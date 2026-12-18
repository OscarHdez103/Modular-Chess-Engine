/**
 * The pack-authoring knowledge (Phase 7B), generated from the application itself: definition
 * schemas, primitive registries, conditions, expression operators, bindings per context, object
 * facts, events, loaded packs and example definitions. Both AI-authoring systems use it — the
 * downloadable reference is rendered from it (reference.ts) and the in-app assistant retrieves
 * from it (retrieval.ts) — and both validate with the application's own loader (validate.ts).
 * Nothing here is written by hand except the short conventions in `GUIDE`, which describe the
 * format itself; a test fails when the shipped reference differs from a fresh generation.
 */
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { DEFINITION_KINDS, KIND_FOLDERS, type DefinitionKind } from "../core/ids.js";
import type { JsonObject } from "../core/json.js";
import type { ContentRegistry } from "../content/registry.js";
import { CURRENT_SCHEMA_VERSION } from "../content/schema/common.js";
import { DEFINITION_SCHEMAS, manifestSchema } from "../content/schema/definitions.js";
import { FIELD_CATALOG } from "../expressions/catalog.js";
import { T, typeToString } from "../expressions/types.js";
import { EVENT_ALIASES } from "../events/catalog.js";
import type { Registries } from "../runtime/bootstrap.js";

/** Version of this knowledge format (bumped when its shape changes). */
export const KNOWLEDGE_FORMAT = 1 as const;
/** Application version the knowledge describes (kept in step with package.json by a test). */
export const APP_VERSION = "0.1.0";

export interface FieldDoc {
  /** Dotted path ("appearance.colors.light"; "[]" for list items, "{}" for free keys). */
  path: string;
  type: string;
  required?: boolean;
  description?: string;
  default?: unknown;
  values?: unknown[];
  /** Holds the id of a definition of this kind. */
  ref?: string;
  /** Accepts an expression of this type (or a literal). */
  expression?: string;
  /** Expression context (bindings) for this subtree. */
  context?: string;
  /** A condition (shorthand objects or a boolean expression). */
  condition?: boolean;
  /** A primitive of this category (object with "type"). */
  primitive?: string;
  /** Extra literal values accepted besides the expression type. */
  literals?: unknown[];
  examples?: unknown[];
}

export interface KindDoc {
  kind: DefinitionKind;
  folder: string;
  title: string;
  description: string;
  fields: FieldDoc[];
  /** Ids of example definitions of this kind (full JSON in `examples`). */
  examples: string[];
}

export interface PrimitiveDoc {
  type: string;
  description: string;
  group?: string;
  status?: string;
  fields: FieldDoc[];
  example?: unknown;
}

export interface OperatorDoc {
  op: string;
  category: string;
  purity: string;
  description: string;
  params: { name: string; kind: string; type: string; required: boolean; description: string; default?: unknown }[];
  returns: string;
  example?: unknown;
}

export interface EventDoc {
  type: string;
  description: string;
  payload: Record<string, string>;
  hasBefore: boolean;
  cancellable: boolean;
  modifiable: string[];
}

export interface PackDoc {
  id: string;
  name: string;
  version: string;
  builtin: boolean;
  description: string;
  dependencies: Record<string, string>;
  definitions: { id: string; kind: string; name: string; description?: string; tags?: string[] }[];
}

export interface ExampleDoc {
  id: string;
  kind: string;
  pack: string;
  /** As written in the pack (inheritance unresolved). */
  json: JsonObject;
}

export interface Knowledge {
  format: "modular-chess/authoring-knowledge";
  version: typeof KNOWLEDGE_FORMAT;
  app: { version: string; schemaVersion: number };
  /** sha-256 of everything else: two generations with the same fingerprint describe the same app. */
  fingerprint: string;
  guide: typeof GUIDE;
  manifest: FieldDoc[];
  kinds: KindDoc[];
  primitives: Record<string, PrimitiveDoc[]>;
  conditions: PrimitiveDoc[];
  operators: OperatorDoc[];
  contexts: { name: string; description: string; purity: string; bindings: Record<string, string> }[];
  facts: Record<string, { name: string; type: string; description: string }[]>;
  events: EventDoc[];
  eventAliases: Record<string, { type: string; timing: string }>;
  packs: PackDoc[];
  examples: ExampleDoc[];
  /** Every listed definition as written (only with `full`: the in-app assistant's retrieval). */
  fullDefinitions?: Record<string, JsonObject>;
}

/** Conventions of the format itself (short, stable; everything else is generated). */
export const GUIDE = {
  pack: [
    "A content pack is a folder with a manifest.json (fields below) and definition files (*.json). Each definition goes in its kind's folder (the Folder column of section 3, e.g. abilities/, pieces/, gamemodes/), optionally in subfolders inside it (pieces/fairy/dragon.json). Misspelt or wrong folders (e.g. \"abilitys/\") are reported as warnings: fix them.",
    'Every definition has "schemaVersion": 1, an "id" of the form "<pack id>:<kind>/<path>" (lower case letters, digits, _ / -), a "name", and optionally "description", "tags", "author", "extends", "comment". A pack may only define ids in its own namespace.',
    'Referencing another pack\'s definitions (e.g. "standard:piece/rook") requires that pack in the manifest\'s "dependencies" (e.g. { "standard": "^1.0.0" }).',
    'Inheritance: "extends": "<id of the same kind>" copies that definition; your properties override it. Objects merge recursively, lists replace, and { "$delete": true } removes an inherited property.',
    "If id is omitted it is generated from the file path: pieces/dragon.json in pack mypack becomes mypack:piece/dragon. Give explicit ids anyway.",
    "Built-in packs (standard, examples, challenges) are read-only: extend or reference them, never edit them.",
  ],
  expressions: [
    'Wherever a field accepts an expression (marked "expression of <type>"), write a literal, a reference "$name.field.field" (e.g. "$piece.owner", "$state.ply"; "$$x" is the literal string "$x"), an operation { "op": "<operator>", …parameters }, or a list/object whose values are expressions.',
    "Which $names exist depends on the expression's context (see Contexts). Fields of objects ($piece.x, $cell.x, …) are listed under Facts. Expressions are type-checked when the pack loads.",
    "Random operators are only allowed in effectful contexts (triggers, actions, initial values), never in movement rules or conditions.",
  ],
  conditions: [
    'A condition is a boolean expression, or a condition object { "type": "<condition type>", … } from the Conditions list (e.g. { "type": "pieceType", "pieceType": "standard:piece/pawn" }), or a list of them (all must hold), or { "type": "expression", "value": <boolean expression> }.',
  ],
  workflow: [
    "1. Decide which definitions you need (usually a gamemode that extends standard:gamemode/classic, plus new pieces, rulesets, triggers, effects…). Reuse built-in definitions by id or with extends wherever possible.",
    "2. Write the manifest and the definition files. Use only kinds, fields, primitive types, condition types, operators, bindings and events listed in this reference: anything else is rejected.",
    "3. Validate — this step is required, never skip it: run `node mc-validate.mjs <pack folder | pack.zip | pack.json> --strict`, read every reported line (each has the file and the JSON pointer), fix every error and warning, and run it again; repeat until it prints VALID with no warnings. If you cannot run programs, ask the user to run it and send you the output. Never deliver a pack you have not seen validate.",
    "4. Import into Modular Chess: Content packs → Import pack (a .zip, an .mcpack archive or the JSON bundle), then play it or open it in the editor. The validator and the app give the same verdict.",
  ],
  bundle: [
    'Instead of a folder you can give the validator a single JSON bundle: { "files": { "manifest.json": { … }, "pieces/dragon.json": { … }, … } } (file path → file content as JSON). The app imports the same bundle.',
  ],
};

type Schema = Record<string, unknown>;

const clean = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Short type text of a schema node. */
function typeText(s: Schema): string {
  if (s["x-ref"]) return `${String((s["x-ref"] as { kind: string }).kind)} id`;
  if (s["x-expression"] !== undefined) return `expression of ${String(s["x-expression"])}`;
  if (s["x-condition"] || s["x-condition-body"]) return "condition";
  if (s["x-primitive"]) return `${String(s["x-primitive"])} primitive`;
  if (s.const !== undefined) return JSON.stringify(s.const);
  if (Array.isArray(s.enum)) return s.enum.map((x) => JSON.stringify(x)).join(" | ");
  const alts = (s.anyOf ?? s.oneOf) as Schema[] | undefined;
  if (alts) {
    if (alts.every((a) => a.const !== undefined)) return alts.map((a) => JSON.stringify(a.const)).join(" | ");
    return alts.map(typeText).join(" | ");
  }
  if (s.type === "array") {
    if (Array.isArray(s.items)) return `[${(s.items as Schema[]).map(typeText).join(", ")}]`;
    if (Array.isArray(s.prefixItems)) return `[${(s.prefixItems as Schema[]).map(typeText).join(", ")}]`;
    return `list of ${s.items ? typeText(s.items as Schema) : "any"}`;
  }
  if (s.type === "object" || s.properties) return s.properties ? "object" : s.additionalProperties && typeof s.additionalProperties === "object" ? `map of ${typeText(s.additionalProperties as Schema)}` : "object";
  if (Array.isArray(s.type)) return (s.type as string[]).join(" | ");
  if (typeof s.type === "string") return s.type === "integer" && (s.minimum !== undefined || s.maximum !== undefined) ? `integer ${range(s)}` : s.type === "number" && (s.minimum !== undefined || s.maximum !== undefined) ? `number ${range(s)}` : s.type;
  return "any";
}
const range = (s: Schema) => `(${s.minimum ?? "…"}–${s.maximum ?? "…"})`;

/** Flattens a schema into field docs (depth-limited; primitives and expressions are not expanded). */
export function fieldDocs(schema: Schema, prefix = "", depth = 0, out: FieldDoc[] = [], requiredHere?: boolean): FieldDoc[] {
  const props = schema.properties as Record<string, Schema> | undefined;
  const req = new Set((schema.required as string[] | undefined) ?? []);
  if (prefix) {
    const d: FieldDoc = { path: prefix, type: typeText(schema) };
    if (requiredHere) d.required = true;
    if (typeof schema.description === "string") d.description = schema.description;
    if (schema.default !== undefined) d.default = schema.default;
    const alts = (schema.anyOf ?? schema.oneOf) as Schema[] | undefined;
    if (Array.isArray(schema.enum)) d.values = schema.enum as unknown[];
    else if (alts?.every((a) => a.const !== undefined)) d.values = alts.map((a) => a.const);
    if (schema["x-ref"]) d.ref = String((schema["x-ref"] as { kind: string }).kind);
    if (schema["x-expression"] !== undefined) d.expression = String(schema["x-expression"]);
    if (typeof schema["x-context"] === "string") d.context = schema["x-context"];
    if (schema["x-condition"] || schema["x-condition-body"]) d.condition = true;
    if (schema["x-primitive"]) d.primitive = String(schema["x-primitive"]);
    if (Array.isArray(schema["x-literals"])) d.literals = schema["x-literals"] as unknown[];
    if (Array.isArray(schema.examples)) d.examples = schema.examples as unknown[];
    out.push(d);
  }
  if (depth > 6 || schema["x-primitive"] || schema["x-expression"] !== undefined || schema["x-condition"]) return out;
  if (props) for (const [k, v] of Object.entries(props)) fieldDocs(v, prefix ? `${prefix}.${k}` : k, depth + 1, out, req.has(k));
  if (schema.type === "array" && schema.items && !Array.isArray(schema.items)) {
    const it = schema.items as Schema;
    if (it.properties || it.anyOf || it.oneOf) fieldDocs(it, `${prefix}[]`, depth + 1, out);
  }
  const alts = (schema.anyOf ?? schema.oneOf) as Schema[] | undefined;
  if (alts) for (const a of alts) if (a.properties) for (const [k, v] of Object.entries(a.properties as Record<string, Schema>)) {
    if (!out.some((f) => f.path === `${prefix}.${k}`)) fieldDocs(v, `${prefix}.${k}`, depth + 1, out, ((a.required as string[] | undefined) ?? []).includes(k));
  }
  if (schema.additionalProperties && typeof schema.additionalProperties === "object" && (schema.additionalProperties as Schema).properties) fieldDocs(schema.additionalProperties as Schema, `${prefix}.{}`, depth + 1, out);
  return out;
}

/** Example definitions shown per kind: these first when they exist, then the smallest ones. */
const PREFERRED_EXAMPLES = [
  "standard:piece/knight", "standard:piece/pawn", "examples:piece/archbishop", "standard:gamemode/classic", "examples:gamemode/king_capture", "challenges:gamemode/sniper_bishops",
  "standard:ruleset/victory", "challenges:ruleset/crumbling_board", "challenges:trigger/swamp", "challenges:trigger/crumbling_cell", "challenges:effect/stuck", "challenges:ability/open_horse",
  "examples:action/explode", "examples:visual/explosion", "challenges:cell_appearance/crumbled", "challenges:board/swamps", "challenges:starting_board/swamps",
];

const API_STUB = { typeOf: () => T.any, typesOf: () => [], literal: () => undefined, fact: () => undefined } as unknown;

export interface KnowledgeOptions {
  /** Only these packs' definitions are listed (default: all loaded packs). */
  packs?: (id: string, builtin: boolean) => boolean;
  /** Example definitions per kind (default 2). */
  examplesPerKind?: number;
  /** Include every listed definition's JSON (fullDefinitions). */
  full?: boolean;
}

/** Builds the knowledge from the registries and the loaded content. */
export function buildKnowledge(reg: Registries, content: ContentRegistry, o: KnowledgeOptions = {}): Knowledge {
  const kinds: KindDoc[] = DEFINITION_KINDS.map((kind) => {
    const s = clean(DEFINITION_SCHEMAS[kind]) as Schema;
    return { kind, folder: KIND_FOLDERS[kind], title: String(s.title ?? kind), description: String(s.description ?? ""), fields: fieldDocs(s), examples: [] };
  });
  const primitives: Record<string, PrimitiveDoc[]> = {};
  for (const c of reg.extensions.categories()) {
    primitives[c] = reg.extensions
      .primitiveTypes(c)
      .map((p) => ({ type: p.type, description: p.description, ...(p.category ? { group: p.category } : {}), ...(p.status && p.status !== "implemented" ? { status: p.status } : {}), fields: fieldDocs(clean(p.schema) as Schema).filter((f) => f.path !== "type"), ...(p.example !== undefined ? { example: clean(p.example) } : {}) }))
      .sort((a, b) => a.type.localeCompare(b.type));
  }
  const conditions: PrimitiveDoc[] = reg.conditions
    .list()
    .map((c) => ({ type: c.type, description: c.description, group: c.category, fields: fieldDocs(clean(c.schema) as Schema).filter((f) => f.path !== "type"), ...(c.example ? { example: clean(c.example) } : {}) }))
    .sort((a, b) => a.type.localeCompare(b.type));
  const operators: OperatorDoc[] = reg.operators
    .list()
    .filter((op) => !op.deprecated)
    .map((op) => {
      let returns = "any";
      try {
        returns = typeToString(op.result(API_STUB as never));
      } catch {
        /* depends on its arguments */
      }
      return {
        op: op.op,
        category: op.category,
        purity: op.purity,
        description: op.description,
        params: Object.entries(op.params).map(([name, p]) => ({ name, kind: p.kind, type: "type" in p ? typeToString(p.type) : "schema" in p ? typeText(clean(p.schema)) : "any", required: !!p.required, description: p.description, ...("default" in p && p.default !== undefined ? { default: p.default } : {}) })),
        returns,
        ...(op.example !== undefined ? { example: clean(op.example) } : {}),
      };
    })
    .sort((a, b) => a.category.localeCompare(b.category) || a.op.localeCompare(b.op));
  const contexts = reg.extensions
    .contextList()
    .map((c) => ({ name: c.name, description: c.description, purity: c.purity, bindings: Object.fromEntries(Object.entries(c.bindings).map(([k, t]) => [k, typeToString(t)])) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const facts = Object.fromEntries(Object.entries(FIELD_CATALOG).map(([obj, fs]) => [obj, Object.entries(fs).map(([name, f]) => ({ name, type: typeToString(f.type), description: f.description }))]));
  const events = reg.events.list().map((e) => ({ type: e.type, description: e.description, payload: e.payload, hasBefore: e.hasBefore, cancellable: e.cancellable, modifiable: e.modifiable }));

  // Packs and their definitions (what can be referenced / extended).
  const wanted = (id: string, builtin: boolean) => (o.packs ? o.packs(id, builtin) : true);
  const packs: PackDoc[] = [...content.packs.values()]
    .filter((p) => p.status === "loaded" && wanted(p.id, p.builtin))
    .sort((a, b) => Number(b.builtin) - Number(a.builtin) || a.id.localeCompare(b.id))
    .map((p) => ({
      id: p.id,
      name: String(p.manifest?.name ?? p.id),
      version: String(p.manifest?.version ?? "1.0.0"),
      builtin: p.builtin,
      description: String((p.manifest as { description?: string } | null)?.description ?? ""),
      dependencies: ((p.manifest as { dependencies?: Record<string, string> } | null)?.dependencies ?? {}) as Record<string, string>,
      definitions: content
        .list()
        .filter((e) => e.packId === p.id && e.status === "valid")
        .sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id))
        .map((e) => ({ id: e.id, kind: e.kind, name: String(e.raw.name ?? e.id), ...(typeof e.raw.description === "string" && e.raw.description ? { description: e.raw.description } : {}), ...(Array.isArray(e.raw.tags) && e.raw.tags.length ? { tags: e.raw.tags as string[] } : {}) })),
    }));

  // Examples: valid definitions as written, preferred ones first, then the smallest of each kind.
  const per = o.examplesPerKind ?? 2;
  const examples: ExampleDoc[] = [];
  const valid = content.list().filter((e) => e.status === "valid" && wanted(e.packId, e.builtin));
  for (const k of kinds) {
    const ofKind = valid.filter((e) => e.kind === k.kind);
    const size = (e: (typeof ofKind)[number]) => JSON.stringify(e.raw).length;
    const picked = [...ofKind.filter((e) => PREFERRED_EXAMPLES.includes(e.id)).sort((a, b) => PREFERRED_EXAMPLES.indexOf(a.id) - PREFERRED_EXAMPLES.indexOf(b.id)), ...ofKind.filter((e) => !PREFERRED_EXAMPLES.includes(e.id) && size(e) > 120 && size(e) < 2500).sort((a, b) => size(a) - size(b) || a.id.localeCompare(b.id))].slice(0, per);
    for (const e of picked) examples.push({ id: e.id, kind: e.kind, pack: e.packId, json: clean(e.raw) });
    k.examples = picked.map((e) => e.id);
  }

  const body = {
    format: "modular-chess/authoring-knowledge" as const,
    version: KNOWLEDGE_FORMAT,
    app: { version: APP_VERSION, schemaVersion: CURRENT_SCHEMA_VERSION },
    guide: GUIDE,
    manifest: fieldDocs(clean(manifestSchema) as Schema),
    kinds,
    primitives,
    conditions,
    operators,
    contexts,
    facts,
    events,
    eventAliases: EVENT_ALIASES,
    packs,
    examples,
  };
  const fingerprint = bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(body)))).slice(0, 16);
  const full = o.full ? { fullDefinitions: Object.fromEntries(valid.map((e) => [e.id, clean(e.raw)])) } : {};
  return { ...body, fingerprint, ...full };
}
