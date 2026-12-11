/**
 * Local storage of saved games, history and profiles on top of a small key–value store that each
 * platform provides (desktop: files in the user data folder; browser: IndexedDB). No accounts, no
 * external databases (spec §28 "Private player-hosted multiplayer", §33).
 */
import { randomSuffix } from "./save.js";
import type { SaveMeta, SavedGame } from "./save.js";
import { parseSavedGame } from "./save.js";

export interface KeyValueStore {
  /** Keys starting with `prefix`. */
  list(prefix: string): Promise<string[]>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/** Keys are short paths of [a-z0-9_-] segments (platform stores map them to files safely). */
export function safeKey(key: string): string {
  if (!/^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/i.test(key) || key.length > 200) throw new Error(`Invalid storage key "${key.slice(0, 60)}"`);
  return key;
}

export class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, string>();
  async list(prefix: string) {
    return [...this.data.keys()].filter((k) => k.startsWith(prefix));
  }
  async get(key: string) {
    return this.data.get(safeKey(key)) ?? null;
  }
  async set(key: string, value: string) {
    this.data.set(safeKey(key), value);
  }
  async remove(key: string) {
    this.data.delete(safeKey(key));
  }
}

/** How many of each kind are kept (oldest first out). */
export const LIBRARY_LIMITS = { autosave: 10, finished: 300, imported: 200, manual: 500 };

/**
 * Saved games: full files under "games/<id>", summaries in "games-index" (lists stay fast).
 * One autosave per game (its id), updated after every move; finished games stay as history.
 */
export class GameLibrary {
  private index: SaveMeta[] | null = null;
  constructor(private readonly kv: KeyValueStore) {}

  async list(): Promise<SaveMeta[]> {
    if (!this.index) {
      try {
        const raw = await this.kv.get("games-index");
        this.index = raw ? (JSON.parse(raw) as SaveMeta[]) : [];
      } catch {
        this.index = [];
      }
    }
    return [...this.index].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async load(id: string): Promise<SavedGame> {
    const text = await this.kv.get(`games/${safeKey(id)}`);
    if (!text) throw new Error("This saved game no longer exists");
    return parseSavedGame(text);
  }

  /** Stores (or replaces) a game; returns its summary. */
  async put(g: SavedGame): Promise<SaveMeta> {
    const list = await this.list();
    await this.kv.set(`games/${safeKey(g.meta.id)}`, JSON.stringify(g));
    const next = [g.meta, ...list.filter((m) => m.id !== g.meta.id)];
    // Bound each kind.
    for (const kind of Object.keys(LIBRARY_LIMITS) as (keyof typeof LIBRARY_LIMITS)[]) {
      const of = next.filter((m) => m.kind === kind).sort((a, b) => b.updatedAt - a.updatedAt);
      for (const old of of.slice(LIBRARY_LIMITS[kind])) {
        next.splice(next.indexOf(old), 1);
        await this.kv.remove(`games/${old.id}`);
      }
    }
    this.index = next;
    await this.kv.set("games-index", JSON.stringify(next));
    return g.meta;
  }

  async remove(id: string): Promise<void> {
    const list = await this.list();
    await this.kv.remove(`games/${safeKey(id)}`);
    this.index = list.filter((m) => m.id !== id);
    await this.kv.set("games-index", JSON.stringify(this.index));
  }

  async rename(id: string, name: string): Promise<void> {
    const g = await this.load(id);
    g.meta.name = name.trim().slice(0, 120) || g.meta.name;
    g.meta.updatedAt = Date.now();
    await this.put(g);
  }

  /** The unfinished game played most recently (autosave or manual save). */
  async lastUnfinished(): Promise<SaveMeta | null> {
    return (await this.list()).find((m) => m.result === null && (m.kind === "autosave" || m.kind === "manual")) ?? null;
  }
}

// ───────────────────────── profiles ─────────────────────────

export interface ProfileStats {
  games: number;
  wins: number;
  losses: number;
  draws: number;
  /** Per gamemode id. */
  byGamemode: Record<string, { name: string; games: number; wins: number; losses: number; draws: number }>;
  /** Per opponent kind ("human", "bot:<profile>"…). */
  byOpponent: Record<string, { games: number; wins: number; losses: number; draws: number }>;
}

export interface Profile {
  id: string;
  name: string;
  /** An emoji, or an image data URL (bounded in size). */
  avatar: string;
  color: string;
  /** A short public line ("Plays the Sicilian, loses to bots"). */
  motto?: string;
  /** Persistent random identity shared with lobbies (players are told apart by it, not by name). */
  identity?: string;
  createdAt: number;
  stats: ProfileStats;
  /** Ids of games counted already (a game is counted once). */
  counted: string[];
}

const emptyStats = (): ProfileStats => ({ games: 0, wins: 0, losses: 0, draws: 0, byGamemode: {}, byOpponent: {} });
const MAX_AVATAR = 200_000;

export class ProfileStore {
  private data: { active: string | null; profiles: Profile[] } | null = null;
  constructor(private readonly kv: KeyValueStore) {}

  private async all() {
    if (!this.data) {
      try {
        const raw = await this.kv.get("profiles");
        this.data = raw ? JSON.parse(raw) : { active: null, profiles: [] };
      } catch {
        this.data = { active: null, profiles: [] };
      }
    }
    return this.data!;
  }
  private async persist() {
    await this.kv.set("profiles", JSON.stringify(this.data));
  }

  async list(): Promise<Profile[]> {
    return [...(await this.all()).profiles];
  }

  /** The active profile, created on first use. */
  async active(): Promise<Profile> {
    const d = await this.all();
    let p = d.profiles.find((x) => x.id === d.active) ?? d.profiles[0];
    if (!p) {
      p = { id: `p${Date.now().toString(36)}`, name: "Player", avatar: "♟️", color: "#6a9f3c", createdAt: Date.now(), stats: emptyStats(), counted: [] };
      d.profiles.push(p);
    }
    if (!p.identity) {
      p.identity = newIdentity();
      await this.persist();
    }
    if (d.active !== p.id) {
      d.active = p.id;
      await this.persist();
    }
    return p;
  }

  async create(name: string, avatar = "♟️"): Promise<Profile> {
    const d = await this.all();
    const p: Profile = { id: `p${Date.now().toString(36)}${randomSuffix()}`, name: name.trim().slice(0, 40) || "Player", avatar: checkAvatar(avatar), color: "#6a9f3c", identity: newIdentity(), createdAt: Date.now(), stats: emptyStats(), counted: [] };
    d.profiles.push(p);
    d.active = p.id;
    await this.persist();
    return p;
  }

  async update(id: string, patch: Partial<Pick<Profile, "name" | "avatar" | "color" | "motto">>): Promise<void> {
    const p = (await this.all()).profiles.find((x) => x.id === id);
    if (!p) return;
    if (patch.name !== undefined) p.name = patch.name.trim().slice(0, 40) || p.name;
    if (patch.avatar !== undefined) p.avatar = checkAvatar(patch.avatar);
    if (patch.color !== undefined && /^#[0-9a-f]{6}$/i.test(patch.color)) p.color = patch.color;
    if (patch.motto !== undefined) p.motto = patch.motto.trim().slice(0, 100);
    await this.persist();
  }

  async select(id: string): Promise<void> {
    const d = await this.all();
    if (d.profiles.some((p) => p.id === id)) d.active = id;
    await this.persist();
  }

  async remove(id: string): Promise<void> {
    const d = await this.all();
    d.profiles = d.profiles.filter((p) => p.id !== id);
    if (d.active === id) d.active = d.profiles[0]?.id ?? null;
    await this.persist();
  }

  /**
   * Counts a finished game for a profile that played `seat` (once per game id). `outcome` is from
   * that seat's view.
   */
  async record(profileId: string, gameId: string, gamemode: { id: string; name: string }, outcome: "win" | "loss" | "draw", opponent: string): Promise<void> {
    const p = (await this.all()).profiles.find((x) => x.id === profileId);
    if (!p || p.counted.includes(gameId)) return;
    const bump = (o: { games: number; wins: number; losses: number; draws: number }) => {
      o.games++;
      if (outcome === "win") o.wins++;
      else if (outcome === "loss") o.losses++;
      else o.draws++;
    };
    bump(p.stats);
    bump((p.stats.byGamemode[gamemode.id] ??= { name: gamemode.name, games: 0, wins: 0, losses: 0, draws: 0 }));
    bump((p.stats.byOpponent[opponent] ??= { games: 0, wins: 0, losses: 0, draws: 0 }));
    p.counted = [...p.counted.slice(-999), gameId];
    await this.persist();
  }
}

function newIdentity(): string {
  const a = new Uint8Array(16);
  globalThis.crypto.getRandomValues(a);
  return `u${[...a].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function checkAvatar(a: string): string {
  if (a.startsWith("data:image/")) {
    if (a.length > MAX_AVATAR) throw new Error("The avatar image is too large (at most about 150 KB)");
    if (!/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(a)) throw new Error("Avatars must be PNG, JPEG, GIF or WebP images");
    return a;
  }
  return [...a].slice(0, 4).join("") || "♟️";
}
