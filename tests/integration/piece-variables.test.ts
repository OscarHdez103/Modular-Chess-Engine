/** Piece variables: inline declarations, variable files, starting overrides, created and transformed pieces. */
import { expect, it } from "vitest";
import { manifest, runtimeWith } from "../helpers.js";
import { makeRef } from "../../src/expressions/values.js";
it("declares and initialises piece variables for starting, created and transformed pieces", async () => {
  const files = {
    "t/manifest.json": manifest("t"),
    "t/variables/global_piece.json": { schemaVersion: 1, name: "gp", variable: { key: "fromFile", type: "integer", scope: "piece", default: 7 } },
    "t/pieces/ck.json": { schemaVersion: 1, name: "ck", extends: "standard:piece/king", variables: [{ key: "inline", type: "integer", default: 3 }, { key: "inlinePlayer", type: "integer", scope: "player", default: 9 }] },
    "t/pieces/hero.json": { schemaVersion: 1, name: "hero", extends: "standard:piece/queen", variables: [{ key: "level", type: "integer", default: { op: "add", args: [1, 1] } }] },
    "t/starting_boards/sb.json": { schemaVersion: 1, name: "sb", board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"], pieces: [{ type: "t:piece/ck", owner: "white", cell: "e1", vars: { inline: 1 } }, { type: "standard:piece/king", owner: "black", cell: "e8" }, { type: "standard:piece/pawn", owner: "white", cell: "e7" }, { type: "t:piece/hero", owner: "black", cell: "a8" }] },
    "t/gamemodes/g.json": { schemaVersion: 1, name: "g", extends: "standard:gamemode/classic", startingBoards: ["t:starting_board/sb"], variables: ["t:variable/global_piece"] },
  };
  const { runtime, registry } = await runtimeWith(files as never);
  expect(registry.list(undefined, { includeInvalid: true }).filter((e) => e.packId === "t" && e.status !== "valid")).toEqual([]);
  const s = runtime.createSession("t:gamemode/g", { seed: "t", clock: null });
  const at = (c: string) => Object.values(s.state.pieces).find((p) => p.cell === c)!.vars;
  expect(at("e1")).toEqual({ fromFile: 7, inline: 1 }); // inline (overridden by the starting board) + variable file
  expect(at("e8")).toEqual({ fromFile: 7 }); // piece-scope variable files apply to every piece
  expect(at("a8")).toEqual({ fromFile: 7, level: 2 }); // expression initial value
  expect(s.state.players.white!.vars).toEqual({ inlinePlayer: 9 }); // another scope declared inline on a piece
  const b = { state: makeRef("state", "state"), params: s.state.params };
  s.writer.transaction(() => s.executor.execute(s.host, [{ type: "createPiece", pieceType: "t:piece/hero", owner: "white", cell: "d4", as: "h" }, { type: "transformPiece", piece: { op: "at", list: { op: "pieces", type: { op: "pieceType", id: "standard:piece/pawn" } }, index: 0 }, to: "t:piece/hero", preserveState: true }] as never, b as never));
  s.writer.commit();
  expect(at("d4")).toEqual({ fromFile: 7, level: 2 }); // created piece
  expect(at("e7")).toEqual({ fromFile: 7, level: 2 }); // transformed (state kept, new variables added)
  // Readable through expressions.
  const ev = s.world.evaluator(s.state, { purity: "pure" });
  const king = Object.values(s.state.pieces).find((p) => p.cell === "e1")!;
  expect(ev.evaluate("$piece.vars.inline" as never, { ...b, piece: makeRef("piece", king.id) } as never)).toBe(1);
});
