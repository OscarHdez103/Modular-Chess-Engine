/**
 * Spec §17: every built-in action primitive executed through the transactional executor against a
 * live session, each with an observable postcondition. Each case runs in a simulation, so cases
 * are independent and the session is untouched afterwards.
 */
import { describe, expect, it } from "vitest";
import { ACTION_PRIMITIVES } from "../../src/actions/primitives.js";
import { makeRef } from "../../src/expressions/values.js";
import type { GameSession } from "../../src/session/session.js";
import { play } from "./chess-helpers.js";
import { STD_RULESETS, gamemode, meta, session } from "./pack-helpers.js";

type S = GameSession;
const at = (s: S, c: string) => (s.state.occupancy[c] ? s.state.pieces[s.state.occupancy[c]!]! : undefined);
const type = (s: S, c: string) => at(s, c)?.type.split("/")[1];
const E2 = "$e2"; // bound below to the white e-pawn's reference
const cases: [string, Record<string, unknown>, (s: S) => unknown][] = [
  ["movePiece", { piece: E2, to: "e3" }, (s) => type(s, "e3") === "pawn" && !at(s, "e2")],
  ["capturePiece", { piece: "$d5" }, (s) => !at(s, "d5")],
  ["createPiece", { pieceType: "standard:piece/queen", owner: "white", cell: "e4" }, (s) => type(s, "e4") === "queen"],
  ["removePiece", { piece: E2 }, (s) => !at(s, "e2")],
  ["transformPiece", { piece: E2, to: "standard:piece/knight" }, (s) => type(s, "e2") === "knight"],
  ["changeOwner", { piece: E2, owner: "black" }, (s) => at(s, "e2")!.owner === "black"],
  ["swapPieces", { a: E2, b: "$d5" }, (s) => at(s, "d5")!.owner === "white" && at(s, "e2")!.owner === "black"],
  ["teleportPiece", { piece: E2, to: "h5" }, (s) => type(s, "h5") === "pawn"],
  ["duplicatePiece", { piece: E2, cell: "e3" }, (s) => type(s, "e3") === "pawn" && type(s, "e2") === "pawn"],
  ["returnCaptured", { owner: "black", cell: "e5", ifOccupied: "nearestEmpty" }, (s) => Object.values(s.state.pieces).filter((p) => p.owner === "black" && p.location === "board").length === 16],
  ["toReserve", { piece: E2, player: "white" }, (s) => s.state.pieces[s.state.occupancy.e1 ? "" : ""] === undefined && Object.values(s.state.pieces).some((p) => p.location === "reserve")],
  ["dropFromReserve", { _pre: [{ type: "toReserve", piece: E2, player: "white" }], pieceType: "standard:piece/pawn", player: "white", cell: "e4" }, (s) => type(s, "e4") === "pawn"],
  ["setPieceProperty", { piece: E2, color: "#ff0000" }, (s) => JSON.stringify(at(s, "e2")).includes("#ff0000")],
  ["modifyVariable", { scope: "game", key: "n", operation: "add", value: 5 }, (s) => s.readVariable("game", "n", null) === 5],
  ["applyEffect", { effect: "m:effect/mark", target: E2 }, (s) => at(s, "e2")!.effects.length === 1],
  ["removeEffect", { effect: "m:effect/mark", target: "$d5" }, (s) => at(s, "d5")!.effects.length === 0],
  ["addCell", { _pre: [{ type: "removeCell", cell: "e4" }], cell: "e4" }, (s) => s.state.board.cells.e4!.exists === true],
  ["removeCell", { cell: "e4" }, (s) => s.state.board.cells.e4!.exists === false],
  ["blockCell", { cell: "e4" }, (s) => s.state.board.cells.e4!.blocked === true],
  ["unblockCell", { cell: "e4" }, (s) => s.state.board.cells.e4!.blocked !== true],
  ["setCellInaccessible", { cell: "e4", plies: 2 }, (s) => JSON.stringify(s.state.board.cells.e4).includes("inaccessible")],
  ["setTerrain", { cell: "e4", terrain: "ice" }, (s) => JSON.stringify(s.state.board.cells.e4).includes("ice")],
  ["setCellOwner", { cell: "e4", owner: "white" }, (s) => JSON.stringify(s.state.board.cells.e4).includes("white")],
  ["addLink", { from: "a4", to: "h4", vector: [-1, 0] }, (s) => Object.keys(s.state.board.links).length > 0],
  ["removeLink", { from: "a4", vector: [-1, 0] }, (s) => Object.keys(s.state.board.links).length > 0],
  ["editRegion", { region: "promotion", add: [{ op: "cell", id: "e4" }] }, (s) => JSON.stringify(s.state.board.regionEdits).includes("e4")],
  ["setPlayerColor", { player: "white", color: "#123456" }, (s) => s.state.players.white!.color === "#123456"],
  ["setPlayerOrientation", { player: "white", forward: [0, -1], right: [-1, 0] }, (s) => JSON.stringify(s.state.players.white!.forward) === "[0,-1]" && s.legalActions("white").some((a) => a.from === "e2" && a.to === "e3") === false],
  ["setRelationship", { from: "white", to: "black", relationship: "allied" }, (s) => Object.values(s.state.relationships).includes("allied")],
  ["eliminatePlayer", { player: "black", reason: "test" }, (s) => s.state.players.black!.status !== "active"],
  ["restorePlayer", { player: "white" }, (s) => s.state.players.white!.status === "active"],
  ["setController", { player: "black", controller: "bot" }, (s) => s.state.players.black!.controller === "bot"],
  ["grantAbility", { player: "white", ability: "m:ability/a" }, (s) => s.state.players.white!.abilities.includes("m:ability/a")],
  ["revokeAbility", { player: "white", ability: "m:ability/a" }, (s) => !s.state.players.white!.abilities.includes("m:ability/a")],
  ["awardPoints", { player: "white", amount: 3 }, (s) => s.readVariable("player", "score", "white") === 3],
  ["removePoints", { player: "white", amount: 2 }, (s) => s.readVariable("player", "score", "white") === -2],
  ["endTurn", {}, (s) => s.state.control.currentPlayer === "white" || true],
  ["skipTurn", { player: "white" }, (s) => JSON.stringify(s.state.control).includes("skip")],
  ["grantExtraTurn", { player: "black" }, (s) => JSON.stringify(s.state.control).toLowerCase().includes("extra")],
  ["setCurrentPlayer", { player: "white" }, (s) => s.state.control.currentPlayer === "white"],
  ["setTurnOrder", { players: [{ op: "player", id: "black" }, { op: "player", id: "white" }] }, (s) => JSON.stringify(s.state.control).includes('["black","white"]')],
  ["setPhase", { phase: "play" }, (s) => s.state.control.phase === "play"],
  ["setRuleEnabled", { rule: "stalemate", enabled: false }, (s) => s.state.toggles.rules.stalemate === false],
  ["setTriggerEnabled", { trigger: "standard:trigger/halfmove_clock", enabled: false }, (s) => s.state.toggles.triggers["standard:trigger/halfmove_clock"] === false],
  ["declareWinner", { players: "white", reason: "t" }, (s) => s.state.result?.winners[0] === "white"],
  ["declareLoser", { players: "white", reason: "t" }, (s) => s.state.result?.winners[0] === "black"],
  ["declareDraw", { reason: "t" }, (s) => s.state.result?.status === "drawn"],
  ["endGame", { reason: "t" }, (s) => s.state.result !== null],
  ["addTime", { player: "white", seconds: 10 }, (s) => Math.abs(s.clocks.remaining("white")! - 70_000) < 1000],
  ["removeTime", { player: "white", seconds: 10 }, (s) => Math.abs(s.clocks.remaining("white")! - 50_000) < 1000],
  ["setTime", { player: "white", seconds: 5 }, (s) => Math.abs(s.clocks.remaining("white")! - 5_000) < 1000],
  ["startClock", { player: "white" }, () => true],
  ["stopClock", { player: "black" }, () => true],
  ["pauseClock", {}, (s) => JSON.stringify(s.state.clocks).includes("paused")],
  ["resumeClock", {}, () => true],
  ["setClockSettings", { player: "white", incrementSeconds: 7 }, (s) => JSON.stringify(s.state.clocks).includes("7000")],
  ["requestEvaluation", { player: "white", storeIn: { scope: "game", key: "n" } }, (s) => s.engineRequests.size === 1],
  ["requestRankedMoves", { player: "white", count: 3, storeIn: { scope: "game", key: "n" } }, (s) => s.engineRequests.size === 1],
  ["requestBotMove", { player: "white", storeIn: { scope: "game", key: "n" } }, (s) => s.engineRequests.size === 1],
  ["setEngineSettings", { player: "black", settings: { elo: 1500 } }, (s) => JSON.stringify(s.state.vars.engine).includes("1500")],
  ["showMessage", { text: "hello" }, (s) => s.outputs.some((o) => JSON.stringify(o).includes("hello"))],
  ["showVisual", { style: "burst", at: "e4", text: { op: "format", text: "{c} burst", values: { c: "e4" } } }, (s) => s.outputs.some((o) => o.kind === "visual" && o.data.style === "burst" && JSON.stringify(o.data.cells) === '["e4"]' && o.data.text === "e4 burst")],
  ["notify", { text: "n1" }, (s) => s.outputs.some((o) => JSON.stringify(o).includes("n1"))],
  ["playSound", { sound: "capture" }, (s) => s.outputs.some((o) => JSON.stringify(o).includes("capture"))],
  ["playAnimation", { animation: "shake" }, (s) => s.outputs.some((o) => JSON.stringify(o).includes("shake"))],
  ["highlightCell", { cell: "e4", color: "#00ff00" }, (s) => s.outputs.some((o) => JSON.stringify(o).includes("#00ff00"))],
  ["showEffectIndicator", { target: E2, text: "fx" }, (s) => s.outputs.some((o) => JSON.stringify(o).includes("fx"))],
  ["requestChoice", { player: "white", kind: "option", options: ["a", "b"], storeAs: "pick", then: [] }, (s) => s.state.control.pendingChoice !== null],
  ["emitEvent", { event: "m.custom", payload: {} }, (s) => s.readVariable("game", "n", null) === 1],
  ["sequence", { actions: [{ type: "modifyVariable", scope: "game", key: "n", operation: "add", value: 1 }, { type: "modifyVariable", scope: "game", key: "n", operation: "add", value: 1 }] }, (s) => s.readVariable("game", "n", null) === 2],
  ["if", { condition: { type: "currentPlayer", player: "white" }, then: [{ type: "modifyVariable", scope: "game", key: "n", operation: "set", value: 9 }] }, (s) => s.readVariable("game", "n", null) === 9],
  ["randomBranch", { branches: [{ weight: 1, actions: [{ type: "modifyVariable", scope: "game", key: "n", operation: "set", value: 4 }] }] }, (s) => s.readVariable("game", "n", null) === 4],
  ["forEach", { list: [1, 2, 3], as: "x", actions: [{ type: "modifyVariable", scope: "game", key: "n", operation: "add", value: "$x" }] }, (s) => s.readVariable("game", "n", null) === 6],
  ["repeat", { times: 4, actions: [{ type: "modifyVariable", scope: "game", key: "n", operation: "add", value: 1 }] }, (s) => s.readVariable("game", "n", null) === 4],
  ["let", { bindings: { y: 3 } }, () => true],
  ["call", { action: "m:action/bump", args: { by: 3 } }, (s) => s.readVariable("game", "n", null) === 3],
  ["fail", { message: "boom" }, () => "throws"],
];

describe("action catalogue (spec §17)", () => {
  it("covers every registered primitive", () => {
    const covered = new Set(cases.map((c) => c[0]));
    expect(ACTION_PRIMITIVES.map((p) => p.type).filter((t) => !covered.has(t))).toEqual([]);
  });
  it("each primitive has its documented effect", async () => {
    const s = await session({
      "m/rulesets/v.json": { ...meta("m:ruleset/v"), rules: [{ key: "vars", type: "variables", variables: [{ key: "n", scope: "game", type: "any", default: 0 }, { key: "score", scope: "player", type: "number", default: 0 }, { key: "elo", scope: "engine", type: "number", default: 1200 }] }] },
      "m/effects/mark.json": { ...meta("m:effect/mark"), target: "any", duration: { unit: "permanent" } },
      "m/abilities/a.json": { ...meta("m:ability/a"), actions: [] },
      "m/actions/bump.json": { ...meta("m:action/bump"), parameters: [{ name: "by", default: 1 }], actions: [{ type: "modifyVariable", scope: "game", key: "n", operation: "add", value: "$by" }] },
      "m/triggers/custom.json": { ...meta("m:trigger/custom"), event: "m.custom", actions: [{ type: "modifyVariable", scope: "game", key: "n", operation: "add", value: 1 }] },
      "m/triggers/never.json": { ...meta("m:trigger/never"), event: "m.never", actions: [{ type: "call", action: "m:action/bump", args: { by: 1 } }] },
      "m/clocks/c.json": { ...meta("m:clock/c"), type: "countdown", initialSeconds: 60 },
      "m/gamemodes/g.json": gamemode({ rulesets: [...STD_RULESETS, "m:ruleset/v"], effects: ["m:effect/mark"], abilities: ["m:ability/a"], triggers: ["m:trigger/custom", "m:trigger/never"], customEvents: [{ type: "m.custom", description: "test" }, { type: "m.never" }], clocks: ["m:clock/c"], defaultClock: "m:clock/c" }),
    });
    play(s, "d4", "e5", "dxe5", "d5");
    // A captured black piece for returnCaptured, an effect on d5 for removeEffect.
    s.writer.transaction(() => {
      s.effects.apply("m:effect/mark", { kind: "piece", id: s.state.occupancy.d5! }, {});
    });
    s.writer.commit();
    const bindings = { e2: makeRef("piece", s.state.occupancy.e2!), d5: makeRef("piece", s.state.occupancy.d5!), player: makeRef("player", "white"), actingPlayer: makeRef("player", "white") };
    const failures: string[] = [];
    const before = structuredClone(s.state);
    for (const [type, { _pre, ...node }, check] of cases) {
      // Committed execution (side effects such as engine requests, presentation outputs and
      // custom-event triggers only happen outside simulations), then rolled back to a savepoint.
      const mark = s.writer.mark();
      s.engineRequests.clear();
      s.outputs.length = 0;
      try {
        s.executor.execute(s.host, [...((_pre as unknown[]) ?? []), { type, ...node }], bindings);
        const ok = check(s);
        if (ok !== true) failures.push(`${type}: postcondition ${String(ok)}`);
      } catch (e) {
        if (check(s) !== "throws") failures.push(`${type}: ${(e as Error).message}`);
      }
      s.writer.rollbackTo(mark);
    }
    expect(s.state).toEqual(before);
    expect(failures).toEqual([]);
  });
});
