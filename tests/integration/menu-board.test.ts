/** Main-screen board (Phase 7B): middlegame start positions and the "decided" rule. */
import { describe, expect, it } from "vitest";
import { GenericEngine } from "../../src/engines/generic.js";
import { MENU_POSITIONS, menuGameDecided } from "../../src/ui/MenuBoard.js";
import { runtime } from "./chess-helpers.js";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR";

describe("main-screen board", () => {
  it("starts only from legal, undecided middlegame positions (never the initial position)", async () => {
    const rt = await runtime();
    expect(MENU_POSITIONS.length).toBeGreaterThanOrEqual(20);
    expect(new Set(MENU_POSITIONS).size).toBe(MENU_POSITIONS.length);
    for (const fen of MENU_POSITIONS) {
      expect(fen.startsWith(START)).toBe(false);
      const s = rt.createSessionFromFen("standard:gamemode/classic", fen, { seed: "m", clock: null });
      expect(s.legalActions().length).toBeGreaterThan(10);
      expect(menuGameDecided(s, null)).toBe(false);
      expect(Object.values(s.state.pieces).filter((p) => p.location === "board").length).toBeGreaterThanOrEqual(20);
    }
  });
  it("plays engine moves until the game is decided, then would move on", async () => {
    const rt = await runtime();
    const s = rt.createSessionFromFen("standard:gamemode/classic", "6k1/5ppp/8/8/8/8/5PPP/3QR1K1 w - - 0 1", { seed: "m", clock: null });
    const def = rt.content.registry!.get("standard:engine/generic") as never;
    const e = new GenericEngine("standard:engine/generic", def);
    const r = await e.analyse({ session: s, player: s.state.control.currentPlayer!, limits: { depth: 3 }, multiPV: 1, signal: new AbortController().signal });
    expect(menuGameDecided(s, { score: r.ranked[0]!.score, mate: r.ranked[0]!.mate ?? null })).toBe(true); // a queen and a rook up: decided
    expect(menuGameDecided(s, { score: 40 })).toBe(false); // balanced score, 10 pieces: not decided
    const few = rt.createSessionFromFen("standard:gamemode/classic", "6k1/5pp1/8/8/8/8/5PP1/6K1 w - - 0 1", { seed: "m", clock: null });
    expect(menuGameDecided(few, { score: 0 })).toBe(true); // few pieces left
  });
});
