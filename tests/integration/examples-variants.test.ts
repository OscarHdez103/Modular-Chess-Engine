/** The composable example mechanics (examples pack): each small variant behaves as described. */
import { describe, expect, it } from "vitest";
import { fen, game, play, sans } from "./chess-helpers.js";

const G = (x: string) => `examples:gamemode/${x}`;

describe("example variant mechanics", () => {
  it("Three-check: the third check wins (a counter per player, a trigger and a reusable action)", async () => {
    const s = await fen("4k3/8/8/8/8/8/7P/R3K3 w - - 0 1", { gamemode: G("three_check") });
    play(s, "Ra8", "Kd7", "Ra7", "Kc6");
    expect(s.result).toBeNull();
    play(s, "Ra6");
    expect(s.result).toMatchObject({ status: "won", winners: ["white"] });
  });

  it("King of the Hill: a king on a centre square wins", async () => {
    const s = await fen("4k3/7p/8/8/8/8/7P/4K3 w - - 0 1", { gamemode: G("king_of_the_hill") });
    play(s, "Ke2", "Kd7", "Ke3", "Kd6");
    expect(s.result).toBeNull();
    play(s, "Ke4");
    expect(s.result).toMatchObject({ status: "won", winners: ["white"] });
  });

  it("Explosive captures remove neighbouring pieces except pawns and kings", async () => {
    const s = await fen("4k3/8/4pb2/4n3/3P1N2/8/8/4K3 w - - 0 1", { gamemode: G("explosive") });
    play(s, "dxe5");
    const at = (c: string) => (s.state.occupancy as Record<string, string | undefined>)[c] ?? null;
    expect(at("f6")).toBeNull();
    expect(at("f4")).toBeNull();
    expect(at("e6")).not.toBeNull();
    expect(at("e5")).not.toBeNull();
  });

  it("Capture bonus: the capturer moves again", async () => {
    const s = await fen("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1", { gamemode: G("capture_bonus") });
    play(s, "exd5");
    expect(s.state.control.currentPlayer).toBe("white");
    play(s, "Ke2");
    expect(s.state.control.currentPlayer).toBe("black");
  });

  it("Marseillais: one move on White's first turn, then two per turn", async () => {
    const s = await game(G("marseillais"));
    play(s, "e4");
    expect(s.state.control.currentPlayer).toBe("black");
    play(s, "e5");
    expect(s.state.control.currentPlayer).toBe("black");
    play(s, "Nc6");
    expect(s.state.control.currentPlayer).toBe("white");
    expect(sans(s).length).toBeGreaterThan(0);
  });

  it("Random turn order: rounds are shuffled (seeded) and the game stays playable", async () => {
    const s = await game(G("random_order"), { seed: "order" });
    const movers: string[] = [];
    for (let i = 0; i < 24 && !s.result; i++) {
      movers.push(s.state.control.currentPlayer!);
      const a = s.legalActions()[0]!;
      expect(s.submit(a).ok).toBe(true);
    }
    expect(movers.some((p, i) => i > 0 && p === movers[i - 1])).toBe(true); // somebody moved twice in a row
  });
});
