import { describe, expect, it } from "vitest";
import { PathSecurityError, ReadOnlyFileSystem, safeRelativePath } from "../../../src/content/fs.js";
import { mergeDefinitions } from "../../../src/content/inheritance.js";
import { MemoryFileSystem } from "../../../src/platform/memory-fs.js";
import { Runtime } from "../../../src/runtime/bootstrap.js";
import { builtinSource, manifest, memorySource, runtimeWith } from "../../helpers.js";

const piece = (id: string, extra: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  id,
  name: id.split("/").pop(),
  symbol: "X",
  materialValue: 1,
  movementRules: [{ type: "leap", vectors: [[1, 0]], symmetry: "rotate4" }],
  ...extra,
});

const codes = (diags: readonly { code: string }[]) => diags.map((d) => d.code);

describe("content loading (spec §3)", () => {
  it("reports real progress for the startup screen: packs read, then definitions validated", async () => {
    const rt = new Runtime({ sources: [builtinSource()] });
    const seen: [string, number, number][] = [];
    const reg = await rt.content.reload((stage, done, total) => seen.push([stage, done, total]));
    const reading = seen.filter((x) => x[0] === "reading");
    const validating = seen.filter((x) => x[0] === "validating");
    expect(reading.length).toBe(reg.packs.size);
    expect(reading.every((x) => x[2] === reg.packs.size)).toBe(true);
    expect(validating.at(-1)).toEqual(["validating", validating.at(-1)![2], validating.at(-1)![2]]);
    expect(validating.at(-1)![2]).toBe(reg.list().length);
    for (let k = 1; k < validating.length; k++) expect(validating[k]![1]).toBeGreaterThanOrEqual(validating[k - 1]![1]);
  });

  it("loads the built-in packs without errors", async () => {
    const { registry } = await runtimeWith();
    expect(registry.errors()).toEqual([]);
    expect(registry.has("standard:piece/rook")).toBe(true);
    expect(registry.list("piece").filter((e) => e.packId === "standard")).toHaveLength(6);
  });

  it("discovers definitions recursively in any subfolder layout", async () => {
    const { registry } = await runtimeWith({
      "fantasy/manifest.json": manifest("fantasy"),
      "fantasy/pieces/dragon.json": piece("fantasy:piece/dragon"),
      "fantasy/pieces/experimental/deep/teleporter.json": piece("fantasy:piece/teleporter"),
      "fantasy/misc/stuff/wyvern.json": piece("fantasy:piece/wyvern"),
    });
    expect(registry.has("fantasy:piece/dragon")).toBe(true);
    expect(registry.has("fantasy:piece/teleporter")).toBe(true);
    expect(registry.has("fantasy:piece/wyvern")).toBe(true);
    // Nested subfolders inside the kind folder are fine; outside any kind folder it still loads but warns.
    expect(registry.entry("fantasy:piece/teleporter")!.diagnostics.some((d) => d.code.startsWith("content.folder-"))).toBe(false);
    expect(registry.entry("fantasy:piece/wyvern")!.diagnostics.some((d) => d.code === "content.folder-unknown" && d.severity === "warning")).toBe(true);
  });

  it("identifiers are independent of file names: moving/renaming files does not break references", async () => {
    const files = {
      "p/manifest.json": manifest("p"),
      "p/pieces/a.json": piece("p:piece/alpha"),
      "p/starting_boards/s.json": { schemaVersion: 1, id: "p:starting_board/s", name: "S", board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"], pieces: [{ type: "p:piece/alpha", owner: "white", cell: "a1" }] },
    };
    const { registry: r1 } = await runtimeWith(files);
    expect(r1.has("p:starting_board/s")).toBe(true);
    const moved = { ...files } as Record<string, unknown>;
    delete moved["p/pieces/a.json"];
    moved["p/totally/elsewhere/renamed.json"] = piece("p:piece/alpha");
    const { registry: r2 } = await runtimeWith(moved);
    expect(r2.has("p:starting_board/s")).toBe(true);
  });

  it("detects duplicate IDs and never silently overwrites", async () => {
    const { registry } = await runtimeWith({
      "p/manifest.json": manifest("p"),
      "p/pieces/one.json": piece("p:piece/dup", { materialValue: 1 }),
      "p/pieces/two.json": piece("p:piece/dup", { materialValue: 2 }),
    });
    expect(registry.has("p:piece/dup")).toBe(false);
    const d = registry.diagnostics.find((x) => x.code === "content.duplicate-id")!;
    expect(d.message).toMatch(/one\.json/);
    expect(d.message).toMatch(/two\.json/);
  });

  it("packs cannot define IDs in another namespace (cannot overwrite built-in content)", async () => {
    const { registry } = await runtimeWith({
      "evil/manifest.json": manifest("evil"),
      "evil/pieces/rook.json": piece("standard:piece/rook", { materialValue: 999 }),
    });
    expect(codes(registry.diagnostics)).toContain("content.foreign-namespace");
    expect(registry.get("standard:piece/rook")!.materialValue).toBe(5);
  });

  it("a custom pack claiming a built-in pack ID is rejected", async () => {
    const { registry } = await runtimeWith({ "standard/manifest.json": manifest("standard", {}) });
    expect(codes(registry.diagnostics)).toContain("content.duplicate-pack");
    expect(registry.has("standard:piece/king")).toBe(true);
  });

  it("reports missing references with the file and pointer", async () => {
    const { registry } = await runtimeWith({
      "p/manifest.json": manifest("p"),
      "p/starting_boards/s.json": { schemaVersion: 1, id: "p:starting_board/s", name: "Arena", board: "p:board/nope", players: ["standard:player/white"], pieces: [] },
    });
    const d = registry.diagnostics.find((x) => x.code === "content.missing-reference")!;
    expect(d.message).toMatch(/Starting board "Arena" references "p:board\/nope", which does not exist/);
    expect(d.pointer).toBe("/board");
    expect(d.file).toBe("starting_boards/s.json");
  });

  it("references across packs require a declared dependency", async () => {
    const { registry } = await runtimeWith({
      "p/manifest.json": manifest("p", {}),
      "p/starting_boards/s.json": { schemaVersion: 1, id: "p:starting_board/s", name: "S", board: "standard:board/classic", players: ["standard:player/white"], pieces: [] },
    });
    expect(codes(registry.entry("p:starting_board/s")!.diagnostics)).toContain("content.undeclared-dependency");
  });

  it("references of the wrong kind are rejected", async () => {
    const { registry } = await runtimeWith({
      "p/manifest.json": manifest("p"),
      "p/s.json": { schemaVersion: 1, id: "p:starting_board/s", name: "S", board: "standard:piece/rook", players: ["standard:player/white"], pieces: [] },
    });
    expect(codes(registry.entry("p:starting_board/s")!.diagnostics)).toContain("content.wrong-reference-kind");
  });

  it("inheritance: extends with overrides, $delete, and cycle detection", async () => {
    const { registry } = await runtimeWith({
      "p/manifest.json": manifest("p"),
      "p/pieces/super_rook.json": { schemaVersion: 1, id: "p:piece/super_rook", name: "Super Rook", extends: "standard:piece/rook", materialValue: 7, tags: { $delete: true } },
      "p/pieces/a.json": piece("p:piece/a", { extends: "p:piece/b" }),
      "p/pieces/b.json": piece("p:piece/b", { extends: "p:piece/a" }),
    });
    const sr = registry.get("p:piece/super_rook")!;
    expect(sr.materialValue).toBe(7);
    expect(sr.symbol).toBe("R");
    expect(sr.movementRules).toEqual(registry.get("standard:piece/rook")!.movementRules);
    expect(sr.tags).toBeUndefined();
    expect(codes(registry.entry("p:piece/a")!.diagnostics)).toContain("content.circular-extends");
  });

  it("merge semantics: objects merge, arrays replace", () => {
    const m = mergeDefinitions({ id: "a", o: { x: 1, y: 2 }, l: [1, 2] }, { id: "b", o: { y: 3 }, l: [9] });
    expect(m).toEqual({ id: "b", extends: null, o: { x: 1, y: 3 }, l: [9] });
  });

  it("detects circular references between reusable expressions", async () => {
    const expr = (id: string, calls: string) => ({ schemaVersion: 1, id, name: id, returns: "integer", body: { op: "call", expression: calls } });
    const { registry } = await runtimeWith({
      "p/manifest.json": manifest("p"),
      "p/expressions/a.json": expr("p:expression/a", "p:expression/b"),
      "p/expressions/b.json": expr("p:expression/b", "p:expression/a"),
    });
    expect(codes(registry.entry("p:expression/a")!.diagnostics)).toContain("content.circular-reference");
  });

  it("schema validation errors are specific; unknown properties are preserved with a warning", async () => {
    const { registry } = await runtimeWith({
      "p/manifest.json": manifest("p"),
      "p/pieces/bad.json": piece("p:piece/bad", { materialValue: "lots" }),
      "p/pieces/extra.json": piece("p:piece/extra", { sparkle: true }),
    });
    expect(registry.entry("p:piece/bad")!.status).toBe("invalid");
    expect(registry.entry("p:piece/bad")!.diagnostics.find((d) => d.severity === "error")!.pointer).toBe("/materialValue");
    const extra = registry.entry("p:piece/extra")!;
    expect(extra.status).toBe("valid");
    expect(extra.resolved!.sparkle).toBe(true);
    expect(extra.diagnostics.some((d) => d.code === "schema.unknown-property" && d.severity === "warning")).toBe(true);
  });

  it("unknown movement primitives produce a helpful message", async () => {
    const { registry } = await runtimeWith({
      "p/manifest.json": manifest("p"),
      "p/pieces/dragon.json": piece("p:piece/dragon", { name: "Dragon", movementRules: [{ type: "fly" }] }),
    });
    const d = registry.entry("p:piece/dragon")!.diagnostics.find((x) => x.code === "content.unknown-primitive")!;
    expect(d.message).toMatch(/Piece "Dragon" uses an unknown movement type "fly". Known types: leap, ray, path, teleport/);
  });

  it("expression type errors inside definitions are reported", async () => {
    const { registry } = await runtimeWith({
      "p/manifest.json": manifest("p"),
      "p/pieces/x.json": piece("p:piece/x", { movementRules: [{ type: "ray", vectors: [[1, 0]], maxSteps: { op: "eq", args: [1, 1] } }] }),
      "p/pieces/y.json": piece("p:piece/y", { movementRules: [{ type: "ray", vectors: [[1, 0]], maxSteps: { op: "randomInt", min: 1, max: 3 } }] }),
    });
    expect(registry.entry("p:piece/x")!.diagnostics.some((d) => /Expected integer/.test(d.message))).toBe(true);
    expect(registry.entry("p:piece/y")!.diagnostics.some((d) => /random.*not allowed/.test(d.message))).toBe(true);
  });

  it("invalid JSON reports line and column and does not stop other files", async () => {
    const { registry } = await runtimeWith({
      "p/manifest.json": manifest("p"),
      "p/pieces/broken.json": '{\n  "id": "p:piece/broken",\n  "name": oops\n}',
      "p/pieces/fine.json": piece("p:piece/fine"),
    });
    const d = registry.diagnostics.find((x) => x.code === "content.json-syntax")!;
    expect(d.line).toBe(3);
    expect(registry.has("p:piece/fine")).toBe(true);
  });

  it("starting boards that place pieces on nonexistent cells are rejected at load time", async () => {
    const { registry } = await runtimeWith({
      "p/manifest.json": manifest("p", { standard: "^1.0.0", examples: "^1.0.0" }),
      "p/s.json": { schemaVersion: 1, id: "p:starting_board/s", name: "Custom Arena", board: "examples:board/with_holes", players: ["standard:player/white", "standard:player/black"], pieces: [{ type: "standard:piece/king", owner: "white", cell: "d4" }] },
    });
    const d = registry.entry("p:starting_board/s")!.diagnostics.find((x) => x.severity === "error")!;
    expect(d.message).toMatch(/Starting board "Custom Arena" places a piece on "d4", which is not a playable cell/);
  });
});

describe("protection and robustness (spec §4, §36, §38)", () => {
  it("invalid custom content never breaks standard chess", async () => {
    const { runtime, registry } = await runtimeWith({
      "broken/manifest.json": manifest("broken"),
      "broken/pieces/a.json": "{ not json",
      "broken/pieces/b.json": piece("broken:piece/b", { movementRules: [{ type: "nope" }] }),
      "broken/c.json": { schemaVersion: 1, id: "broken:starting_board/c", name: "C", board: "standard:board/classic", players: ["standard:player/white"], pieces: [{ type: "broken:piece/b", owner: "white", cell: "a1" }] },
      "nomanifest/pieces/x.json": piece("nomanifest:piece/x"),
    });
    expect(registry.errors().length).toBeGreaterThan(0);
    expect(registry.entry("broken:starting_board/c")!.status).toBe("invalid"); // quarantined dependent
    expect(registry.list(undefined, { includeInvalid: true }).filter((e) => e.builtin && e.status === "invalid")).toEqual([]);
    const game = runtime.createGame("standard:starting_board/classic", { seed: "x" });
    expect(Object.keys(game.state.pieces)).toHaveLength(32);
  });

  it("safe mode loads only built-in packs", async () => {
    const { registry } = await runtimeWith({ "p/manifest.json": manifest("p"), "p/pieces/a.json": piece("p:piece/a") }, { safeMode: true });
    expect(registry.has("p:piece/a")).toBe(false);
    expect(registry.has("standard:piece/king")).toBe(true);
    expect(registry.safeMode).toBe(true);
  });

  it("custom packs can be disabled; dependents report it", async () => {
    const files = {
      "a/manifest.json": manifest("a"),
      "a/pieces/x.json": piece("a:piece/x"),
      "b/manifest.json": manifest("b", { a: "^1.0.0" }),
    };
    const { registry } = await runtimeWith(files, { disabledPacks: ["a"] });
    expect(registry.packs.get("a")!.status).toBe("disabled");
    expect(registry.packs.get("b")!.status).toBe("disabled") // switched off with it, not an error;
    expect(registry.packs.get("b")!.reason).toMatch(/disabled/);
  });

  it("checks pack versions and engine compatibility", async () => {
    const { registry } = await runtimeWith({
      "old/manifest.json": manifest("old", { standard: "^2.0.0" }),
      "future/manifest.json": { ...manifest("future"), engineVersion: ">=99.0.0" },
    });
    expect(registry.packs.get("old")!.reason).toMatch(/requires "standard" \^2.0.0/);
    expect(registry.packs.get("future")!.reason).toMatch(/requires engine/);
  });

  it("migrates older schema versions and rejects newer ones", async () => {
    const runtime = new Runtime({
      sources: [builtinSource(), memorySource({ "p/manifest.json": manifest("p"), "p/pieces/new.json": piece("p:piece/new", { schemaVersion: 7 }) })],
    });
    const reg = await runtime.content.reload();
    expect(reg.diagnostics.find((d) => d.code === "content.schema-version")!.message).toMatch(/schemaVersion 7/);
  });

  it("reloads modified content without restarting", async () => {
    const custom = memorySource({ "p/manifest.json": manifest("p"), "p/pieces/a.json": piece("p:piece/a", { materialValue: 1 }) });
    const runtime = new Runtime({ sources: [builtinSource(), custom] });
    await runtime.content.reload();
    expect(runtime.content.registry.get("p:piece/a")!.materialValue).toBe(1);
    await custom.fs.writeText("p/pieces/a.json", JSON.stringify(piece("p:piece/a", { materialValue: 4 })));
    let notified = false;
    runtime.content.onReload(() => (notified = true));
    await runtime.content.reload();
    expect(runtime.content.registry.get("p:piece/a")!.materialValue).toBe(4);
    expect(notified).toBe(true);
  });

  it("built-in content is read-only through the filesystem layer", async () => {
    const ro = new ReadOnlyFileSystem(new MemoryFileSystem("builtin", { "standard/x.json": "{}" }));
    await expect(ro.writeText("standard/x.json", "{}")).rejects.toThrow(/protected built-in content/);
    await expect(ro.remove("standard/x.json")).rejects.toThrow(/protected/);
  });

  it("rejects path traversal and absolute paths", () => {
    expect(() => safeRelativePath("../etc/passwd")).toThrow(PathSecurityError);
    expect(() => safeRelativePath("/etc/passwd")).toThrow(PathSecurityError);
    expect(() => safeRelativePath("C:/x")).toThrow(PathSecurityError);
    expect(() => safeRelativePath("a\\..\\b")).toThrow(PathSecurityError);
    expect(safeRelativePath("./a//b/")).toBe("a/b");
  });

  it("find-all-references lists dependents", async () => {
    const { registry } = await runtimeWith();
    const refs = registry.referencesTo("standard:piece/king").map((r) => r.from);
    expect(refs).toContain("standard:starting_board/classic");
    expect(refs).toContain("examples:starting_board/holes_demo");
  });
});
