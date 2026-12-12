/**
 * Monaco (raw JSON editor) set-up, loaded on demand: JSON language with the definition schemas,
 * reference suggestions (ids of the referenced kind), primitive type suggestions, the app's colours.
 */
import { suggestable } from "./hidden-packs.js";
import * as monaco from "monaco-editor/esm/vs/editor/editor.api.js";
import "monaco-editor/esm/vs/editor/editor.all.js";
import "monaco-editor/esm/vs/language/json/monaco.contribution.js";
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker.js?worker";
import JsonWorker from "monaco-editor/esm/vs/language/json/json.worker.js?worker";
import type { DefinitionKind } from "../../core/ids.js";
import type { ContentRegistry } from "../../content/registry.js";
import type { ContentExtensions } from "../../content/extensions.js";
import { DEFINITION_SCHEMAS } from "../../content/schema/definitions.js";

(globalThis as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = {
  getWorker: (_: string, label: string) => (label === "json" ? new JsonWorker() : new EditorWorker()),
};

monaco.editor.defineTheme("mc-dark", {
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "string.key.json", foreground: "9cdcfe" },
    { token: "string.value.json", foreground: "b5d88a" },
    { token: "number", foreground: "f0c674" },
    { token: "keyword.json", foreground: "e6a04a" },
  ],
  colors: { "editor.background": "#1f1e1c", "editorGutter.background": "#1f1e1c", "editor.lineHighlightBackground": "#2b2926", "editorLineNumber.foreground": "#6b6760" },
});

/** Definition schema of a kind, annotated for completion: reference ids and primitive types as examples. */
export function editorSchema(kind: DefinitionKind, registry: ContentRegistry, ext: ContentExtensions): unknown {
  const ids = new Map<string, string[]>();
  const idsOf = (k: string) => {
    if (!ids.has(k)) ids.set(k, registry.list(k as DefinitionKind).map((e) => e.id).filter(suggestable).slice(0, 300));
    return ids.get(k)!;
  };
  // Primitives nest (an "if" action holds actions): each category is expanded once per branch.
  const expanding = new Set<string>();
  const walk = (n: unknown): unknown => {
    if (Array.isArray(n)) return n.map(walk);
    if (!n || typeof n !== "object") return n;
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(n)) o[k] = walk(v);
    const ref = (n as { "x-ref"?: { kind: string } })["x-ref"];
    if (ref) o.examples = idsOf(ref.kind);
    const prim = (n as { "x-primitive"?: string })["x-primitive"];
    if (prim) {
      const types = ext.primitiveTypes(prim);
      o.properties = { ...(o.properties as object), type: { type: "string", description: `${prim} primitive`, examples: types.map((t) => t.type) } };
      // Each primitive type's own fields, for completion once "type" is chosen (not again inside itself).
      if (!expanding.has(prim)) {
        expanding.add(prim);
        o.anyOf = types.map((t) => walk({ ...t.schema, description: t.description }));
        expanding.delete(prim);
      }
      delete o.required;
    }
    return o;
  };
  return walk(JSON.parse(JSON.stringify(DEFINITION_SCHEMAS[kind])));
}

/** Registers the schema for one document URI (replacing that URI's previous registration). */
const registered = new Map<string, unknown>();
export function setDocSchema(uri: string, schema: unknown): void {
  registered.set(uri, schema);
  monaco.languages.json.jsonDefaults.setDiagnosticsOptions({
    validate: true,
    allowComments: false,
    enableSchemaRequest: false,
    schemaValidation: "warning",
    schemas: [...registered].map(([u, s], i) => ({ uri: `mc://schema/${i}/${encodeURIComponent(u)}`, fileMatch: [u], schema: s as object })),
  });
}

export { monaco };
