/** Phase 5 patch 4: effect modifier options, tag removal, king values, overlays, failure reports. */
import { describe, expect, it } from "vitest";
import { manifest, runtimeWith } from "../helpers.js";
import { makeRef } from "../../src/expressions/values.js";

const errs = (registry: Awaited<ReturnType<typeof runtimeWith>>["registry"], pack: string) =>
  registry.list(undefined, { includeInvalid: true }).filter((e) => e.packId === pack).flatMap((e) => e.diagnostics.filter((d) => d.severity === "error").map((d) => `${e.id}${d.pointer}: ${d.message}`));

describe("effect modifiers", () => {
  it("every modifier type has its options in the schema (validated, known to the editor)", async () => {
    const { registry, runtime } = await runtimeWith({
      "t/manifest.json": manifest("t", { standard: "^1.0.0" }),
      "t/effects/ok.json": { schemaVersion: 1, name: "ok", target: "piece", modifiers: [{ type: "materialValue", set: 0, multiplier: 2, delta: 1 }, { type: "appearance", overlay: "❄️", badge: "2" }, { type: "movementRange", max: 2 }] },
      "t/effects/bad.json": { schemaVersion: 1, name: "bad", target: "piece", modifiers: [{ type: "materialValue", sett: 0 }] },
    });
    const e = errs(registry, "t");
    expect(e.filter((x) => x.startsWith("t:effect/ok"))).toEqual([]);
    const bad = registry.list(undefined, { includeInvalid: true }).find((x) => x.id === "t:effect/bad")!;
    expect(bad.diagnostics.some((d) => d.pointer === "/modifiers/0/sett" && d.code === "schema.unknown-property")).toBe(true);
    const mv = runtime.registries.extensions.primitiveTypes("modifier").find((p) => p.type === "materialValue")!;
    expect(Object.keys((mv.schema as { properties: object }).properties)).toEqual(expect.arrayContaining(["set", "multiplier", "delta", "pieces"]));
  });
});

describe("inheritance", () => {
  it("an extending definition can remove inherited fields (tags, category) or replace them with an empty list", async () => {
    const { registry } = await runtimeWith({
      "t/manifest.json": manifest("t"),
      "t/gamemodes/removed.json": { schemaVersion: 1, name: "r", extends: "standard:gamemode/classic", tags: { $delete: true }, category: { $delete: true } },
      "t/gamemodes/empty.json": { schemaVersion: 1, name: "e", extends: "standard:gamemode/classic", tags: [] },
      "t/gamemodes/replaced.json": { schemaVersion: 1, name: "x", extends: "standard:gamemode/classic", tags: ["multiplayer"] },
    });
    expect(errs(registry, "t")).toEqual([]);
    const g = (id: string) => registry.get(`t:gamemode/${id}`) as { tags?: string[]; category?: string };
    expect(g("removed").tags).toBeUndefined();
    expect(g("removed").category).toBeUndefined();
    expect(g("empty").tags).toEqual([]);
    expect(g("replaced").tags).toEqual(["multiplayer"]);
    expect((registry.get("standard:gamemode/classic") as { tags: string[] }).tags.length).toBeGreaterThan(0);
  });
});

describe("built-in engine and royal pieces", () => {
  it("values capturing a royal piece by its material value unless the rules make it decisive", async () => {
    const { GenericEngine } = await import("../../src/engines/generic.js");
    const files = {
      "t/manifest.json": manifest("t"),
      "t/rulesets/no_safety.json": { schemaVersion: 1, name: "no safety", rules: [{ key: "royal_safety", type: "royalSafety", mode: "ignore" }] },
      "t/gamemodes/free_kings.json": { schemaVersion: 1, name: "free", extends: "standard:gamemode/classic", rulesets: ["standard:ruleset/core", "standard:ruleset/draws", "t:ruleset/no_safety"] },
      "t/gamemodes/valued_kings.json": { schemaVersion: 1, name: "valued", extends: "t:gamemode/free_kings", pieceValues: [{ pieces: { types: ["standard:piece/king"] }, value: 20 }] },
    };
    const { runtime, registry } = await runtimeWith(files);
    expect(errs(registry, "t")).toEqual([]);
    // Rook d1 can take the king on d8, rook h1 the pawn on h4; Black keeps a pawn to move afterwards.
    const FEN = "3k4/p7/8/8/7p/8/8/3RK2R w - - 0 1";
    const eng = new GenericEngine("g", registry.get("standard:engine/generic")! as never);
    const best = async (gm: string) => {
      const s = runtime.createSessionFromFen(gm, FEN, { seed: "t", clock: null } as never);
      return (await eng.analyse({ session: s, player: s.currentPlayer!, limits: { depth: 1 }, multiPV: 1, signal: new AbortController().signal })).ranked[0]!.key;
    };
    expect(await best("t:gamemode/free_kings")).toMatch(/:h1:h4:/); // king worth 0: the pawn is worth more
    expect(await best("t:gamemode/valued_kings")).toMatch(/:d1:d8:/); // king worth 20
    expect(await best("examples:gamemode/king_capture")).toMatch(/:d1:d8:/); // capturing it wins (trigger seen in search)
  }, 60_000);
});

describe("piece appearance indicators and effect looks", () => {
  it("shows variable values and conditional images, effect overlays/badges/tint, hides pieces from opponents", async () => {
    const { lookExtras, previewIndicators } = await import("../../src/ui/indicators.js");
    const files = {
      "t/manifest.json": manifest("t"),
      "t/assets/eye.json": { schemaVersion: 1, name: "eye", type: "svg", svg: "<svg viewBox='0 0 100 100'><circle cx='50' cy='50' r='40'/></svg>" },
      "t/pieces/ck.json": {
        schemaVersion: 1, name: "Counter king", extends: "standard:piece/king",
        variables: [{ key: "checksLeft", type: "integer", scope: "piece", default: 3 }],
        appearance: { glyph: "king", indicators: [
          { text: "$piece.vars.checksLeft", position: "topRight", preview: "3" },
          { asset: "t:asset/eye", position: "bottomLeft", when: { type: "expression", value: { op: "lt", args: ["$piece.vars.checksLeft", 2] } } },
          { text: "secret", visibleTo: "owner", position: "bottom" },
        ] },
      },
      "t/effects/ghost.json": { schemaVersion: 1, name: "ghost", target: "piece", modifiers: [{ type: "appearance", tint: "#88ccff", badge: "2", overlay: "❄️" }, { type: "visibility", hiddenFrom: "opponents" }] },
      "t/starting_boards/sb.json": { schemaVersion: 1, name: "sb", board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"], pieces: [{ type: "t:piece/ck", owner: "white", cell: "e1" }, { type: "standard:piece/king", owner: "black", cell: "e8" }, { type: "standard:piece/pawn", owner: "white", cell: "a2" }] },
      "t/gamemodes/g.json": { schemaVersion: 1, name: "g", extends: "standard:gamemode/classic", startingBoards: ["t:starting_board/sb"], effects: ["t:effect/ghost"] },
    };
    const { runtime, registry } = await runtimeWith(files);
    expect(errs(registry, "t")).toEqual([]);
    const s = runtime.createSession("t:gamemode/g", { seed: "t", clock: null });
    const king = Object.values(s.state.pieces).find((p) => p.type === "t:piece/ck")!;
    let x = lookExtras(s, s.state, king, "white");
    expect(x.indicators.map((i) => i.text ?? i.asset)).toEqual(["3", "secret"]);
    expect(lookExtras(s, s.state, king, "black").indicators.map((i) => i.text ?? i.asset)).toEqual(["3"]); // owner-only hidden
    s.writer.transaction(() => s.writer.set(king.vars, "checksLeft", 1));
    s.writer.commit();
    x = lookExtras(s, s.state, king, "white");
    expect(x.indicators.map((i) => i.text ?? i.asset)).toEqual(["1", "t:asset/eye", "secret"]);
    expect(previewIndicators(registry.get("t:piece/ck") as never).map((i) => i.text)).toEqual(["3", "secret"]);
    // Effect appearance and visibility.
    const pawn = Object.values(s.state.pieces).find((p) => p.type === "standard:piece/pawn")!;
    s.writer.transaction(() => s.executor.execute(s.host, [{ type: "applyEffect", effect: "t:effect/ghost", target: "$piece" }], { state: makeRef("state", "state"), params: s.state.params, piece: makeRef("piece", pawn.id) } as never));
    s.writer.commit();
    const own = lookExtras(s, s.state, s.state.pieces[pawn.id]!, "white");
    expect(own.tint).toBe("#88ccff");
    expect(own.indicators.map((i) => i.text)).toEqual(["❄️", "2"]);
    expect(own.hidden).toBeUndefined();
    expect(lookExtras(s, s.state, s.state.pieces[pawn.id]!, "black").hidden).toBe(true);
    expect(lookExtras(s, s.state, s.state.pieces[pawn.id]!, "black", true).opacity).toBe(0.35);
  });
});

describe("failed actions are explained", () => {
  it("a legal move undone by a broken trigger reports the trigger and the error", async () => {
    const { logRecords } = await import("../../src/core/log.js");
    const files = {
      "t/manifest.json": manifest("t"),
      "t/triggers/broken.json": { schemaVersion: 1, name: "Broken counter", event: "move.executed", actions: [{ type: "modifyVariable", scope: "piece", key: "nope", operation: "subtract", value: 1, target: "$actingPlayer" }] },
      "t/gamemodes/g.json": { schemaVersion: 1, name: "g", extends: "standard:gamemode/classic", triggers: ["t:trigger/broken"] },
    };
    const { runtime, registry } = await runtimeWith(files);
    expect(registry.entry("t:gamemode/g")?.status).toBe("valid");
    const s = runtime.createSession("t:gamemode/g", { seed: "t", clock: null });
    const r = s.submit("e2e4" as never);
    const legal = s.legalActions().find((a) => a.from === "e2" && a.to === "e4")!;
    const r2 = r.ok || r.failed ? r : s.submit(legal.key);
    expect(r2.ok).toBe(false);
    expect(r2.failed).toBe(true);
    expect(r2.error).toMatch(/Trigger "Broken counter" \(t:trigger\/broken\) failed in its actions on move\.executed/);
    expect(s.lastFailure?.error).toBe(r2.error);
    expect(s.state.history.actions.length).toBe(0); // undone
    expect(s.triggers.log.some((e) => e.trigger === "t:trigger/broken" && e.error)).toBe(true);
    expect(logRecords("error", "rules").some((l) => l.message.includes("failed and was undone") && l.message.includes("Broken counter"))).toBe(true);
  });
});
