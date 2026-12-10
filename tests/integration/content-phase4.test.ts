/** Phase 4 content features: tag selectors, tag groups, generated identifiers, built-in protection. */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { ReadOnlyFileSystem } from "../../src/content/fs.js";
import { generateId } from "../../src/content/loader.js";
import { deriveTags, tagsMatch } from "../../src/core/tags.js";
import { checkBuiltin, createProtectedCopy, loadProtectedCopy, restoreBuiltin } from "../../src/platform/builtin-guard.js";
import { NodeFileSystem } from "../../src/platform/node-fs.js";
import { Runtime } from "../../src/runtime/bootstrap.js";
import { builtinSource, manifest, memorySource, ROOT } from "../helpers.js";
import { play } from "./chess-helpers.js";

const STD = ["standard:ruleset/core", "standard:ruleset/special_moves", "standard:ruleset/royal_safety", "standard:ruleset/victory", "standard:ruleset/draws"];

async function withPack(files: Record<string, unknown>) {
  const r = new Runtime({ sources: [builtinSource(), memorySource(files)] });
  const reg = await r.content.reload();
  return { r, reg };
}

describe("tag matching", () => {
  it("lists match any; objects combine all / any / none; trailing * matches a namespace", () => {
    const tags = ["standard", "rook", "mypack:flying"];
    expect(tagsMatch(["queen", "rook"], tags)).toBe(true);
    expect(tagsMatch(["queen"], tags)).toBe(false);
    expect(tagsMatch({ all: ["rook", "standard"] }, tags)).toBe(true);
    expect(tagsMatch({ all: ["rook", "queen"] }, tags)).toBe(false);
    expect(tagsMatch({ any: ["rook"], none: ["mypack:flying"] }, tags)).toBe(false);
    expect(tagsMatch({ none: ["royal"] }, tags)).toBe(true);
    expect(tagsMatch(["mypack:*"], tags)).toBe(true);
    expect(tagsMatch(["other:*"], tags)).toBe(false);
  });
  it("tag groups derive tags (also from other groups), and nothing else", () => {
    const groups = [{ tag: "castling_partner", match: ["rook"] }, { tag: "heavy", match: { all: ["castling_partner", "standard"] } }];
    expect(deriveTags(["standard", "rook"], groups)).toEqual(["standard", "rook", "castling_partner", "heavy"]);
    expect(deriveTags(["standard", "bishop"], groups)).toEqual(["standard", "bishop"]);
  });
});

describe("tag-based gameplay selectors", () => {
  it("a custom piece tagged rook castles like a rook (user pack: Double Ghost Rook Chess)", async () => {
    const r = new Runtime({ sources: [builtinSource(), { fs: new ReadOnlyFileSystem(new NodeFileSystem(path.join(ROOT, "content/custom"))), builtin: false }] });
    await r.content.reload();
    const s = r.createSession("custom_gr:gamemode/ghost_rooks", { seed: "g" });
    expect(s.world.pieceType("examples:piece/ghost_rook").tags).toContain("castling_partner");
    play(s, "e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5");
    expect(s.submit("O-O").ok).toBe(true);
    expect(s.state.pieces[s.state.occupancy.f1!]!.type).toBe("examples:piece/ghost_rook");
    expect(s.state.pieces[s.state.occupancy.g1!]!.type).toBe("standard:piece/king");
  });

  it("a custom piece without the tag cannot castle; adding a tag changes nothing else", async () => {
    const piece = (tags: string[]) => ({ schemaVersion: 1, name: "Wazir rook", symbol: "W", materialValue: 5, tags, movementRules: [{ id: "slide", type: "ray", vectors: [[1, 0]], symmetry: "rotate4", maxSteps: "unlimited" }] });
    const board = { schemaVersion: 1, name: "Pos", board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"], pieces: [{ type: "t:piece/w", owner: "white", cell: "h1" }, { type: "standard:piece/king", owner: "white", cell: "e1" }, { type: "standard:piece/king", owner: "black", cell: "e8" }] };
    const gm = { schemaVersion: 1, name: "T", players: ["standard:player/white", "standard:player/black"], startingBoards: ["t:starting_board/pos"], rulesets: STD, control: "standard:control/alternating_turns", notation: "standard:notation/san" };
    for (const [tags, castles] of [[["mine"], false], [["mine", "rook"], true]] as const) {
      const { r, reg } = await withPack({ "t/manifest.json": manifest("t"), "t/pieces/w.json": piece([...tags]), "t/starting_boards/pos.json": board, "t/gamemodes/g.json": gm });
      expect(reg.errors()).toEqual([]);
      const s = r.createSession("t:gamemode/g", { seed: "t" });
      expect(s.result?.reason ?? null).toBeNull();
      expect(s.legalActions().some((a) => a.tags.includes("castling")), tags.join()).toBe(castles);
      expect(s.legalActions().filter((a) => !a.tags.includes("castling")).length).toBe(14); // 5 king + 9 rook moves either way
    }
  });

  it("promotion offers custom pieces tagged promotion_target; abilities can be granted by tag", async () => {
    const files = {
      "t/manifest.json": manifest("t", { standard: "^1.0.0", examples: "^1.0.0" }),
      "t/pieces/amazon.json": { schemaVersion: 1, name: "Amazon", symbol: "A", materialValue: 12, tags: ["promotion_target", "t:flyer"], movementRules: [{ id: "q", type: "ray", vectors: [[1, 0], [1, 1]], symmetry: "rotate4", maxSteps: "unlimited" }, { id: "n", type: "leap", vectors: [[1, 2]], symmetry: "rotate8" }] },
      "t/starting_boards/pos.json": { schemaVersion: 1, name: "Pos", board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"], pieces: [{ type: "standard:piece/pawn", owner: "white", cell: "a7" }, { type: "standard:piece/king", owner: "white", cell: "e1" }, { type: "standard:piece/king", owner: "black", cell: "h8" }, { type: "t:piece/amazon", owner: "white", cell: "d4" }] },
      "t/gamemodes/g.json": { schemaVersion: 1, name: "T", players: ["standard:player/white", "standard:player/black"], startingBoards: ["t:starting_board/pos"], rulesets: [...STD, "examples:ruleset/reserves"], control: "examples:control/move_drop_ability", notation: "standard:notation/san", abilities: ["examples:ability/freeze"], effects: ["examples:effect/frozen"], abilityGrants: [{ ability: "examples:ability/freeze", pieces: { tags: ["t:*"] } }], gameVariables: [] },
    };
    const { r, reg } = await withPack(files);
    expect(reg.errors()).toEqual([]);
    const s = r.createSession("t:gamemode/g", { seed: "t" });
    const promos = new Set(s.legalActions().filter((a) => a.from === "a7").map((a) => Object.values(a.choices ?? {})[0]));
    expect(promos).toEqual(new Set(["standard:piece/queen", "standard:piece/rook", "standard:piece/bishop", "standard:piece/knight", "t:piece/amazon"]));
    const sources = s.abilities.available("white").map((x) => x.source);
    expect(sources.length).toBe(1);
    expect(s.state.pieces[sources[0]!]!.type).toBe("t:piece/amazon"); // only the tagged piece, not the king or pawn
  });
});

describe("asset files and icons", () => {
  it("image files referenced by assets become data URLs; definitions use them as icons", async () => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const { reg } = await withPack({
      "a/manifest.json": manifest("a"),
      "a/assets/images/dragon.png": png,
      "a/assets/images/dragon.svg": "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'><circle cx='5' cy='5' r='4' fill='currentColor'/></svg>",
      "a/assets/dragon.json": { schemaVersion: 1, name: "Dragon", type: "image", file: "images/dragon.png" },
      "a/assets/dragon_svg.json": { schemaVersion: 1, name: "Dragon (vector)", type: "svg", file: "images/dragon.svg" },
      "a/assets/missing.json": { schemaVersion: 1, name: "Missing", type: "image", file: "nope.png" },
      "a/pieces/dragon.json": { schemaVersion: 1, name: "Dragon", symbol: "D", materialValue: 7, appearance: { asset: "a:asset/dragon_svg" }, movementRules: [] },
      "a/bots/drake.json": { schemaVersion: 1, name: "Drake", icon: "a:asset/dragon", engine: "standard:engine/generic" },
    });
    expect(reg.errors()).toEqual([]);
    expect(String(reg.get("a:asset/dragon")!.data)).toBe(`data:image/png;base64,${png}`);
    expect(String(reg.get("a:asset/dragon_svg")!.data)).toContain("currentColor");
    expect(reg.diagnostics.some((d) => d.code === "content.asset-file" && /not found/.test(d.message))).toBe(true);
    expect(reg.get("a:bot_profile/drake")!.icon).toBe("a:asset/dragon");
  });
});

describe("generated identifiers", () => {
  it("are derived from pack, kind folder and path; explicit ids still work; collisions are errors", async () => {
    expect(generateId("mine", "pieces/fairy/amazon.json")).toEqual({ id: "mine:piece/fairy/amazon" });
    expect(generateId("mine", "bots/easy.json")).toEqual({ id: "mine:bot_profile/easy" });
    expect(generateId("mine", "notes/x.json")).toHaveProperty("error");
    expect(generateId("mine", "pieces/Bad Name.json")).toEqual({ id: "mine:piece/bad_name" }); // names are normalised
    const piece = { schemaVersion: 1, name: "P", symbol: "P", materialValue: 1, movementRules: [] };
    const { reg } = await withPack({ "g/manifest.json": manifest("g"), "g/pieces/a.json": piece, "g/pieces/sub/b.json": piece, "g/pieces/c.json": { ...piece, id: "g:piece/stable_name" } });
    expect(reg.get("g:piece/a")).toBeTruthy();
    expect(reg.get("g:piece/sub/b")).toBeTruthy();
    expect(reg.get("g:piece/stable_name")).toBeTruthy();
    expect(reg.diagnostics.some((d) => d.code === "content.generated-id")).toBe(true);
    const clash = await withPack({ "g/manifest.json": manifest("g"), "g/pieces/a.json": piece, "g/pieces/z.json": { ...piece, id: "g:piece/a" } });
    expect(clash.reg.errors().some((d) => d.code === "content.duplicate-id")).toBe(true);
  });
  it("the built-in packs use generated ids (tag group, challenge bots)", async () => {
    const { reg } = await withPack({});
    expect(reg.get("standard:tag_group/castling_partner")).toBeTruthy();
    expect(reg.get("examples:bot_profile/second_best")).toBeTruthy();
  });
});

describe("built-in content protection", () => {
  it("the protected copy matches content/builtin (run npm run content:protect after intentional edits)", () => {
    const c = checkBuiltin(path.join(ROOT, "content/builtin"), loadProtectedCopy(path.join(ROOT, "resources/protected/builtin-content.json")));
    expect(c).toEqual({ missing: [], modified: [], extra: [] });
  });

  it("restores deleted and modified files, backs up the damaged versions, leaves custom packs alone", () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "mc-guard-"));
    try {
      const builtin = path.join(tmp, "content/builtin");
      const custom = path.join(tmp, "content/custom/mine/manifest.json");
      cpSync(path.join(ROOT, "content/builtin"), builtin, { recursive: true });
      cpSync(path.join(ROOT, "content/custom"), path.join(tmp, "content/custom"), { recursive: true });
      mkdirSync(path.dirname(custom), { recursive: true });
      writeFileSync(custom, "{}");
      const copy = createProtectedCopy(builtin);
      unlinkSync(path.join(builtin, "standard/pieces/king.json"));
      writeFileSync(path.join(builtin, "standard/pieces/queen.json"), "{ broken");
      writeFileSync(path.join(builtin, "standard/pieces/stray.json"), "{}");
      const report = restoreBuiltin(builtin, copy, path.join(tmp, "content/.recovered"));
      expect(report.restored.sort()).toEqual(["standard/pieces/king.json", "standard/pieces/queen.json"]);
      expect(report.removedExtra).toEqual(["standard/pieces/stray.json"]);
      expect(checkBuiltin(builtin, copy)).toEqual({ missing: [], modified: [], extra: [] });
      expect(readFileSync(path.join(report.backup!, "standard/pieces/queen.json"), "utf8")).toBe("{ broken");
      expect(existsSync(path.join(report.backup!, "standard/pieces/stray.json"))).toBe(true);
      expect(readFileSync(custom, "utf8")).toBe("{}"); // user packs untouched
      expect(restoreBuiltin(builtin, copy, path.join(tmp, "content/.recovered")).restored).toEqual([]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
