/**
 * Spec §40 modularity tests: every variation below is pure content (an in-memory pack) running on
 * the unchanged engine, composed with the standard definitions.
 */
import { describe, expect, it } from "vitest";
import { builtinSource } from "../helpers.js";
import { Runtime } from "../../src/runtime/bootstrap.js";
import { STD_RULESETS, gamemode, load, meta, session } from "./pack-helpers.js";
import { CLASSIC, play, sans } from "./chess-helpers.js";

describe("modularity (spec §40)", () => {
  it("a new piece needs only a content definition", async () => {
    const s = await session({
      "m/pieces/wazir.json": { ...meta("m:piece/wazir"), symbol: "W", materialValue: 1, movementRules: [{ id: "step", type: "leap", vectors: [[0, 1]], symmetry: "rotate4" }] },
      "m/starting_boards/b.json": { ...meta("m:starting_board/b"), board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"], pieces: [
        { type: "standard:piece/king", owner: "white", cell: "e1" }, { type: "standard:piece/king", owner: "black", cell: "e8" }, { type: "m:piece/wazir", owner: "white", cell: "d4" },
        { type: "standard:piece/pawn", owner: "white", cell: "h2" }, { type: "standard:piece/pawn", owner: "black", cell: "h7" },
      ] },
      "m/gamemodes/g.json": gamemode({ startingBoards: ["m:starting_board/b"] }),
    });
    expect(sans(s).filter((m) => m.startsWith("W"))).toEqual(["Wc4", "Wd3", "Wd5", "We4"]);
  });

  it("movement range changes through a rule entry (no code)", async () => {
    const s = await session({
      "m/rulesets/short.json": { ...meta("m:ruleset/short"), rules: [{ key: "short_rooks", type: "modifyMovement", pieces: { types: ["standard:piece/rook"] }, set: { maxSteps: 2 } }] },
      "m/gamemodes/g.json": gamemode({ rulesets: [...STD_RULESETS, "m:ruleset/short"] }),
    });
    play(s, "a4", "e5");
    expect(sans(s).filter((m) => m.startsWith("R"))).toEqual(["Ra2", "Ra3"]);
  });

  it("a board with holes is respected by movement", async () => {
    const r = new Runtime({ sources: [builtinSource()] });
    await r.content.reload();
    const snap = r.content.snapshot(["examples:starting_board/holes_demo"]);
    expect("snapshot" in snap).toBe(true);
    const g = r.createGame("examples:starting_board/holes_demo", { seed: "h" });
    const holes = Object.entries(g.state.board.cells).filter(([, c]) => !c.exists).map(([id]) => id);
    expect(holes.length).toBeGreaterThan(0);
    for (const p of Object.values(g.state.pieces)) {
      if (p.location !== "board") continue;
      for (const c of g.movement.generate(g.state, p.id, "moves")) expect(holes).not.toContain(c.to);
    }
  });

  it("a custom winning condition (king reaches the centre) works", async () => {
    const centre = ["d4", "d5", "e4", "e5"].map((cell) => ({ type: "cellContains", cell, pieceType: "standard:piece/king" }));
    const s = await session({
      "m/rulesets/hill.json": { ...meta("m:ruleset/hill"), rules: [{ key: "king_of_the_hill", type: "endCondition", priority: 80, condition: { type: "any", conditions: centre }, outcome: { result: "win", players: "$lastPlayer" }, reason: "king of the hill" }] },
      "m/gamemodes/g.json": gamemode({ rulesets: [...STD_RULESETS, "m:ruleset/hill"] }),
    });
    play(s, "e3", "a6", "Ke2", "a5", "Kd3", "a4");
    expect(s.result).toBeNull();
    play(s, "Kd4");
    expect(s.result).toMatchObject({ status: "won", winners: ["white"], reason: "king of the hill" });
  });

  it("changing the first player works", async () => {
    const s = await session({
      "m/control/c.json": { ...meta("m:control/c"), initialPlayer: "black", actionsPerTurn: 1, phases: [{ id: "play", permits: ["move"] }] },
      "m/gamemodes/g.json": gamemode({ control: "m:control/c" }),
    });
    expect(s.currentPlayer).toBe("black");
    play(s, "e5");
    expect(s.currentPlayer).toBe("white");
  });

  it("multiple actions per turn (Marseillais: two moves each turn)", async () => {
    const s = await session({
      "m/control/c.json": { ...meta("m:control/c"), initialPlayer: "white", actionsPerTurn: 2, phases: [{ id: "play", permits: ["move"] }] },
      "m/gamemodes/g.json": gamemode({ control: "m:control/c" }),
    });
    play(s, "e4");
    expect(s.currentPlayer).toBe("white");
    play(s, "d4");
    expect(s.currentPlayer).toBe("black");
    play(s, "e5", "d5");
    expect(s.currentPlayer).toBe("white");
  });

  it("effects apply and expire (capturing piece is frozen for one own turn)", async () => {
    const s = await session({
      "m/effects/frozen.json": { ...meta("m:effect/frozen"), target: "piece", duration: { unit: "ownerTurns", amount: 1 }, modifiers: [{ type: "preventMovement" }] },
      "m/triggers/freeze.json": { ...meta("m:trigger/freeze"), event: "piece.captured", actions: [{ type: "applyEffect", effect: "m:effect/frozen", target: "$capturingPiece" }] },
      "m/gamemodes/g.json": gamemode({ triggers: ["m:trigger/freeze"], effects: ["m:effect/frozen"] }),
    });
    play(s, "e4", "d5", "exd5", "Qxd5");
    expect(sans(s).some((m) => m.startsWith("d6") || m.startsWith("dx"))).toBe(false); // pawn on d5 is gone; white's capturer frozen
    play(s, "Nc3");
    expect(sans(s).filter((m) => m.startsWith("Q")).length).toBe(0); // black queen frozen this turn
    play(s, "Nf6", "Nf3");
    expect(sans(s).filter((m) => m.startsWith("Q")).length).toBeGreaterThan(0); // expired
  });

  it("variables are scoped (per player and per piece)", async () => {
    const s = await session({
      "m/rulesets/v.json": { ...meta("m:ruleset/v"), rules: [
        { key: "vars", type: "variables", variables: [
          { key: "captures", scope: "player", type: "integer", default: 0 },
          { key: "kills", scope: "piece", type: "integer", default: 0 },
        ] },
        { key: "count", type: "triggers", triggers: ["m:trigger/count"] },
      ] },
      "m/triggers/count.json": { ...meta("m:trigger/count"), event: "piece.captured", actions: [
        { type: "modifyVariable", scope: "player", key: "captures", target: "$actingPlayer", operation: "add", value: 1 },
        { type: "modifyVariable", scope: "piece", key: "kills", target: "$capturingPiece", operation: "add", value: 1 },
      ] },
      "m/gamemodes/g.json": gamemode({ rulesets: [...STD_RULESETS, "m:ruleset/v"] }),
    });
    play(s, "e4", "d5", "exd5", "Qxd5", "Nc3", "Qxa2");
    expect(s.readVariable("player", "captures", "white")).toBe(1);
    expect(s.readVariable("player", "captures", "black")).toBe(2);
    const queen = s.state.occupancy.a2!;
    expect(s.readVariable("piece", "kills", queen)).toBe(2);
    expect(s.readVariable("piece", "kills", s.state.occupancy.c3!)).toBe(0);
  });

  it("trigger ordering is deterministic: priority, then registration order", async () => {
    const t = (name: string, priority: number) => ({ ...meta(`m:trigger/${name}`), event: "move.executed", priority, actions: [{ type: "modifyVariable", scope: "game", key: "log", operation: "append", value: name }] });
    const files = {
      "m/triggers/a.json": t("a", 0), "m/triggers/b.json": t("b", 5), "m/triggers/c.json": t("c", 0),
      "m/rulesets/v.json": { ...meta("m:ruleset/v"), rules: [{ key: "vars", type: "variables", variables: [{ key: "log", scope: "game", type: "list<string>", default: [] }] }] },
      "m/gamemodes/g.json": gamemode({ rulesets: [...STD_RULESETS, "m:ruleset/v"], triggers: ["m:trigger/a", "m:trigger/b", "m:trigger/c"] }),
    };
    for (let i = 0; i < 2; i++) {
      const s = await session(files);
      play(s, "e4");
      expect(s.readVariable("game", "log", null)).toEqual(["b", "a", "c"]);
    }
  });

  it("random seeds reproduce outcomes", async () => {
    const files = {
      "m/triggers/r.json": { ...meta("m:trigger/r"), event: "move.executed", actions: [{ type: "modifyVariable", scope: "game", key: "rolls", operation: "append", value: { op: "randomInt", min: 1, max: 1000 } }] },
      "m/rulesets/v.json": { ...meta("m:ruleset/v"), rules: [{ key: "vars", type: "variables", variables: [{ key: "rolls", scope: "game", type: "list<integer>", default: [] }] }] },
      "m/gamemodes/g.json": gamemode({ rulesets: [...STD_RULESETS, "m:ruleset/v"], triggers: ["m:trigger/r"] }),
    };
    const roll = async (seed: string) => {
      const s = await session(files, seed);
      play(s, "e4", "e5", "Nf3", "Nc6");
      return s.readVariable("game", "rolls", null);
    };
    expect(await roll("A")).toEqual(await roll("A"));
    expect(await roll("A")).not.toEqual(await roll("B"));
  });

  it("invalid content does not break built-in chess", async () => {
    const { runtime, bad } = await load({ "m/pieces/broken.json": { ...meta("m:piece/broken"), symbol: 5, movementRules: "nope" }, "m/gamemodes/g.json": gamemode({ rulesets: ["m:ruleset/missing"] }) });
    expect(bad.length).toBeGreaterThan(0);
    const s = runtime.createSession(CLASSIC, { seed: "x" });
    expect(s.legalActions()).toHaveLength(20);
    expect(() => runtime.createSession("m:gamemode/g", { seed: "x" })).toThrow();
  });

  it("a player that does not map a role used by its pieces is reported at load time", async () => {
    const { bad } = await load({
      "m/players/p.json": { ...meta("m:player/p"), playerId: "white", color: "#ffffff", orientation: "north", regions: {} },
      "m/starting_boards/b.json": { ...meta("m:starting_board/b"), board: "standard:board/classic", players: ["m:player/p", "standard:player/black"], pieces: [{ type: "standard:piece/pawn", owner: "white", cell: "e2" }, { type: "standard:piece/king", owner: "white", cell: "e1" }, { type: "standard:piece/king", owner: "black", cell: "e8" }] },
    });
    expect(bad.flatMap((b) => b.diagnostics.map((d) => d.message)).join("\n")).toMatch(/pawnStart/);
  });

  it("custom gamemodes reuse standard definitions by reference (perft identical)", async () => {
    const s = await session({});
    const { perft } = await import("../../src/session/perft.js");
    expect(perft(s, 3)).toBe(8902);
  });

  it("legal-move previews and threat queries do not mutate authoritative state", async () => {
    const s = await session({});
    play(s, "e4", "d5");
    const before = structuredClone(s.state);
    const v = s.writer.version;
    s.legalActions();
    s.rules.premoves("white");
    s.rules.threatMap("black");
    s.inCheck("white");
    for (const a of s.legalActions()) s.writer.simulate(() => s.applyForSearch(a));
    expect(s.state).toEqual(before);
    expect(s.writer.version).toBeGreaterThanOrEqual(v);
  });
});
