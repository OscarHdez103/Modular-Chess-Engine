/**
 * Undo regression (2026-12-22): after taking back a move, a piece could not be selected or moved.
 * Cause: restoring a snapshot replaced the state in place without telling the rules engine's
 * per-player piece index (keyed on the state object and the piece epoch), so pieces captured,
 * dropped or transformed by the undone move kept their post-move status (a captured piece that
 * came back had no moves; a dropped piece back in reserve was still counted on the board).
 */
import { describe, expect, it } from "vitest";
import { GameController } from "../../src/ui/controller.js";
import { CLASSIC, runtime } from "./chess-helpers.js";

async function controller(fen?: string, humans = ["white", "black"]) {
  const r = await runtime();
  const s = fen ? r.createSessionFromFen(CLASSIC, fen, { seed: "u", clock: null } as never) : r.createSession(CLASSIC, { seed: "u", clock: null } as never);
  const ctl = new GameController(s, { humanPlayers: humans, premovesEnabled: false, autoQueen: true, lowTimeMs: 0 });
  return { s, ctl };
}

const sans = (ctl: GameController) => ctl.session.legalActions().map((a) => ctl.session.sanOf(a));

describe("undo restores a playable position", () => {
  it("a piece captured by the undone move can move again (the reported bug)", async () => {
    const { s, ctl } = await controller();
    for (const m of ["e4", "d5"]) expect(ctl.play(m).ok).toBe(true);
    const before = sans(ctl).sort();
    expect(ctl.play("exd5").ok).toBe(true);
    expect(ctl.undo()).toBe(true);
    expect(s.currentPlayer).toBe("white");
    expect(sans(ctl).sort()).toEqual(before);
    // and black's d-pawn, captured then restored, can move after a different white move
    expect(ctl.play("Nf3").ok).toBe(true);
    expect(ctl.targetsFrom("d5").actions.length).toBeGreaterThan(0);
    expect(ctl.play("dxe4").ok).toBe(true);
  });

  it("undo then a different move: ordinary moves, captures, castling, promotion", async () => {
    const { s, ctl } = await controller("r3k2r/1P6/8/8/3p4/4P3/8/R3K2R w KQkq - 0 1");
    const fresh = sans(ctl).sort();
    for (const m of ["exd4", "O-O", "b8=Q", "Ra2", "bxa8=N"]) {
      expect(ctl.play(m).ok, m).toBe(true);
      expect(ctl.undo(), m).toBe(true);
      expect(sans(ctl).sort(), `after undoing ${m}`).toEqual(fresh);
    }
    // black's replies after undo + other white moves still see every black piece
    // the a8 rook, captured in an undone line, is a full black piece again
    expect(ctl.play("Ra2").ok).toBe(true);
    expect(sans(ctl)).toContain("Rxa2");
    expect(ctl.targetsFrom("a8").actions.map((a) => ctl.session.sanOf(a))).toContain("Rxa2");
    expect(ctl.play("Rxa2").ok).toBe(true);
    expect(s.state.history.actions.length).toBe(2);
  });

  it("undo and redo keep the selection targets in step with the position", async () => {
    const { ctl } = await controller();
    for (const m of ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Bxc6"]) expect(ctl.play(m).ok).toBe(true);
    expect(ctl.undo()).toBe(true);
    expect(ctl.targetsFrom("b5").actions.map((a) => ctl.session.sanOf(a))).toContain("Bxc6");
    expect(ctl.redo()).toBe(true);
    expect(ctl.targetsFrom("d7").actions.map((a) => ctl.session.sanOf(a))).toContain("dxc6");
    expect(ctl.targetsFrom("b7").actions.map((a) => ctl.session.sanOf(a))).toContain("bxc6");
    expect(ctl.undo()).toBe(true);
    expect(ctl.play("Ba4").ok).toBe(true);
    expect(ctl.targetsFrom("c6").actions.length).toBeGreaterThan(0);
  });

  it("against a bot, undo returns the human's turn with every own piece movable", async () => {
    const { s, ctl } = await controller(undefined, ["white"]);
    expect(ctl.play("e4").ok).toBe(true);
    // the bot's reply, played as the bot seat would
    expect(ctl.play("d5", { player: "black" }).ok).toBe(true);
    expect(ctl.play("exd5").ok).toBe(true);
    expect(ctl.play("Qxd5", { player: "black" }).ok).toBe(true);
    expect(ctl.undo()).toBe(true);
    expect(s.state.history.actions.length).toBe(2); // the human move and the bot's reply go together
    expect(s.currentPlayer).toBe("white");
    expect(ctl.targetsFrom("e4").actions.map((a) => ctl.session.sanOf(a))).toContain("exd5");
    expect(ctl.play("Nc3").ok).toBe(true);
    expect(sans(ctl)).toContain("dxe4"); // the black pawn that had been captured moves again
  });
});

/** Deterministic pseudo-random choice. */
function rng(seed: number) {
  let x = seed >>> 0 || 1;
  return (n: number) => ((x = (x * 1664525 + 1013904223) >>> 0) % n);
}

describe("undo across gamemodes (drops, abilities, multi-move turns, explosions)", () => {
  const modes = ["standard:gamemode/classic", "examples:gamemode/crazyhouse", "examples:gamemode/reserve_freeze", "examples:gamemode/marseillais", "examples:gamemode/explosive", "examples:gamemode/ghost_rooks", "examples:gamemode/cannons_horses"];
  for (const gm of modes) {
    for (const vsBot of [false, true]) {
      it(`${gm}${vsBot ? " vs a bot" : ""}: after every undo the legal actions are exactly those of the restored position`, async () => {
        const r = await runtime();
        const s = r.createSession(gm, { seed: "undo", clock: null } as never);
        const players = Object.keys(s.state.players);
        const humans = vsBot ? [players[0]!] : players;
        const ctl = new GameController(s, { humanPlayers: humans, premovesEnabled: false, autoQueen: true, lowTimeMs: 0 });
        const pick = rng(gm.length * 7919 + (vsBot ? 1 : 0));
        const keys = () => s.legalActions().map((a) => a.key).sort();
        const random = () => {
          const l = s.legalActions();
          return l.length ? l[pick(l.length)]! : null;
        };
        // the bot seat plays until it is a human's turn again
        const bots = () => {
          for (let n = 0; n < 6 && !s.result && !s.pendingChoice && !humans.includes(s.currentPlayer ?? ""); n++) {
            const a = random();
            if (!a || !ctl.play(a, { player: a.player }).ok) break;
          }
        };
        let undone = 0;
        for (let ply = 0; ply < 40 && !s.result && !s.pendingChoice; ply++) {
          bots();
          if (s.result || s.pendingChoice) break;
          const before = keys();
          const first = random();
          if (!first || !ctl.play(first).ok) break;
          bots();
          if (s.result || s.pendingChoice || !ctl.canUndo) continue;
          const n = s.state.history.actions.length;
          expect(ctl.undo(), `${gm} ply ${ply}`).toBe(true);
          if (humans.length > 1 && s.state.history.actions.length !== n - 1) continue;
          undone++;
          expect(keys(), `${gm} ply ${ply} after undoing ${first.key}`).toEqual(before);
          const others = s.legalActions().filter((a) => a.key !== first.key);
          const next = others.length ? others[pick(others.length)]! : first;
          expect(ctl.play(next).ok, `${gm} ply ${ply}: ${next.key}`).toBe(true);
        }
        expect(undone).toBeGreaterThan(3);
      });
    }
  }
});
