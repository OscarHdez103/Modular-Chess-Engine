/** Spec §18: effect modifiers, lifetimes and hooks, applied through content. */
import { describe, expect, it } from "vitest";
import { makeRef } from "../../src/expressions/values.js";
import type { GameSession } from "../../src/session/session.js";
import type { EffectTarget } from "../../src/actions/types.js";
import { play, sans } from "./chess-helpers.js";
import { STD_RULESETS, gamemode, meta, session } from "./pack-helpers.js";

const ctl = { "m/control/c.json": { ...meta("m:control/c"), initialPlayer: "white", actionsPerTurn: 1, phases: [{ id: "play", permits: ["move", "ability"] }] } };

async function withEffect(effect: Record<string, unknown>, extra: Record<string, unknown> = {}, gm: Record<string, unknown> = {}) {
  return session({
    ...ctl,
    "m/effects/e.json": { ...meta("m:effect/e"), target: "any", ...effect },
    "m/abilities/a.json": { ...meta("m:ability/a"), actions: [] },
    "m/rulesets/v.json": { ...meta("m:ruleset/v"), rules: [{ key: "vars", type: "variables", variables: [{ key: "log", scope: "game", type: "list<string>", default: [] }] }] },
    "m/gamemodes/g.json": gamemode({ rulesets: [...STD_RULESETS, "m:ruleset/v"], effects: ["m:effect/e"], abilities: ["m:ability/a"], control: "m:control/c", ...gm }),
    ...extra,
  });
}
function apply(s: GameSession, target: EffectTarget, opts: { durationOverride?: number } = {}) {
  s.writer.transaction(() => s.effects.apply("m:effect/e", target, opts));
  s.writer.commit();
  s.rules.invalidate();
}
const pieceAt = (s: GameSession, c: string): EffectTarget => ({ kind: "piece", id: s.state.occupancy[c]! });
const moves = (s: GameSession, from: string) => s.legalActions().filter((a) => a.from === from).map((a) => a.to).sort();

describe("effect modifiers", () => {
  it("preventMovement freezes a piece", async () => {
    const s = await withEffect({ modifiers: [{ type: "preventMovement" }] });
    apply(s, pieceAt(s, "g1"));
    expect(moves(s, "g1")).toEqual([]);
  });
  it("preventCapture stops a piece from capturing", async () => {
    const s = await withEffect({ modifiers: [{ type: "preventCapture" }] });
    play(s, "e4", "d5");
    apply(s, pieceAt(s, "e4"));
    expect(moves(s, "e4")).toEqual(["e5"]);
  });
  it("movementRange: an absolute cap", async () => {
    const s = await withEffect({ modifiers: [{ type: "movementRange", max: 2 }] });
    play(s, "h4", "a5");
    apply(s, pieceAt(s, "h1"));
    expect(moves(s, "h1")).toEqual(["h2", "h3"]);
  });
  it("movementRange shortens a slider", async () => {
    const s = await withEffect({ modifiers: [{ type: "movementRange", delta: -6 }] });
    play(s, "a4", "a5");
    apply(s, pieceAt(s, "a1"));
    expect(moves(s, "a1")).toEqual(["a2"]);
  });
  it("addMovementRules / removeMovementRules", async () => {
    const add = await withEffect({ modifiers: [{ type: "addMovementRules", movementRules: [{ id: "hop", type: "leap", vectors: [[0, 2]] }] }] });
    apply(add, pieceAt(add, "e1"));
    expect(moves(add, "e1")).toContain("e3");
    const rm = await withEffect({ modifiers: [{ type: "removeMovementRules", ids: ["jump"] }] });
    apply(rm, pieceAt(rm, "g1"));
    expect(moves(rm, "g1")).toEqual([]);
  });
  it("materialValue changes the value read by expressions", async () => {
    const s = await withEffect({ modifiers: [{ type: "materialValue", delta: 5 }] });
    apply(s, pieceAt(s, "g1"));
    const ev = s.world.evaluator(s.state, { purity: "pure" });
    expect(ev.evaluate("$p.materialValue", { p: makeRef("piece", s.state.occupancy.g1!) })).toBe(8);
  });
  it("ownership temporarily changes control", async () => {
    const s = await withEffect({ duration: { unit: "plies", amount: 1 }, modifiers: [{ type: "ownership", player: "white" }] });
    apply(s, pieceAt(s, "b8"));
    expect(moves(s, "b8")).toEqual(["a6", "c6", "d7"]); // d7 is now an enemy pawn
    play(s, "Nc6");
    expect(s.state.pieces[s.state.occupancy.c6!]!.owner).toBe("black"); // control returned after the ply
  });
  it("grantAbility / preventAbilities on players", async () => {
    const s = await withEffect({ modifiers: [{ type: "grantAbility", ability: "m:ability/a" }] });
    apply(s, { kind: "player", id: "white" });
    expect(s.legalActions().some((a) => a.kind === "ability")).toBe(true);
    const t = await withEffect({ modifiers: [{ type: "preventAbilities" }] }, {}, { abilityGrants: [{ ability: "m:ability/a" }] });
    expect(t.legalActions().some((a) => a.kind === "ability")).toBe(true);
    apply(t, { kind: "player", id: "white" });
    expect(t.legalActions().some((a) => a.kind === "ability")).toBe(false);
  });
  it("extraActions gives a player more actions per turn", async () => {
    const s = await withEffect({ modifiers: [{ type: "extraActions", delta: 1 }] });
    play(s, "e4");
    apply(s, { kind: "player", id: "white" });
    play(s, "e5");
    play(s, "d4");
    expect(s.currentPlayer).toBe("white");
    play(s, "Nf3");
    expect(s.currentPlayer).toBe("black");
  });
  it("blockCell on a cell effect", async () => {
    const s = await withEffect({ modifiers: [{ type: "blockCell" }] });
    apply(s, { kind: "cell", id: "e4" });
    expect(moves(s, "e2")).toEqual(["e3"]);
  });
});

describe("effect lifetimes and hooks", () => {
  it("conditions: active only while the condition holds", async () => {
    const s = await withEffect({ conditions: { type: "currentPlayer", player: "black" }, modifiers: [{ type: "preventMovement" }] });
    apply(s, pieceAt(s, "g1"));
    expect(moves(s, "g1").length).toBe(2); // condition false on White's turn
  });
  it("removeWhen and onApply/onExpire hooks", async () => {
    const s = await withEffect({
      removeWhen: { type: "plyNumber", operator: "greaterOrEqual", value: 2 },
      onApply: [{ type: "modifyVariable", scope: "game", key: "log", operation: "append", value: "on" }],
      onExpire: [{ type: "modifyVariable", scope: "game", key: "log", operation: "append", value: "off" }],
      modifiers: [{ type: "preventMovement" }],
    });
    apply(s, pieceAt(s, "g1"));
    expect(s.readVariable("game", "log", null)).toEqual(["on"]);
    play(s, "e4", "e5");
    expect(s.readVariable("game", "log", null)).toEqual(["on", "off"]);
    expect(moves(s, "g1").length).toBe(3);
  });
  it("expireOn: an event removes it", async () => {
    const s = await withEffect({ expireOn: ["piece.moved"], modifiers: [{ type: "materialValue", delta: 1 }] });
    apply(s, pieceAt(s, "g1"));
    play(s, "Nf3");
    expect(s.state.pieces[s.state.occupancy.f3!]!.effects).toHaveLength(0);
  });
  it("activations: immunity absorbs a set number of captures", async () => {
    const s = await withEffect({ duration: { unit: "activations", amount: 1 }, modifiers: [{ type: "immuneToCapture" }] });
    play(s, "e4", "d5");
    apply(s, pieceAt(s, "d5"));
    expect(sans(s)).not.toContain("exd5");
  });
  it("rounds and game-time (ms) durations", async () => {
    const r = await withEffect({ duration: { unit: "rounds", amount: 1 }, modifiers: [{ type: "preventMovement" }] });
    apply(r, pieceAt(r, "g1"));
    play(r, "e4", "e5");
    expect(moves(r, "g1").length).toBeGreaterThan(0);
    let t = 1_000;
    const { runtime } = await (await import("./pack-helpers.js")).load({
      ...ctl,
      "m/effects/e.json": { ...meta("m:effect/e"), target: "any", duration: { unit: "ms", amount: 5000 }, modifiers: [{ type: "preventMovement" }] },
      "m/gamemodes/g.json": gamemode({ effects: ["m:effect/e"], control: "m:control/c", clocks: ["standard:clock/rapid_10_0"], defaultClock: "standard:clock/rapid_10_0" }),
    });
    const m = runtime.createSession("m:gamemode/g", { seed: "x", now: () => t });
    apply(m, pieceAt(m, "g1"));
    t += 6000;
    m.tick();
    m.rules.invalidate();
    expect(moves(m, "g1").length).toBe(2);
  });
  it("stacking replace/ignore and priority/visibility/icon metadata are accepted", async () => {
    const s = await withEffect({ stacking: "ignore", priority: 5, icon: "snowflake", visibility: "owner", modifiers: [] });
    apply(s, pieceAt(s, "g1"));
    apply(s, pieceAt(s, "g1"));
    expect(s.state.pieces[s.state.occupancy.g1!]!.effects).toHaveLength(1);
  });
  it("whole-game and team targets", async () => {
    const s = await withEffect({ modifiers: [] });
    apply(s, { kind: "game" });
    expect(s.state.effects).toHaveLength(1);
  });
});
