/** Movement-rule choices: one legal move per answer, asked when a destination has several. */
import { expect, it } from "vitest";
import { manifest, runtimeWith } from "../helpers.js";

async function sowerGame() {
  const { runtime, registry } = await runtimeWith({
    "t/manifest.json": manifest("t", { standard: "^1.0.0", examples: "^1.0.0" }),
    "t/gamemodes/g.json": { schemaVersion: 1, id: "t:gamemode/g", name: "G", extends: "standard:gamemode/classic", startingBoards: ["t:starting_board/s"] },
    "t/starting_boards/s.json": {
      schemaVersion: 1, id: "t:starting_board/s", name: "S", board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"],
      pieces: [
        { type: "standard:piece/king", owner: "white", cell: "h1" },
        { type: "standard:piece/king", owner: "black", cell: "h8" },
        { type: "examples:piece/sower", owner: "white", cell: "d4" },
      ],
    },
  });
  expect(registry.diagnostics.filter((d) => d.severity === "error").map((d) => d.message)).toEqual([]);
  return runtime.createSession("t:gamemode/g", { seed: "x" });
}

it("a rule's choice makes one legal move per answer, with its own notation; $choice drives onExecute", async () => {
  const s = await sowerGame();
  const toD5 = s.legalActions("white").filter((a) => a.from === "d4" && a.to === "d5");
  expect(toD5.map((a) => a.ruleChoices)).toEqual([{ plant: "pawn" }, { plant: "none" }]);
  expect(toD5.map((a) => s.sanOf(a)).sort()).toEqual(["Wd5[none]", "Wd5[pawn]"]);
  expect(s.submit("Wd5[pawn]", { player: "white" }).ok).toBe(true);
  expect(s.state.pieces[s.state.occupancy["d4"]!]?.type).toBe("standard:piece/pawn");
});

it("a move given from/to asks which variant, then plays the chosen one (and replays from its record)", async () => {
  const s = await sowerGame();
  const r = s.submit({ from: "d4", to: "e4" }, { player: "white" });
  expect(r.ok).toBe(true);
  const pc = s.pendingChoice as { kind: string; prompt: string; options: { value: string; label: string }[] };
  expect(pc.kind).toBe("move");
  expect(pc.prompt).toBe("Leave a pawn behind?");
  expect(pc.options.map((o) => o.label)).toEqual(["Leave a pawn", "Just move"]);
  expect(s.state.history.actions).toHaveLength(0);
  expect(s.resolveChoice(pc.options[1]!.value).ok).toBe(true);
  expect(s.state.occupancy["d4"]).toBeUndefined();
  expect(s.currentPlayer).toBe("black");
  const rec = s.state.history.actions[0]!;
  expect((rec.data as { ruleChoices?: unknown }).ruleChoices).toEqual({ plant: "none" });
  const again = await sowerGame();
  expect(again.replayRecord(rec).ok).toBe(true);
  expect(again.state.occupancy["e4"]).toBeDefined();
});
