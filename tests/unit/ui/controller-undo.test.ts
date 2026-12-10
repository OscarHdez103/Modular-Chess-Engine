/** GameController undo/redo (Phase 6A): complete state restored, bot replies taken back together, redo exact. */
import { describe, expect, it } from "vitest";
import { GameController } from "../../../src/ui/controller.js";
import { game } from "../../integration/chess-helpers.js";

const strip = (s: object) => {
  const c = structuredClone(s) as { counters?: { event?: number }; clocks?: unknown };
  if (c.counters) delete c.counters.event;
  delete c.clocks;
  return JSON.stringify(c);
};

describe("GameController undo / redo", () => {
  it("takes back moves with their complete state and replays them exactly", async () => {
    const s = await game();
    const ctl = new GameController(s, { humanPlayers: [...s.state.playerOrder], premovesEnabled: false, premoveClockCostMs: 0, autoQueen: true, lowTimeMs: 0 });
    const start = strip(s.state);
    ctl.play("e4");
    const afterE4 = strip(s.state);
    ctl.play("d5");
    ctl.play("exd5");
    const end = strip(s.state);
    expect(ctl.canUndo).toBe(true);
    expect(ctl.undo()).toBe(true);
    expect(ctl.undo()).toBe(true);
    expect(strip(s.state)).toBe(afterE4);
    expect(ctl.snapshots).toHaveLength(2);
    expect(ctl.canRedo).toBe(true);
    expect(ctl.redo()).toBe(true);
    expect(ctl.redo()).toBe(true);
    expect(strip(s.state)).toBe(end);
    expect(ctl.canRedo).toBe(false);
    // A new move after undo clears the redo stack.
    ctl.undo();
    ctl.play("e5");
    expect(ctl.canRedo).toBe(false);
    expect(s.state.history.actions.map((a) => (a.data as { san?: string }).san)).toEqual(["e4", "d5", "e5"]);
    while (ctl.undo());
    expect(strip(s.state)).toBe(start);
    // The game continues normally from the restored position.
    ctl.play("d4");
    expect(s.state.history.actions).toHaveLength(1);
  });

  it("with one human seat, undo also takes back the opponent's reply", async () => {
    const s = await game();
    const ctl = new GameController(s, { humanPlayers: ["white"], premovesEnabled: false, premoveClockCostMs: 0, autoQueen: true, lowTimeMs: 0 });
    ctl.play("e4");
    ctl.play("e5");
    ctl.play("Nf3");
    ctl.play("Nc6");
    expect(s.state.history.actions).toHaveLength(4);
    ctl.undo();
    expect(s.state.history.actions).toHaveLength(2);
    expect(s.currentPlayer).toBe("white");
  });

  it("undo is unavailable when disabled (online games)", async () => {
    const s = await game();
    const ctl = new GameController(s, { humanPlayers: ["white", "black"], premovesEnabled: false, premoveClockCostMs: 0, autoQueen: true, lowTimeMs: 0 });
    ctl.undoEnabled = false;
    ctl.play("e4");
    expect(ctl.canUndo).toBe(false);
    expect(ctl.undo()).toBe(false);
  });
});
