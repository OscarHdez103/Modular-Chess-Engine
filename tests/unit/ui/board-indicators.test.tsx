/** Regression: the board draws piece indicators (it used to build its own look without them). */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Board } from "../../../src/ui/Board.js";
import { GameController } from "../../../src/ui/controller.js";
import { boardTheme, resolveTheme } from "../../../src/ui/theme.js";
import { manifest, runtimeWith } from "../../helpers.js";
import { makeRef } from "../../../src/expressions/values.js";

const files = {
  "t/manifest.json": manifest("t"),
  "t/variables/checks_taken.json": { schemaVersion: 1, name: "Checks taken", variable: { key: "checksTaken", type: "integer", scope: "player", default: 5 } },
  "t/pieces/ck.json": { schemaVersion: 1, name: "Counter king", extends: "standard:piece/king", appearance: { glyph: "king", indicators: [{ text: "$owner.vars.checksTaken" }] } },
  "t/starting_boards/sb.json": { schemaVersion: 1, name: "sb", board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"], pieces: [{ type: "t:piece/ck", owner: "white", cell: "e1" }, { type: "t:piece/ck", owner: "black", cell: "e8" }, { type: "standard:piece/pawn", owner: "white", cell: "a2" }] },
  "t/gamemodes/g.json": { schemaVersion: 1, name: "g", extends: "standard:gamemode/classic", startingBoards: ["t:starting_board/sb"], variables: ["t:variable/checks_taken"] },
};

describe("board rendering", () => {
  it("draws appearance indicators on the board and updates them when variables change", async () => {
    const { runtime, registry } = await runtimeWith(files);
    expect(registry.entry("t:gamemode/g")?.status).toBe("valid");
    const s = runtime.createSession("t:gamemode/g", { seed: "t", clock: null });
    const ctl = new GameController(s, { humanPlayers: ["white"], premovesEnabled: false, premoveClockCostMs: 0, autoQueen: true, lowTimeMs: 0 });
    const theme = boardTheme(resolveTheme(registry, "standard:theme/classic"), { highlightColors: ["#f00"] }, registry);
    const render = () =>
      renderToStaticMarkup(
        createElement(Board, {
          controller: ctl, world: s.world, state: s.state, theme, pieceSet: "vector", rotation: 0, animationMs: 0, showLegal: false, showCoordinates: false, showLastMove: false, showCheck: false, arrowColors: [], annotateTouch: false,
          onAmbiguous: () => {}, onPremoveChoice: () => {}, lastMove: null, viewer: "white",
        } as never),
      );
    const kingMarkup = (html: string, cell: string) => html.slice(html.indexOf(`data-piece-cell="${cell}"`), html.indexOf("</g></g>", html.indexOf(`data-piece-cell="${cell}"`)) + 8);
    let html = render();
    expect(kingMarkup(html, "e1")).toContain("data-indicator=\"topRight\"");
    expect(kingMarkup(html, "e1")).toMatch(/>5<\/text>/);
    expect(kingMarkup(html, "a2")).not.toContain("data-indicator");
    s.writer.transaction(() => s.writer.set(s.state.players.white!.vars, "checksTaken", 3));
    s.writer.commit();
    html = render();
    expect(kingMarkup(html, "e1")).toMatch(/>3<\/text>/);
    expect(kingMarkup(html, "e8")).toMatch(/>5<\/text>/);
    void makeRef;
  });
});
