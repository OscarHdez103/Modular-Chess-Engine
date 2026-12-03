/**
 * Movement primitives exercised through content only (spec §8 movement list; §40 modularity:
 * "adding a new piece requires only content", "changing movement range requires no code",
 * "adding a board with holes works").
 */
import { describe, expect, it } from "vitest";
import { makeRef } from "../../../src/expressions/values.js";
import { modifyVariable } from "../../../src/variables/operations.js";
import { destinations, manifest, positionGame } from "../../helpers.js";

const piece = (id: string, rules: unknown[], extra: Record<string, unknown> = {}) => ({ schemaVersion: 1, id, name: id, symbol: "X", materialValue: 1, movementRules: rules, ...extra });

describe("movement primitives", () => {
  it("screens: the cannon captures only over exactly one piece", async () => {
    const g = await positionGame([["examples:piece/cannon", "white", "a1"], ["pawn", "white", "a3"], ["pawn", "black", "a6"], ["pawn", "black", "a8"], ["rook", "black", "d1"]]);
    const moves = g.movement.generate(g.state, g.state.occupancy.a1!);
    expect(moves.filter((m) => m.ruleId === "move").map((m) => m.to).sort()).toEqual(["a2", "b1", "c1"]);
    expect(moves.filter((m) => m.ruleId === "fire").map((m) => m.to)).toEqual(["a6"]); // a3 is the screen; a8 needs two
  });

  it("pass-through: the ghost rook moves through friendly pieces but stops at enemies", async () => {
    const g = await positionGame([["examples:piece/ghost_rook", "white", "a1"], ["pawn", "white", "a2"], ["pawn", "black", "a5"]]);
    expect(destinations(g, "a1").filter((c) => c.startsWith("a"))).toEqual(["a3", "a4", "a5"]);
  });

  it("paths: the horse is blocked by a piece on its first step", async () => {
    const free = await positionGame([["examples:piece/horse", "white", "d4"]]);
    expect(destinations(free, "d4")).toHaveLength(8);
    const blocked = await positionGame([["examples:piece/horse", "white", "d4"], ["pawn", "black", "d5"]]);
    expect(destinations(blocked, "d4")).not.toContain("c6");
    expect(destinations(blocked, "d4")).not.toContain("e6");
    expect(destinations(blocked, "d4")).toHaveLength(6);
  });

  it("holes stop rays; jumpMissingCells crosses them", async () => {
    const g = await positionGame([["rook", "white", "d1"], ["examples:piece/skipper", "white", "c3"]], { board: "examples:board/with_holes" });
    expect(destinations(g, "d1").filter((c) => c.startsWith("d"))).toEqual(["d2", "d3"]);
    expect(destinations(g, "c3")).toContain("f6");
    expect(destinations(g, "c3")).not.toContain("d4");
  });

  it("wrapped boards: rays wrap around and terminate (no infinite loop)", async () => {
    const g = await positionGame([["rook", "white", "c4"]], { board: "examples:board/cylinder" });
    // Each rank cell is reachable both leftwards and rightwards (distinct paths); the rules layer
    // (phase 2) merges equivalent actions. The ray stops before re-entering its origin.
    const rank = [...new Set(destinations(g, "c4").filter((c) => c.endsWith("4")))];
    expect(rank.sort()).toEqual(["a4", "b4", "d4", "e4", "f4", "g4", "h4"]);
    expect(destinations(g, "c4").filter((c) => c.endsWith("4"))).toHaveLength(14);
    expect(new Set(destinations(g, "c4")).size).toBe(14);
  });

  it("variable-driven range: changing a piece variable changes movement without code", async () => {
    const g = await positionGame([["examples:piece/leveling_knight", "white", "a1", { level: 0 }]]);
    expect(destinations(g, "a1")).toEqual(["a2", "b1"]);
    modifyVariable(g.world.variables, g.writer, "piece", "level", "p1", "add", 2);
    expect(destinations(g, "a1")).toEqual(["a2", "a3", "a4", "b1", "c1", "d1"]);
  });

  it("teleport to a region resolved through the owner's role mapping", async () => {
    const g = await positionGame([["examples:piece/teleporter", "white", "e4"], ["pawn", "black", "e8"]]);
    const blink = g.movement.generate(g.state, "p1").filter((m) => m.ruleId === "blink").map((m) => m.to).sort();
    expect(blink).toEqual(["a8", "b8", "c8", "d8", "f8", "g8", "h8"]); // e8 occupied
  });

  it("minimum distance and fixed-distance movement", async () => {
    const files = {
      "m/manifest.json": manifest("m"),
      "m/pieces/far.json": piece("m:piece/far", [{ type: "ray", vectors: [[1, 0]], symmetry: "rotate4", minSteps: 2, maxSteps: 3 }]),
      "m/pieces/jumper.json": piece("m:piece/jumper", [{ type: "leap", vectors: [[0, 2]], symmetry: "rotate4" }]),
    };
    const g = await positionGame([["m:piece/far", "white", "d4"], ["m:piece/jumper", "white", "a1"], ["pawn", "black", "a2"]], { extraFiles: files });
    expect(destinations(g, "d4")).toEqual(["a4", "b4", "d1", "d2", "d6", "d7", "f4", "g4"]);
    expect(destinations(g, "a1")).toEqual(["a3", "c1"]); // jumps over a2
  });

  it("friendly capture, non-capturing movers and capture-only rules are configurable", async () => {
    const files = {
      "m/manifest.json": manifest("m"),
      "m/pieces/cannibal.json": piece("m:piece/cannibal", [{ type: "leap", vectors: [[1, 0]], symmetry: "rotate4", destination: { empty: true, enemy: true, friendly: true } }]),
      "m/pieces/pacifist.json": piece("m:piece/pacifist", [{ type: "leap", vectors: [[1, 0]], symmetry: "rotate4", capture: "none", destination: { enemy: false } }]),
    };
    const g = await positionGame([["m:piece/cannibal", "white", "d4"], ["pawn", "white", "d5"], ["m:piece/pacifist", "white", "a1"], ["pawn", "black", "a2"]], { extraFiles: files });
    const eat = g.movement.generate(g.state, g.state.occupancy.d4!).find((m) => m.to === "d5")!;
    expect(eat.occupantRelation).toBe("friendly");
    expect(eat.captures).toEqual([g.state.occupancy.d5]);
    expect(destinations(g, "a1")).toEqual(["b1"]);
  });

  it("capture at an offset cell (en-passant-style) and along a path", async () => {
    const files = {
      "m/manifest.json": manifest("m"),
      "m/pieces/ep.json": piece("m:piece/ep", [{ type: "leap", vectors: [[1, 1]], destination: { empty: true, enemy: false }, capture: { target: "offset", offset: [0, -1], required: true } }]),
      "m/pieces/checker.json": piece("m:piece/checker", [{ type: "ray", vectors: [[1, 1]], minSteps: 2, maxSteps: 2, path: { passThrough: { enemy: true } }, destination: { enemy: false }, capture: { target: "path", required: true } }]),
    };
    const g = await positionGame([["m:piece/ep", "white", "e5"], ["pawn", "black", "f5"], ["m:piece/checker", "white", "a1"], ["pawn", "black", "b2"]], { extraFiles: files });
    const ep = g.movement.generate(g.state, g.state.occupancy.e5!);
    expect(ep.map((m) => [m.to, m.captures])).toEqual([["f6", [g.state.occupancy.f5]]]);
    const jump = g.movement.generate(g.state, g.state.occupancy.a1!);
    expect(jump.map((m) => [m.to, m.captures])).toEqual([["c3", [g.state.occupancy.b2]]]);
  });

  it("conditions: movement depending on game state (moves only while level ≥ 1)", async () => {
    const files = {
      "m/manifest.json": manifest("m"),
      "m/pieces/sleepy.json": piece("m:piece/sleepy", [
        { type: "leap", vectors: [[1, 0]], symmetry: "rotate4", enabledWhen: { op: "gte", args: ["$piece.vars.energy", 1] } },
        { type: "leap", vectors: [[1, 1]], symmetry: "rotate4", when: { op: "eq", args: ["$destination.color", "light"] } },
      ], { variables: [{ key: "energy", type: "integer", default: 0 }] }),
    };
    const g = await positionGame([["m:piece/sleepy", "white", "d4"]], { extraFiles: files });
    expect(destinations(g, "d4")).toEqual([]); // diagonals from dark d4 are dark
    modifyVariable(g.world.variables, g.writer, "piece", "energy", "p1", "set", 1);
    expect(destinations(g, "d4")).toEqual(["c4", "d3", "d5", "e4"]);
  });

  it("four-player orientation: each seat's pawns advance in its own forward direction", async () => {
    const { runtimeWith } = await import("../../helpers.js");
    const { runtime } = await runtimeWith();
    const g = runtime.createGame("examples:starting_board/four_player_demo", { seed: "4p" });
    const pawnMoves = (owner: string) => {
      const pawn = Object.values(g.state.pieces).find((p) => p.owner === owner && p.type === "standard:piece/pawn")!;
      return g.movement.generate(g.state, pawn.id).map((m) => g.world.topology.coordOf(m.to));
    };
    // Single and double step from each seat's own pawn-start line.
    expect(pawnMoves("red")).toEqual([[7, 2], [7, 3]]); // north
    expect(pawnMoves("blue")).toEqual([[2, 6], [3, 6]]); // east
    expect(pawnMoves("yellow")).toEqual([[6, 11], [6, 10]]); // south
    expect(pawnMoves("green")).toEqual([[11, 7], [10, 7]]); // west
    // The corner cells of the cross do not exist.
    expect(g.state.board.cells[g.world.topology.idAt([0, 0])!]!.exists).toBe(false);
  });

  it("movement toward a target: only destinations that get closer to the enemy king", async () => {
    const files = {
      "m/manifest.json": manifest("m"),
      "m/pieces/hunter.json": piece("m:piece/hunter", [{
        type: "leap", vectors: [[1, 0], [1, 1]], symmetry: "rotate4",
        when: {
          op: "let",
          bindings: { target: { op: "first", list: { op: "pieces", owner: "black", type: { op: "pieceType", id: "standard:piece/king" } } } },
          in: { op: "lt", args: [{ op: "distance", from: "$destination", to: "$target.cell" }, { op: "distance", from: "$origin", to: "$target.cell" }] },
        },
      }]),
    };
    const g = await positionGame([["m:piece/hunter", "white", "a1"], ["king", "black", "h1"]], { extraFiles: files });
    expect(destinations(g, "a1")).toEqual(["b1", "b2"]);
  });

  it("path captures can remove several pieces at once", async () => {
    const files = {
      "m/manifest.json": manifest("m"),
      "m/pieces/lancer.json": piece("m:piece/lancer", [{ type: "ray", vectors: [[0, 1]], maxSteps: "unlimited", path: { passThrough: { enemy: true } }, destination: { enemy: false }, capture: { target: "path", required: true } }]),
    };
    const g = await positionGame([["m:piece/lancer", "white", "a1"], ["pawn", "black", "a3"], ["pawn", "black", "a4"], ["pawn", "white", "a6"]], { extraFiles: files });
    const moves = g.movement.generate(g.state, g.state.occupancy.a1!);
    expect(moves.map((m) => [m.to, m.captures.length])).toEqual([["a5", 2]]);
  });

  it("temporarily inaccessible cells stop movement until the given ply", async () => {
    const g = await positionGame([["rook", "white", "a1"]]);
    g.writer.set(g.state.board.cells.a3!, "inaccessibleUntilPly", 5);
    expect(destinations(g, "a1").filter((c) => c.startsWith("a"))).toEqual(["a2"]);
    g.writer.set(g.state.control, "ply", 5);
    expect(destinations(g, "a1").filter((c) => c.startsWith("a"))).toHaveLength(7);
  });

  it("expressions see movement bindings ($destination, $path, $steps)", async () => {
    const g = await positionGame([["rook", "white", "a1"]]);
    const ev = g.world.evaluator(g.state, { purity: "pure" });
    expect(ev.evaluate({ op: "distance", from: "$a", to: "$b" }, { a: makeRef("cell", "a1"), b: makeRef("cell", "c7") })).toBe(6);
    expect(ev.evaluate({ op: "count", list: { op: "regionCells", region: "pawnStart", player: "white" } })).toBe(8);
    expect(ev.evaluate({ op: "pieces", owner: "white", type: { op: "pieceType", id: "standard:piece/rook" } })).toEqual([makeRef("piece", "p1")]);
  });
});
