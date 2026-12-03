/** Spec §21 control flow and §22 clocks: the remaining declarative options. */
import { describe, expect, it } from "vitest";
import type { GameSession } from "../../src/session/session.js";
import { fakeClock, play } from "./chess-helpers.js";
import { STD_RULESETS, gamemode, load, meta, session } from "./pack-helpers.js";

const FOUR = ["examples:player/red", "examples:player/blue", "examples:player/yellow", "examples:player/green"];
const fourPlayer = (control: Record<string, unknown>, extra: Record<string, unknown> = {}, gm: Record<string, unknown> = {}) =>
  session({
    "m/control/c.json": { ...meta("m:control/c"), actionsPerTurn: 1, phases: [{ id: "play", permits: ["move", "pass"] }], ...control },
    "m/rulesets/p.json": { ...meta("m:ruleset/p"), rules: [{ key: "pass", type: "pass" }] },
    "m/gamemodes/g.json": gamemode({ players: FOUR, startingBoards: ["examples:starting_board/four_player_demo"], rulesets: ["standard:ruleset/core", "m:ruleset/p"], control: "m:control/c", ...gm }),
    ...extra,
  });
const pass = (s: GameSession) => {
  const a = s.legalActions().find((x) => x.kind === "pass")!;
  expect(s.submit(a.key).ok).toBe(true);
};
const order = (s: GameSession, n: number) => {
  const seen: string[] = [];
  for (let i = 0; i < n; i++) {
    seen.push(s.currentPlayer!);
    pass(s);
  }
  return seen;
};

describe("control (spec §21)", () => {
  it("arbitrary player counts and a custom turn order", async () => {
    const s = await fourPlayer({ initialPlayer: "blue", turnOrder: [{ op: "player", id: "blue" }, { op: "player", id: "green" }, { op: "player", id: "red" }, { op: "player", id: "yellow" }] });
    expect(order(s, 5)).toEqual(["blue", "green", "red", "yellow", "blue"]);
  });
  it("reverse turn order (counter-clockwise play)", async () => {
    const s = await fourPlayer({ initialPlayer: "red", orderMode: "reverse" });
    expect(order(s, 5)).toEqual(["red", "green", "yellow", "blue", "red"]);
  });
  it("random order each round is seeded and reproducible", async () => {
    const a = await fourPlayer({ initialPlayer: "red", orderMode: "randomEachRound" });
    const b = await fourPlayer({ initialPlayer: "red", orderMode: "randomEachRound" });
    const x = order(a, 12);
    expect(order(b, 12)).toEqual(x);
    for (let r = 0; r < 3; r++) expect(new Set(x.slice(r * 4, r * 4 + 4)).size).toBe(4);
  });
  it("random starting player from the seed", async () => {
    const firsts = new Set<string>();
    for (const seed of ["a", "b", "c", "d", "e", "f", "g", "h"]) {
      const { runtime } = await load({
        "m/control/c.json": { ...meta("m:control/c"), initialPlayer: { op: "first", list: { op: "shuffle", list: ["white", "black"] } }, phases: [{ id: "play", permits: ["move"] }] },
        "m/gamemodes/g.json": gamemode({ control: "m:control/c" }),
      });
      firsts.add(runtime.createSession("m:gamemode/g", { seed }).currentPlayer!);
    }
    expect(firsts.size).toBe(2);
  });
  it("eliminated players are skipped", async () => {
    const s = await fourPlayer({ initialPlayer: "red" }, { "m/triggers/t.json": { ...meta("m:trigger/t"), checkpoint: "gameStart", actions: [{ type: "eliminatePlayer", player: { op: "player", id: "blue" }, reason: "test" }] } }, { triggers: ["m:trigger/t"] });
    expect(order(s, 4)).toEqual(["red", "yellow", "green", "red"]);
  });
  it("shared team turns: one action for the team, any member may act", async () => {
    const team = (id: string, t: string) => ({ [`m/players/${id}.json`]: { ...meta(`m:player/${id}`), playerId: id, color: "#888888", orientation: id === "a1" || id === "a2" ? "north" : "south", team: t, regions: {} } });
    const s = await session({
      ...team("a1", "A"), ...team("a2", "A"), ...team("b1", "B"), ...team("b2", "B"),
      "m/starting_boards/b.json": { ...meta("m:starting_board/b"), board: "standard:board/classic", players: ["m:player/a1", "m:player/b1", "m:player/a2", "m:player/b2"], pieces: [
        { type: "standard:piece/king", owner: "a1", cell: "e1" }, { type: "standard:piece/rook", owner: "a2", cell: "a1" },
        { type: "standard:piece/king", owner: "b1", cell: "e8" }, { type: "standard:piece/rook", owner: "b2", cell: "a8" },
      ] },
      "m/control/c.json": { ...meta("m:control/c"), initialPlayer: "a1", sharedTeamTurns: true, phases: [{ id: "play", permits: ["move"] }] },
      "m/gamemodes/g.json": gamemode({ players: ["m:player/a1", "m:player/b1", "m:player/a2", "m:player/b2"], startingBoards: ["m:starting_board/b"], rulesets: ["standard:ruleset/core"], control: "m:control/c" }),
    });
    const acting = s.actingPlayers().sort();
    expect(acting).toEqual(["a1", "a2"]);
    expect(s.submit("Ra2", { player: "a2" }).ok).toBe(true);
    expect(s.actingPlayers().sort()).toEqual(["b1", "b2"]);
  });
  it("automatic phases run their actions and move on; round-end transitions", async () => {
    const s = await session({
      "m/rulesets/v.json": { ...meta("m:ruleset/v"), rules: [{ key: "vars", type: "variables", variables: [{ key: "rounds", scope: "game", type: "integer", default: 0 }] }] },
      "m/control/c.json": { ...meta("m:control/c"), initialPlayer: "white", phases: [
        { id: "play", permits: ["move"], transitions: [{ to: "upkeep", at: "roundEnd" }] },
        { id: "upkeep", automatic: [{ type: "modifyVariable", scope: "game", key: "rounds", operation: "add", value: 1 }], transitions: [{ to: "play", at: "auto" }] },
      ] },
      "m/gamemodes/g.json": gamemode({ control: "m:control/c", rulesets: [...STD_RULESETS, "m:ruleset/v"] }),
    });
    play(s, "e4", "e5", "Nf3", "Nc6");
    expect(s.readVariable("game", "rounds", null)).toBe(2);
    expect(s.state.control.phase).toBe("play");
    expect(s.currentPlayer).toBe("white");
  });
  it("different permitted actions per player (an action filter keyed on the player)", async () => {
    const s = await session({
      "m/rulesets/r.json": { ...meta("m:ruleset/r"), rules: [{ key: "black_pawns_only", type: "actionFilter", mode: "restrictTo", match: { type: "any", conditions: [{ type: "currentPlayer", player: "white" }, { type: "pieceHasTag", piece: "$piece", tags: ["pawn"] }] } }] },
      "m/gamemodes/g.json": gamemode({ rulesets: [...STD_RULESETS, "m:ruleset/r"] }),
    });
    expect(s.legalActions()).toHaveLength(20);
    play(s, "e4");
    expect(s.legalActions()).toHaveLength(16);
  });
  it("the turn does not advance while a choice (promotion) is pending", async () => {
    const r = await (await import("./chess-helpers.js")).fen("4k3/1P6/8/8/8/8/8/4K3 w - - 0 1");
    r.submit({ from: "b7", to: "b8" });
    expect(r.currentPlayer).toBe("white");
    expect(r.submit("Kd8").ok).toBe(false);
    r.resolveChoice("standard:piece/queen");
    expect(r.currentPlayer).toBe("black");
  });
});

describe("starting-board state (spec §12)", () => {
  it("initial effects, clock values and control state come from the starting board", async () => {
    const c = fakeClock();
    const { runtime, bad } = await load({
      "m/effects/e.json": { ...meta("m:effect/e"), target: "any", modifiers: [{ type: "preventMovement" }] },
      "m/starting_boards/b.json": { ...meta("m:starting_board/b"), board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"],
        pieces: [{ type: "standard:piece/king", owner: "white", cell: "e1" }, { type: "standard:piece/knight", owner: "white", cell: "b1" }, { type: "standard:piece/king", owner: "black", cell: "e8" }, { type: "standard:piece/pawn", owner: "black", cell: "a7" }],
        initialEffects: [{ effect: "m:effect/e", targetKind: "piece", target: 1 }],
        clocks: { white: 90, black: 45 },
        control: { currentPlayer: "black", moveNumber: 12 } },
      "m/gamemodes/g.json": gamemode({ startingBoards: ["m:starting_board/b"], effects: ["m:effect/e"], clocks: ["standard:clock/rapid_10_0"], defaultClock: "standard:clock/rapid_10_0" }),
    });
    expect(bad).toEqual([]);
    const s = runtime.createSession("m:gamemode/g", { seed: "x", now: c.now });
    expect(s.currentPlayer).toBe("black");
    expect(s.state.control.moveNumber).toBe(12);
    expect(s.clocks.remaining("white")).toBe(90_000);
    expect(s.clocks.remaining("black")).toBe(45_000);
    expect(s.state.pieces[s.state.occupancy.b1!]!.effects).toHaveLength(1);
    play(s, "a6");
    expect(s.legalActions().some((a) => a.from === "b1")).toBe(false);
  });
});

describe("clocks (spec §22)", () => {
  const clocked = async (def: Record<string, unknown>, extraFiles: Record<string, unknown> = {}, gm: Record<string, unknown> = {}) => {
    const c = fakeClock();
    const { runtime, bad } = await load({ "m/clocks/c.json": { ...meta("m:clock/c"), ...def }, "m/gamemodes/g.json": gamemode({ clocks: ["m:clock/c"], defaultClock: "m:clock/c", ...gm }), ...extraFiles });
    expect(bad.map((b) => b.diagnostics)).toEqual([]);
    return { c, s: runtime.createSession("m:gamemode/g", { seed: "c", now: c.now }) };
  };
  it("no clock", async () => {
    const { s } = await clocked({ type: "none" });
    expect(s.clocks.remaining("white")).toBeNull();
  });
  it("asymmetric starting times", async () => {
    const { s } = await clocked({ type: "countdown", initialSeconds: 60, initialSecondsByPlayer: { black: 30 } });
    expect(s.clocks.remaining("white")).toBe(60_000);
    expect(s.clocks.remaining("black")).toBe(30_000);
  });
  it("only the player to move runs; millisecond precision", async () => {
    const { c, s } = await clocked({ type: "countdown", initialSeconds: 60 });
    c.t += 1234;
    s.tick();
    expect(s.clocks.remaining("white")).toBe(58_766);
    expect(s.clocks.remaining("black")).toBe(60_000);
  });
  it("pause and resume", async () => {
    const { c, s } = await clocked({ type: "countdown", initialSeconds: 60 });
    s.writer.transaction(() => s.clocks.pause());
    s.writer.commit();
    c.t += 10_000;
    s.tick();
    expect(s.clocks.remaining("white")).toBe(60_000);
    s.writer.transaction(() => s.clocks.resume());
    s.writer.commit();
    c.t += 1_000;
    s.tick();
    expect(s.clocks.remaining("white")).toBe(59_000);
  });
  it("configurable behaviour during choices (promotion): paused when pauseDuring.choices", async () => {
    const run = async (pause: boolean) => {
      const c = fakeClock();
      const { runtime } = await load({ "m/clocks/c.json": { ...meta("m:clock/c"), type: "countdown", initialSeconds: 60, pauseDuring: { choices: pause } }, "m/gamemodes/g.json": gamemode({ clocks: ["m:clock/c"], defaultClock: "m:clock/c" }) });
      const s = runtime.createSessionFromFen("m:gamemode/g", "4k3/1P6/8/8/8/8/8/4K3 w - - 0 1", { seed: "c", now: c.now });
      s.submit({ from: "b7", to: "b8" });
      c.t += 5_000;
      s.tick();
      return s.clocks.remaining("white");
    };
    expect(await run(true)).toBe(60_000);
    expect(await run(false)).toBe(55_000);
  });
  it("disconnection pauses when configured", async () => {
    const { c, s } = await clocked({ type: "countdown", initialSeconds: 60, pauseDuring: { disconnection: true } });
    s.writer.transaction(() => s.clocks.setDisconnected("white", true));
    s.writer.commit();
    c.t += 5_000;
    s.tick();
    expect(s.clocks.remaining("white")).toBe(60_000);
  });
  it("shared team clock", async () => {
    const team = (id: string, t: string, o: string) => ({ [`m/players/${id}.json`]: { ...meta(`m:player/${id}`), playerId: id, color: "#888888", orientation: o, team: t, regions: {} } });
    const { c, s } = await clocked({ type: "countdown", initialSeconds: 60, shared: "team" }, {
      ...team("a1", "A", "north"), ...team("a2", "A", "north"), ...team("b1", "B", "south"), ...team("b2", "B", "south"),
      "m/starting_boards/b.json": { ...meta("m:starting_board/b"), board: "standard:board/classic", players: ["m:player/a1", "m:player/b1", "m:player/a2", "m:player/b2"], pieces: [
        { type: "standard:piece/king", owner: "a1", cell: "e1" }, { type: "standard:piece/rook", owner: "a2", cell: "a1" }, { type: "standard:piece/king", owner: "b1", cell: "e8" }, { type: "standard:piece/rook", owner: "b2", cell: "a8" },
      ] },
      "m/control/c.json": { ...meta("m:control/c"), initialPlayer: "a1", phases: [{ id: "play", permits: ["move"] }] },
    }, { players: ["m:player/a1", "m:player/b1", "m:player/a2", "m:player/b2"], startingBoards: ["m:starting_board/b"], rulesets: ["standard:ruleset/core"], control: "m:control/c" });
    c.t += 4_000;
    s.submit("Kd1");
    expect(s.clocks.remaining("a2")).toBe(56_000); // a2 shares a1's team clock
  });
  it("custom flag-fall consequence through content (time-out → points, game continues)", async () => {
    const { c, s } = await clocked({ type: "countdown", initialSeconds: 10 }, {
      "m/triggers/flag.json": { ...meta("m:trigger/flag"), event: "clock.expired", actions: [{ type: "setTime", player: "$affectedPlayer", seconds: 30 }, { type: "modifyVariable", scope: "game", key: "flags", operation: "add", value: 1 }] },
      "m/rulesets/v.json": { ...meta("m:ruleset/v"), rules: [{ key: "vars", type: "variables", variables: [{ key: "flags", scope: "game", type: "integer", default: 0 }] }, { key: "standard_timeout", type: "disable" }] },
    }, { triggers: ["m:trigger/flag"], rulesets: [...STD_RULESETS, "m:ruleset/v"] });
    c.t += 11_000;
    s.tick();
    expect(s.result).toBeNull();
    expect(s.readVariable("game", "flags", null)).toBe(1);
    expect(s.clocks.remaining("white")).toBe(30_000);
  });
});
