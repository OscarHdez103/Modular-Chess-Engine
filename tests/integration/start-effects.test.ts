/** Effects written on placed pieces (starting board) and on board cells apply from the start. */
import { expect, it } from "vitest";
import { manifest, runtimeWith } from "../helpers.js";

it("starting-board piece effects and board cell effects are applied when the game starts", async () => {
  const { runtime, registry } = await runtimeWith({
    "t/manifest.json": manifest("t", { standard: "^1.0.0", examples: "^1.0.0" }),
    "t/boards/b.json": { schemaVersion: 1, id: "t:board/b", name: "B", topology: "grid", dimensions: { width: 8, height: 8 }, coordinateSystem: { type: "algebraic" }, cells: [{ at: "d4", effects: ["t:effect/marked"] }] },
    "t/effects/marked.json": { schemaVersion: 1, id: "t:effect/marked", name: "Marked", target: "cell", duration: { unit: "permanent" }, modifiers: [] },
    "t/gamemodes/g.json": { schemaVersion: 1, id: "t:gamemode/g", name: "G", extends: "standard:gamemode/classic", startingBoards: ["t:starting_board/s"] },
    "t/starting_boards/s.json": {
      schemaVersion: 1, id: "t:starting_board/s", name: "S", board: "t:board/b", players: ["standard:player/white", "standard:player/black"],
      pieces: [
        { type: "standard:piece/king", owner: "white", cell: "e1" },
        { type: "standard:piece/king", owner: "black", cell: "e8" },
        { type: "standard:piece/rook", owner: "white", cell: "a1", effects: ["examples:effect/frozen"] },
      ],
    },
  });
  const bad = registry.diagnostics.filter((d) => d.severity === "error");
  expect(bad.map((d) => d.message)).toEqual([]);
  const s = runtime.createSession("t:gamemode/g", { seed: "x" });
  const rook = Object.values(s.state.pieces).find((p) => p.cell === "a1")!;
  expect(rook.effects.map((e) => e.effect)).toEqual(["examples:effect/frozen"]);
  expect(s.legalActions("white").some((a) => a.piece === rook.id)).toBe(false);
  expect(s.state.board.cells["d4"]!.effects.map((e) => e.effect)).toEqual(["t:effect/marked"]);
});
