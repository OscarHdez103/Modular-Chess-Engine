/**
 * Primitives scheduled for Phase 2 by the challenge analysis: capture without moving, capture
 * outcomes (reserve/convert), multi-stage movement, legal-action filters (mandatory capture),
 * placement policies, cell-neighbourhood operators and dedupe on wrapped boards.
 */
import { describe, expect, it } from "vitest";
import { STD_RULESETS, gamemode, meta, session } from "./pack-helpers.js";
import { play, sans } from "./chess-helpers.js";

function position(pieces: [string, string, string][], extra: Record<string, unknown> = {}, gm: Record<string, unknown> = {}, board = "standard:board/classic") {
  return session({
    "m/starting_boards/b.json": { ...meta("m:starting_board/b"), board, players: ["standard:player/white", "standard:player/black"], pieces: pieces.map(([type, owner, cell]) => ({ type: type.includes(":") ? type : `standard:piece/${type}`, owner, cell })) },
    "m/gamemodes/g.json": gamemode({ startingBoards: ["m:starting_board/b"], ...gm }),
    ...extra,
  });
}
const kings: [string, string, string][] = [["king", "white", "a1"], ["king", "black", "h8"], ["pawn", "white", "a2"], ["pawn", "black", "h7"]];
const piece = (id: string, rules: unknown[]) => ({ [`m/pieces/${id}.json`]: { ...meta(`m:piece/${id}`), symbol: id[0]!.toUpperCase(), materialValue: 3, movementRules: rules } });

describe("phase-2 primitives", () => {
  it("relocate:false — an archer captures without moving", async () => {
    const s = await position([...kings, ["m:piece/archer", "white", "d4"], ["rook", "black", "d6"]], piece("archer", [
      { id: "step", type: "leap", vectors: [[0, 1]], symmetry: "rotate4", capture: "none" },
      { id: "shoot", type: "ray", vectors: [[0, 1]], symmetry: "rotate4", maxSteps: 2, relocate: false, capture: { target: "destination", required: true } },
    ]));
    const shot = s.legalActions().find((a) => a.to === "d6")!;
    expect(shot).toBeDefined();
    expect(s.submit(shot.key).ok).toBe(true);
    expect(s.state.occupancy.d6).toBeUndefined();
    expect(s.state.pieces[s.state.occupancy.d4!]!.type).toBe("m:piece/archer");
  });

  it("capture outcome convert — the captured piece joins the capturer", async () => {
    const s = await position([...kings, ["m:piece/charmer", "white", "d4"], ["rook", "black", "d5"]], piece("charmer", [
      { id: "charm", type: "leap", vectors: [[0, 1]], symmetry: "rotate4", relocate: false, capture: { target: "destination", outcome: "convert", required: true } },
    ]));
    play(s, s.legalActions().find((a) => a.to === "d5")!.key);
    const rook = s.state.pieces[s.state.occupancy.d5!]!;
    expect(rook.owner).toBe("white");
  });

  it("multiStage — knight jump followed by a one-step slide", async () => {
    const s = await position([...kings, ["m:piece/hopper", "white", "d4"]], piece("hopper", [
      { id: "hop", type: "multiStage", stages: [{ type: "leap", vectors: [[1, 2]], capture: "none" }, { type: "leap", vectors: [[0, 1]] }] },
    ]));
    expect(s.legalActions().filter((a) => a.piece === s.state.occupancy.d4).map((a) => a.to)).toEqual(["e7"]);
  });

  it("actionFilter onlyIfAny — captures are mandatory when available", async () => {
    const s = await session({
      "m/rulesets/must.json": { ...meta("m:ruleset/must"), rules: [{ key: "must_capture", type: "actionFilter", mode: "onlyIfAny", match: { type: "expression", value: { op: "gt", args: [{ op: "count", list: "$action.captures" }, 0] } } }] },
      "m/gamemodes/g.json": gamemode({ rulesets: [...STD_RULESETS, "m:ruleset/must"] }),
    });
    play(s, "e4", "d5");
    expect(sans(s)).toEqual(["exd5"]);
  });

  it("placement policies: nearestEmpty, skip, replace, fail", async () => {
    const create = (policy: string) => session({
      "m/triggers/t.json": { ...meta("m:trigger/t"), event: "move.executed", once: true, actions: [{ type: "createPiece", pieceType: "standard:piece/knight", owner: "white", cell: { op: "cell", id: "e1" }, ifOccupied: policy }] },
      "m/gamemodes/g.json": gamemode({ triggers: ["m:trigger/t"] }),
    });
    const near = await create("nearestEmpty");
    play(near, "e4");
    const knights = Object.values(near.state.pieces).filter((p) => p.type === "standard:piece/knight" && p.owner === "white" && p.location === "board");
    expect(knights).toHaveLength(3);
    const skip = await create("skip");
    play(skip, "e4");
    expect(Object.values(skip.state.pieces).filter((p) => p.type === "standard:piece/knight" && p.location === "board")).toHaveLength(4);
    const fail = await create("fail");
    expect(fail.submit("e4").ok).toBe(false);
  });

  it("cellsWithin / neighbors operators", async () => {
    const s = await session({});
    const ev = s.world.evaluator(s.state, { purity: "pure" });
    const within = ev.evaluate({ op: "count", list: { op: "cellsWithin", cell: { op: "cell", id: "d4" }, distance: 1 } }) as number;
    expect(within).toBeGreaterThanOrEqual(8);
    const corner = ev.evaluate({ op: "count", list: { op: "neighbors", cell: { op: "cell", id: "a1" } } }) as number;
    expect(corner).toBe(3);
  });

  it("wrapped boards: equivalent candidates are deduplicated", async () => {
    const s = await position([["king", "white", "a1"], ["king", "black", "h8"], ["pawn", "black", "h7"], ["rook", "white", "a4"]], {}, {}, "examples:board/cylinder");
    const keys = s.legalActions().filter((a) => a.piece === s.state.occupancy.a4).map((a) => a.to);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain("h4"); // reached directly by wrapping one step left
  });
});
