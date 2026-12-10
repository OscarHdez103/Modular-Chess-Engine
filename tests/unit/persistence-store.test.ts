/** Local game library and profiles (no accounts, no external databases). */
import { describe, expect, it } from "vitest";
import { GameLibrary, MemoryStore, ProfileStore, safeKey, LIBRARY_LIMITS } from "../../src/persistence/store.js";
import type { SavedGame } from "../../src/persistence/save.js";

const game = (id: string, kind: SavedGame["meta"]["kind"], t: number, result: string | null = null): SavedGame =>
  ({ format: "modular-chess/game", version: 1, meta: { id, name: id, kind, createdAt: t, updatedAt: t, gamemode: "g", gamemodeName: "G", startingBoard: "b", players: [], result, plies: 0 }, content: { snapshot: { definitions: { "standard:gamemode/g": {}, "standard:starting_board/b": {} } } as never, gamemode: "standard:gamemode/g", startingBoard: "standard:starting_board/b" }, initial: { pieces: {}, playerOrder: [], history: { actions: [] } } as never, state: { pieces: {}, playerOrder: [], history: { actions: [] } } as never, setup: { controllers: {}, seed: "", params: {}, clock: null }, annotations: {} }) as SavedGame;

describe("game library", () => {
  it("lists newest first, resumes the last unfinished game, bounds autosaves, renames and removes", async () => {
    const lib = new GameLibrary(new MemoryStore());
    await lib.put(game("a", "manual", 1));
    await lib.put(game("b", "finished", 2, "White won"));
    await lib.put(game("c", "autosave", 3));
    expect((await lib.list()).map((m) => m.id)).toEqual(["c", "b", "a"]);
    expect((await lib.lastUnfinished())?.id).toBe("c");
    for (let i = 0; i < LIBRARY_LIMITS.autosave + 3; i++) await lib.put(game(`auto${i}`, "autosave", 10 + i));
    expect((await lib.list()).filter((m) => m.kind === "autosave").length).toBe(LIBRARY_LIMITS.autosave);
    await lib.rename("a", "My save");
    expect((await lib.load("a")).meta.name).toBe("My save");
    await lib.remove("a");
    await expect(lib.load("a")).rejects.toThrow(/no longer exists/);
  });
  it("only accepts safe keys", () => {
    expect(() => safeKey("../x")).toThrow();
    expect(() => safeKey("games/a b")).toThrow();
    expect(safeKey("games/g1")).toBe("games/g1");
  });
});

describe("profiles", () => {
  it("creates a default profile, records each finished game once, validates avatars", async () => {
    const ps = new ProfileStore(new MemoryStore());
    const p = await ps.active();
    expect(p.name).toBe("Player");
    await ps.record(p.id, "g1", { id: "x", name: "X" }, "win", "bot:standard:bot_profile/x");
    await ps.record(p.id, "g1", { id: "x", name: "X" }, "win", "bot:standard:bot_profile/x");
    await ps.record(p.id, "g2", { id: "x", name: "X" }, "draw", "human");
    const q = (await ps.list())[0]!;
    expect([q.stats.games, q.stats.wins, q.stats.draws]).toEqual([2, 1, 1]);
    expect(q.stats.byGamemode.x!.games).toBe(2);
    await expect(ps.update(p.id, { avatar: "data:image/svg+xml;base64,PHN2Zz4=" })).rejects.toThrow(/PNG/);
    await ps.update(p.id, { name: "Cedric", avatar: "🦉" });
    expect((await ps.active()).name).toBe("Cedric");
  });
});
