/** A starting board can be given as a FEN (no piece list); pure FEN ↔ placement conversions. */
import { expect, it } from "vitest";
import { manifest, runtimeWith } from "../helpers.js";
import { fenFromPlacement, placementFromFen } from "../../src/persistence/fen.js";

it("a starting board with only a FEN is set up from it (pieces, side to move, castling)", async () => {
  const { runtime, registry } = await runtimeWith({
    "t/manifest.json": manifest("t", { standard: "^1.0.0" }),
    "t/gamemodes/g.json": { schemaVersion: 1, id: "t:gamemode/g", name: "G", extends: "standard:gamemode/classic", startingBoards: ["t:starting_board/f"] },
    "t/starting_boards/f.json": { schemaVersion: 1, id: "t:starting_board/f", name: "F", board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"], fen: "4k3/8/8/8/8/8/8/R3K2R b K - 3 20" },
  });
  expect(registry.diagnostics.filter((d) => d.severity === "error").map((d) => d.message)).toEqual([]);
  const s = runtime.createSession("t:gamemode/g", { seed: "x" });
  expect(s.currentPlayer).toBe("black");
  expect(s.currentFen()).toBe("4k3/8/8/8/8/8/8/R3K2R b K - 3 20");
  expect(s.submit("Kd8", { player: "black" }).ok).toBe(true);
  expect(s.legalActions("white").some((a) => /O-O$/.test(s.sanOf(a)))).toBe(true);
  expect(s.legalActions("white").some((a) => /O-O-O/.test(s.sanOf(a)))).toBe(false);
});

it("converts between a FEN placement and a piece list", () => {
  const map = { pieces: { K: "k", R: "r" }, players: ["white", "black"] as [string, string] };
  const cell = (x: number, y: number) => `${"abcdefgh"[x]}${y + 1}`;
  const list = placementFromFen("4k3/8/8/8/8/8/8/R3K3 w - - 0 1", map, 8, 8, cell);
  expect(list).toEqual([{ type: "k", owner: "black", cell: "e8" }, { type: "r", owner: "white", cell: "a1" }, { type: "k", owner: "white", cell: "e1" }]);
  expect(fenFromPlacement(list, map, 8, 8, cell)).toBe("4k3/8/8/8/8/8/8/R3K3");
  expect(fenFromPlacement([{ type: "x", owner: "white", cell: "a1" }], map, 8, 8, cell)).toBeNull();
  expect(() => placementFromFen("9/8/8/8/8/8/8/8 w", map, 8, 8, cell)).toThrow(/too long|squares/);
});
