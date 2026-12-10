/** Spec §25 King Capture, played on the generic engine with content overrides only. */
import { describe, expect, it } from "vitest";
import { perft } from "../../src/session/perft.js";
import { KING_CAPTURE, fakeClock, fen, game, play, sans } from "./chess-helpers.js";

const kc = (f: string, opts: Parameters<typeof fen>[1] = {}) => fen(f, { gamemode: KING_CAPTURE, ...opts });

describe("King Capture", () => {
  it("starts from the standard position with 20 moves; perft differs only where check matters", async () => {
    const s = await game(KING_CAPTURE);
    expect(s.legalActions()).toHaveLength(20);
    expect(perft(s, 3)).toBe(8902); // no checks possible within 3 plies from the start
  });
  it("kings may move into threatened squares and stay in check", async () => {
    const s = await kc("4k3/8/8/8/8/8/3r4/4K3 w - - 0 1");
    expect(sans(s)).toEqual(expect.arrayContaining(["Kd1", "Kf1", "Kxd2", "Ke2", "Kf2"]));
  });
  it("pinned pieces may move", async () => {
    const s = await kc("4k3/8/8/8/4r3/8/4B3/4K3 w - - 0 1");
    expect(sans(s).filter((m) => m.startsWith("B")).length).toBeGreaterThan(0);
  });
  it("capturing the king wins immediately", async () => {
    const s = await kc("4k3/8/8/8/8/8/3r4/4K3 b - - 0 1");
    play(s, "Rd1"); // check; white ignores it
    play(s, "Kf2");
    expect(s.result).toBeNull();
    play(s, "Rd2"); // white king can be captured next if it stays
    play(s, "Kg1");
    play(s, "Rg2");
    play(s, "Kh1");
    const r = s.submit("Rg1");
    expect(r.ok).toBe(true);
    play(s, "Kxg1");
    expect(s.result).toBeNull();
    const t = await kc("4k3/8/8/8/8/8/8/r3K3 b - - 0 1");
    play(t, "Rxe1");
    expect(t.result).toMatchObject({ status: "won", winners: ["black"] });
  });
  it("adjacent kings may capture each other", async () => {
    const s = await kc("8/8/8/8/8/8/4k3/4K3 w - - 0 1");
    expect(sans(s)).toContain("Kxe2");
    play(s, "Kxe2");
    expect(s.result).toMatchObject({ status: "won", winners: ["white"] });
  });
  it("checkmate does not end the game (fool's mate position continues)", async () => {
    const s = await game(KING_CAPTURE);
    play(s, "f3", "e5", "g4", "Qh4");
    expect(s.result).toBeNull();
    expect(s.legalActions().length).toBeGreaterThan(0);
    play(s, "a3", "Qxe1");
    expect(s.result).toMatchObject({ status: "won", winners: ["black"] });
  });
  it("castling keeps history/occupancy requirements but ignores attacks", async () => {
    const s = await kc("4k3/8/8/8/8/8/5r2/R3K2R w KQ - 0 1");
    expect(sans(s)).toEqual(expect.arrayContaining(["O-O", "O-O-O"]));
    const moved = await kc("4k3/8/8/8/8/8/5r2/R3K2R w - - 0 1");
    expect(sans(moved)).not.toContain("O-O");
    const blocked = await kc("4k3/8/8/8/8/8/8/RN2K1NR w KQ - 0 1");
    expect(sans(blocked)).not.toContain("O-O");
  });
  it("a standard stalemate is not a draw: the king may step into attack", async () => {
    const s = await kc("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
    expect(s.result).toBeNull();
    expect(sans(s).length).toBeGreaterThan(0);
  });
  it("no legal action (and no king captured) is a draw", async () => {
    const s = await kc("8/8/8/8/8/8/8/4K3 b - - 0 1"); // black has nothing left to move
    expect(s.result).toMatchObject({ status: "drawn", reason: "no legal action" });
  });
  it("insufficient material does not end the game", async () => {
    const s = await kc("4k3/8/8/8/8/8/8/4K3 w - - 0 1");
    expect(s.result).toBeNull();
  });
  it("standard promotion and en passant are reused", async () => {
    const s = await kc("4k3/1P1p4/8/4P3/8/8/8/4K3 b - - 0 1");
    play(s, "d5", "exd6", "Kf7", "b8=N");
    expect(s.state.pieces[s.state.occupancy.b8!]!.type).toBe("standard:piece/knight");
  });
  it("repetition draws remain", async () => {
    const s = await game(KING_CAPTURE);
    for (let i = 0; i < 4; i++) play(s, "Nf3", "Nf6", "Ng1", "Ng8");
    expect(s.result).toMatchObject({ status: "drawn", reason: "fivefold repetition" });
  });
  it("move-count draws remain (50-move claim, 75-move automatic)", async () => {
    const s = await kc("4k3/8/8/8/8/8/8/R3K3 w - - 99 80");
    play(s, "Ra2");
    expect(s.claimDraw("black")).toMatchObject({ drawn: true, reason: "50-move rule" });
    const t = await kc("4k3/8/8/8/8/8/8/R3K3 w - - 149 100");
    play(t, "Ra2");
    expect(t.result).toMatchObject({ status: "drawn", reason: "75-move rule" });
  });
  it("time-out: opponent wins even with a lone king", async () => {
    const c = fakeClock();
    const s = await kc("4k3/8/8/8/8/8/4P3/4K3 b - - 0 1", { clock: "standard:clock/bullet_1_0", now: c.now });
    play(s, "Kd7");
    c.t += 61_000;
    s.tick();
    expect(s.result).toMatchObject({ status: "won", winners: ["black"] });
  });
  it("resignation and draw offers remain", async () => {
    const s = await game(KING_CAPTURE);
    s.offerDraw("white");
    s.respondToDraw("black", true);
    expect(s.result?.reason).toBe("agreement");
    const t = await game(KING_CAPTURE);
    t.resign("black");
    expect(t.result).toMatchObject({ status: "won", winners: ["white"] });
  });
});
