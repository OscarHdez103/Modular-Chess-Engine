/** Advanced pass-through: counts (fixed and computed), piece filters, conditions; old rules unchanged. */
import { expect, it } from "vitest";
import { manifest, runtimeWith } from "../helpers.js";

async function at(pieces: { type: string; owner: string; cell: string; vars?: Record<string, number> }[]) {
  const { runtime, registry } = await runtimeWith({
    "t/manifest.json": manifest("t", { standard: "^1.0.0", examples: "^1.0.0" }),
    "t/gamemodes/g.json": { schemaVersion: 1, id: "t:gamemode/g", name: "G", extends: "standard:gamemode/classic", startingBoards: ["t:starting_board/s"] },
    "t/starting_boards/s.json": {
      schemaVersion: 1, id: "t:starting_board/s", name: "S", board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"],
      pieces: [{ type: "standard:piece/king", owner: "white", cell: "h1" }, { type: "standard:piece/king", owner: "black", cell: "h8" }, ...pieces],
    },
  });
  expect(registry.diagnostics.filter((d) => d.severity === "error").map((d) => d.message)).toEqual([]);
  const s = runtime.createSession("t:gamemode/g", { seed: "x" });
  return (from: string) => s.legalActions("white").filter((a) => a.from === from).map((a) => a.to!).sort();
}

it("hurdler: passes up to two pawns of either side, never other pieces", async () => {
  const to = await at([
    { type: "examples:piece/hurdler", owner: "white", cell: "a1" },
    { type: "standard:piece/pawn", owner: "white", cell: "a2" },
    { type: "standard:piece/pawn", owner: "black", cell: "a4" },
    { type: "standard:piece/pawn", owner: "black", cell: "a6" },
    { type: "standard:piece/knight", owner: "black", cell: "c1" },
  ]);
  // a-file: passes a2 (own) and a4 (enemy pawn: may capture it too), stops before a third pawn (a6 can be captured).
  expect(to("a1")).toEqual(["a3", "a4", "a5", "a6", "b1", "c1"]);
});

it("spectre: must pass a piece, up to its charges, only non-royal pieces worth less than 5", async () => {
  const to = await at([
    { type: "examples:piece/spectre", owner: "white", cell: "a1" },
    { type: "standard:piece/pawn", owner: "white", cell: "b2" },
    { type: "standard:piece/knight", owner: "black", cell: "d4" },
    { type: "standard:piece/rook", owner: "black", cell: "f6" },
  ]);
  // Must pass b2 first; then c3, d4 (capture), passes d4 (2nd charge), e5, f6 (capture; cannot pass a rook).
  expect(to("a1")).toEqual(["c3", "d4", "e5", "f6"]);
  const one = await at([
    { type: "examples:piece/spectre", owner: "white", cell: "a1", vars: { charges: 1 } },
    { type: "standard:piece/pawn", owner: "white", cell: "b2" },
    { type: "standard:piece/knight", owner: "black", cell: "d4" },
  ]);
  expect(one("a1")).toEqual(["c3", "d4"]);
});

it("existing pass-through rules behave as before (ghost rook passes own pieces)", async () => {
  const to = await at([
    { type: "examples:piece/ghost_rook", owner: "white", cell: "a1" },
    { type: "standard:piece/pawn", owner: "white", cell: "a2" },
    { type: "standard:piece/pawn", owner: "black", cell: "a5" },
  ]);
  expect(to("a1").filter((c) => c.startsWith("a"))).toEqual(["a3", "a4", "a5"]);
});
