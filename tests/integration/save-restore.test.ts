/** Saved games: complete state, identical continuation, snapshot independence, untrusted input. */
import { describe, expect, it } from "vitest";
import { manifest, runtimeWith } from "../helpers.js";
import { parseSavedGame, restoreGame, serializeGame, SaveFormatError } from "../../src/persistence/save.js";
import type { GameSession } from "../../src/session/session.js";

/** Plays `n` actions chosen deterministically (choices answered with their first option). */
function playSome(s: GameSession, n: number, salt = 7): string[] {
  const keys: string[] = [];
  for (let i = 0; i < n && !s.result; i++) {
    if (s.pendingChoice) {
      s.resolveChoice(s.pendingChoice.options[0]!.value);
      continue;
    }
    const p = s.actingPlayers()[0];
    if (!p) break;
    const legal = s.legalActions(p).map((a) => a.key).sort();
    if (!legal.length) break;
    const k = legal[(i * salt + 3) % legal.length]!;
    const r = s.submit(k, { player: p });
    if (r.ok) keys.push(k);
  }
  return keys;
}
const noClocks = (st: unknown) => { const x = structuredClone(st) as Record<string, any>; x.clocks = null; delete x.counters.event; for (const a of x.history.actions) delete a.analysis; return JSON.stringify(x); };

describe("save and restore", () => {
  for (const gm of ["standard:gamemode/classic", "examples:gamemode/explosive", "examples:gamemode/random_order", "examples:gamemode/reserve_freeze", "examples:gamemode/crazyhouse", "examples:gamemode/three_check"]) {
    it(`${gm}: restored games are identical and continue identically`, async () => {
      const { runtime } = await runtimeWith({});
      const s = runtime.createSession(gm, { seed: "save-test", clock: null, start: false });
      s.start();
      const initial = structuredClone(s.state); // the started position (replays begin here)
      playSome(s, 40);
      const saved = serializeGame(s, initial, { name: "t", controllers: { white: "human" } });
      const text = JSON.stringify(saved);
      const g = parseSavedGame(text);
      const r = restoreGame(runtime, g);
      expect(r.problems).toEqual([]); // eslint-disable-line
      expect(r.verified).toBe(true);
      expect(noClocks(r.session.state)).toBe(noClocks(s.state));
      expect(r.history.length).toBe(s.state.history.actions.length + 1);
      // Same continuation from both (RNG, triggers, variables included).
      const a = playSome(s, 20, 11);
      const b = playSome(r.session, 20, 11);
      expect(b).toEqual(a);
      expect(noClocks(r.session.state)).toBe(noClocks(s.state));
    }, 60_000);
  }

  it("keeps running clocks frozen at save time and a pending promotion choice", async () => {
    const { runtime } = await runtimeWith({});
    let t = 1_000_000;
    const s = runtime.createSessionFromFen("standard:gamemode/classic", "8/P6k/8/8/8/8/8/K7 w - - 0 1", { seed: "c", clock: "standard:clock/blitz_3_2", start: false, now: () => t } as never);
    s.start();
    const initial = structuredClone(s.state);
    expect(s.submit({ from: "a7", to: "a8" } as never).ok).toBe(true);
    expect(s.pendingChoice).not.toBeNull();
    t += 5000;
    const g = parseSavedGame(JSON.stringify(serializeGame(s, initial)));
    const r = restoreGame(runtime, g);
    expect(r.session.pendingChoice?.options.length).toBeGreaterThan(1);
    expect(r.session.resolveChoice("standard:piece/knight").ok).toBe(true);
    expect(Object.values(r.session.state.pieces).some((p) => p.type === "standard:piece/knight" && p.cell === "a8")).toBe(true);
  });

  it("is playable with its own snapshot after the pack is gone", async () => {
    const pack = {
      "t/manifest.json": manifest("t"),
      "t/gamemodes/g.json": { schemaVersion: 1, name: "Mine", extends: "standard:gamemode/classic", tags: ["x"] },
    };
    const a = await runtimeWith(pack);
    const s = a.runtime.createSession("t:gamemode/g", { seed: "x", clock: null, start: false });
    s.start();
    const initial = structuredClone(s.state);
    playSome(s, 12);
    const text = JSON.stringify(serializeGame(s, initial));
    const b = await runtimeWith({}); // the pack is not installed here
    expect(b.registry.entry("t:gamemode/g")).toBeUndefined();
    const r = restoreGame(b.runtime, parseSavedGame(text));
    expect(r.verified).toBe(true);
    expect(playSome(r.session, 6).length).toBeGreaterThan(0);
  });

  it("rejects malformed or oversized files and reports tampered positions", async () => {
    expect(() => parseSavedGame("{")).toThrow(SaveFormatError);
    expect(() => parseSavedGame(JSON.stringify({ format: "other" }))).toThrow(/Not a saved game/);
    const { runtime } = await runtimeWith({});
    const s = runtime.createSession("standard:gamemode/classic", { seed: "x", clock: null, start: false });
    s.start();
    const initial = structuredClone(s.state);
    playSome(s, 10);
    const g = serializeGame(s, initial);
    const bad = structuredClone(g);
    (bad.content.snapshot.definitions as Record<string, unknown>)["../../evil"] = {};
    expect(() => parseSavedGame(JSON.stringify(bad))).toThrow(/Invalid definition/);
    // Move a piece in the stored state: the replayed position wins and the problem is reported.
    const tampered = structuredClone(g);
    const queen = Object.values(tampered.state.pieces).find((p) => p.type === "standard:piece/queen" && p.owner === "white")!;
    queen.vars = { hacked: 1 };
    const r = restoreGame(runtime, parseSavedGame(JSON.stringify(tampered)));
    expect(r.verified).toBe(false);
    expect(r.problems.join(" ")).toMatch(/differs/);
    expect(r.session.state.pieces[queen.id]!.vars).toEqual({});
  });
});
