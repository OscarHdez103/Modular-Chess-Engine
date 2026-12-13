/**
 * Error handling and recovery (spec §38, §43 R43.21, Phase 7A): broken custom content is reported
 * and isolated — it cannot break the protected standard game — and failures at run time (a
 * trigger that throws, a corrupt save) are contained and explained.
 */
import { describe, expect, it } from "vitest";
import { parseSavedGame, SaveFormatError } from "../../src/persistence/save.js";
import { manifest, runtimeWith } from "../helpers.js";
import { CLASSIC, play } from "./chess-helpers.js";

const broken = {
  // A pack trying to replace a standard definition, with invalid JSON, a bad expression, a missing
  // reference and a dependency on a pack that does not exist.
  "evil/manifest.json": manifest("evil"),
  "evil/pieces/pawn.json": { schemaVersion: 1, id: "standard:piece/pawn", name: "Hijacked pawn", symbol: "P", materialValue: 1, movementRules: [] },
  "evil/pieces/bad_json.json": "{ this is not json",
  "evil/pieces/bad_expr.json": { schemaVersion: 1, name: "Bad", symbol: "B", materialValue: 1, movementRules: [{ id: "x", type: "ray", vectors: [[1, 0]], maxSteps: { op: "nope" } }] },
  "evil/gamemodes/broken.json": { schemaVersion: 1, name: "Broken", extends: "standard:gamemode/classic", control: "evil:control/missing" },
  "evil/triggers/boom.json": { schemaVersion: 1, name: "Boom", event: "move.executed", actions: [{ type: "removePiece", piece: "$nobody" }] },
  "orphan/manifest.json": manifest("orphan", { standard: "^1.0.0", nonexistent: "^1.0.0" }),
  "thrower/manifest.json": manifest("thrower"),
  "thrower/triggers/throw.json": { schemaVersion: 1, name: "Throws", event: "move.executed", conditions: { type: "expression", value: { op: "eq", args: ["$movingPiece.type", "standard:piece/knight"] } }, actions: [{ type: "fail", message: "knights explode" }] },
  "thrower/rulesets/throw.json": { schemaVersion: 1, name: "Throw", rules: [{ key: "t", type: "triggers", triggers: ["thrower:trigger/throw"] }] },
  "thrower/gamemodes/throw.json": { schemaVersion: 1, name: "Throw", extends: "standard:gamemode/classic", rulesets: ["standard:ruleset/core", "standard:ruleset/special_moves", "standard:ruleset/royal_safety", "standard:ruleset/victory", "standard:ruleset/draws", "thrower:ruleset/throw"] },
};

describe("error recovery", () => {
  it("broken custom packs are reported and isolated; standard chess still loads and plays exactly", async () => {
    const { runtime, registry } = await runtimeWith(broken as never);
    // Everything wrong is reported, with where it is.
    const diags = registry.diagnostics.filter((d) => d.severity === "error");
    expect(diags.some((d) => d.packId === "evil" && /standard:piece\/pawn|another pack|namespace/i.test(d.message))).toBe(true);
    expect(diags.some((d) => /bad_json/.test(`${d.file ?? ""} ${d.message}`))).toBe(true);
    expect(diags.some((d) => /nonexistent/.test(d.message))).toBe(true);
    expect(registry.entry("evil:gamemode/broken")?.status).not.toBe("valid");
    // The standard pawn is the built-in one, and the standard game is intact.
    expect(registry.get("standard:piece/pawn")?.name).toBe("Pawn");
    expect(registry.entry(CLASSIC)?.status).toBe("valid");
    const s = runtime.createSession(CLASSIC, { seed: "x", clock: null });
    expect(s.legalActions()).toHaveLength(20);
    play(s, "f3", "e5", "g4", "Qh4#");
    expect(s.state.result?.reason).toBe("checkmate");
  });

  it("a trigger that fails undoes the whole move and explains which trigger failed", async () => {
    const { runtime } = await runtimeWith(broken as never);
    const s = runtime.createSession("thrower:gamemode/throw", { seed: "x", clock: null });
    const before = JSON.stringify(s.state.pieces);
    const r = s.submit("Nf3");
    expect(r.ok).toBe(false);
    expect(String(r.error)).toMatch(/Throws.*knights explode/);
    expect(JSON.stringify(s.state.pieces)).toBe(before); // nothing half-done
    expect(s.submit("e4").ok).toBe(true); // the game goes on
  });

  it("corrupt or foreign save files are refused with a clear error", () => {
    for (const text of ["", "not json", "{}", JSON.stringify({ format: "something-else" }), JSON.stringify({ format: "modular-chess-save", version: 999 })]) {
      expect(() => parseSavedGame(text), text).toThrow(SaveFormatError);
    }
  });
});
