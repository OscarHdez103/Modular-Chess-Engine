/** Game import/export: PGN with comments, FEN, the extended format; annotations round-trip. */
import { describe, expect, it } from "vitest";
import { runtimeWith } from "../helpers.js";
import { detectImportKind, importGameText } from "../../src/persistence/importers.js";
import { exportPgn, parsePgn } from "../../src/persistence/pgn.js";
import { restoreGame } from "../../src/persistence/save.js";

describe("game import / export", () => {
  it("saved games match the published schema (schemas/game-file.schema.json)", async () => {
    const { runtime } = await runtimeWith({});
    const Ajv = (await import("ajv")).default;
    const { readFileSync } = await import("node:fs");
    const schema = JSON.parse(readFileSync(new URL("../../schemas/game-file.schema.json", import.meta.url), "utf8"));
    const { game } = importGameText(runtime, "1. e4 {x} e5 *");
    const validate = new Ajv({ strict: false }).compile(schema);
    expect(validate(JSON.parse(JSON.stringify(game))), JSON.stringify(validate.errors)).toBe(true);
  });

  it("detects the kind of text", () => {
    expect(detectImportKind('{"format":"modular-chess/game"}')).toBe("game");
    expect(detectImportKind("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1")).toBe("fen");
    expect(detectImportKind('[Event "x"]\n\n1. e4 *')).toBe("pgn");
  });

  it("PGN comments become annotations and are exported again", async () => {
    const { runtime } = await runtimeWith({});
    const text = '[Event "Club"]\n[White "Ann"]\n[Black "Bo"]\n\n{Start} 1. e4 {King pawn} e5 2. Nf3 (2. f4 {gambit}) Nc6 {Main line} *';
    const pgn = parsePgn(text);
    expect(pgn.moves).toEqual(["e4", "e5", "Nf3", "Nc6"]);
    expect(pgn.comments).toEqual({ 0: "Start", 1: "King pawn", 4: "Main line" });
    const { game, warning } = importGameText(runtime, text);
    expect(warning).toBeUndefined();
    expect(game.meta.kind).toBe("imported");
    expect(game.meta.name).toBe("Ann – Bo (Club)");
    expect(game.annotations).toEqual({ 0: "Start", 1: "King pawn", 4: "Main line" });
    const r = restoreGame(runtime, JSON.parse(JSON.stringify(game)));
    expect(r.verified).toBe(true);
    const out = exportPgn(r.session, {}, new Map(Object.entries(game.annotations!).map(([k, v]) => [Number(k), v])));
    expect(out).toContain("{Start} 1. e4 {King pawn} e5 2. Nf3 Nc6 {Main line} *");
  });

  it("imports up to an illegal PGN move with a warning", async () => {
    const { runtime } = await runtimeWith({});
    const r = importGameText(runtime, "1. e4 e5 2. Ke3 *");
    expect(r.warning).toMatch(/Move 3 \(Ke3\)/);
    expect(r.game.meta.plies).toBe(2);
  });

  it("imports a FEN position as a playable game", async () => {
    const { runtime } = await runtimeWith({});
    const fen = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";
    const { game } = importGameText(runtime, fen);
    const r = restoreGame(runtime, game);
    expect(r.session.currentFen()).toBe(fen);
    expect(r.session.submit("e4", { player: "white" }).ok).toBe(true);
  });

  it("re-imported extended-format files get a new id (never overwrite a saved game)", async () => {
    const { runtime } = await runtimeWith({});
    const { game } = importGameText(runtime, "1. d4 d5 *");
    const again = importGameText(runtime, JSON.stringify(game));
    expect(again.game.meta.id).not.toBe(game.meta.id);
    expect(restoreGame(runtime, again.game).session.state.history.actions).toHaveLength(2);
  });
});

it("accepts over-specified move notation when it names one legal move (e.g. Ngf6 from PGN)", async () => {
  const { runtime } = await runtimeWith({});
  const s = runtime.createSession("standard:gamemode/classic", { seed: "x", clock: null } as never);
  for (const m of ["e4", "c5", "Nf3", "d6", "Bb5+", "Nd7", "O-O"]) expect(s.submit(m, { player: s.currentPlayer! }).ok).toBe(true);
  expect(s.submit("Ngf6", { player: "black" }).ok).toBe(true);
  expect(s.state.history.actions.at(-1)!.data.san).toBe("Nf6");
});

