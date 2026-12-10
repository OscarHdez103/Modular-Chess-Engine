/**
 * Promotion chosen in a dialog (the real UI pathway: the move is played, then the piece is chosen)
 * must be rebuildable from history: review analysis, branches and replays depend on it.
 */
import { afterAll, describe, expect, it } from "vitest";
import { UciEngine } from "../../src/engines/uci.js";
import { nodeUciTransport } from "../../src/platform/node-uci.js";
import { GameController } from "../../src/ui/controller.js";
import { CLASSIC, runtime } from "./chess-helpers.js";

let sf: UciEngine | null = null;
afterAll(() => sf?.dispose());
const until = async (f: () => boolean, ms = 20000) => {
  const t = Date.now();
  while (!f() && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 50));
  return f();
};
const MOVES = [["a2", "a4"], ["b7", "b5"], ["a4", "b5"], ["a7", "a6"], ["b5", "a6"], ["g8", "f6"], ["a6", "a7"], ["e7", "e6"]];
const AFTER = [["f8", "c5"], ["e2", "e3"], ["e8", "g8"]];
const board = (st: { pieces: Record<string, { location: string; cell?: string | null; type: string; owner: string }> }) =>
  Object.values(st.pieces).filter((p) => p.location === "board").map((p) => `${p.cell}:${p.type}:${p.owner}`).sort().join(" ");

async function play(gamemode: string, piece: string) {
  const r = await runtime();
  const mk = () => r.createSession(gamemode, { seed: "", clock: null } as never);
  const s = r.createSession(gamemode, { seed: "" } as never);
  const ctl = new GameController(s, { humanPlayers: ["white", "black"], premovesEnabled: false, premoveClockCostMs: 0, autoQueen: false, lowTimeMs: 0 });
  for (const [a, b] of MOVES) expect(ctl.play({ from: a!, to: b! } as never).ok).toBe(true);
  expect(ctl.play({ from: "a7", to: "b8" } as never).ok).toBe(true);
  expect(s.pendingChoice).toBeTruthy(); // the piece is chosen after the move, as in the dialog
  expect(ctl.resolveChoice(`standard:piece/${piece}`).ok).toBe(true);
  for (const [a, b] of AFTER) expect(ctl.play({ from: a!, to: b! } as never).ok).toBe(true);
  return { r, mk, s, ctl };
}

describe.each([
  [CLASSIC, "queen"],
  [CLASSIC, "knight"],
  ["examples:gamemode/explosive", "queen"],
  ["examples:gamemode/explosive", "rook"],
])("%s, promotion to %s", (gamemode, piece) => {
  it("history replays to the same positions as the game (and as a branch playing the same promotion)", async () => {
    const { mk, s, ctl } = await play(gamemode, piece);
    const rec = s.state.history.actions[8]!;
    expect(String((rec.data as { key: string }).key)).toMatch(new RegExp(`=standard:piece/${piece}$`)); // the record names the move actually played
    const re = mk();
    const n = s.state.history.actions.length;
    for (let i = 0; i < n; i++) {
      expect(re.replayRecord(s.state.history.actions[i]!).ok, `replay of action ${i}`).toBe(true);
      expect(board(re.state as never)).toBe(board((ctl as unknown as { snapshots: { pieces: never }[] }).snapshots[i + 1] as never));
    }
    // The same promotion explored as a branch from the position before it.
    s.state.result || ctl.resign("black");
    (ctl as unknown as { replayFn: () => unknown }).replayFn = mk; // review mode without an engine
    ctl.view(8);
    expect(ctl.play({ from: "a7", to: "b8", choice: `standard:piece/${piece}` } as never, { choice: `standard:piece/${piece}` }).ok).toBe(true);
    const branchState = (ctl as unknown as { branch: { session: { state: never } } | null }).branch?.session.state ?? (ctl as unknown as { exploreCache: { session: { state: never } } }).exploreCache?.session.state;
    const hist = mk();
    for (let i = 0; i < 9; i++) hist.replayRecord(s.state.history.actions[i]!);
    if (branchState) expect(board(branchState)).toBe(board(hist.state as never));
    ctl.dispose();
  });
});

describe("review analysis after a promotion chosen in the dialog", () => {
  it("analyses every position after the promotion with real lines", async () => {
    const { r, mk, s, ctl } = await play(CLASSIC, "queen");
    ctl.resign("black");
    sf ??= new UciEngine("standard:engine/stockfish", r.content.registry!.get("standard:engine/stockfish")!, nodeUciTransport);
    ctl.attachAnalysis(sf, { limits: { depth: 8 }, deepLimits: { depth: 9 }, replay: mk, wanted: true, info: { engine: "sf", level: "full", approximations: [] } });
    for (const i of [9, 10, 11, 12]) {
      ctl.view(i);
      expect(await until(() => (ctl.activeAnalysis?.linesAt(i)?.lines.length ?? 0) > 0), `position ${i}`).toBe(true);
      expect(ctl.activeAnalysis!.linesAt(i)!.unavailable).toBeUndefined();
      expect(ctl.activeAnalysis!.evaluationAt(i, "white")).not.toBeNull();
    }
    expect(await until(() => !!s.state.history.actions[8]!.analysis)).toBe(true); // the promotion itself is classified
    ctl.dispose();
  }, 60000);
});
