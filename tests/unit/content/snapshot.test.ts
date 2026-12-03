import { describe, expect, it } from "vitest";
import { restoreSnapshot } from "../../../src/content/snapshot.js";
import { builtinSource, manifest, memorySource } from "../../helpers.js";
import { Runtime } from "../../../src/runtime/bootstrap.js";

const rook = (value: number) => ({
  schemaVersion: 1, id: "p:piece/tower", name: "Tower", symbol: "T", materialValue: value,
  movementRules: [{ type: "ray", vectors: [[1, 0]], symmetry: "rotate4", maxSteps: value }],
});
const start = { schemaVersion: 1, id: "p:starting_board/s", name: "S", board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"], pieces: [{ type: "p:piece/tower", owner: "white", cell: "a1" }] };

describe("rule snapshots (spec §4 'retain the exact ruleset version', §33)", () => {
  it("are content-addressed and deterministic", async () => {
    const r = new Runtime({ sources: [builtinSource()] });
    await r.content.reload();
    const a = r.content.snapshot(["standard:starting_board/classic"]);
    const b = r.content.snapshot(["standard:starting_board/classic"]);
    expect("snapshot" in a && "snapshot" in b).toBe(true);
    if ("snapshot" in a && "snapshot" in b) {
      expect(a.snapshot.hash).toBe(b.snapshot.hash);
      expect(Object.keys(a.snapshot.definitions).sort()).toEqual([
        "standard:board/classic", "standard:piece/bishop", "standard:piece/king", "standard:piece/knight", "standard:piece/pawn",
        "standard:piece/queen", "standard:piece/rook", "standard:player/black", "standard:player/white", "standard:starting_board/classic",
      ]);
      expect(Object.isFrozen(a.snapshot.definitions["standard:piece/rook"])).toBe(true);
    }
  });

  it("a running game keeps its rules after the source JSON is edited and reloaded", async () => {
    const custom = memorySource({ "p/manifest.json": manifest("p"), "p/pieces/tower.json": rook(2), "p/s.json": start });
    const r = new Runtime({ sources: [builtinSource(), custom] });
    await r.content.reload();
    const game = r.createGame("p:starting_board/s", { seed: "x" });
    const before = game.movement.generate(game.state, "p1").length;
    expect(before).toBe(4); // 2 up + 2 right from a1

    await custom.fs.writeText("p/pieces/tower.json", JSON.stringify(rook(7)));
    await r.content.reload();
    expect(game.movement.generate(game.state, "p1").length).toBe(before); // unchanged
    const fresh = r.createGame("p:starting_board/s", { seed: "x" });
    expect(fresh.movement.generate(fresh.state, "p1").length).toBe(14);
    expect(fresh.world.snapshot.hash).not.toBe(game.world.snapshot.hash);
    expect(game.state.snapshotHash).toBe(game.world.snapshot.hash);
  });

  it("restoring verifies integrity", async () => {
    const r = new Runtime({ sources: [builtinSource()] });
    await r.content.reload();
    const res = r.content.snapshot(["standard:starting_board/classic"]);
    if (!("snapshot" in res)) throw new Error("no snapshot");
    const json = JSON.parse(JSON.stringify(res.snapshot));
    expect(restoreSnapshot(json).hash).toBe(res.snapshot.hash);
    json.definitions["standard:piece/rook"].materialValue = 50;
    expect(() => restoreSnapshot(json)).toThrow(/integrity/);
  });

  it("refuses to snapshot invalid definitions", async () => {
    const custom = memorySource({ "p/manifest.json": manifest("p"), "p/s.json": { ...start, board: "p:board/missing" } });
    const r = new Runtime({ sources: [builtinSource(), custom] });
    await r.content.reload();
    const res = r.content.snapshot(["p:starting_board/s"]);
    expect("diagnostics" in res && res.diagnostics[0]!.message).toMatch(/invalid/);
  });
});
