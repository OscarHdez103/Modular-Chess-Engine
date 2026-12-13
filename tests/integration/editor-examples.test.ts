/** The editor's generated parameter examples are valid content where they are inserted. */
import { expect, it } from "vitest";
import { manifest, runtimeWith } from "../helpers.js";
import { adaptExample, fullOpExample, preferredRef, fullSchemaExample, minimalSchemaExample, setExampleContexts, setExampleRefs } from "../../src/ui/editor/examples.js";
import { bindingsFor } from "../../src/ui/editor/logic.js";

it("minimal and every-parameter examples of all conditions, actions, rules, movement and operations validate", async () => {
  const { runtime, registry: base } = await runtimeWith({});
  const ext = runtime.registries.extensions;
  setExampleRefs((k) => preferredRef(base.list(k as never)));
  setExampleContexts((c) => bindingsFor(ext, c).map((b) => b.name));
  const f: Record<string, unknown> = { "eg/manifest.json": manifest("eg", { standard: "^1.0.0", examples: "^1.0.0" }) };
  const both = (type: string, schema: Record<string, unknown>) => [fullSchemaExample(type, schema), minimalSchemaExample(type, schema)];
  for (const c of runtime.registries.conditions.list()) both(c.type, c.schema as never).forEach((x, i) => (f[`eg/conditions/${c.type}_${i}.json`] = { schemaVersion: 1, name: c.type, condition: x }));
  for (const a of ext.primitiveTypes("action")) both(a.type, a.schema).forEach((x, i) => (f[`eg/actions/${a.type}_${i}.json`] = { schemaVersion: 1, name: a.type, actions: [x] }));
  for (const r of ext.primitiveTypes("rule")) both(r.type, r.schema).forEach((x, i) => (f[`eg/rulesets/${r.type}_${i}.json`] = { schemaVersion: 1, name: r.type, rules: [x] }));
  const mv = bindingsFor(ext, "movement").map((b) => b.name);
  for (const m of ext.primitiveTypes("movement")) both(m.type, m.schema).forEach((x, i) => (f[`eg/pieces/${m.type}_${i}.json`] = { schemaVersion: 1, name: m.type, symbol: "x", materialValue: 1, movementRules: [adaptExample(x, mv)] }));
  for (const o of runtime.registries.operators.list()) if (o.purity === "pure") f[`eg/conditions/op_${o.op}.json`] = { schemaVersion: 1, name: o.op, condition: { op: "eq", args: [fullOpExample(o), fullOpExample(o)] } };
  const { registry } = await runtimeWith(f as never);
  const bad = registry.list(undefined, { includeInvalid: true }).filter((e) => e.packId === "eg" && e.status !== "valid").map((e) => `${e.id}: ${e.diagnostics.find((d) => d.severity === "error")?.message}`);
  expect(bad).toEqual([]);
  expect(registry.list(undefined, { includeInvalid: true }).filter((e) => e.packId === "eg").length).toBeGreaterThan(150);
  // The pieces operation demonstrates every parameter in its examples.
  const pieces = runtime.registries.operators.list().find((o) => o.op === "pieces")!;
  const shown = new Set((pieces.examples ?? []).flatMap((x) => Object.keys(x.value as object)));
  for (const k of Object.keys(pieces.params)) expect(shown.has(k) || k in fullOpExample(pieces)).toBe(true);
  expect(fullOpExample(pieces)).toMatchObject({ op: "pieces", owner: "$player", tag: "royal", region: "promotion" });
}, 120000);
