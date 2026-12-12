/** "amend" rule entries: extra conditions on other rule entries, whole rulesets and triggers. */
import { describe, expect, it } from "vitest";
import { gamemode, load, meta, STD_RULESETS } from "./pack-helpers.js";
import { play } from "./chess-helpers.js";

const fromPly2 = { type: "compare", left: "$state.ply", operator: "greaterOrEqual", right: 2 };
const knights = (s: { legalActions(): { from?: string; piece?: string }[] }) => s.legalActions().filter((a) => a.from === "g1" || a.from === "b1" || a.from === "g8" || a.from === "b8").length;

async function game(amend: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const { runtime, bad } = await load({
    "m/gamemodes/g.json": gamemode({ rulesets: [...STD_RULESETS, "m:ruleset/extra", "m:ruleset/amend"] }),
    "m/rulesets/extra.json": { ...meta("m:ruleset/extra"), rules: [{ key: "no_knights", type: "actionFilter", mode: "forbid", match: { type: "pieceHasTag", piece: "$piece", tags: ["knight"] } }] },
    "m/rulesets/amend.json": { ...meta("m:ruleset/amend"), rules: [{ key: "later", type: "amend", when: fromPly2, ...amend }] },
    ...extra,
  });
  expect(bad.map((b) => b.diagnostics.map((d) => d.message))).toEqual([]);
  return runtime.createSession("m:gamemode/g", { seed: "a", clock: null });
}

describe("amend rule entries", () => {
  it("add a condition to named entries without replacing them", async () => {
    const s = await game({ rules: ["no_knights"] });
    expect(knights(s)).toBe(4); // ply 0: the filter does not apply yet
    play(s, "e4", "e5");
    expect(knights(s)).toBe(0); // ply 2: it does
  });

  it("can target every entry of a ruleset file", async () => {
    const s = await game({ rulesets: ["m:ruleset/extra"] });
    expect(knights(s)).toBe(4);
    play(s, "e4", "e5");
    expect(knights(s)).toBe(0);
  });

  it("can change properties and leave unrelated entries alone", async () => {
    const s = await game({ rules: ["no_knights"], set: { mode: "restrictTo" } });
    play(s, "e4", "e5");
    // restrictTo: only knight moves remain.
    expect(s.legalActions().every((a) => a.from === "g1" || a.from === "b1")).toBe(true);
    expect(s.rules.rules.get("no_knights")?.amendedBy).toEqual(["later"]);
    expect(s.rules.rules.get("royal_safety")?.when).toBeUndefined();
  });

  it("adds conditions to triggers", async () => {
    const trig = { ...meta("m:trigger/count"), event: "move.executed", actions: [{ type: "modifyVariable", scope: "game", key: "n", operation: "add", value: 1 }] };
    const s = await game({ triggers: ["m:trigger/count"] }, {
      "m/triggers/count.json": trig,
      "m/gamemodes/g.json": gamemode({ rulesets: [...STD_RULESETS, "m:ruleset/extra", "m:ruleset/amend"], triggers: ["m:trigger/count"], gameVariables: [{ key: "n", scope: "game", type: "integer", default: 0 }] }),
    });
    play(s, "e4", "e5", "d4", "d5");
    expect(s.state.vars.game.n).toBe(2); // moves made at ply 0 and 1 did not count
  });
});
