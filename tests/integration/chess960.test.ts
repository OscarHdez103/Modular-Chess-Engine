/** Chess960 (challenge example): seeded random back rank via generator primitives, 960 castling. */
import { describe, expect, it } from "vitest";
import { CHESS960, fen, game, play, sans } from "./chess-helpers.js";
import { gamemode, load, meta } from "./pack-helpers.js";

function backRank(s: Awaited<ReturnType<typeof game>>, rank: number): string {
  let out = "";
  for (const f of "abcdefgh") {
    const id = s.state.occupancy[`${f}${rank}`];
    out += id ? s.world.pieceType(s.state.pieces[id]!.type).symbol : ".";
  }
  return out;
}

describe("Chess960", () => {
  it("generates legal 960 back ranks, mirrored for Black, deterministic per seed", async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const s = await game(CHESS960, { seed: `s${i}` });
      const w = backRank(s, 1);
      expect(w.toLowerCase()).toBe(backRank(s, 8).toLowerCase());
      expect([...w].sort().join("")).toBe("BBKNNQRR");
      const b = [...w].flatMap((c, j) => (c === "B" ? [j % 2] : []));
      expect(b[0]).not.toBe(b[1]); // opposite-coloured bishops
      const k = w.indexOf("K");
      expect(w.indexOf("R")).toBeLessThan(k);
      expect(w.lastIndexOf("R")).toBeGreaterThan(k);
      expect(backRank(await game(CHESS960, { seed: `s${i}` }), 1)).toBe(w);
      seen.add(w);
    }
    expect(seen.size).toBeGreaterThan(6);
  });
  it("castling puts king and rook on the standard final squares", async () => {
    const s = await fen("1r2k1r1/pppppppp/8/8/8/8/PPPPPPPP/1R2K1R1 w KQkq - 0 1", { gamemode: CHESS960 });
    expect(sans(s)).toEqual(expect.arrayContaining(["O-O", "O-O-O"]));
    play(s, "O-O-O");
    expect(s.world.pieceType(s.state.pieces[s.state.occupancy.c1!]!.type).symbol).toBe("K");
    expect(s.world.pieceType(s.state.pieces[s.state.occupancy.d1!]!.type).symbol).toBe("R");
    play(s, "O-O");
    expect(s.world.pieceType(s.state.pieces[s.state.occupancy.g8!]!.type).symbol).toBe("K");
    expect(s.world.pieceType(s.state.pieces[s.state.occupancy.f8!]!.type).symbol).toBe("R");
  });
  it("a full game is playable (20 legal opening moves)", async () => {
    const s = await game(CHESS960, { seed: "x" });
    expect(s.legalActions().length).toBeGreaterThanOrEqual(18);
  });

  it("random placement with weighted piece types, mirrored for the opponent", async () => {
    const { runtime, bad } = await load({
      "m/starting_boards/b.json": { ...meta("m:starting_board/b"), board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"],
        pieces: [{ type: "standard:piece/king", owner: "white", cell: "e1" }, { type: "standard:piece/king", owner: "black", cell: "e8" }],
        generator: [{ type: "random", owner: "white", count: 6, cells: ["a2", "b2", "c2", "d2", "e2", "f2", "g2", "h2"], weighted: [{ pieceType: "standard:piece/knight", weight: 3 }, { pieceType: "standard:piece/bishop", weight: 1 }, { pieceType: "standard:piece/queen", weight: 0 }], mirror: { owner: "black" } }] },
      "m/gamemodes/g.json": gamemode({ startingBoards: ["m:starting_board/b"] }),
    });
    expect(bad).toEqual([]);
    const counts: Record<string, number> = {};
    for (const seed of ["1", "2", "3", "4", "5", "6"]) {
      const s = runtime.createSession("m:gamemode/g", { seed });
      const white = Object.values(s.state.pieces).filter((p) => p.owner === "white" && p.type !== "standard:piece/king");
      const black = Object.values(s.state.pieces).filter((p) => p.owner === "black" && p.type !== "standard:piece/king");
      expect(white).toHaveLength(6);
      expect(black.map((p) => p.type).sort()).toEqual(white.map((p) => p.type).sort()); // mirrored
      for (const p of white) counts[p.type] = (counts[p.type] ?? 0) + 1;
    }
    expect(counts["standard:piece/queen"]).toBeUndefined(); // weight 0 never chosen
    expect(counts["standard:piece/knight"]!).toBeGreaterThan(counts["standard:piece/bishop"] ?? 0);
  });
});
