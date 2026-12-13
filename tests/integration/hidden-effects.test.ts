/** Configurable visibility of effects (spec §34): "owner" effects reach only their owner's view, "none" nobody's. */
import { describe, expect, it } from "vitest";
import { makeRef } from "../../src/expressions/values.js";
import { effectVisibleTo, viewFor } from "../../src/networking/view.js";
import { manifest, runtimeWith } from "../helpers.js";

const files = {
  "h/manifest.json": manifest("h"),
  "h/effects/secret.json": { schemaVersion: 1, name: "Secret", target: "piece", visibility: "owner", modifiers: [{ type: "materialValue", multiplier: 2 }] },
  "h/effects/curse.json": { schemaVersion: 1, name: "Curse", target: "piece", visibility: "none", modifiers: [] },
  "h/effects/open.json": { schemaVersion: 1, name: "Open", target: "piece", modifiers: [] },
  "h/gamemodes/g.json": { schemaVersion: 1, name: "g", extends: "standard:gamemode/classic", effects: ["h:effect/secret", "h:effect/curse", "h:effect/open"] },
};

describe("effect visibility", () => {
  it("is applied to each participant's view", async () => {
    const { runtime } = await runtimeWith(files);
    const s = runtime.createSession("h:gamemode/g", { seed: "x", clock: null });
    const queen = Object.values(s.state.pieces).find((p) => p.type === "standard:piece/queen" && p.owner === "white")!;
    s.writer.transaction(() =>
      s.executor.execute(s.host, ["h:effect/secret", "h:effect/curse", "h:effect/open"].map((effect) => ({ type: "applyEffect", effect, target: "$q" })) as never, { state: makeRef("state", "state"), params: s.state.params, q: makeRef("piece", queen.id) } as never),
    );
    const names = (st: ReturnType<typeof viewFor>) => st.pieces[queen.id]!.effects.map((e) => e.effect).sort();
    expect(names(viewFor(s, ["white"]))).toEqual(["h:effect/open", "h:effect/secret"]);
    expect(names(viewFor(s, ["black"]))).toEqual(["h:effect/open"]);
    expect(names(viewFor(s, []))).toEqual(["h:effect/open"]); // spectators
    // The effects keep working on the host whatever the views show.
    expect(s.state.pieces[queen.id]!.effects).toHaveLength(3);
    expect(effectVisibleTo({ visibility: "owner" }, "white", "white")).toBe(true);
  });
});
