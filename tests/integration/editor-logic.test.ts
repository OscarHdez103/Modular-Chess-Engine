/** Phase 5 editor logic helpers: summaries, bindings, autocomplete paths, pack and tab operations. */
import { describe, expect, it } from "vitest";
import { Runtime, createRegistries } from "../../src/runtime/bootstrap.js";
import { PersistedFileSystem } from "../../src/platform/memory-fs.js";
import { EditorWorkspace, parseDoc } from "../../src/ui/editor/workspace.js";
import { bindingsFor, describeAction, describeCondition, describeDefinition, describeExpr, fieldsOf, typeOfPath, BINDING_ALIASES } from "../../src/ui/editor/logic.js";
import { opSkeleton } from "../../src/ui/editor/ExpressionEditor.js";
import { builtinSource } from "../helpers.js";

async function setup() {
  const custom = new PersistedFileSystem("custom", {}, { write: () => undefined, remove: () => undefined });
  const rt = new Runtime({ sources: [builtinSource(), { fs: custom, builtin: false }] });
  const reg = await rt.content.reload();
  return { ws: new EditorWorkspace(rt, reg, custom), rt };
}

describe("human-readable logic summaries", () => {
  it("describes expressions, conditions and actions in words", () => {
    expect(describeExpr({ op: "add", args: ["$piece.moveCount", 1] })).toBe("(piece's move count + 1)");
    expect(describeExpr({ op: "randomInt", min: 1, max: 6 })).toBe("a random whole number from 1 to 6");
    expect(describeExpr({ op: "variable", scope: "player", key: "checks" })).toBe("player variable “checks”");
    expect(describeCondition({ type: "compare", left: "$piece.moveCount", operator: "equal", right: 0 })).toBe("piece's move count = 0");
    expect(describeCondition({ type: "all", conditions: [{ type: "check", player: "$player" }, { type: "not", condition: { type: "cellEmpty", cell: "$destination" } }] })).toBe("player is in check and not (destination is empty)");
    expect(describeAction({ type: "grantExtraTurn", player: "$player", turns: 1 })).toBe("player gets 1 extra turn(s) right after this one");
    expect(describeAction({ type: "if", condition: { type: "check", player: "$player" }, then: [{ type: "skipTurn", player: "$player" }] })).toBe("if player is in check: player skips the next 1 turn(s)");
  });

  it("summarises every built-in logic definition without failing and mentions trigger order", async () => {
    const { ws } = await setup();
    const kinds = ["condition", "action", "expression", "trigger", "effect", "ability", "ruleset", "control", "variable"];
    let n = 0;
    for (const e of ws.registry.list()) {
      if (!kinds.includes(e.kind)) continue;
      const lines = describeDefinition(e.kind, e.raw as never, (id) => ws.registry.get(id));
      expect(lines.length, e.id).toBeGreaterThan(0);
      expect(lines.join(" "), e.id).not.toMatch(/undefined|\[object Object\]/);
      n++;
    }
    expect(n).toBeGreaterThan(20);
    const t = describeDefinition("trigger", ws.registry.get("examples:trigger/check_penalty") as never);
    expect(t[0]).toMatch(/turn\.started/);
    expect(t.join(" ")).toMatch(/higher priorities run first/);
  });
});

describe("bindings and autocomplete", () => {
  it("lists the bindings of a context plus the trigger's event payload, with types and meanings", () => {
    const r = createRegistries();
    const payload = r.events.get("piece.captured")!.payload;
    const b = bindingsFor(r.extensions, "action", payload);
    const captured = b.find((x) => x.name === "capturedPiece")!;
    expect(captured).toMatchObject({ type: "piece", fromEvent: true });
    expect(captured.description).toMatch(/victim/);
    expect(BINDING_ALIASES.victim).toBe("capturedPiece");
    expect(b.some((x) => x.name === "state")).toBe(true);
    const movement = bindingsFor(r.extensions, "movement");
    expect(movement.map((x) => x.name)).toEqual(expect.arrayContaining(["piece", "origin", "destination"]));
  });

  it("follows field paths through the field catalogue", () => {
    const r = createRegistries();
    const b = bindingsFor(r.extensions, "condition");
    expect(fieldsOf("piece").map((f) => f.name)).toContain("moveCount");
    expect(typeOfPath("$piece.moveCount", b)).toBe("integer");
    expect(typeOfPath("$piece.owner", b)).toBe("player");
    expect(typeOfPath("$nothing", b)).toBeNull();
  });

  it("builds operator skeletons that keep compatible parameters", () => {
    const r = createRegistries();
    const ops = r.operators;
    expect(opSkeleton(ops.get("randomInt")!)).toEqual({ op: "randomInt", min: 0, max: 0 });
    expect(opSkeleton(ops.get("multiply")!, { op: "add", args: [2, 3] })).toEqual({ op: "multiply", args: [2, 3] });
    expect(opSkeleton(ops.get("if")!)).toEqual(ops.get("if")!.example);
  });
});

describe("pack and tab management", () => {
  it("renames a pack: namespace, explicit ids, references from other packs and dependencies follow", async () => {
    const { ws } = await setup();
    await ws.createPack("alpha", "Alpha");
    await ws.duplicate("examples:piece/cannon", "alpha", "Cannon");
    const c = await ws.create("alpha", "condition", "Is first move", undefined);
    const cv = parseDoc(c.text).value!;
    ws.updateValue(c.key, { ...cv, id: "alpha:condition/first", condition: { type: "pieceHasMoved", piece: "$piece" } });
    await ws.save(c.key);
    await ws.createPack("beta", "Beta");
    const g = await ws.create("beta", "condition", "Uses alpha", undefined);
    ws.updateValue(g.key, { ...parseDoc(g.text).value!, condition: { type: "ref", condition: "alpha:condition/first" } });
    await ws.save(g.key);
    const betaManifest = parseDoc(await ws.registry.packs.get("beta")!.fs.readText("manifest.json")).value!;
    await ws.registry.packs.get("beta")!.fs.writeText("manifest.json", JSON.stringify({ ...betaManifest, dependencies: { ...(betaManifest.dependencies as object), alpha: "^1.0.0" } }));
    await ws.reload();

    expect((await ws.packDependents("alpha")).map((d) => d.pack)).toEqual(["beta"]);
    const r = await ws.renamePack("alpha", "gamma", "Gamma");
    expect(ws.registry.packs.has("alpha")).toBe(false);
    expect(ws.registry.packs.get("gamma")!.manifest?.name).toBe("Gamma");
    expect(ws.registry.entry("gamma:piece/cannon")?.status).toBe("valid");
    expect(ws.registry.entry("gamma:condition/first")).toBeTruthy();
    expect(r.updated).toEqual(expect.arrayContaining(["beta/manifest.json"]));
    const beta = ws.registry.list("condition").find((e) => e.packId === "beta")!;
    expect(JSON.stringify(beta.raw)).toContain("gamma:condition/first");
    expect(Object.keys(ws.registry.packs.get("beta")!.manifest!.dependencies ?? {})).toContain("gamma");
  });

  it("duplicates a built-in pack into a new namespace and deletes custom packs", async () => {
    const { ws } = await setup();
    await ws.duplicatePack("examples", "my_examples", "My examples");
    const mine = ws.registry.list().filter((e) => e.packId === "my_examples");
    expect(mine.length).toBe(ws.registry.list().filter((e) => e.packId === "examples").length);
    expect(mine.every((e) => e.id.startsWith("my_examples:"))).toBe(true);
    expect(mine.filter((e) => e.status !== "valid").map((e) => e.id)).toEqual([]);
    await expect(ws.renamePack("examples", "x")).rejects.toThrow();
    await ws.deletePack("my_examples");
    expect(ws.registry.packs.has("my_examples")).toBe(false);
  });

  it("reorders open tabs", async () => {
    const { ws } = await setup();
    const a = await ws.open("standard", "pieces/king.json");
    const b = await ws.open("standard", "pieces/queen.json");
    const c = await ws.open("standard", "pieces/rook.json");
    ws.reorder(c.key, a.key);
    expect([...ws.docs.keys()]).toEqual([c.key, a.key, b.key]);
    ws.reorder(c.key, null);
    expect([...ws.docs.keys()]).toEqual([a.key, b.key, c.key]);
  });
});
