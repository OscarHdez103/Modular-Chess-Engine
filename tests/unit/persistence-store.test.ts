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

describe("profile-specific saves (Phase 7B)", () => {
  const owned = (id: string, kind: SavedGame["meta"]["kind"], t: number, profile?: string, result: string | null = null) => {
    const g = game(id, kind, t, result);
    if (profile) g.meta.profile = profile;
    return g;
  };
  it("adopts older saves once, keeps each profile's games apart and deletes one profile's games only", async () => {
    const kv = new MemoryStore();
    const lib = new GameLibrary(kv);
    await lib.put(owned("old1", "autosave", 1));
    await lib.put(owned("old2", "finished", 2, undefined, "1-0"));
    expect(await lib.adoptUnowned("pA")).toBe(2);
    expect(await lib.adoptUnowned("pB")).toBe(0); // only once
    await lib.put(owned("b1", "autosave", 5, "pB"));
    await lib.put(owned("a2", "manual", 4, "pA"));
    expect((await lib.list("pA")).map((m) => m.id)).toEqual(["a2", "old2", "old1"]);
    expect((await lib.list("pB")).map((m) => m.id)).toEqual(["b1"]);
    expect((await lib.lastUnfinished("pA"))?.id).toBe("a2");
    expect((await lib.lastUnfinished("pB"))?.id).toBe("b1");
    // Re-saving keeps the owner (e.g. another profile reopening a shared replay does not steal it).
    await lib.put(owned("b1", "autosave", 6, "pA"));
    expect((await lib.list("pB")).map((m) => m.id)).toEqual(["b1"]);
    expect((await lib.load("old1")).meta.profile).toBe("pA");
    expect(await lib.removeAllOf("pA")).toBe(3);
    expect(await lib.list("pA")).toEqual([]);
    expect((await lib.list("pB")).map((m) => m.id)).toEqual(["b1"]);
    // A fresh library over the same storage sees the same.
    expect((await new GameLibrary(kv).list("pB")).map((m) => m.id)).toEqual(["b1"]);
  });
  it("records detailed statistics once per game; deleting saves keeps them", async () => {
    const kv = new MemoryStore();
    const ps = new ProfileStore(kv);
    const p = await ps.active();
    const gm = { id: "challenges:gamemode/dice_chess", name: "Dice chess" };
    await ps.record(p.id, "g1", gm, "win", "bot:standard:bot_profile/stockfish", { kind: "bot", playMs: 60_000, moves: 30, captures: 5, promotions: 1, bot: { name: "Stockfish", elo: 1500 } });
    await ps.record(p.id, "g1", gm, "win", "bot:standard:bot_profile/stockfish", { kind: "bot", playMs: 60_000, moves: 30 }); // reconnect / reopen: not again
    await ps.record(p.id, "g2", gm, "win", "human:Ana", { kind: "online", playMs: 30_000, moves: 20, captures: 2 });
    await ps.record(p.id, "g3", { id: "standard:gamemode/classic", name: "Standard" }, "loss", "bot:standard:bot_profile/stockfish", { kind: "bot", moves: 10, bot: { name: "Stockfish", elo: 2000 } });
    await ps.record(p.id, "g4", gm, "win", "bot:x", { kind: "bot", bot: { name: "Easy bot", elo: 800 } });
    const s = (await ps.list())[0]!.stats;
    expect([s.games, s.wins, s.losses]).toEqual([4, 3, 1]);
    expect(s.streak).toEqual({ current: 1, longest: 2 });
    expect([s.playMs, s.moves, s.captures, s.promotions]).toEqual([90_000, 60, 7, 1]);
    expect(s.byKind?.bot).toMatchObject({ games: 3, wins: 2, losses: 1 });
    expect(s.byKind?.online).toMatchObject({ games: 1, wins: 1 });
    expect(s.byGamemode[gm.id]!.kinds?.online?.wins).toBe(1);
    expect(s.bestBotWin).toMatchObject({ name: "Stockfish", elo: 1500 }); // the 2000 one was a loss, 800 is weaker
    await new GameLibrary(kv).removeAllOf(p.id);
    expect((await new ProfileStore(kv).list())[0]!.stats.games).toBe(4);
  });
});
