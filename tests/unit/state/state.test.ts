import { describe, expect, it } from "vitest";
import { deepClone } from "../../../src/core/json.js";
import { FIELD_CATALOG } from "../../../src/expressions/catalog.js";
import { makeRef } from "../../../src/expressions/values.js";
import { GameHost } from "../../../src/state/host.js";
import { createPiece, movePiece, placePiece, setCellExists, takeOffBoard } from "../../../src/state/mutations.js";
import { cellStatus } from "../../../src/state/queries.js";
import { occupantRelation, relationship } from "../../../src/state/relations.js";
import { GameSetupError } from "../../../src/state/factory.js";
import { modifyVariable, readVariable } from "../../../src/variables/operations.js";
import { manifest, positionGame, runtimeWith } from "../../helpers.js";

async function classic(seed = "s") {
  const { runtime } = await runtimeWith();
  return runtime.createGame("standard:starting_board/classic", { seed });
}

describe("initial game state", () => {
  it("builds the standard position with deterministic piece IDs", async () => {
    const g = await classic();
    expect(Object.keys(g.state.pieces)).toHaveLength(32);
    expect(g.state.pieces.p1).toMatchObject({ type: "standard:piece/rook", owner: "white", cell: "a1", location: "board", moveCount: 0 });
    expect(g.state.pieces.p5!.type).toBe("standard:piece/king");
    expect(g.state.occupancy.e1).toBe("p5");
    expect(g.state.playerOrder).toEqual(["white", "black"]);
    expect(g.state.players.black!.forward).toEqual([0, -1]);
    expect(g.state.control.currentPlayer).toBeNull(); // set by Control (phase 2), not hardcoded
    expect(JSON.parse(JSON.stringify(g.state))).toEqual(g.state); // plain JSON data
  });

  it("is reproducible from the same seed and content", async () => {
    expect((await classic("abc")).state).toEqual((await classic("abc")).state);
  });

  it("distinguishes nonexistent, blocked, empty and occupied cells", async () => {
    const g = await positionGame([["king", "white", "a1"]], { board: "examples:board/with_holes" });
    expect(cellStatus(g.state, "a1")).toBe("occupied");
    expect(cellStatus(g.state, "a2")).toBe("empty");
    expect(cellStatus(g.state, "d4")).toBe("nonexistent");
    expect(cellStatus(g.state, "zz99")).toBe("nonexistent");
    g.writer.set(g.state.board.cells.a2!, "blocked", true);
    expect(cellStatus(g.state, "a2")).toBe("blocked");
  });

  it("initialises declared variables, including random defaults from the seed", async () => {
    const files = {
      "v/manifest.json": manifest("v", { standard: "^1.0.0" }),
      "v/pieces/hero.json": {
        schemaVersion: 1, id: "v:piece/hero", name: "Hero", symbol: "H", materialValue: 3,
        variables: [
          { key: "health", type: "integer", default: 3, min: 0, max: 5 },
          { key: "luck", type: "integer", default: { op: "randomInt", min: 1, max: 1000000 } },
        ],
        movementRules: [{ type: "leap", vectors: [[0, 1]] }],
      },
    };
    const g1 = await positionGame([["v:piece/hero", "white", "a1"], ["v:piece/hero", "black", "h8", { health: 1 }]], { extraFiles: files, seed: "same" });
    const g2 = await positionGame([["v:piece/hero", "white", "a1"], ["v:piece/hero", "black", "h8", { health: 1 }]], { extraFiles: files, seed: "same" });
    const g3 = await positionGame([["v:piece/hero", "white", "a1"], ["v:piece/hero", "black", "h8", { health: 1 }]], { extraFiles: files, seed: "other" });
    expect(g1.state.pieces.p1!.vars.health).toBe(3);
    expect(g1.state.pieces.p2!.vars.health).toBe(1); // starting-board override
    expect(g1.state.pieces.p1!.vars.luck).toBe(g2.state.pieces.p1!.vars.luck);
    expect(g1.state.pieces.p1!.vars.luck).not.toBe(g3.state.pieces.p1!.vars.luck);
  });
});

describe("initial variables of every scope (spec §12)", () => {
  it("initialises game, player, cell and piece-type variables with overrides", async () => {
    const files = {
      "iv/manifest.json": manifest("iv", { standard: "^1.0.0" }),
      "iv/board.json": { schemaVersion: 1, id: "iv:board/b", name: "B", topology: "grid", dimensions: { width: 3, height: 3 }, cellVariables: [{ key: "durability", type: "integer", default: 2 }] },
      "iv/p.json": { schemaVersion: 1, id: "iv:player/p", name: "P", playerId: "p", color: "red", orientation: "north", variables: [{ key: "elo", type: "integer", default: 1500 }] },
      "iv/q.json": { schemaVersion: 1, id: "iv:player/q", name: "Q", playerId: "q", color: "blue", orientation: "south" },
      "iv/piece.json": { schemaVersion: 1, id: "iv:piece/x", name: "X", symbol: "X", materialValue: 1, typeVariables: [{ key: "remaining", type: "integer", default: 4 }], movementRules: [] },
      "iv/s.json": {
        schemaVersion: 1, id: "iv:starting_board/s", name: "S", board: "iv:board/b", players: ["iv:player/p", "iv:player/q"],
        pieces: [{ type: "iv:piece/x", owner: "p", cell: "a1" }],
        gameVariables: [{ key: "round", type: "integer", default: { op: "add", args: [1, 1] } }],
        variables: { players: { p: { elo: 1800 } }, cells: { b2: { durability: 9 } } },
      },
    };
    const { runtime } = await runtimeWith(files);
    const g = runtime.createGame("iv:starting_board/s", { seed: "v" });
    expect(g.state.vars.game.round).toBe(2);
    expect(g.state.players.p!.vars.elo).toBe(1800);
    expect(g.state.board.cells.b2!.vars.durability).toBe(9);
    expect(g.state.board.cells.a1!.vars.durability).toBe(2);
    expect(g.state.vars.pieceType["iv:piece/x"]!.remaining).toBe(4);
  });
});

describe("transactions and simulation (spec §7, §17, §40)", () => {
  it("rolls back every write when an action chain fails", async () => {
    const g = await classic();
    const before = deepClone(g.state);
    expect(() =>
      g.writer.transaction(() => {
        movePiece(g.writer, "p9", "a3"); // a2 pawn
        g.writer.withRng((rng) => rng.int(1, 6));
        takeOffBoard(g.writer, "p25", "captured", "white");
        movePiece(g.writer, "p1", "a2");
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(g.state).toEqual(before);
  });

  it("nested transactions act as savepoints", async () => {
    const g = await classic();
    g.writer.transaction(() => {
      movePiece(g.writer, "p9", "a3");
      try {
        g.writer.transaction(() => {
          movePiece(g.writer, "p10", "b3");
          throw new Error("inner");
        });
      } catch { /* inner failure only */ }
    });
    expect(g.state.pieces.p9!.cell).toBe("a3");
    expect(g.state.pieces.p10!.cell).toBe("b2");
  });

  it("simulation never mutates the live state or consumes authoritative randomness", async () => {
    const g = await classic();
    const before = deepClone(g.state);
    const rolled = g.writer.simulate(() => {
      movePiece(g.writer, "p13", "e4");
      createPiece(g.writer, { type: "standard:piece/queen", owner: "white", cell: "e5" });
      return g.writer.withRng((rng) => rng.int(1, 1_000_000));
    });
    expect(g.state).toEqual(before);
    // The same draw happens again for real: the preview did not consume it.
    expect(g.writer.withRng((rng) => rng.int(1, 1_000_000))).toBe(rolled);
  });

  it("removeItem and push are reversible", async () => {
    const g = await classic();
    const arr = g.state.playerOrder;
    g.writer.simulate(() => {
      g.writer.push(arr, "red");
      g.writer.removeItem(arr, "white");
      expect(arr).toEqual(["black", "red"]);
    });
    expect(arr).toEqual(["white", "black"]);
  });
});

describe("state mutations keep invariants", () => {
  it("moving updates occupancy, previous cell and move count", async () => {
    const g = await classic();
    movePiece(g.writer, "p13", "e4");
    expect(g.state.occupancy.e4).toBe("p13");
    expect(g.state.occupancy.e2).toBeUndefined();
    expect(g.state.pieces.p13).toMatchObject({ cell: "e4", previousCell: "e2", moveCount: 1 });
  });
  it("refuses to place on occupied or nonexistent cells and to remove occupied cells", async () => {
    const g = await positionGame([["king", "white", "a1"]], { board: "examples:board/with_holes" });
    expect(() => createPiece(g.writer, { type: "standard:piece/rook", owner: "white", cell: "a1" })).toThrow(/occupied/);
    expect(() => createPiece(g.writer, { type: "standard:piece/rook", owner: "white", cell: "d4" })).toThrow(/does not exist/);
    expect(() => setCellExists(g.writer, "a1", false)).toThrow(/occupied/);
    takeOffBoard(g.writer, "p1", "reserve", "white");
    expect(g.state.pieces.p1).toMatchObject({ location: "reserve", heldBy: "white", cell: null });
    setCellExists(g.writer, "d4", true);
    placePiece(g.writer, "p1", "d4");
    expect(g.state.occupancy.d4).toBe("p1");
  });
  it("reports all setup problems at once", async () => {
    const { runtime } = await runtimeWith({
      "t/manifest.json": manifest("t"),
      "t/s.json": { schemaVersion: 1, id: "t:starting_board/s", name: "S", board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"], pieces: [], variables: { game: { nope: 1 } } },
    });
    expect(() => runtime.createGame("t:starting_board/s", { seed: "x" })).toThrow(GameSetupError);
  });
});

describe("relationships (spec §10: opponents are not 'the other colour')", () => {
  it("derives from teams and supports per-pair overrides", async () => {
    const g = await positionGame([["king", "white", "a1"]]);
    expect(relationship(g.state, "white", "black")).toBe("hostile");
    expect(relationship(g.state, "white", "white")).toBe("friendly");
    g.writer.set(g.state.relationships, "white>black", "temporarilyAllied");
    expect(occupantRelation(g.state, "white", "black")).toBe("friendly");
    expect(occupantRelation(g.state, "black", "white")).toBe("enemy"); // asymmetric override
    expect(occupantRelation(g.state, "white", null)).toBe("neutral");
  });
});

describe("variables (spec §13)", () => {
  const files = {
    "v/manifest.json": manifest("v", { standard: "^1.0.0" }),
    "v/pieces/hero.json": {
      schemaVersion: 1, id: "v:piece/hero", name: "Hero", symbol: "H", materialValue: 3,
      variables: [
        { key: "health", type: "integer", default: 3, min: 0, max: 5 },
        { key: "shield", type: "integer", default: 0, min: 0, max: 2, bounds: "error" },
        { key: "title", type: "string", default: "rookie", readOnly: true },
        { key: "doubleHealth", type: "integer", derived: { op: "multiply", args: [2, { op: "variable", scope: "piece", key: "health" }] } },
        { key: "visited", type: "list<string>", default: [] },
        { key: "awake", type: "boolean", default: true },
      ],
      movementRules: [{ type: "leap", vectors: [[0, 1]] }],
    },
    "v/vars/score.json": { schemaVersion: 1, id: "v:variable/score", name: "Score", variable: { key: "score", scope: "player", type: "integer", default: 0 } },
  };

  it("supports all modify operations with bounds, types, read-only and derived values", async () => {
    const g = await positionGame([["v:piece/hero", "white", "a1"]], { extraFiles: files });
    const cat = g.world.variables;
    const mod = (key: string, op: Parameters<typeof modifyVariable>[5], v?: unknown) => modifyVariable(cat, g.writer, "piece", key, "p1", op, v);
    expect(mod("health", "add", 10)).toMatchObject({ oldValue: 3, newValue: 5 }); // clamped to max
    expect(mod("health", "subtract", 2).newValue).toBe(3);
    expect(mod("health", "multiply", 0).newValue).toBe(0);
    expect(mod("health", "reset").newValue).toBe(3);
    expect(mod("health", "max", 4).newValue).toBe(4);
    expect(mod("health", "min", 1).newValue).toBe(1);
    expect(() => mod("health", "divide", 0)).toThrow(/Division by zero/);
    expect(() => mod("health", "divide", 2)).toThrow(/integer/);
    expect(() => mod("shield", "add", 3)).toThrow(/within \[0, 2\]/);
    expect(() => mod("title", "set", "pro")).toThrow(/read-only/);
    expect(() => mod("doubleHealth", "set", 1)).toThrow(/derived/);
    expect(() => mod("health", "set", "lots")).toThrow(/expects integer/);
    expect(mod("visited", "append", "e4").newValue).toEqual(["e4"]);
    expect(mod("visited", "remove", "e4").newValue).toEqual([]);
    expect(mod("awake", "toggle").newValue).toBe(false);
    expect(() => modifyVariable(cat, g.writer, "piece", "mana", "p1", "set", 1)).toThrow(/undeclared/);
    expect(readVariable(cat, g.state, "piece", "health", "p1")).toBe(1);
  });

  it("variables are scoped: player variables are per player, readable from expressions", async () => {
    const g = await positionGame([["v:piece/hero", "white", "a1"]], { extraFiles: files, variableDefinitions: ["v:variable/score"] });
    modifyVariable(g.world.variables, g.writer, "player", "score", "black", "add", 7);
    const ev = g.world.evaluator(g.state, { purity: "pure" });
    expect(ev.evaluate({ op: "variable", scope: "player", key: "score", target: "black" })).toBe(7);
    expect(ev.evaluate({ op: "variable", scope: "player", key: "score", target: "white" })).toBe(0);
    expect(ev.evaluate("$p.vars.doubleHealth", { p: makeRef("piece", "p1") })).toBe(6);
    expect(ev.evaluate({ op: "variable", scope: "piece", key: "health" }, { piece: makeRef("piece", "p1") })).toBe(3);
  });
});

describe("read-only game information (spec §13) — host implements the full catalogue", () => {
  it("every catalogued field is readable", async () => {
    const g = await classic();
    const host = new GameHost(g.world, g.state);
    const samples: Record<string, ReturnType<typeof makeRef>> = {
      piece: makeRef("piece", "p1"),
      player: makeRef("player", "white"),
      cell: makeRef("cell", "e4"),
      pieceType: makeRef("pieceType", "standard:piece/rook"),
      state: makeRef("state", "state"),
    };
    for (const [kind, fields] of Object.entries(FIELD_CATALOG)) {
      if (kind === "team") continue; // no teams in standard chess; covered below
      for (const field of Object.keys(fields)) {
        if (kind === "player" && field === "inCheck") continue; // needs a session; covered by session tests
        expect(() => host.getField(samples[kind]!, field), `${kind}.${field}`).not.toThrow();
      }
    }
    expect(host.getField(samples.piece!, "hasMoved")).toBe(false);
    expect(host.getField(samples.cell!, "empty")).toBe(true);
    expect(host.getField(samples.state!, "pieces")).toHaveLength(32);
  });
  it("team fields are readable when teams exist", async () => {
    const files = {
      "tm/manifest.json": manifest("tm", { standard: "^1.0.0" }),
      "tm/a.json": { schemaVersion: 1, id: "tm:player/a", name: "A", playerId: "a", color: "red", team: "north", orientation: "north" },
      "tm/b.json": { schemaVersion: 1, id: "tm:player/b", name: "B", playerId: "b", color: "blue", team: "north", orientation: "north" },
    };
    const g = await positionGame([["king", "a", "a1"]], { extraFiles: files, players: ["tm:player/a", "tm:player/b"] });
    const host = new GameHost(g.world, g.state);
    for (const field of Object.keys(FIELD_CATALOG.team!)) expect(() => host.getField(makeRef("team", "north"), field)).not.toThrow();
    expect(relationship(g.state, "a", "b")).toBe("allied");
  });
});
