/**
 * Saves of online games (spec §25/§28): a player's own view of a game with hidden information is
 * saved and reopened as seen (no hidden pieces), statistics count each lobby game once, and game
 * options travel inside saves.
 */
import { describe, expect, it } from "vitest";
import { restoreGame, serializeGame, parseSavedGame } from "../../src/persistence/save.js";
import { MemoryStore, ProfileStore } from "../../src/persistence/store.js";
import { viewFor } from "../../src/networking/view.js";
import { resumeSession } from "../../src/runtime/bootstrap.js";
import { manifest, runtimeWith } from "../helpers.js";

describe("online saves", () => {
  it("a guest's view of a hidden-information game is saved and restored as seen", async () => {
    const { runtime } = await runtimeWith({
      "h/manifest.json": manifest("h", { standard: "^1.0.0" }),
      "h/effects/cloak.json": { schemaVersion: 1, id: "h:effect/cloak", name: "Cloak", target: "piece", duration: { unit: "permanent" }, modifiers: [{ type: "visibility", hiddenFrom: "opponents" }] },
      "h/gamemodes/g.json": { schemaVersion: 1, id: "h:gamemode/g", name: "Fog", extends: "standard:gamemode/classic", startingBoards: ["h:starting_board/s"] },
      "h/starting_boards/s.json": {
        schemaVersion: 1, id: "h:starting_board/s", name: "Fog start", board: "standard:board/classic", players: ["standard:player/white", "standard:player/black"],
        pieces: [
          { type: "standard:piece/king", owner: "white", cell: "e1" }, { type: "standard:piece/king", owner: "black", cell: "e8" },
          { type: "standard:piece/knight", owner: "white", cell: "b1", effects: ["h:effect/cloak"] },
          { type: "standard:piece/rook", owner: "white", cell: "h1" }, { type: "standard:piece/rook", owner: "black", cell: "a8" },
        ],
      },
    });
    const host = runtime.createSession("h:gamemode/g", { seed: "s", clock: null, options: { premoves: true, premoveCostMs: 500, takebacks: false, assistance: null } });
    // Black's device only ever sees black's view.
    const views = [viewFor(host, ["black"])];
    expect(host.submit("Nc3", { player: "white" }).ok).toBe(true);
    views.push(viewFor(host, ["black"]));
    expect(host.submit("Ra7", { player: "black" }).ok).toBe(true);
    views.push(viewFor(host, ["black"]));
    const guest = resumeSession(runtime, host.world.snapshot, "h:gamemode/g", "h:starting_board/s", structuredClone(views.at(-1)!));
    const saved = parseSavedGame(JSON.stringify(serializeGame(guest, views[0]!, { id: "net-L-g1", kind: "autosave", tags: ["online", "view"], views })));
    const r = restoreGame(runtime, saved);
    expect(r.problems).toEqual([]);
    expect(r.history).toHaveLength(3);
    expect(Object.values(r.session.state.pieces).some((p) => p.type === "standard:piece/knight")).toBe(false);
    expect(r.session.state.history.actions).toHaveLength(2);
    expect(r.session.state.options).toEqual({ premoves: true, premoveCostMs: 500, takebacks: false, assistance: null, spectatorAids: { evaluation: true, moveQuality: true, suggestions: true } });
  });

  it("statistics count a lobby game once, whatever reconnections or host changes happen", async () => {
    const profiles = new ProfileStore(new MemoryStore());
    const me = await profiles.active();
    expect(me.identity).toMatch(/^u[0-9a-f]{32}$/);
    for (let i = 0; i < 3; i++) await profiles.record(me.id, "net-L-g1", { id: "standard:gamemode/classic", name: "Standard" }, "win", "human:Bo");
    await profiles.record(me.id, "net-L-g2", { id: "standard:gamemode/classic", name: "Standard" }, "draw", "human:Bo");
    const p = await profiles.active();
    expect(p.stats).toMatchObject({ games: 2, wins: 1, draws: 1 });
    expect(p.stats.byOpponent["human:Bo"]!.games).toBe(2);
  });
});
