/** Coordinates on boards with missing squares: every rank and file still gets its label. */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Board } from "../../../src/ui/Board.js";
import { GameController } from "../../../src/ui/controller.js";
import { boardTheme, resolveTheme } from "../../../src/ui/theme.js";
import { manifest, runtimeWith } from "../../helpers.js";

const files = {
  "t/manifest.json": manifest("t"),
  // a1, a2 and b1 do not exist: the "1" goes to c1 and the "a" to a3.
  "t/boards/b.json": { schemaVersion: 1, name: "b", topology: "grid", dimensions: { width: 8, height: 8 }, shape: { excludedCells: [[0, 0], [0, 1], [1, 0]] }, regions: { promotion: { type: "rank", rank: 7 } } },
  "t/starting_boards/sb.json": { schemaVersion: 1, name: "sb", board: "t:board/b", players: ["standard:player/white", "standard:player/black"], pieces: [{ type: "standard:piece/king", owner: "white", cell: "e1" }, { type: "standard:piece/king", owner: "black", cell: "e8" }] },
  "t/gamemodes/g.json": { schemaVersion: 1, name: "g", extends: "standard:gamemode/classic", startingBoards: ["t:starting_board/sb"] },
};

describe("board coordinates", () => {
  it("label the first existing square of each rank and the last of each file", async () => {
    const { runtime, registry } = await runtimeWith(files);
    const bad = registry.list(undefined, { includeInvalid: true }).filter((e) => e.packId === "t" && e.status !== "valid");
    expect(bad.map((b) => b.diagnostics.map((d) => d.message))).toEqual([]);
    const s = runtime.createSession("t:gamemode/g", { seed: "t", clock: null });
    const ctl = new GameController(s, { humanPlayers: ["white"], premovesEnabled: false, autoQueen: true, lowTimeMs: 0 });
    const theme = boardTheme(resolveTheme(registry, "standard:theme/classic"), { highlightColors: ["#f00"] }, registry);
    const html = renderToStaticMarkup(
      createElement(Board, {
        controller: ctl, world: s.world, state: s.state, theme, pieceSet: "vector", rotation: 0, animationMs: 0, showLegal: false, showCoordinates: true, showLastMove: false, showCheck: false, arrowColors: [], annotateTouch: false,
        onAmbiguous: () => {}, onPremoveChoice: () => {}, lastMove: null, viewer: "white",
      } as never),
    );
    const labels = [...html.matchAll(/<text[^>]*class="coord"[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
    expect(labels.filter((l) => /^\d+$/.test(l!)).sort()).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    expect(labels.filter((l) => /^[a-z]$/.test(l!)).sort()).toEqual(["a", "b", "c", "d", "e", "f", "g", "h"]);
  });
});
