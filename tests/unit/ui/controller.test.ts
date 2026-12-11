/** GameController (UI glue): premoves, auto-queen, sound cues, notices, history snapshots. */
import { describe, expect, it } from "vitest";
import { GameController, type SoundCue } from "../../../src/ui/controller.js";
import { fen, game } from "../../integration/chess-helpers.js";
import { STD_RULESETS, gamemode, meta, session } from "../../integration/pack-helpers.js";

/** Premove tests model a remote/engine opponent: only White is a local human. */
const REMOTE_BLACK = { humanPlayers: ["white"] };
function make(s: Awaited<ReturnType<typeof game>>, over: Partial<ConstructorParameters<typeof GameController>[1]> = {}) {
  const cues: SoundCue[] = [];
  const notices: string[] = [];
  const ctl = new GameController(s, { humanPlayers: [...s.state.playerOrder], premovesEnabled: true, autoQueen: false, lowTimeMs: 10_000, onSound: (c) => cues.push(c), onNotice: (t) => notices.push(t), ...over });
  return { ctl, cues, notices };
}

describe("GameController", () => {
  it("sound cues for move, capture, check, castle, promote and illegal input", async () => {
    const s = await fen("r3k2r/1P6/8/3p4/4P3/8/8/R3K2R w KQkq - 0 1");
    const { ctl, cues } = make(s);
    ctl.play("exd5");
    ctl.play("O-O");
    ctl.play("bxa8=Q");
    ctl.play("Kg7");
    ctl.play("Qxf8+");
    ctl.play("zz9");
    expect(cues).toEqual(["capture", "castle", "promote", "move", "check", "illegal"]);
  });
  it("history snapshots allow browsing without touching the live state", async () => {
    const s = await game();
    const { ctl } = make(s);
    ctl.play("e4");
    ctl.play("e5");
    expect(ctl.snapshots).toHaveLength(3);
    ctl.view(1);
    expect(ctl.displayState.occupancy.e5).toBeUndefined();
    expect(ctl.legal()).toEqual([]);
    expect(s.state.occupancy.e5).toBeDefined();
    ctl.view(null);
    expect(ctl.legal().length).toBeGreaterThan(0);
  });
  it("premoves: replace (single), queue several when the gamemode allows, and execute in order", async () => {
    const s = await session({ "m/gamemodes/g.json": gamemode({ premoves: { enabled: true, multiple: false } }) });
    const { ctl } = make(s, REMOTE_BLACK);
    ctl.play("e4");
    ctl.queuePremove({ player: "white", from: "g1", to: "f3" });
    ctl.queuePremove({ player: "white", from: "d2", to: "d4" }); // replaces (single premove gamemode)
    expect(ctl.premoves).toHaveLength(1);
    ctl.play("e5");
    expect(s.state.occupancy.d4).toBeDefined();
    expect(ctl.premoves).toHaveLength(0);

    const m = await session({ "m/gamemodes/g.json": gamemode({ premoves: { enabled: true, multiple: true } }) });
    const two = make(m, REMOTE_BLACK).ctl;
    two.play("e4");
    two.queuePremove({ player: "white", from: "g1", to: "f3" });
    two.queuePremove({ player: "white", from: "f1", to: "c4" });
    expect(two.premoves).toHaveLength(2);
    two.play("e5");
    expect(m.state.occupancy.f3).toBeDefined();
    two.play("Nc6");
    expect(m.state.occupancy.c4).toBeDefined();
  });
  it("premoves respect gamemode permission and the setting; clock cost is charged", async () => {
    const off = await session({ "m/gamemodes/g.json": gamemode({ premoves: { enabled: false } }) });
    const c1 = make(off, REMOTE_BLACK).ctl;
    c1.play("e4");
    expect(c1.canPremove("white")).toBe(false);
    const s = await game();
    const c2 = make(s, { ...REMOTE_BLACK, premovesEnabled: false }).ctl;
    c2.play("e4");
    expect(c2.canPremove("white")).toBe(false);
    let t = 0;
    const r = await (await import("../../integration/chess-helpers.js")).runtime();
    const timed = r.createSession("standard:gamemode/classic", { seed: "x", clock: "standard:clock/bullet_1_0", now: () => t, options: { premoves: true, premoveCostMs: 300, takebacks: true, assistance: null } });
    const c3 = make(timed, REMOTE_BLACK).ctl;
    c3.play("e4");
    c3.queuePremove({ player: "white", from: "d2", to: "d4" });
    c3.play("e5");
    expect(timed.clocks.remaining("white")).toBe(60_000 - 1_000 - 300); // 1 s first-move charge + premove cost
    void t;
    // The game's options decide: premoves switched off for the game disable them for everyone.
    const noPremoves = r.createSession("standard:gamemode/classic", { seed: "x", options: { premoves: false, premoveCostMs: 0, takebacks: true, assistance: null } });
    const c4 = make(noPremoves, REMOTE_BLACK).ctl;
    c4.play("e4");
    expect(c4.canPremove("white")).toBe(false);
  });
  it("premove promotion uses the pre-selected piece; auto-queen only when a queen is offered", async () => {
    const s = await fen("4k3/1P6/8/8/8/8/6p1/4K3 b - - 0 1");
    const { ctl } = make(s, REMOTE_BLACK);
    ctl.queuePremove({ player: "white", from: "b7", to: "b8", choice: "standard:piece/rook" });
    ctl.play("Kd7");
    expect(s.state.pieces[s.state.occupancy.b8!]!.type).toBe("standard:piece/rook");
    const q = await fen("4k3/1P6/8/8/8/8/8/4K3 w - - 0 1");
    const auto = make(q, { ...REMOTE_BLACK, autoQueen: true }).ctl;
    auto.play({ from: "b7", to: "b8" });
    expect(q.state.pieces[q.state.occupancy.b8!]!.type).toBe("standard:piece/queen");
  });
  it("presentation outputs become notices and sounds", async () => {
    const s = await session({
      "m/triggers/t.json": { ...meta("m:trigger/t"), event: "piece.captured", actions: [{ type: "notify", text: "First blood" }] },
      "m/gamemodes/g.json": gamemode({ triggers: ["m:trigger/t"], rulesets: STD_RULESETS }),
    });
    const { ctl, notices, cues } = make(s);
    ctl.play("e4");
    ctl.play("d5");
    ctl.play("exd5");
    expect(notices).toEqual(["First blood"]);
    expect(cues).toContain("notify");
  });
  it("premove preview: chained moves of one piece from its future square", async () => {
    const s = await game();
    const { ctl } = make(s, REMOTE_BLACK);
    ctl.play("e4");
    const knight = s.state.occupancy.g1!;
    ctl.queuePremove({ player: "white", pieceId: knight, from: "g1", to: "f3" });
    const view = ctl.previewState()!;
    expect(view.occupancy.f3).toBe(knight);
    expect(s.state.occupancy.f3).toBeUndefined(); // authoritative state untouched
    expect(ctl.targetsFrom("f3").actions.map((a) => a.to)).toContain("g5");
    ctl.queuePremove({ player: "white", pieceId: knight, from: "f3", to: "g5" });
    ctl.play("e6");
    ctl.play("a6");
    expect(s.state.occupancy.g5).toBe(knight);
  });
  it("premoves are unavailable in local pass-and-play", async () => {
    const s = await game();
    const { ctl } = make(s);
    ctl.play("e4");
    expect(ctl.premovesAvailable).toBe(false);
    expect(ctl.canPremove("white")).toBe(false);
    expect(ctl.targetsFrom("d2").actions).toEqual([]);
  });
  it("material and captured pieces", async () => {
    const s = await game();
    const { ctl } = make(s);
    for (const m of ["e4", "d5", "exd5", "Qxd5"]) ctl.play(m);
    expect(ctl.capturedBy("white").map((p) => p.type)).toEqual(["standard:piece/pawn"]);
    expect(ctl.material("white")).toBe(ctl.material("black"));
  });
  it("player display: hidden players, hidden names, captures not listed", async () => {
    const white = { ...meta("m:player/w"), playerId: "white", color: "white", orientation: "north", regions: { promotion: "rank_8", pawnStart: "rank_2", home: "rank_1" }, display: { showName: false, showCapturedPieces: true } };
    const black = { ...meta("m:player/b"), playerId: "black", color: "black", orientation: "south", regions: { promotion: "rank_1", pawnStart: "rank_7", home: "rank_8" }, display: { hidden: true, piecesCountAsCaptured: false } };
    const s = await session({
      "m/players/w.json": white,
      "m/players/b.json": black,
      "m/starting_boards/sb.json": { ...meta("m:starting_board/sb"), extends: "standard:starting_board/classic", players: ["m:player/w", "m:player/b"] },
      "m/gamemodes/g.json": gamemode({ players: ["m:player/w", "m:player/b"], startingBoards: ["m:starting_board/sb"] }),
    });
    const { ctl } = make(s);
    expect(ctl.shownPlayers).toEqual(["white"]);
    expect(ctl.playerName("white")).toBe("a player");
    for (const m of ["e4", "d5", "exd5"]) ctl.play(m);
    // White captured a black pawn, but black's pieces do not count as captured.
    expect(ctl.capturedBy("white")).toEqual([]);
    expect(ctl.playerDisplay("black").hidden).toBe(true);
  });
});
