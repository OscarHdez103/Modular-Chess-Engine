/**
 * Phase 2 systems exercised end-to-end through content: triggers (limits, cooldown, every, once),
 * transactional actions, effects (stacking, immunity), abilities (cost, cooldown, uses), control
 * (phases, extra/skipped turns, simultaneous moves), clocks (delay, Bronstein, hourglass, stages,
 * move limit) and drops from reserves.
 */
import { describe, expect, it } from "vitest";
import { STD_RULESETS, gamemode, meta, session } from "./pack-helpers.js";
import { fakeClock, play, sans } from "./chess-helpers.js";

const vars = (...v: object[]) => ({ "m/rulesets/v.json": { ...meta("m:ruleset/v"), rules: [{ key: "vars", type: "variables", variables: v }] } });
const withRuleset = (over: Record<string, unknown> = {}) => ({ "m/gamemodes/g.json": gamemode({ rulesets: [...STD_RULESETS, "m:ruleset/v"], ...over }) });
const counter = { key: "n", scope: "game", type: "integer", default: 0 };
const inc = [{ type: "modifyVariable", scope: "game", key: "n", operation: "add", value: 1 }];
const OPENING = ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "d3", "d6"];

describe("triggers", () => {
  const run = async (trigger: Record<string, unknown>, moves = OPENING) => {
    const s = await session({ ...vars(counter), ...withRuleset({ triggers: ["m:trigger/t"] }), "m/triggers/t.json": { ...meta("m:trigger/t"), event: "move.executed", actions: inc, ...trigger } });
    play(s, ...moves);
    return s.readVariable("game", "n", null);
  };
  it("fires on every matching event by default", async () => expect(await run({})).toBe(8));
  it("activationLimit", async () => expect(await run({ activationLimit: 3 })).toBe(3));
  it("once", async () => expect(await run({ once: true })).toBe(1));
  it("every N-th event", async () => expect(await run({ every: 3 })).toBe(2));
  it("cooldown in plies", async () => expect(await run({ cooldownPlies: 3 })).toBe(3));
  it("player scope", async () => expect(await run({ players: ["black"] })).toBe(4));
  it("conditions", async () => expect(await run({ conditions: { type: "expression", value: { op: "contains", list: "$tags", value: "pawn_move" } } })).toBe(4));
  it("checkpoints (turnEnd)", async () => {
    const s = await session({ ...vars(counter), ...withRuleset({ triggers: ["m:trigger/t"] }), "m/triggers/t.json": { ...meta("m:trigger/t"), checkpoint: "turnEnd", actions: inc } });
    play(s, "e4", "e5", "Nf3");
    expect(s.readVariable("game", "n", null)).toBe(3);
  });
  it("variable threshold via variable.changed (old/new values in the payload)", async () => {
    const s = await session({
      ...vars(counter, { key: "seen", scope: "game", type: "list<any>", default: [] }),
      ...withRuleset({ triggers: ["m:trigger/t", "m:trigger/th"] }),
      "m/triggers/t.json": { ...meta("m:trigger/t"), event: "move.executed", actions: inc },
      "m/triggers/th.json": { ...meta("m:trigger/th"), event: "variable.changed", once: true, conditions: { type: "expression", value: { op: "and", args: [{ op: "eq", args: ["$key", "n"] }, { op: "gte", args: [{ op: "coalesce", args: ["$newValue", 0] }, 3] }] } }, actions: [{ type: "modifyVariable", scope: "game", key: "seen", operation: "append", value: ["$oldValue", "$newValue"] }] },
    });
    play(s, ...OPENING);
    expect(s.readVariable("game", "seen", null)).toEqual([[2, 3]]);
  });
  it("can be switched off at runtime by an action", async () => {
    const s = await session({
      ...vars(counter),
      ...withRuleset({ triggers: ["m:trigger/t", "m:trigger/off"] }),
      "m/triggers/t.json": { ...meta("m:trigger/t"), event: "move.executed", actions: inc },
      "m/triggers/off.json": { ...meta("m:trigger/off"), event: "piece.captured", actions: [{ type: "setTriggerEnabled", trigger: "m:trigger/t", enabled: false }] },
    });
    play(s, "e4", "d5", "exd5", "Qxd5", "Nc3");
    expect(s.readVariable("game", "n", null)).toBe(2); // e4, d5; then the capture switched it off
  });
});

describe("actions are transactional", () => {
  it("a failing action rolls back the whole move", async () => {
    const s = await session({
      ...vars(counter),
      ...withRuleset({ triggers: ["m:trigger/t"] }),
      "m/triggers/t.json": { ...meta("m:trigger/t"), event: "piece.captured", actions: [...inc, { type: "fail", message: "captures are forbidden here" }] },
    });
    play(s, "e4", "d5");
    const before = structuredClone(s.state);
    const r = s.submit("exd5");
    expect(r.ok).toBe(false);
    expect(r.error).toContain("captures are forbidden");
    expect(s.state).toEqual(before);
  });
  it("conditional, loops and piece creation compose", async () => {
    const s = await session({
      ...withRuleset({ triggers: ["m:trigger/t"] }),
      ...vars(counter),
      "m/triggers/t.json": { ...meta("m:trigger/t"), event: "move.executed", once: true, actions: [
        { type: "forEach", list: ["a3", "b3"], as: "c", actions: [{ type: "createPiece", pieceType: "standard:piece/knight", owner: "white", cell: { op: "cell", id: "$c" } }] },
        { type: "if", condition: { op: "eq", args: [1, 1] }, then: inc, else: [] },
      ] },
    });
    play(s, "e4");
    expect(s.world.pieceType(s.state.pieces[s.state.occupancy.a3!]!.type).symbol).toBe("N");
    expect(s.state.occupancy.b3).toBeDefined();
    expect(s.readVariable("game", "n", null)).toBe(1);
  });
});

describe("effects", () => {
  const files = (effect: Record<string, unknown>, event = "piece.moved", target = "$movingPiece") => ({
    ...withRuleset({ triggers: ["m:trigger/t"], effects: ["m:effect/e"] }),
    ...vars(counter),
    "m/effects/e.json": { ...meta("m:effect/e"), target: "piece", ...effect },
    "m/triggers/t.json": { ...meta("m:trigger/t"), event, actions: [{ type: "applyEffect", effect: "m:effect/e", target }] },
  });
  it("immunity to capture removes capture moves", async () => {
    const s = await session(files({ duration: { unit: "permanent" }, modifiers: [{ type: "immuneToCapture" }] }));
    play(s, "e4", "d5");
    expect(sans(s)).not.toContain("exd5");
  });
  it("stacking: stack up to maxStacks, refresh keeps one", async () => {
    const st = await session(files({ duration: { unit: "permanent" }, stacking: "stack", maxStacks: 2 }, "move.executed", "$movingPiece"));
    play(st, "Nf3", "Nf6", "Ng1", "Ng8", "Nf3");
    const knight = st.state.pieces[st.state.occupancy.f3!]!;
    expect(knight.effects).toHaveLength(1);
    expect(knight.effects[0]!.stacks).toBe(2);
  });
  it("plies duration expires", async () => {
    const s = await session(files({ duration: { unit: "plies", amount: 2 }, modifiers: [{ type: "preventMovement" }] }));
    play(s, "Nf3");
    expect(s.state.pieces[s.state.occupancy.f3!]!.effects).toHaveLength(1);
    play(s, "e5", "e3");
    expect(s.state.pieces[s.state.occupancy.f3!]!.effects).toHaveLength(0);
  });
});

describe("abilities", () => {
  const ability = (extra: Record<string, unknown>) => ({
    ...vars({ key: "mana", scope: "player", type: "integer", default: 2 }),
    ...withRuleset({ abilities: ["m:ability/swap"], abilityGrants: [{ ability: "m:ability/swap" }], control: "m:control/c" }),
    "m/control/c.json": { ...meta("m:control/c"), initialPlayer: "white", actionsPerTurn: 1, phases: [{ id: "play", permits: ["move", "ability", "drop"] }] },
    "m/abilities/swap.json": { ...meta("m:ability/swap"), cost: [{ scope: "player", key: "mana", amount: 1 }], actions: [{ type: "modifyVariable", scope: "game", key: "n", operation: "add", value: 1 }], ...extra },
    "m/rulesets/v.json": { ...meta("m:ruleset/v"), rules: [{ key: "vars", type: "variables", variables: [{ key: "mana", scope: "player", type: "integer", default: 2 }, counter] }] },
  });
  const abilityActions = (s: Awaited<ReturnType<typeof session>>) => s.legalActions().filter((a) => a.kind === "ability");
  it("is offered as a legal action, pays its cost and runs its actions", async () => {
    const s = await session(ability({}));
    const a = abilityActions(s);
    expect(a).toHaveLength(1);
    expect(s.submit(a[0]!.key).ok).toBe(true);
    expect(s.readVariable("player", "mana", "white")).toBe(1);
    expect(s.readVariable("game", "n", null)).toBe(1);
    expect(s.currentPlayer).toBe("black"); // consumes the turn by default
  });
  it("cannot be used without enough resources; maxUses and cooldown limit it", async () => {
    const s = await session(ability({ maxUses: 1 }));
    expect(s.submit(abilityActions(s)[0]!.key)).toMatchObject({ ok: true });
    play(s, "e5");
    expect(abilityActions(s)).toHaveLength(0);
    const c = await session(ability({ cooldownTurns: 2 })); // used on own turn 1 → blocked on turns 2 and 3
    c.submit(abilityActions(c)[0]!.key);
    play(c, "e5");
    expect(abilityActions(c)).toHaveLength(0);
    play(c, "e4", "d6");
    expect(abilityActions(c)).toHaveLength(0);
    play(c, "d4", "Nf6");
    expect(abilityActions(c)).toHaveLength(1);
    const poor = await session(ability({ cost: [{ scope: "player", key: "mana", amount: 5 }] }));
    expect(abilityActions(poor)).toHaveLength(0);
  });
  it("consumesTurn false: usable alongside a move", async () => {
    const s = await session(ability({ consumesTurn: false }));
    s.submit(abilityActions(s)[0]!.key);
    expect(s.currentPlayer).toBe("white");
    play(s, "e4");
    expect(s.currentPlayer).toBe("black");
  });
});

describe("control", () => {
  it("extra turns and skipped turns", async () => {
    const s = await session({
      ...withRuleset({ triggers: ["m:trigger/t"] }),
      ...vars(counter),
      "m/triggers/t.json": { ...meta("m:trigger/t"), event: "piece.captured", actions: [{ type: "grantExtraTurn", player: "$actingPlayer" }] },
    });
    play(s, "e4", "d5", "exd5");
    expect(s.currentPlayer).toBe("white");
    play(s, "Nf3");
    expect(s.currentPlayer).toBe("black");
    const k = await session({
      ...withRuleset({ triggers: ["m:trigger/t"] }),
      ...vars(counter),
      "m/triggers/t.json": { ...meta("m:trigger/t"), event: "piece.captured", actions: [{ type: "skipTurn", player: "black" }] },
    });
    play(k, "e4", "d5", "exd5");
    expect(k.currentPlayer).toBe("white");
  });
  it("phases with transitions (setup phase of passes, then play)", async () => {
    const s = await session({
      "m/control/c.json": { ...meta("m:control/c"), initialPlayer: "white", actionsPerTurn: 1, initialPhase: "warmup", phases: [
        { id: "warmup", permits: ["pass"], transitions: [{ to: "play", when: { type: "plyNumber", operator: "greaterOrEqual", value: 2 }, at: "afterAction" }] },
        { id: "play", permits: ["move"] },
      ] },
      "m/rulesets/p.json": { ...meta("m:ruleset/p"), rules: [{ key: "pass", type: "pass" }] },
      "m/gamemodes/g.json": gamemode({ control: "m:control/c", rulesets: [...STD_RULESETS, "m:ruleset/p"] }),
    });
    expect(s.state.control.phase).toBe("warmup");
    expect(s.legalActions().every((a) => a.kind === "pass")).toBe(true);
    s.submit(s.legalActions()[0]!.key);
    s.submit(s.legalActions()[0]!.key);
    expect(s.state.control.phase).toBe("play");
    expect(s.legalActions()).toHaveLength(20);
  });
  it("simultaneous moves resolve together", async () => {
    const s = await session({
      "m/control/c.json": { ...meta("m:control/c"), initialPlayer: "white", phases: [{ id: "play", permits: ["move"], simultaneous: true, conflict: "cancelConflicting" }] },
      "m/gamemodes/g.json": gamemode({ control: "m:control/c" }),
    });
    expect(s.actingPlayers().sort()).toEqual(["black", "white"]);
    expect(s.submit("e4", { player: "white" }).ok).toBe(true);
    expect(s.state.occupancy.e4).toBeUndefined(); // buffered
    expect(s.submit("e5", { player: "black" }).ok).toBe(true);
    expect(s.state.occupancy.e4).toBeDefined();
    expect(s.state.occupancy.e5).toBeDefined();
  });
});

describe("clocks", () => {
  const clock = async (def: Record<string, unknown>) => {
    const c = fakeClock();
    const s = await session({ "m/clocks/c.json": { ...meta("m:clock/c"), ...def }, "m/gamemodes/g.json": gamemode({ clocks: ["m:clock/c"], defaultClock: "m:clock/c" }) });
    void s;
    const { runtime } = await (await import("./pack-helpers.js")).load({ "m/clocks/c.json": { ...meta("m:clock/c"), ...def }, "m/gamemodes/g.json": gamemode({ clocks: ["m:clock/c"], defaultClock: "m:clock/c" }) });
    return { c, s: runtime.createSession("m:gamemode/g", { seed: "c", now: c.now }) };
  };
  it("delay: time within the delay is not charged", async () => {
    const { c, s } = await clock({ type: "delay", initialSeconds: 60, delaySeconds: 5 });
    c.t += 3000;
    play(s, "e4");
    expect(s.clocks.remaining("white")).toBe(60_000);
    c.t += 8000;
    play(s, "e5");
    expect(s.clocks.remaining("black")).toBe(57_000);
  });
  it("Bronstein: refunds up to the delay", async () => {
    const { c, s } = await clock({ type: "bronstein", initialSeconds: 60, delaySeconds: 5 });
    c.t += 3000;
    play(s, "e4");
    expect(s.clocks.remaining("white")).toBe(60_000);
    c.t += 8000;
    play(s, "e5");
    expect(s.clocks.remaining("black")).toBe(57_000);
  });
  it("hourglass: time spent is given to the opponent", async () => {
    const { c, s } = await clock({ type: "hourglass", initialSeconds: 60 });
    c.t += 10_000;
    play(s, "e4");
    expect(s.clocks.remaining("white")).toBe(50_000);
    expect(s.clocks.remaining("black")).toBe(70_000);
  });
  it("stages add time after N moves", async () => {
    const { c, s } = await clock({ type: "countdown", initialSeconds: 60, stages: [{ afterMoves: 2, addSeconds: 30 }] });
    c.t += 1000;
    play(s, "e4", "e5");
    c.t += 1000;
    play(s, "Nf3");
    expect(s.clocks.remaining("white")).toBe(60_000 - 2000 + 30_000);
  });
  it("per-move limit flags", async () => {
    const { c, s } = await clock({ type: "countdown", initialSeconds: 600, moveLimitSeconds: 10 });
    c.t += 11_000;
    s.tick();
    expect(s.result).toMatchObject({ status: "won", winners: ["black"] });
  });
});

describe("drops (reserves)", () => {
  it("captured pieces go to the capturer's reserve and can be dropped", async () => {
    const s = await session({
      "m/rulesets/house.json": { ...meta("m:ruleset/house"), rules: [
        { key: "to_reserve", type: "modifyMovement", pieces: { tags: ["standard"] }, set: { capture: { target: "destination", outcome: "reserve" } } },
        { key: "drops", type: "drop", pieces: {} },
      ] },
      "m/control/c.json": { ...meta("m:control/c"), initialPlayer: "white", actionsPerTurn: 1, phases: [{ id: "play", permits: ["move", "ability", "drop"] }] },
      "m/gamemodes/g.json": gamemode({ rulesets: [...STD_RULESETS, "m:ruleset/house"], control: "m:control/c" }),
    });
    play(s, "e4", "d5", "exd5");
    const reserve = Object.values(s.state.pieces).filter((p) => p.location === "reserve" && p.owner === "white");
    expect(reserve).toHaveLength(1);
    play(s, "Qxd5");
    const drops = s.legalActions().filter((a) => a.kind === "drop");
    expect(drops.length).toBeGreaterThan(20);
    expect(s.submit(drops.find((a) => a.to === "e6")!.key).ok).toBe(true);
    expect(s.state.pieces[s.state.occupancy.e6!]!.owner).toBe("white");
  });
});
