/** Phase 5 patch 2: lexical bindings, the "exactly" condition, scope rules. */
import { makeRef } from "../../src/expressions/values.js";
import { describe, expect, it } from "vitest";
import { childScope, scopeAt, scopesByPointer, sequentialScope } from "../../src/content/scopes.js";
import { describeCondition } from "../../src/ui/editor/logic.js";
import { manifest, runtimeWith } from "../helpers.js";

describe("lexical scopes of names introduced by logic", () => {
  it("forEach/repeat/requestChoice/anyPiece bind inside; let/createPiece bind for what follows", () => {
    expect(childScope({ type: "forEach", list: { op: "pieces" }, as: "p", actions: [] }, "actions")).toEqual({ p: "piece", index: "integer" });
    expect(childScope({ type: "forEach", list: [] }, "list")).toBeNull();
    expect(childScope({ type: "anyPiece", condition: true }, "condition")).toEqual({ item: "piece" });
    expect(sequentialScope({ type: "let", bindings: { n: 1 } })).toEqual({ n: "any" });
    const def = { actions: [{ type: "let", bindings: { n: 1 } }, { type: "forEach", list: "$x", as: "c", actions: [{ type: "removePiece", piece: "$c" }] }] };
    const sc = scopesByPointer(def);
    expect(scopeAt(sc, "/actions/0/bindings/n")).toEqual({});
    expect(scopeAt(sc, "/actions/1/list")).toEqual({ n: "any" });
    expect(scopeAt(sc, "/actions/1/actions/0/piece")).toMatchObject({ n: "any", c: "any", index: "integer" });
  });

  it("validation accepts names in scope (examples:action/explode) and rejects them outside", async () => {
    const { registry } = await runtimeWith({
      "sc/manifest.json": manifest("sc", { standard: "^1.0.0", examples: "^1.0.0" }),
      "sc/actions/ok.json": { schemaVersion: 1, name: "Ok", actions: [{ type: "forEach", list: { op: "pieces" }, as: "victim", actions: [{ type: "removePiece", piece: "$victim" }] }] },
      "sc/actions/bad.json": { schemaVersion: 1, name: "Bad", actions: [{ type: "forEach", list: { op: "pieces" }, as: "victim", actions: [] }, { type: "removePiece", piece: "$victim" }] },
    });
    expect(registry.entry("examples:action/explode")!.status).toBe("valid");
    expect(registry.entry("sc:action/ok")!.status).toBe("valid");
    const bad = registry.entry("sc:action/bad")!;
    expect(bad.status).toBe("invalid");
    expect(bad.diagnostics.map((d) => `${d.pointer} ${d.message}`).join()).toMatch(/\/actions\/1\/piece.*victim/);
  });
});

describe("the exactly condition", () => {
  it("evaluates exactly N of its conditions", async () => {
    const { runtime } = await runtimeWith({
      "ex/manifest.json": manifest("ex", { standard: "^1.0.0" }),
      "ex/conditions/one.json": { schemaVersion: 1, name: "One", condition: { type: "exactly", count: 1, conditions: [true, false] } },
      "ex/conditions/two.json": { schemaVersion: 1, name: "Two", condition: { type: "exactly", count: 2, conditions: [true, false] } },
    });
    const reg = runtime.content.registry!;
    expect(reg.entry("ex:condition/one")!.status).toBe("valid");
    const s = runtime.createSession("standard:gamemode/classic", { clock: null } as never);
    const ev = (c: unknown) => s.world.evaluator(s.state, { purity: "pure" }).evaluate(s.world.expandCondition(c), { state: makeRef("state", "state") } as never);
    expect(ev({ type: "exactly", count: 1, conditions: [true, false] })).toBe(true);
    expect(ev({ type: "exactly", count: 2, conditions: [true, false] })).toBe(false);
    expect(ev({ type: "exactly", count: 0, conditions: [false, false] })).toBe(true);
  });

  it("summaries never throw on a half-configured condition (the editor's black screen)", () => {
    expect(() => describeCondition({ type: "exactly", count: "", conditions: "" })).not.toThrow();
    expect(describeCondition({ type: "exactly", count: 1, conditions: [true, false] })).toBe("exactly 1 of: always; never");
  });
});
