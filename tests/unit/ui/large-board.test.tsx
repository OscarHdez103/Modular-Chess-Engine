/**
 * Large boards (spec §37): a 32×32 board with 128 pieces renders every cell and piece, and stays
 * fast enough to redraw on every move (rendering cost grows with cells, not with game history).
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Board } from "../../../src/ui/Board.js";
import { GameController } from "../../../src/ui/controller.js";
import { boardTheme, resolveTheme } from "../../../src/ui/theme.js";
import { manifest, runtimeWith } from "../../helpers.js";

const N = 32;
const pieces = [];
for (let x = 0; x < N; x++) {
  pieces.push({ type: "standard:piece/pawn", owner: "white", cell: [x, 1] }, { type: "standard:piece/pawn", owner: "black", cell: [x, N - 2] });
  pieces.push({ type: x === 16 ? "standard:piece/king" : "standard:piece/rook", owner: "white", cell: [x, 0] }, { type: x === 16 ? "standard:piece/king" : "standard:piece/rook", owner: "black", cell: [x, N - 1] });
}
const files = {
  "t/manifest.json": manifest("t"),
  "t/boards/big.json": { schemaVersion: 1, name: "big", topology: "grid", dimensions: { width: N, height: N }, regions: { promotion: { type: "rank", rank: N - 1 } } },
  "t/starting_boards/big.json": { schemaVersion: 1, name: "big", board: "t:board/big", players: ["standard:player/white", "standard:player/black"], pieces },
  "t/gamemodes/big.json": { schemaVersion: 1, name: "big", extends: "standard:gamemode/classic", startingBoards: ["t:starting_board/big"] },
};

describe("large-board rendering", () => {
  it("renders a 32×32 board with 128 pieces quickly", async () => {
    const { runtime, registry } = await runtimeWith(files);
    const s = runtime.createSession("t:gamemode/big", { seed: "t", clock: null });
    const ctl = new GameController(s, { humanPlayers: ["white"], premovesEnabled: false, autoQueen: true, lowTimeMs: 0 });
    const theme = boardTheme(resolveTheme(registry, "standard:theme/classic"), { highlightColors: ["#f00"] }, registry);
    const render = () =>
      renderToStaticMarkup(
        createElement(Board, {
          controller: ctl, world: s.world, state: s.state, theme, pieceSet: "vector", rotation: 0, animationMs: 0, showLegal: true, showCoordinates: true, showLastMove: true, showCheck: true, arrowColors: [], annotateTouch: false,
          onAmbiguous: () => {}, onPremoveChoice: () => {}, lastMove: null, viewer: "white",
        } as never),
      );
    render(); // warm-up (caches, glyphs)
    const t0 = performance.now();
    const html = render();
    const ms = performance.now() - t0;
    expect(html.match(/role="gridcell"/g)?.length).toBe(N * N);
    expect(html.match(/data-piece=/g)?.length ?? html.match(/class="piece/g)?.length).toBe(4 * N);
    expect(ms).toBeLessThan(1500); // generous for slow CI machines; typically well under 200 ms
    // Legal moves on the large board are generated without trouble.
    expect(s.legalActions().length).toBeGreaterThan(N);
  }, 30_000);
});
