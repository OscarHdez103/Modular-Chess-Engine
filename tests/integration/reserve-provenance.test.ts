/**
 * Captures into a reserve keep or undo transformations (capture.reserveAs): Crazyhouse returns a
 * promoted pawn as a pawn, Loop Crazyhouse keeps the promoted type, a computed reserveAs can do
 * anything else. Provenance (the piece's transformation history) survives drops, repeated
 * promotions, saves and replays.
 */
import { describe, expect, it } from "vitest";
import { parseSavedGame, restoreGame, serializeGame } from "../../src/persistence/save.js";
import { translateFairy, fairyFen } from "../../src/engines/fairy.js";
import type { GameSession } from "../../src/session/session.js";
import { makeRef } from "../../src/expressions/values.js";
import { fen, game, play, runtime } from "./chess-helpers.js";

const CH = "examples:gamemode/crazyhouse";
const LOOP = "examples:gamemode/loop_crazyhouse";
// White pawn on b7 promotes with check; the black knight on d7 takes the new queen.
const PROMO = "4k3/1P1n3p/8/8/8/8/7P/4K3 w - - 0 1";

const reserve = (s: GameSession, player: string) =>
  Object.values(s.state.pieces)
    .filter((p) => p.location === "reserve" && p.heldBy === player)
    .map((p) => p.type);
const drop = (s: GameSession, type: string, to: string) => {
  const a = s.legalActions().find((x) => x.kind === "drop" && x.to === to && s.state.pieces[x.piece!]?.type === type);
  if (!a) throw new Error(`no drop of ${type} on ${to}`);
  const r = s.submit(a.key);
  if (!r.ok) throw new Error(String(r.error));
};

describe("capture.reserveAs (piece provenance)", () => {
  it("Crazyhouse: a captured promoted pawn returns to the reserve as a pawn", async () => {
    const s = await fen(PROMO, { gamemode: CH });
    play(s, "b8=Q+", "Nxb8");
    expect(reserve(s, "black")).toEqual(["standard:piece/pawn"]);
    const p = Object.values(s.state.pieces).find((x) => x.location === "reserve")!;
    expect(p.owner).toBe("black");
    expect(p.transformations.map((t) => [t.from, t.to, t.cause ?? null])).toEqual([
      ["standard:piece/pawn", "standard:piece/queen", null],
      ["standard:piece/queen", "standard:piece/pawn", "reserve"],
    ]);
  });

  it("Crazyhouse: captured pieces that never transformed keep their type", async () => {
    const s = await fen("4k3/7p/2n5/8/8/8/7P/1Q2K3 w - - 0 1", { gamemode: CH });
    play(s, "Qb5", "Kf7", "Qxc6");
    expect(reserve(s, "white")).toEqual(["standard:piece/knight"]);
  });

  it("Loop Crazyhouse: the promoted piece keeps its type in the reserve", async () => {
    const s = await fen(PROMO, { gamemode: LOOP });
    play(s, "b8=Q+", "Nxb8");
    expect(reserve(s, "black")).toEqual(["standard:piece/queen"]);
  });

  it("provenance survives drops, repeated promotions, saves and replays", async () => {
    const s = await fen(PROMO, { gamemode: CH });
    const initial = structuredClone(s.state);
    play(s, "b8=Q+", "Nxb8", "Kd1");
    drop(s, "standard:piece/pawn", "b2"); // the former queen, dropped as a black pawn
    play(s, "Kc2", "b1=Q+", "Kxb1"); // promotes again, captured again → pawn again
    expect(reserve(s, "white")).toEqual(["standard:piece/pawn"]);
    const p = Object.values(s.state.pieces).find((x) => x.location === "reserve")!;
    expect(p.transformations.map((t) => t.to)).toEqual(["standard:piece/queen", "standard:piece/pawn", "standard:piece/queen", "standard:piece/pawn"]);
    // Expressions see the provenance.
    const ev = s.world.evaluator(s.state, { purity: "pure" });
    const ref = { ref: "piece", id: p.id };
    expect(ev.evaluate("$p.originalType.id", { p: ref })).toBe("standard:piece/pawn");
    expect(ev.evaluate("$p.transformed", { p: ref })).toBe(false);
    expect(ev.evaluate("$p.previousType.id", { p: ref })).toBe("standard:piece/queen");
    // Save → restore replays every action and reaches the same state.
    const r = restoreGame((await runtime()), parseSavedGame(JSON.stringify(serializeGame(s, initial, { name: "t", controllers: {} }))));
    expect(r.problems).toEqual([]);
    expect(r.verified).toBe(true);
    expect(JSON.stringify(r.session.state.pieces)).toBe(JSON.stringify(s.state.pieces));
  });

  it("a computed reserveAs (capturePiece action): every captured piece becomes a pawn", async () => {
    const s = await fen("4k3/3n4/8/8/8/8/8/1Q2K3 w - - 0 1", { gamemode: CH });
    const knight = Object.values(s.state.pieces).find((p) => p.type === "standard:piece/knight")!;
    const b = { state: makeRef("state", "state"), params: s.state.params, player: makeRef("player", "white"), k: makeRef("piece", knight.id) };
    s.writer.transaction(() =>
      s.executor.execute(s.host, [{ type: "capturePiece", piece: "$k", player: "$player", outcome: "reserve", reserveAs: { op: "if", condition: { op: "eq", args: ["$capturedPiece.owner", "$player"] }, then: null, else: "standard:piece/pawn" } }] as never, b as never),
    );
    expect(reserve(s, "white")).toEqual(["standard:piece/pawn"]);
    expect(knight.transformations.at(-1)?.cause).toBe("reserve");
  });

  it("Fairy-Stockfish: Crazyhouse marks promoted pieces (~) and demotes; Loop Crazyhouse uses dropLoop", async () => {
    const s = await fen(PROMO, { gamemode: CH });
    play(s, "b8=Q+");
    const t = translateFairy(s);
    if (!t.ok) throw new Error("not translatable");
    expect(t.t.ini).not.toMatch(/dropLoop/);
    expect(fairyFen(s, t.t)).toMatch(/^1Q~/);
    const l = await fen(PROMO, { gamemode: LOOP });
    const tl = translateFairy(l);
    if (!tl.ok) throw new Error("not translatable");
    expect(tl.t.ini).toMatch(/dropLoop = true/);
  });

  it("en passant still captures in Crazyhouse (modifyMovement keeps each rule's own capture target)", async () => {
    const s = await game(CH);
    play(s, "e4", "a6", "e5", "d5", "exd6");
    expect(reserve(s, "white")).toEqual(["standard:piece/pawn"]);
  });

  it("the position key tells a promoted piece from an original one", async () => {
    const a = await fen("1Q2k3/3n3p/8/8/8/8/7P/4K3 b - - 0 1", { gamemode: CH });
    const b = await fen(PROMO, { gamemode: CH });
    play(b, "b8=Q+");
    expect(a.positionKey().replace(/\|.*$/, "")).not.toBe(b.positionKey().replace(/\|.*$/, ""));
  });
});
