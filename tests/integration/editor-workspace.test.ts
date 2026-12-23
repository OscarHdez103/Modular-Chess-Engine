/** Phase 5A editor workspace: file operations, lossless edits, references, dependencies, validation, sandbox. */
import { describe, expect, it } from "vitest";
import { Runtime } from "../../src/runtime/bootstrap.js";
import { MemoryFileSystem, PersistedFileSystem } from "../../src/platform/memory-fs.js";
import { EditorWorkspace, parseDoc, replaceIdInJson, slug, stringify } from "../../src/ui/editor/workspace.js";
import { builtinSource } from "../helpers.js";

async function setup() {
  const writes: string[] = [];
  const custom = new PersistedFileSystem("custom", {}, { write: (p) => void writes.push(`w ${p}`), remove: (p) => void writes.push(`r ${p}`) });
  const rt = new Runtime({ sources: [builtinSource(), { fs: custom, builtin: false }] });
  const reg = await rt.content.reload();
  return { ws: new EditorWorkspace(rt, reg, custom), custom, writes };
}

describe("editor workspace", () => {
  it("creates a pack and a definition copied from built-in content (dependencies declared, id generated)", async () => {
    const { ws, writes } = await setup();
    await ws.createPack("mine", "Mine");
    const doc = await ws.duplicate("examples:piece/cannon", "mine", "Big Cannon");
    expect(doc.file).toBe("pieces/big_cannon.json");
    expect(doc.id).toBe("mine:piece/big_cannon");
    expect(doc.readOnly).toBe(false);
    const manifest = parseDoc(await ws.registry.packs.get("mine")!.fs.readText("manifest.json")).value!;
    expect(Object.keys(manifest.dependencies as object)).toEqual(expect.arrayContaining(["standard", "examples"]));
    expect(ws.registry.entry("mine:piece/big_cannon")?.status).toBe("valid");
    expect(writes).toContain("w mine/pieces/big_cannon.json"); // persisted
  });

  it("edits are lossless (unknown fields kept), undoable, validated before saving and testable in a sandbox", async () => {
    const { ws } = await setup();
    await ws.createPack("mine", "Mine");
    const doc = await ws.duplicate("standard:gamemode/classic", "mine", "My Chess");
    const v = parseDoc(doc.text).value!;
    ws.updateValue(doc.key, { ...v, futureField: { keep: true }, name: "Renamed" }, );
    ws.update(doc.key, doc.text.replace('"Renamed"', '"Renamed again"'), Date.now() + 5000);
    expect(parseDoc(doc.text).value!.futureField).toEqual({ keep: true });
    ws.undo(doc.key);
    expect(parseDoc(doc.text).value!.name).toBe("Renamed");
    ws.redo(doc.key);
    expect(parseDoc(doc.text).value!.name).toBe("Renamed again");
    // Unsaved: the registry still has the old name; validation and the sandbox see the new one.
    expect(ws.registry.get(doc.id!)?.name).toBe("My Chess");
    const problems = await ws.validate();
    expect(problems.some((p) => p.definitionId === doc.id && /futureField/.test(p.message))).toBe(true); // unknown field reported, not dropped
    const sb = await ws.sandbox();
    expect(sb.registry.entry(doc.id!)?.raw.name).toBe("Renamed again");
    // Saving writes the text exactly.
    const v2 = parseDoc(doc.text).value!;
    delete v2.futureField;
    ws.updateValue(doc.key, v2);
    await ws.save(doc.key);
    expect(ws.registry.get(doc.id!)?.name).toBe("Renamed again");
    expect(ws.dirty()).toHaveLength(0);
    const s = sb.runtime.createSession(doc.id!, { seed: "x" });
    expect(s.legalActions().length).toBe(20);
  });

  it("an invalid document can be kept as a draft while the saved version stays in use", async () => {
    const { ws, custom } = await setup();
    await ws.createPack("mine", "Mine");
    const doc = await ws.duplicate("standard:gamemode/classic", "mine", "My Chess");
    const good = doc.text;
    ws.update(doc.key, doc.text.replace('"standard:control/alternating_turns"', '"mine:control/missing"'));
    await ws.validate();
    expect(ws.errorsIn(doc.key).length).toBeGreaterThan(0);
    await ws.saveDraft(doc.key);
    // The saved file and the loaded definition are untouched; the draft is not loaded as content.
    expect(await custom.readText(`mine/${doc.file}`)).toBe(good);
    await ws.reload();
    expect(ws.registry.entry(doc.id!)?.status).toBe("valid");
    expect(ws.registry.list(undefined, { includeInvalid: true }).filter((e) => e.packId === "mine")).toHaveLength(1);
    // Reopening offers the draft; restoring it makes it an unsaved change again; saving removes it.
    ws.docs.delete(doc.key);
    const again = await ws.open("mine", doc.file);
    expect(again.draft).toContain("mine:control/missing");
    ws.restoreDraft(again.key);
    expect(again.text).toContain("mine:control/missing");
    ws.update(again.key, good);
    await ws.save(again.key);
    expect(again.draft).toBeNull();
    await expect(custom.readText(`mine/.drafts/${doc.file}`)).rejects.toThrow();
  });

  it("changes ids with reference updates, renames files, deletes, searches", async () => {
    const { ws } = await setup();
    await ws.createPack("mine", "Mine");
    const piece = await ws.duplicate("standard:piece/knight", "mine", "Horse");
    const gm = await ws.duplicate("standard:gamemode/classic", "mine", "Horses");
    const board = await ws.duplicate("standard:starting_board/classic", "mine", "Horse board");
    ws.update(board.key, board.text.split('"standard:piece/knight"').join(`"${piece.id}"`));
    await ws.save(board.key);
    ws.update(gm.key, gm.text.split('"standard:starting_board/classic"').join(`"${board.id}"`));
    await ws.save(gm.key);
    expect(ws.references(piece.id!).map((r) => r.from)).toContain(board.id);
    const r = await ws.changeId(piece.id!, "mine:piece/steed", true);
    expect(r.updated).toEqual([board.id]);
    expect(ws.registry.entry("mine:piece/steed")?.status).toBe("valid");
    expect(ws.registry.entry(board.id!)?.status).toBe("valid");
    const moved = await ws.move(gm.key, "gamemodes/variants/horses.json");
    expect(moved.id).toBe("mine:gamemode/horses"); // the generated id is kept (written into the file)
    expect(parseDoc(moved.text).value!.id).toBe("mine:gamemode/horses");
    expect(ws.search("kind:gamemode horses").map((e) => e.id)).toEqual(expect.arrayContaining(["mine:gamemode/horses", "examples:gamemode/cannons_horses"]));
    expect(ws.search("tag:standard").length).toBeGreaterThan(5);
    await ws.remove(moved.key);
    expect(ws.registry.entry("mine:gamemode/horses")).toBeUndefined();
    await expect(ws.remove("standard/pieces/king.json")).rejects.toThrow(/built-in/);
  });

  it("exports and imports packs; helpers", async () => {
    const { ws } = await setup();
    await ws.createPack("mine", "Mine");
    await ws.duplicate("standard:piece/rook", "mine", "Tower");
    const files = await ws.exportPack("mine");
    expect(Object.keys(files).sort()).toEqual(["manifest.json", "pieces/tower.json"]);
    await ws.importPack(files, "mine2");
    expect(ws.registry.entry("mine2:piece/tower")?.status).toBe("valid");
    expect(slug("Ël Dragón 2!")).toBe("el_dragon_2");
    expect(replaceIdInJson('{"a":"x:piece/a","b":"x:piece/ab"}', "x:piece/a", "x:piece/c")).toBe('{"a":"x:piece/c","b":"x:piece/ab"}');
    expect(parseDoc('{"a": 1,}').error?.line).toBe(1);
    expect(stringify({ a: 1 })).toBe('{\n  "a": 1\n}\n');
    expect(new MemoryFileSystem("m").readOnly).toBe(false);
  });
});

describe("editor workspace: folders, clipboard, assets, external changes", () => {
  it("moves folders keeping references, copies and pastes across packs, imports assets, detects outside edits", async () => {
    const { ws, custom } = await setup();
    await ws.createPack("mine", "Mine");
    const piece = await ws.duplicate("standard:piece/knight", "mine", "Horse");
    const board = await ws.duplicate("standard:starting_board/classic", "mine", "Horse board");
    ws.update(board.key, board.text.split('"standard:piece/knight"').join(`"${piece.id}"`));
    await ws.save(board.key);
    await ws.moveFolder("mine", "pieces", "fairy");
    expect(ws.files.get("mine")).toContain("fairy/horse.json");
    expect(ws.registry.entry(piece.id!)?.file).toBe("fairy/horse.json"); // same id, new place
    expect(ws.registry.entry(board.id!)?.status).toBe("valid"); // references still resolve
    // Copy a built-in file into the pack (new generated id), cut/paste within the pack.
    ws.clipboard = { mode: "copy", packId: "standard", paths: ["pieces/rook.json"] };
    await ws.paste("mine", "pieces");
    expect(ws.registry.entry("mine:piece/rook")?.status).toBe("valid");
    ws.clipboard = { mode: "cut", packId: "mine", paths: ["pieces/rook.json"] };
    await ws.paste("mine", "fairy");
    expect(ws.registry.entry("mine:piece/rook")?.file).toBe("fairy/rook.json");
    // Asset import: file + definition, previewable data.
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="currentColor"/></svg>';
    const id = await ws.importAsset("mine", "Red Dot.svg", { text: svg });
    expect(id).toBe("mine:asset/red_dot");
    expect(ws.registry.get(id)?.data).toContain("<circle");
    expect(ws.registry.get(id)?.recolor).toBe(true);
    // Outside changes: compare storage with the editor's copy, then apply.
    const fresh = Object.fromEntries(Object.entries((custom as unknown as { snapshotFiles(): Record<string, string> }).snapshotFiles()));
    fresh["mine/fairy/horse.json"] = fresh["mine/fairy/horse.json"]!.replace('"Horse"', '"Changed outside"');
    fresh["mine/notes.json"] = "{}";
    const doc = await ws.open("mine", "fairy/horse.json");
    ws.update(doc.key, doc.text.replace('"Horse"', '"Edited here"'));
    const changes = await ws.externalChanges(fresh);
    expect(changes).toEqual(expect.arrayContaining([{ path: "mine/fairy/horse.json", change: "changed", conflict: true }, { path: "mine/notes.json", change: "added", conflict: false }]));
    await ws.applyExternal(fresh, true);
    expect(parseDoc(doc.saved).value!.name).toBe("Changed outside");
    expect(parseDoc(doc.text).value!.name).toBe("Edited here"); // kept, still unsaved
  });

  it("imports JSON bundles in both shapes, including an AI download with errors (fixed later in the editor)", async () => {
    const { ws } = await setup();
    // The shape the AI's ⤓ download had (namespaced paths, JSON values, wrong ids): imported, errors kept.
    const r = await ws.importBundle({ files: {
      "bullet_1_1:clocks/bullet_1min_1s.json": { schemaVersion: 1, id: "bullet_1_1:clocks/bullet_1min_1s", name: "Bullet", clockType: "per_player", initialTime: 60 },
      "manifest.json": { schemaVersion: 1, id: "bullet_1_1", name: "bullet_1_1", version: "1.0.0", engineVersion: ">=0.1.0 <1.0.0", dependencies: { standard: "^1.0.0" } },
    } });
    expect(r.id).toBe("bullet_1_1");
    expect(Object.keys(await ws.exportPack("bullet_1_1")).sort()).toEqual(["clocks/bullet_1min_1s.json", "manifest.json"]);
    expect(r.errors).toBeGreaterThan(0);
    // The editor's own export shape.
    await ws.createPack("mine", "Mine");
    await ws.duplicate("standard:piece/rook", "mine", "Tower");
    const files = await ws.exportPack("mine");
    files["manifest.json"] = files["manifest.json"]!.replace('"id": "mine"', '"id": "mine3"');
    const r2 = await ws.importBundle(files);
    expect(r2).toEqual({ id: "mine3", errors: 0 });
    await expect(ws.importBundle({ files: { "pieces/a.json": {} } })).rejects.toThrow(/no manifest/);
  });
});
