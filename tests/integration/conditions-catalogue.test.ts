/**
 * Spec §14: every built-in condition primitive, evaluated in a real position.
 * Position after 1.e4 d5 2.exd5 (Black to move): the white pawn on d5 has moved and captured.
 */
import { describe, expect, it } from "vitest";
import { CONDITION_PRIMITIVES } from "../../src/conditions/primitives.js";
import { makeRef } from "../../src/expressions/values.js";
import { play } from "./chess-helpers.js";
import { STD_RULESETS, gamemode, meta, session } from "./pack-helpers.js";

const K = "standard:piece/king";
const P = "standard:piece/pawn";
const cases: [type: string, node: Record<string, unknown>, expected: boolean][] = [
  ["all", { conditions: [{ type: "check", player: "white" }, { type: "currentPlayer", player: "black" }] }, false],
  ["any", { conditions: [{ type: "check", player: "white" }, { type: "currentPlayer", player: "black" }] }, true],
  ["none", { conditions: [{ type: "check", player: "white" }] }, true],
  ["not", { condition: { type: "currentPlayer", player: "white" } }, true],
  ["exactly", { count: 1, conditions: [{ type: "pieceHasMoved" }, { type: "check" }] }, true],
  ["compare", { left: "$state.ply", operator: "equal", right: 3 }, true],
  ["expression", { value: { op: "eq", args: ["$state.ply", 3] } }, true],
  ["ref", { condition: "standard:condition/insufficient_material", args: { player: "white" } }, false],
  ["anyPiece", { condition: { type: "pieceHasCaptured", piece: "$item" } }, true],
  ["everyPiece", { condition: { type: "pieceExists", piece: "$item" } }, true],
  ["countPieces", { owner: "black", pieceType: P, value: 7 }, true],
  ["pieceExists", {}, true],
  ["pieceType", { types: [P] }, true],
  ["pieceOwner", { player: "white" }, true],
  ["pieceColor", { color: "white" }, true],
  ["pieceHasTag", { tags: ["pawn"] }, true],
  ["pieceAt", { cell: "d5" }, true],
  ["pieceInRegion", { region: "promotion" }, false],
  ["pieceThreatened", {}, true], // Qxd5
  ["pieceProtected", {}, false],
  ["pieceHasMoved", {}, true],
  ["pieceHasCaptured", {}, true],
  ["pieceHasEffect", { effect: "standard:none" }, false],
  ["pieceHasLegalMove", {}, true], // judged for its owner, whoever is to move
  ["pieceVariable", { key: "kills", value: 0 }, true],
  ["cellExists", { cell: "h8" }, true],
  ["cellEmpty", { cell: "e4" }, true],
  ["cellOccupied", { cell: "d5", by: "white" }, true],
  ["cellContains", { cell: "e1", pieceType: K }, true],
  ["cellInRegion", { cell: "e8", region: "promotion", player: "white" }, true],
  ["cellThreatened", { cell: "d5", perspective: "white" }, true],
  ["pathClear", { cells: [{ op: "cell", id: "e3" }, { op: "cell", id: "e4" }] }, true],
  ["pathContains", { cells: [{ op: "cell", id: "d5" }, { op: "cell", id: "d7" }], value: 1 }, true],
  ["distance", { from: "a1", to: "c3", value: 2 }, true],
  ["lineOfSight", { from: "d8", to: "d5" }, true],
  ["cellsAdjacent", { a: "e1", b: "f2" }, true],
  ["pieceCount", { owner: "white", value: 16 }, true],
  ["currentPlayer", { player: "black" }, true],
  ["turnNumber", { value: 4 }, true],
  ["moveNumber", { value: 2 }, true],
  ["plyNumber", { value: 3 }, true],
  ["gamePhase", { phases: ["play"] }, true],
  ["previousMove", { player: "white", pieceType: P, to: "d5" }, true],
  ["lastCapture", { player: "white" }, true],
  ["legalActionCount", { player: "black", operator: "greater", value: 20 }, true],
  ["positionRepetition", { value: 1 }, true],
  ["movesSinceCapture", { value: 0 }, true],
  ["movesSinceReset", { tags: ["pawn_move"], value: 0 }, true],
  ["check", { player: "black" }, false],
  ["checkmate", { player: "black" }, false],
  ["stalemate", { player: "black" }, false],
  ["noLegalActions", { player: "black" }, false],
  ["deadPosition", { definition: "standard:condition/insufficient_material", args: {} }, false],
  ["playerEliminated", { player: "white" }, false],
  ["clockExpired", { player: "white" }, false],
  ["scoreThreshold", { player: "white", key: "score", operator: "greaterOrEqual", value: 1 }, false],
  ["currentTeam", { team: "none" }, false],
  ["movementPathClear", {}, true],
];

describe("condition catalogue (spec §14)", () => {
  it("covers every registered primitive", () => {
    const covered = new Set(cases.map((c) => c[0]));
    const missing = CONDITION_PRIMITIVES.map((p) => p.type).filter((t) => !covered.has(t));
    expect(missing).toEqual([]);
  });
  it("each primitive evaluates as expected", async () => {
    const s = await session({
      "m/rulesets/v.json": { ...meta("m:ruleset/v"), rules: [{ key: "vars", type: "variables", variables: [{ key: "kills", scope: "piece", type: "integer", default: 0 }, { key: "score", scope: "player", type: "integer", default: 0 }] }] },
      "m/gamemodes/g.json": gamemode({ rulesets: [...STD_RULESETS, "m:ruleset/v"] }),
    });
    play(s, "e4", "d5", "exd5");
    const piece = makeRef("piece", s.state.occupancy.d5!);
    const ev = s.world.evaluator(s.state, { purity: "pure" });
    const failures: string[] = [];
    for (const [type, node, expected] of cases) {
      try {
        const v = ev.evaluate(s.world.expandCondition({ type, ...node }), { state: makeRef("state", "state"), params: s.state.params, piece, player: makeRef("player", "black"), path: [] });
        if (v !== expected) failures.push(`${type}: got ${JSON.stringify(v)}`);
      } catch (e) {
        failures.push(`${type}: ${(e as Error).message}`);
      }
    }
    expect(failures).toEqual([]);
  });
});
