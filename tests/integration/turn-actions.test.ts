/** Actions per turn as facts and display data (Progressive chess and any multi-action turn). */
import { describe, expect, it } from "vitest";
import { turnActions } from "../../src/state/host.js";
import { makeRef } from "../../src/expressions/values.js";
import { game, play } from "./chess-helpers.js";

describe("actions of the current turn", () => {
  it("are allowed / used / left after every action (Progressive chess)", async () => {
    const s = await game("challenges:gamemode/progressive");
    expect(turnActions(s.state)).toEqual({ allowed: 1, used: 0, left: 1 });
    play(s, "e4");
    expect(turnActions(s.state)).toEqual({ allowed: 2, used: 0, left: 2 });
    play(s, "e5");
    expect(turnActions(s.state)).toEqual({ allowed: 2, used: 1, left: 1 });
    const ev = s.world.evaluator(s.state, { purity: "pure" });
    expect(ev.evaluate("$state.actionsLeft" as never, { state: makeRef("state", "state") } as never)).toBe(1);
    expect(ev.evaluate("$state.actionsAllowed" as never, { state: makeRef("state", "state") } as never)).toBe(2);
    play(s, "d5");
    expect(turnActions(s.state)).toEqual({ allowed: 3, used: 0, left: 3 });
  });
  it("a normal game has one action a turn", async () => {
    const s = await game();
    expect(turnActions(s.state)).toEqual({ allowed: 1, used: 0, left: 1 });
  });
});
