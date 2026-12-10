/**
 * Spec §40 standard-chess cases, played headlessly through the generic session pipeline with the
 * data-driven standard content (no gamemode-specific engine code).
 */
import { describe, expect, it } from "vitest";
import { exportPgn, parsePgn, replayPgn } from "../../src/persistence/pgn.js";
import { perft } from "../../src/session/perft.js";
import { PERFT_POSITIONS } from "../perft-positions.js";
import { CLASSIC, START, fakeClock, fen, game, play, runtime, sans } from "./chess-helpers.js";

describe("perft (spec §40)", () => {
  for (const pos of PERFT_POSITIONS) {
    it(`${pos.name}: depths 1–3 exact`, async () => {
      const s = await fen(pos.fen);
      for (let d = 1; d <= 3; d++) expect(perft(s, d), `depth ${d}`).toBe(pos.counts[d - 1]);
    }, 60_000);
  }
  it("position3: depth 4 exact (43,238)", async () => {
    const s = await fen(PERFT_POSITIONS.find((p) => p.name === "position3")!.fen);
    expect(perft(s, 4)).toBe(43238);
  }, 120_000);
  it("perft leaves the position unchanged (simulations roll back)", async () => {
    const s = await fen(PERFT_POSITIONS[1]!.fen);
    const before = structuredClone(s.state);
    perft(s, 2);
    expect(s.state).toEqual(before); // key order may differ after rollback; content must not

  });
});

describe("royal-safety shortcut agrees with full simulation", () => {
  it("random playouts: identical legal sets with and without the shortcut", async () => {
    for (const [i, start] of [START, PERFT_POSITIONS[1]!.fen, PERFT_POSITIONS[3]!.fen, PERFT_POSITIONS[5]!.fen].entries()) {
      const s = await fen(start);
      let seed = 1234 + i;
      const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
      for (let ply = 0; ply < 60 && !s.result; ply++) {
        const p = s.currentPlayer!;
        s.rules.forceSimulation = true;
        s.rules.invalidate();
        const slow = s.rules.legal(p).map((a) => a.key).sort();
        s.rules.forceSimulation = false;
        s.rules.invalidate();
        const fast = s.rules.legal(p).map((a) => a.key).sort();
        expect(fast).toEqual(slow);
        const legal = s.legalActions();
        expect(s.submit(legal[Math.floor(rnd() * legal.length)]!.key).ok).toBe(true);
      }
    }
  }, 60_000);
});

describe("check, pins and mate", () => {
  it("a pinned piece cannot leave the pin line", async () => {
    const s = await fen("4k3/8/8/8/4r3/8/4B3/4K3 w - - 0 1");
    expect(sans(s).filter((m) => m.startsWith("B"))).toEqual([]);
  });
  it("a pinned rook may move along the pin line, including capturing the pinner", async () => {
    const s = await fen("4k3/8/8/8/4r3/8/4R3/4K3 w - - 0 1");
    expect(sans(s).filter((m) => m.startsWith("R"))).toEqual(["Re3", "Rxe4"]);
  });
  it("in check, every legal move resolves the check", async () => {
    const s = await fen("4k3/8/8/8/8/8/3q4/R3K2R w KQ - 0 1");
    expect(s.inCheck("white")).toBe(true);
    const legal = s.legalActions();
    expect(legal.length).toBeGreaterThan(0);
    for (const a of legal) {
      s.writer.simulate(() => {
        s.applyForSearch(a);
        expect(s.rules.inCheck("white")).toBe(false);
      });
    }
    expect(sans(s)).not.toContain("O-O"); // cannot castle out of check
    expect(sans(s)).not.toContain("O-O-O");
  });
  it("double check: only the king may move", async () => {
    const s = await fen("4k3/8/8/8/8/5n2/8/r3K2B w - - 0 1");
    expect(s.inCheck("white")).toBe(true);
    const legal = s.legalActions();
    expect(legal.length).toBeGreaterThan(0);
    for (const a of legal) expect(s.state.pieces[a.piece!]!.type).toBe("standard:piece/king");
  });
  it("checkmate ends the game with '#' (fool's mate)", async () => {
    const s = await game();
    const out = play(s, "f3", "e5", "g4", "Qh4#");
    expect(out.at(-1)).toBe("Qh4#");
    expect(s.result).toMatchObject({ status: "won", winners: ["black"], reason: "checkmate" });
    expect(s.submit("a3").ok).toBe(false);
  });
  it("check is marked with '+'", async () => {
    const s = await game();
    expect(play(s, "e4", "f5", "Qh5+").at(-1)).toBe("Qh5+");
  });
  it("stalemate is a draw", async () => {
    const s = await fen("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
    expect(s.result).toMatchObject({ status: "drawn", reason: "stalemate" });
  });
  it("stalemate reached by a move", async () => {
    const s = await fen("7k/8/5QK1/8/8/8/8/8 w - - 0 1");
    play(s, "Qf7");
    expect(s.result).toMatchObject({ status: "drawn", reason: "stalemate" });
  });
});

describe("en passant", () => {
  it("is available immediately after a double step only", async () => {
    const s = await fen("4k3/3p4/8/4P3/8/8/8/4K2N b - - 0 1");
    play(s, "d5");
    expect(sans(s)).toContain("exd6");
    play(s, "exd6");
    expect(s.state.occupancy.d5).toBeUndefined();
    expect(s.state.pieces[s.state.occupancy.d6!]!.owner).toBe("white");
  });
  it("expires if not taken at once", async () => {
    const s = await fen("4k3/3p4/8/4P3/8/8/8/4K2N b - - 0 1");
    play(s, "d5", "Ng3", "Ke7");
    expect(sans(s)).not.toContain("exd6");
  });
  it("is illegal when it would expose the king along the rank", async () => {
    const s = await fen("8/3p4/8/K3P2r/8/8/8/7k b - - 0 1");
    play(s, "d5");
    expect(sans(s)).not.toContain("exd6");
    expect(sans(s)).toContain("e6");
  });
  it("FEN en-passant square is honoured", async () => {
    const s = await fen("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2");
    expect(sans(s)).toContain("exd6");
  });
});

describe("castling", () => {
  const base = "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1";
  it("both sides available with rights and empty, safe squares", async () => {
    const s = await fen(base);
    expect(sans(s)).toEqual(expect.arrayContaining(["O-O", "O-O-O"]));
    play(s, "O-O");
    expect(s.state.pieces[s.state.occupancy.g1!]!.type).toBe("standard:piece/king");
    expect(s.state.pieces[s.state.occupancy.f1!]!.type).toBe("standard:piece/rook");
  });
  it("lost for both sides after the king moves (even if it returns)", async () => {
    const s = await fen(base);
    play(s, "Kd1", "Kd8", "Ke1", "Ke8");
    expect(sans(s)).not.toContain("O-O");
    expect(sans(s)).not.toContain("O-O-O");
  });
  it("lost on one side after that rook moves", async () => {
    const s = await fen(base);
    play(s, "Rh2", "Ra7", "Rh1", "Ra8");
    expect(sans(s)).toContain("O-O-O");
    expect(sans(s)).not.toContain("O-O");
  });
  it("lost when the rook is captured", async () => {
    const s = await fen("r3k2r/8/8/8/8/8/6b1/R3K2R b KQkq - 0 1");
    play(s, "Bxh1");
    expect(sans(s)).not.toContain("O-O");
    expect(sans(s)).toContain("O-O-O");
  });
  it("FEN rights are respected", async () => {
    const s = await fen("r3k2r/8/8/8/8/8/8/R3K2R w Qk - 0 1");
    expect(sans(s)).toContain("O-O-O");
    expect(sans(s)).not.toContain("O-O");
  });
  it("not through or into an attacked square, and not out of check", async () => {
    const through = await fen("4k3/8/8/8/8/8/5r2/R3K2R w KQ - 0 1"); // f1 attacked
    expect(sans(through)).not.toContain("O-O");
    expect(sans(through)).toContain("O-O-O");
    const into = await fen("4k3/8/8/8/8/8/6r1/R3K2R w KQ - 0 1"); // g1 attacked
    expect(sans(into)).not.toContain("O-O");
    const b1 = await fen("4k3/8/8/8/8/8/1r6/R3K2R w KQ - 0 1"); // only b1 attacked: queenside still legal
    expect(sans(b1)).toContain("O-O-O");
    const out = await fen("4k3/8/8/8/8/8/4r3/R3K2R w KQ - 0 1");
    expect(sans(out)).not.toContain("O-O");
  });
  it("not with pieces in between", async () => {
    const s = await fen("4k3/8/8/8/8/8/8/RN2K1NR w KQ - 0 1");
    expect(sans(s)).not.toContain("O-O");
    expect(sans(s)).not.toContain("O-O-O");
  });
});

describe("promotion", () => {
  it("offers queen, rook, bishop and knight", async () => {
    const s = await fen("4k3/1P6/8/8/8/8/8/4K3 w - - 0 1");
    expect(sans(s).filter((m) => m.startsWith("b8"))).toEqual(["b8=B", "b8=N", "b8=Q+", "b8=R+"].map((x) => x.replace("+", "")).sort());
  });
  it("underpromotion by SAN", async () => {
    const s = await fen("4k3/1P6/8/8/8/8/8/4K3 w - - 0 1");
    play(s, "b8=N");
    expect(s.state.pieces[s.state.occupancy.b8!]!.type).toBe("standard:piece/knight");
  });
  it("from/to input asks for the piece, then applies it", async () => {
    const s = await fen("4k3/1P6/8/8/8/8/8/4K3 w - - 0 1");
    const r = s.submit({ from: "b7", to: "b8" });
    expect(r.ok).toBe(true);
    expect(s.pendingChoice).not.toBeNull();
    expect(s.resolveChoice("standard:piece/rook").ok).toBe(true);
    expect(s.state.pieces[s.state.occupancy.b8!]!.type).toBe("standard:piece/rook");
    expect(s.currentPlayer).toBe("black");
    expect(s.state.history.actions.at(-1)!.data.san).toBe("b8=R+");
  });
  it("capture-promotion", async () => {
    const s = await fen("2r1k3/1P6/8/8/8/8/8/4K3 w - - 0 1");
    play(s, "bxc8=Q+");
    expect(s.state.pieces[s.state.occupancy.c8!]!.type).toBe("standard:piece/queen");
  });
});

describe("repetition", () => {
  const shuffle = ["Nf3", "Nf6", "Ng1", "Ng8"];
  it("threefold can be claimed by the player to move, not before", async () => {
    const s = await game();
    play(s, ...shuffle);
    expect(s.claimDraw("white").drawn).toBe(false);
    play(s, ...shuffle);
    const r = s.claimDraw("white");
    expect(r).toMatchObject({ drawn: true, reason: "threefold repetition" });
    expect(s.result?.status).toBe("drawn");
  });
  it("claim with an intended move that produces the third occurrence", async () => {
    const s = await game();
    play(s, ...shuffle, ...shuffle.slice(0, 3));
    const r = s.claimDraw("black", "Ng8");
    expect(r).toMatchObject({ drawn: true, movePlayed: true });
  });
  it("an invalid claim with an intended move leaves the move played", async () => {
    const s = await game();
    const r = s.claimDraw("white", "e4");
    expect(r).toMatchObject({ drawn: false, movePlayed: true });
    expect(s.currentPlayer).toBe("black");
  });
  it("fivefold repetition ends the game automatically", async () => {
    const s = await game();
    for (let i = 0; i < 4; i++) play(s, ...shuffle);
    expect(s.result).toMatchObject({ status: "drawn", reason: "fivefold repetition" });
  });
  it("positions differ when castling rights differ", async () => {
    const s = await fen("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
    const k0 = s.positionKey();
    play(s, "Rb1", "Rb8", "Ra1", "Ra8");
    expect(s.positionKey()).not.toBe(k0);
  });
  it("casual auto-claim parameter ends at threefold", async () => {
    const s = await game(CLASSIC, { params: { autoClaimDraws: true } as never });
    play(s, ...shuffle, ...shuffle);
    expect(s.result?.status).toBe("drawn");
  });
});

describe("move-count draws", () => {
  it("50-move rule claim at 100 half-moves", async () => {
    const s = await fen("4k3/8/8/8/8/8/8/R3K3 w - - 99 80");
    expect(s.claimDraw("white").drawn).toBe(false);
    play(s, "Ra2");
    expect(s.claimDraw("black")).toMatchObject({ drawn: true, reason: "50-move rule" });
  });
  it("a pawn move or capture resets the counter", async () => {
    const s = await fen("4k3/8/8/8/8/8/P7/R3K3 w - - 99 80");
    play(s, "a3");
    expect(s.claimDraw("black").drawn).toBe(false);
  });
  it("75-move rule ends the game automatically", async () => {
    const s = await fen("4k3/8/8/8/8/8/8/R3K3 w - - 149 100");
    play(s, "Ra2");
    expect(s.result).toMatchObject({ status: "drawn", reason: "75-move rule" });
  });
  it("checkmate on the 75th move stands", async () => {
    const s = await fen("6k1/5ppp/8/8/8/8/8/R5K1 w - - 149 100");
    play(s, "Ra8#");
    expect(s.result).toMatchObject({ status: "won", reason: "checkmate" });
  });
});

describe("dead positions", () => {
  for (const [name, f] of [
    ["K vs K", "4k3/8/8/8/8/8/8/4K3 w - - 0 1"],
    ["K+B vs K", "4k3/8/8/8/8/8/8/2B1K3 w - - 0 1"],
    ["K+N vs K", "4k3/8/8/8/8/8/8/1N2K3 w - - 0 1"],
    ["K+B vs K+B, same colour bishops", "4kb2/8/8/8/8/8/8/2B1K3 w - - 0 1"],
  ] as const) {
    it(`${name} is drawn immediately`, async () => {
      const s = await fen(f);
      expect(s.result).toMatchObject({ status: "drawn" });
    });
  }
  for (const [name, f] of [
    ["K+B vs K+B, opposite colours", "4k1b1/8/8/8/8/8/8/2B1K3 w - - 0 1"],
    ["K+N+N vs K", "4k3/8/8/8/8/8/8/1N2KN2 w - - 0 1"],
    ["K+P vs K", "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"],
  ] as const) {
    it(`${name} continues`, async () => {
      const s = await fen(f);
      expect(s.result).toBeNull();
    });
  }
  it("a capture leading to bare kings ends the game", async () => {
    const s = await fen("4k3/8/8/8/8/8/4r3/4K3 w - - 0 1");
    play(s, "Kxe2");
    expect(s.result?.status).toBe("drawn");
  });
});

describe("clocks", () => {
  it("time-out loses", async () => {
    const c = fakeClock();
    const s = await game(CLASSIC, { clock: "standard:clock/bullet_1_0", now: c.now });
    play(s, "e4");
    c.t += 61_000;
    s.tick();
    expect(s.result).toMatchObject({ status: "won", winners: ["white"], reason: "time-out" });
  });
  it("time-out against a lone king is a draw", async () => {
    const c = fakeClock();
    const s = await fen("4k3/8/8/8/8/8/4P3/4K3 b - - 0 1", { clock: "standard:clock/bullet_1_0", now: c.now });
    play(s, "Kd7"); // first move starts the clocks
    c.t += 61_000;
    s.tick();
    expect(s.result).toMatchObject({ status: "drawn", reason: "time-out vs insufficient material" });
  });
  it("increment is added after a move (Fischer)", async () => {
    const c = fakeClock();
    const s = await game(CLASSIC, { clock: "standard:clock/blitz_3_2", now: c.now });
    c.t += 5_000;
    play(s, "e4");
    expect(s.clocks.remaining("white")).toBe(180_000 - 1_000 + 2_000); // first move costs the configured 1 s
    c.t += 4_000;
    play(s, "e5");
    expect(s.clocks.remaining("black")).toBe(180_000 - 4_000 + 2_000);
  });
  it("a move after the flag fell is refused", async () => {
    const c = fakeClock();
    const s = await game(CLASSIC, { clock: "standard:clock/bullet_1_0", now: c.now });
    play(s, "e4");
    c.t += 61_000;
    expect(s.submit("e5").ok).toBe(false);
    expect(s.result).toMatchObject({ reason: "time-out", winners: ["white"] });
  });
  it("clocks wait for the first move (startOn: firstAction)", async () => {
    const c = fakeClock();
    const s = await game(CLASSIC, { clock: "standard:clock/bullet_1_0", now: c.now });
    c.t += 120_000;
    s.tick();
    expect(s.result).toBeNull();
    expect(s.clocks.remaining("white")).toBe(60_000);
    play(s, "e4");
    expect(s.clocks.remaining("white")).toBe(59_000);
    c.t += 2_000;
    s.tick();
    expect(s.clocks.remaining("black")).toBe(58_000);
  });
});

describe("offers and resignation", () => {
  it("draw offer accepted", async () => {
    const s = await game();
    expect(s.offerDraw("white").ok).toBe(true);
    expect(s.respondToDraw("white", true).ok).toBe(false);
    expect(s.respondToDraw("black", true).ok).toBe(true);
    expect(s.result).toMatchObject({ status: "drawn", reason: "agreement" });
  });
  it("draw offer declined, and an offer lapses when the opponent moves", async () => {
    const s = await game();
    s.offerDraw("white");
    s.respondToDraw("black", false);
    expect(s.result).toBeNull();
    s.offerDraw("white");
    play(s, "e4", "e5");
    expect(s.respondToDraw("black", true).ok).toBe(false);
  });
  it("resignation", async () => {
    const s = await game();
    play(s, "e4");
    expect(s.resign("white").ok).toBe(true);
    expect(s.result).toMatchObject({ status: "won", winners: ["black"], reason: "resignation" });
  });
});

describe("notation: SAN, FEN, PGN", () => {
  it("SAN disambiguation by file, rank and square", async () => {
    const s = await fen("4k3/8/8/8/8/8/8/R4RK1 w - - 0 1");
    expect(sans(s)).toContain("Rad1");
    const r = await fen("4k3/8/8/R7/8/8/8/R3K3 w - - 0 1");
    expect(sans(r)).toContain("R1a3");
    const q = await fen("4k3/8/8/8/Q1Q5/8/Q7/4K3 w - - 0 1");
    expect(sans(q)).toContain("Qa4b3");
  });
  it("FEN round-trips through play", async () => {
    const s = await game();
    play(s, "e4", "c5", "Nf3");
    expect(s.currentFen()).toBe("rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2");
    const t = await fen(s.currentFen()!);
    expect(t.currentFen()).toBe(s.currentFen());
  });
  it("PGN export/import round trip (with promotion and castling)", async () => {
    const s = await game();
    play(s, "e4", "d5", "exd5", "c6", "dxc6", "Nf6", "cxb7", "e6", "bxa8=Q", "Be7", "Nf3", "O-O");
    const pgn = exportPgn(s, { Event: "Test" });
    expect(pgn).toContain('[Event "Test"]');
    expect(pgn).toContain("5. bxa8=Q");
    expect(pgn).toContain("6. Nf3 O-O *");
    const r = await runtime();
    const back = replayPgn(parsePgn(pgn), (gm, f) => (f ? r.createSessionFromFen(gm, f, { seed: "x" }) : r.createSession(gm, { seed: "x" })));
    expect(back.error).toBeUndefined();
    expect(back.session.currentFen()).toBe(s.currentFen());
  });
  it("PGN with comments, variations, NAGs and a FEN start", async () => {
    const text = `[Event "x"]\n[SetUp "1"]\n[FEN "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"]\n\n1. e4 {good} (1. e3 Kd7) Kd7 $1 2. Kd2 1/2-1/2\n`;
    const g = parsePgn(text);
    expect(g.moves).toEqual(["e4", "Kd7", "Kd2"]);
    expect(g.result).toBe("1/2-1/2");
    const r = await runtime();
    const back = replayPgn(g, (gm, f) => r.createSessionFromFen(gm, f!, { seed: "x" }));
    expect(back.error).toBeUndefined();
    expect(exportPgn(back.session)).toContain('[FEN "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"]');
  });
  it("an illegal PGN move is reported with its index", async () => {
    const r = await runtime();
    const back = replayPgn(parsePgn("1. e4 e5 2. Ke3 *"), (gm) => r.createSession(gm, { seed: "x" }));
    expect(back.error).toMatchObject({ index: 2, move: "Ke3" });
  });
});
