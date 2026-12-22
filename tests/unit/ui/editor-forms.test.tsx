/**
 * The visual editor shows every part of real definitions visually: open-ended values (patches,
 * `let` bindings, variable declarations, list expressions) render as editors with their data, not
 * as raw JSON boxes or empty fields.
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ObjectFields, type FormContext } from "../../../src/ui/editor/form.js";
import { DEFINITION_SCHEMAS } from "../../../src/content/schema/definitions.js";
import { runtimeWith } from "../../helpers.js";

async function render(id: string, loaded?: Awaited<ReturnType<typeof runtimeWith>>) {
  const { runtime, registry } = loaded ?? (await runtimeWith({}));
  const e = registry.entry(id)!;
  const ext = runtime.registries.extensions;
  const ctx: FormContext = {
    registry, ext, lookup: (x) => registry.get(x), readOnly: false, openDefinition: () => {},
    operators: runtime.registries.operators.list(),
    conditions: runtime.registries.conditions.list().map((c) => ({ type: c.type, category: c.category, description: c.description, schema: c.schema as Record<string, unknown> })),
    packId: e.packId, file: e.file,
  };
  const schema = (DEFINITION_SCHEMAS as Record<string, unknown>)[e.kind] as never;
  return renderToStaticMarkup(createElement(ObjectFields, { schema, value: e.raw as never, onChange: () => {}, ctx }));
}
const rawBoxes = (html: string) => (html.match(/class="ed-json"/g) ?? []).length;

describe("visual editor coverage", () => {
  it("modifyMovement set: a patch editor with the capture fields (no JSON box)", async () => {
    const html = await render("examples:ruleset/crazyhouse");
    expect(html).toContain('data-testid="patch-movement"');
    expect(html).toContain("reserveAs");
    expect(rawBoxes(html)).toBe(0);
  });
  it("let bindings: names and expressions", async () => {
    const html = await render("challenges:trigger/roll_piece");
    expect(html).toContain('data-testid="kv-bindings"');
    expect(html).toContain('value="types"');
    expect(rawBoxes(html)).toBe(0);
  });
  it("ruleset variables: variable declarations", async () => {
    const html = await render("challenges:ruleset/dice_chess");
    expect(html).toContain('value="rolled"');
    expect(rawBoxes(html)).toBe(0);
  });
  it("choice values given as one list expression are shown (and editable)", async () => {
    const html = await render("challenges:trigger/expand");
    expect(html).toContain('data-testid="xp-list-mode-values"');
    expect(html).toMatch(/<option value="one" selected=""/);
    expect(html).toContain("filter");
    expect(rawBoxes(html)).toBe(0);
  });
  it("no built-in definition needs a raw JSON box", async () => {
    const loaded = await runtimeWith({});
    const { registry } = loaded;
    const offenders: string[] = [];
    for (const e of registry.list()) {
      if (!["standard", "examples", "challenges"].includes(e.packId)) continue;
      const html = await render(e.id, loaded);
      if (rawBoxes(html)) offenders.push(e.id);
    }
    expect(offenders).toEqual([]);
  }, 60_000);
});
