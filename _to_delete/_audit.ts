import { Runtime } from "../src/runtime/bootstrap.js";
import { DEFINITION_SCHEMAS } from "../src/content/schema/definitions.js";
const r = new Runtime({ sources: [] }) as any;
const ops = r.registries.operators.list();
for (const o of ops) for (const [k, p] of Object.entries<any>(o.params)) {
  if (p.kind === "literal" && !p.refKind && !p.schema.enum && !["string", "boolean", "number", "integer"].includes(p.schema.type)) console.log("OP", o.op, k, JSON.stringify(p.schema).slice(0, 80));
}
// schema nodes that would render as raw JSON
const out = new Set<string>();
const typeOf = (s: any) => s.type ?? (s.properties ? "object" : s.items ? "array" : undefined);
const walk = (s: any, path: string, depth = 0) => {
  if (!s || typeof s !== "object" || depth > 9) return;
  if (s["x-ref"] || s["x-condition"] || s["x-primitive"] || s["x-expression"] !== undefined || s["x-expression-body"] || s["x-glyph"] || s["x-glyph-markup"] || s.enum || s.const !== undefined) return;
  if (s.title === "Variable declaration") return;
  const alts = s.anyOf ?? s.oneOf;
  if (alts) { alts.forEach((a: any, i: number) => walk(a, `${path}|${i}`, depth + 1)); return; }
  const t = typeOf(s);
  if (["boolean", "number", "integer", "string"].includes(t)) return;
  if (t === "array" && s.items) return walk(s.items, path + "[]", depth + 1);
  if (t === "object" && (s.additionalProperties && typeof s.additionalProperties === "object" || s.patternProperties)) return walk(s.additionalProperties ?? Object.values(s.patternProperties)[0], path + "{}", depth + 1);
  if (t === "object" && s.properties) { for (const [k, v] of Object.entries(s.properties)) walk(v, `${path}.${k}`, depth + 1); return; }
  out.add(`${path} :: ${JSON.stringify(s).slice(0, 90)}`);
};
for (const [k, s] of Object.entries<any>(DEFINITION_SCHEMAS)) walk(s, k);
const ext = r.registries?.extensions ?? r.extensions;
for (const cat of ext.categories?.() ?? ["action", "condition", "rule", "movement", "modifier", "board", "trigger"]) {
  for (const p of ext.primitiveTypes(cat) ?? []) walk(p.schema, `${cat}:${p.type}`);
}
console.log([...out].join("\n"));
