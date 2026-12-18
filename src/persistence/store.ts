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

  /** Summaries, newest first; with `profile`, only that profile's games (each profile has its own saves). */
  async list(profile?: string | null): Promise<SaveMeta[]> {
    const all = await this.all();
    return profile ? all.filter((m) => m.profile === profile) : all;
  }

  private async all(): Promise<SaveMeta[]> {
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
    const g = parseSavedGame(text);
    // Owner from the index (older files were written before saves belonged to profiles).
    const owner = (await this.all()).find((m) => m.id === id)?.profile;
    if (owner && !g.meta.profile) g.meta.profile = owner;
    return g;
  }

  /** Stores (or replaces) a game; returns its summary. A game keeps the profile it was first saved for. */
  async put(g: SavedGame): Promise<SaveMeta> {
    const list = await this.all();
    const owner = list.find((m) => m.id === g.meta.id)?.profile;
    if (owner && g.meta.profile !== owner) g.meta = { ...g.meta, profile: owner };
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
    const list = await this.all();
    await this.kv.remove(`games/${safeKey(id)}`);
    this.index = list.filter((m) => m.id !== id);
    await this.kv.set("games-index", JSON.stringify(this.index));
  }

  /** Deletes every saved game of a profile (autosaves, saves, history, imports); returns how many. Statistics are kept. */
  async removeAllOf(profile: string): Promise<number> {
    const list = await this.all();
    const mine = list.filter((m) => m.profile === profile);
    for (const m of mine) await this.kv.remove(`games/${safeKey(m.id)}`);
    this.index = list.filter((m) => m.profile !== profile);
    await this.kv.set("games-index", JSON.stringify(this.index));
    return mine.length;
  }

  /**
   * Migration: saves made before games belonged to profiles go to `profile` (the profile active
   * when this runs — the one that was playing them). Runs once per store; returns how many moved.
   */
  async adoptUnowned(profile: string): Promise<number> {
    if ((await this.kv.get("games-owner-migrated")) === "1") return 0;
    const list = await this.all();
    let n = 0;
    for (const m of list) if (!m.profile) {
      m.profile = profile;
      n++;
    }
    if (n) await this.kv.set("games-index", JSON.stringify(list));
    await this.kv.set("games-owner-migrated", "1");
    return n;
  }

  async rename(id: string, name: string): Promise<void> {
    const g = await this.load(id);
    g.meta.name = name.trim().slice(0, 120) || g.meta.name;
    g.meta.updatedAt = Date.now();
    await this.put(g);
  }

  /** The unfinished game played most recently (autosave or manual save), of `profile` when given. */
  async lastUnfinished(profile?: string | null): Promise<SaveMeta | null> {
    return (await this.list(profile)).find((m) => m.result === null && (m.kind === "autosave" || m.kind === "manual")) ?? null;
  }
}

// ───────────────────────── profiles ─────────────────────────

export interface Tally {
  games: number;
  wins: number;
  losses: number;
  draws: number;
}

/** Who the profile played: bots, people on this device, people online. */
export type OpponentKind = "bot" | "local" | "online";

export interface ProfileStats extends Tally {
  /** Per gamemode id (with results per opponent kind). */
  byGamemode: Record<string, Tally & { name: string; kinds?: Partial<Record<OpponentKind, Tally>> }>;
  /** Per opponent ("human", "bot:<profile>"…). */
  byOpponent: Record<string, Tally>;
  // Detailed statistics (2026-12-16; absent in older profiles until their next game).
  byKind?: Partial<Record<OpponentKind, Tally>>;
  /** Winning streaks (draws and losses end a streak). */
  streak?: { current: number; longest: number };
  /** Time spent playing counted games (pauses longer than a few minutes between moves are not counted). */
  playMs?: number;
  /** Actions this profile played, captures it made and promotions (or other piece changes chosen with a move). */
  moves?: number;
  captures?: number;
  promotions?: number;
  /** Strongest bot beaten: by Elo when known, else the latest. */
  bestBotWin?: { name: string; elo?: number; gamemode: string } | null;
  lastPlayed?: number;
}

/** Details of a finished game for the statistics (all optional; standard-chess assumptions are avoided). */
export interface GameStatsDetail {
  kind?: OpponentKind;
  playMs?: number;
  moves?: number;
  captures?: number;
  promotions?: number;
  bot?: { name: string; elo?: number } | null;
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
  async record(profileId: string, gameId: string, gamemode: { id: string; name: string }, outcome: "win" | "loss" | "draw", opponent: string, detail: GameStatsDetail = {}): Promise<void> {
    const p = (await this.all()).profiles.find((x) => x.id === profileId);
    if (!p || p.counted.includes(gameId)) return;
    const empty = (): Tally => ({ games: 0, wins: 0, losses: 0, draws: 0 });
    const bump = (o: Tally) => {
      o.games++;
      if (outcome === "win") o.wins++;
      else if (outcome === "loss") o.losses++;
      else o.draws++;
    };
    const st = p.stats;
    bump(st);
    const gm = (st.byGamemode[gamemode.id] ??= { name: gamemode.name, ...empty() });
    gm.name = gamemode.name || gm.name;
    bump(gm);
    bump((st.byOpponent[opponent] ??= empty()));
    const kind: OpponentKind = detail.kind ?? (opponent.startsWith("bot:") ? "bot" : opponent.startsWith("human:") ? "online" : "local");
    bump(((st.byKind ??= {})[kind] ??= empty()));
    bump(((gm.kinds ??= {})[kind] ??= empty()));
    const streak = (st.streak ??= { current: 0, longest: 0 });
    streak.current = outcome === "win" ? streak.current + 1 : 0;
    streak.longest = Math.max(streak.longest, streak.current);
    const add = (k: "playMs" | "moves" | "captures" | "promotions") => {
      const v = detail[k];
      st[k] = (st[k] ?? 0) + (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
    };
    add("playMs");
    add("moves");
    add("captures");
    add("promotions");
    if (outcome === "win" && detail.bot) {
      const b = st.bestBotWin;
      if (!b || (detail.bot.elo ?? -1) >= (b.elo ?? -1)) st.bestBotWin = { name: detail.bot.name, ...(detail.bot.elo !== undefined ? { elo: detail.bot.elo } : {}), gamemode: gamemode.name };
    }
    st.lastPlayed = Date.now();
    p.counted = [...p.counted.slice(-1999), gameId];
    await this.persist();
  }

  /** Id of the active profile without loading (null before the store was first read). */
  get activeId(): string | null {
    return this.data?.active ?? null;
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
