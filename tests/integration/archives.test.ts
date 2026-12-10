/** Content-pack archives: round trip with dependencies and assets; untrusted archives rejected safely. */
import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { ArchiveError, createArchive, planInstall, readArchive, ARCHIVE_INDEX } from "../../src/persistence/archive.js";

const manifest = (id: string, deps: Record<string, string> = {}) => JSON.stringify({ schemaVersion: 1, id, name: id, version: "1.2.0", engineVersion: ">=0.1.0 <1.0.0", dependencies: { standard: "^1.0.0", ...deps } });
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("content-pack archives", () => {
  it("round-trips packs, dependencies and binary assets", () => {
    const data = createArchive([
      { id: "main", files: { "manifest.json": manifest("main", { lib: "^1.0.0" }), "gamemodes/g.json": "{\"schemaVersion\":1}", "assets/gun.png": PNG, "notes.exe": "x" } },
      { id: "lib", files: { "manifest.json": manifest("lib"), "pieces/p.json": "{}" } },
    ]);
    const { index, packs } = readArchive(data);
    expect(index.main).toBe("main");
    expect(packs.map((p) => p.id).sort()).toEqual(["lib", "main"]);
    const main = packs.find((p) => p.id === "main")!;
    expect(main.files["assets/gun.png"]).toBe(PNG);
    expect(main.files["notes.exe"]).toBeUndefined(); // not a content file
  });

  const zip = (files: Record<string, string | Uint8Array>) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === "string" ? strToU8(v) : v])));
  const index = (ids: string[]) => JSON.stringify({ format: "modular-chess/packs", version: 1, createdAt: 0, main: ids[0], packs: ids.map((id) => ({ id, name: id, version: "1.0.0" })) });

  it("rejects path traversal, foreign folders, mismatched manifests, bombs and non-archives", () => {
    expect(() => readArchive(zip({ [ARCHIVE_INDEX]: index(["a"]), "a/../../evil.json": "{}" }))).toThrow(ArchiveError);
    expect(() => readArchive(zip({ [ARCHIVE_INDEX]: index(["a"]), "b/manifest.json": manifest("b") }))).toThrow(/outside/);
    expect(() => readArchive(zip({ [ARCHIVE_INDEX]: index(["a"]), "a/manifest.json": manifest("standard") }))).toThrow(/does not match/);
    expect(() => readArchive(zip({ [ARCHIVE_INDEX]: index(["../x"]) }))).toThrow(/Invalid pack id/);
    expect(() => readArchive(zip({ "a/manifest.json": manifest("a") }))).toThrow(/no index/);
    expect(() => readArchive(strToU8("not a zip"))).toThrow(ArchiveError);
    const bomb = new Uint8Array(20 * 1024 * 1024); // 20 MB of zeros compresses to almost nothing
    expect(() => readArchive(zip({ [ARCHIVE_INDEX]: index(["a"]), "a/manifest.json": manifest("a"), "a/assets/big.png": bomb }))).toThrow(ArchiveError);
  });

  it("never installs over built-in packs; replaces custom ones only when updating", () => {
    const packs = [{ id: "standard", files: {} }, { id: "mine", files: {} }, { id: "fresh", files: {} }];
    const existing = new Map([["standard", { builtin: true }], ["mine", { builtin: false }]]);
    expect(planInstall(packs, existing, { allowUpdate: false })).toEqual({ install: ["fresh"], update: [], refused: [{ id: "standard", reason: "built-in packs are protected" }, { id: "mine", reason: expect.stringMatching(/installed/) }] });
    expect(planInstall(packs, existing, { allowUpdate: true }).update).toEqual(["mine"]);
  });
});

describe("custom gamemode shared as an archive (acceptance criterion 25)", () => {
  it("exports a custom gamemode pack with its custom dependency and plays it after importing elsewhere", async () => {
    const { Runtime } = await import("../../src/runtime/bootstrap.js");
    const { PersistedFileSystem } = await import("../../src/platform/memory-fs.js");
    const { EditorWorkspace } = await import("../../src/ui/editor/workspace.js");
    const { builtinSource } = await import("../helpers.js");
    const mk = async () => {
      const custom = new PersistedFileSystem("custom", {}, { write: () => {}, remove: () => {} });
      const rt = new Runtime({ sources: [builtinSource(), { fs: custom, builtin: false }] });
      return new EditorWorkspace(rt, await rt.content.reload(), custom);
    };
    const a = await mk();
    await a.createPack("lib", "Library");
    await a.duplicate("examples:piece/cannon", "lib", "Big Cannon");
    await a.createPack("mine", "Mine");
    await a.duplicate("standard:gamemode/classic", "mine", "My Chess");
    // mine depends on lib (custom dependency travels with the archive).
    const man = JSON.parse(await a.registry.packs.get("mine")!.fs.readText("manifest.json"));
    man.dependencies = { ...man.dependencies, lib: "*" };
    await a.custom!.writeText("mine/manifest.json", JSON.stringify(man));
    await a.reload();
    const data = await a.exportArchive("mine");
    const b = await mk();
    const r = await b.importArchive(data);
    expect(r.install.sort()).toEqual(["lib", "mine"]);
    expect(r.problems).toEqual([]);
    expect(b.registry.entry("lib:piece/big_cannon")?.status).toBe("valid");
    const s = b.runtime.createSession("mine:gamemode/my_chess", { seed: "x" });
    expect(s.submit("e4", { player: "white" }).ok).toBe(true);
    // Importing again without "update" refuses; with it, replaces.
    expect((await b.importArchive(data)).refused.map((x) => x.id).sort()).toEqual(["lib", "mine"]);
    expect((await b.importArchive(data, { update: true })).update.sort()).toEqual(["lib", "mine"]);
  });
});
