/**
 * Composes bot seats for a game from the setup's controller choices: resolves each bot profile's
 * engine definition, checks compatibility against the actual session, and creates the provider
 * (built-in engine — in a worker where the platform offers one — or a UCI engine through the
 * platform's transport). Also picks the analysis engine (evaluation, move quality, rule requests).
 */
import type { ContentRegistry } from "../content/registry.js";
import type { JsonObject } from "../core/json.js";
import { botSettings, eloOffered, eloRange, strengthLabel, type Strength } from "../engines/bots.js";
import { engineCompatibility } from "../engines/compat.js";
import { FallbackEngine } from "../engines/fallback.js";
import { GenericEngine } from "../engines/generic.js";
import { makeSeat, type BotSeat } from "../engines/runner.js";
import type { EngineProvider } from "../engines/types.js";
import { UciEngine } from "../engines/uci.js";
import type { GameSession } from "../session/session.js";
import type { PlatformServices } from "./settings.js";

/** A non-human seat chosen in the setup screen. */
export interface BotChoice {
  profile: string;
  /** Target Elo (approximate) or "max". */
  elo?: number | "max";
}

export type EnginePlatform = Pick<PlatformServices, "uciTransport" | "uciSupport" | "genericEngine">;

export interface BotProfileInfo {
  id: string;
  name: string;
  icon: string;
  description: string;
  category: string;
  engine: JsonObject | undefined;
  def: JsonObject;
}

export function botProfiles(registry: ContentRegistry): BotProfileInfo[] {
  const order = ["engine", "challenge", "casual"];
  return registry
    .list("bot_profile")
    .map((e) => {
      const def = e.resolved as JsonObject;
      const engine = registry.get(String(def.engine ?? "")) as JsonObject | undefined;
      return { id: e.id, name: String(def.name ?? e.id), icon: String(def.icon ?? engine?.icon ?? "🤖"), description: String(def.description ?? ""), category: String(def.category ?? "engine"), engine, def };
    })
    .sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category) || (a.id.startsWith("standard:") ? 0 : 1) - (b.id.startsWith("standard:") ? 0 : 1));
}

/** How a profile's strength can be set in the setup screen. */
export function strengthControl(profile: JsonObject, engine: JsonObject | undefined): { kind: "elo"; min: number; max: number; engineMin: number; engineMax: number; default: number | "max" } | null {
  if (!engine || profile.adjustable === false) return null;
  const r = eloRange(engine);
  const o = eloOffered(engine);
  if (o) {
    const eng = r ?? o;
    const def = profile.targetElo !== undefined ? Number(profile.targetElo) : undefined;
    return { kind: "elo", min: o.min, max: o.max, engineMin: eng.min, engineMax: eng.max, default: profile.maxStrength === true || def === undefined ? "max" : def };
  }
  return null;
}

/** "Stockfish · 1800 Elo (target)" etc. */
export function botLabel(registry: ContentRegistry, c: BotChoice): string {
  const profile = registry.get(c.profile) as JsonObject | undefined;
  const engine = registry.get(String(profile?.engine ?? "")) as JsonObject | undefined;
  if (!profile || !engine) return c.profile;
  const label = profile.adjustable === false ? "" : strengthLabel(botSettings(engine, profile, strengthOf(c)));
  return label ? `${String(profile.name)} · ${label}` : String(profile.name);
}

export const strengthOf = (c: BotChoice): Strength => (c.elo !== undefined ? { elo: c.elo } : {});

/** Whether a bot profile can play this session; reasons are shown to the user when it cannot. */
export interface Availability {
  ok: boolean;
  /** full: the engine knows every rule; partial: it plays an approximation (moves validated, built-in engine as fallback). */
  level: "full" | "partial" | "none";
  reasons: string[];
  approximations: string[];
}

export function botAvailability(registry: ContentRegistry, profileId: string, session: GameSession | null, platform: EnginePlatform = {}): Availability {
  const profile = registry.get(profileId) as JsonObject | undefined;
  const engine = registry.get(String(profile?.engine ?? "")) as JsonObject | undefined;
  if (!profile || !engine) return { ok: false, level: "none", reasons: ["The bot's engine is not installed."], approximations: [] };
  const reasons: string[] = [];
  const gms = profile.compatibleGamemodes as string[] | undefined;
  if (session && gms?.length && !gms.includes(session.world.gamemode?.id as string)) reasons.push("This bot does not play this gamemode.");
  if (engine.provider === "uci") {
    const binary = String((engine.uci as JsonObject | undefined)?.binary ?? "");
    if (!platform.uciTransport) reasons.push("This platform cannot run external engines.");
    else {
      const why = platform.uciSupport?.(binary);
      if (why) reasons.push(why);
    }
  }
  const c = session ? engineCompatibility(engine, session) : null;
  if (c) reasons.push(...c.reasons);
  return { ok: reasons.length === 0, level: reasons.length ? "none" : (c?.level ?? "full"), reasons, approximations: c?.approximations ?? [] };
}

/** Engine resource limits from the settings (threads and hash for multi-threaded UCI builds). */
export interface EngineResources {
  threads?: number;
  hashMb?: number;
}

/**
 * The provider for an engine in this game. An engine with only partial compatibility is paired
 * with the built-in engine as fallback (its suggestions are validated; failures fall back).
 */
export function providerFor(registry: ContentRegistry, session: GameSession, engineId: string, engine: JsonObject, platform: EnginePlatform, resources: EngineResources = {}): EngineProvider {
  const p = createProvider(engineId, engine, platform, resources);
  if (engineCompatibility(engine, session).level !== "partial") return p;
  const gen = registry.get("standard:engine/generic") as JsonObject | undefined;
  return gen ? new FallbackEngine(engineId, p, createProvider("standard:engine/generic", gen, platform, resources)) : p;
}

export function createProvider(engineId: string, engine: JsonObject, platform: EnginePlatform, resources: EngineResources = {}): EngineProvider {
  if (engine.provider === "uci") {
    const uci = engine.uci as JsonObject;
    const opts = { ...((uci.options ?? {}) as JsonObject) };
    if (resources.threads && "Threads" in opts) opts.Threads = resources.threads;
    if (resources.hashMb) opts.Hash = resources.hashMb;
    return new UciEngine(engineId, { ...engine, uci: { ...uci, options: opts } }, platform.uciTransport!);
  }
  return platform.genericEngine?.(engineId, engine) ?? new GenericEngine(engineId, engine);
}

export function createSeats(registry: ContentRegistry, session: GameSession, choices: Record<string, BotChoice>, platform: EnginePlatform = {}, resources: EngineResources = {}, bookChoice?: string | null): Map<string, BotSeat> {
  const seats = new Map<string, BotSeat>();
  for (const [player, c] of Object.entries(choices)) {
    if (!session.state.players[player]) continue;
    const av = botAvailability(registry, c.profile, session, platform);
    if (!av.ok) throw new Error(`${String(registry.get(c.profile)?.name ?? c.profile)} cannot play here: ${av.reasons.join(" ")}`);
    let profile = registry.get(c.profile) as JsonObject;
    const o = profile.openings as { books?: string[]; useBooks?: boolean } | false | undefined;
    if (o !== false && o?.useBooks !== false) {
      const books = o?.books?.length ? o.books.map((b) => registry.get(b)).filter(Boolean) : applicableBooks(registry, session, bookChoice);
      profile = { ...profile, openings: { ...(o ?? {}), books } as never };
    }
    const engineId = String(profile.engine);
    const engine = registry.get(engineId) as JsonObject;
    const seat = makeSeat(player, engineId, engine, c.profile, profile, providerFor(registry, session, engineId, engine, platform, resources), strengthOf(c));
    seats.set(player, seat);
    // The bot's current strength is part of the game (engine-scope variables): rules can read and change it.
    const s = seat.settings;
    session.setEngineSettings(player, {
      ...(s.requestedElo !== undefined ? { targetElo: s.requestedElo } : s.maxStrength ? { targetElo: "max" } : {}),
    });
  }
  return seats;
}

/**
 * The analysis engine for a game: the gamemode's `analysisEngine` if set, else the strongest
 * compatible bundled engine (Stockfish → Fairy-Stockfish → built-in).
 */
export function analysisEngineFor(registry: ContentRegistry, session: GameSession, platform: EnginePlatform = {}, override?: string): { id: string; engine: JsonObject; level: "full" | "partial"; approximations: string[] } | null {
  // A chosen engine wins when it can run here and understands the game (fully or partly).
  if (override) {
    const c = analysisEngineChoices(registry, session, platform).find((x) => x.id === override);
    if (c) return { id: c.id, engine: c.engine, level: c.level, approximations: c.approximations };
  }
  const preferred = [String(session.world.gamemode?.analysisEngine ?? ""), "standard:engine/stockfish", "standard:engine/fairy_stockfish", "standard:engine/generic"].filter(Boolean);
  let partial: { id: string; engine: JsonObject; level: "partial"; approximations: string[] } | null = null;
  for (const id of preferred) {
    const engine = registry.get(id) as JsonObject | undefined;
    if (!engine) continue;
    if (engine.provider === "uci" && (!platform.uciTransport || platform.uciSupport?.(String((engine.uci as JsonObject).binary)))) continue;
    const c = engineCompatibility(engine, session);
    if (c.level === "full") {
      // A strong engine that understands every rule; a partial strong engine still beats the built-in search,
      // except that the built-in engine is exact — prefer an exact external engine, else the partial one.
      if (id === "standard:engine/generic" && partial) return partial;
      return { id, engine, level: "full", approximations: [] };
    }
    if (c.level === "partial" && !partial) partial = { id, engine, level: "partial", approximations: c.approximations };
  }
  return partial;
}

/** Engines that can analyse this game on this device (any level of compatibility but none). */
export function analysisEngineChoices(registry: ContentRegistry, session: GameSession, platform: EnginePlatform = {}): { id: string; name: string; engine: JsonObject; level: "full" | "partial"; approximations: string[] }[] {
  const out: { id: string; name: string; engine: JsonObject; level: "full" | "partial"; approximations: string[] }[] = [];
  for (const e of registry.list("engine")) {
    const engine = registry.get(e.id) as JsonObject | undefined;
    if (!engine) continue;
    if (engine.provider === "uci" && (!platform.uciTransport || platform.uciSupport?.(String((engine.uci as JsonObject).binary)))) continue;
    const c = engineCompatibility(engine, session);
    if (c.level === "full" || c.level === "partial") out.push({ id: e.id, name: String(engine.name ?? e.id), engine, level: c.level, approximations: c.level === "partial" ? c.approximations : [] });
  }
  return out;
}

/**
 * Opening books for the game's gamemode: those it lists (openingBooks), those that list it, and
 * those written for a gamemode with the same starting boards and rule sets (e.g. a copy of Standard
 * Chess with different assistance settings). Book moves are still checked against legal actions.
 */
/** Every opening book that fits the game, the default first (gamemode `openingBooks` order). */
export function availableBooks(registry: ContentRegistry, gm: JsonObject | undefined): JsonObject[] {
  if (!gm) return [];
  const gmId = String(gm.id ?? "");
  const sig = (g: JsonObject | undefined) => (g ? JSON.stringify([g.startingBoards, g.rulesets, g.board ?? null]) : "");
  const mine = sig(gm);
  const listed = new Set((gm.openingBooks as string[] | undefined) ?? []);
  const fits = (e: { id: string; raw: JsonObject }) => listed.has(e.id) || ((e.raw.gamemodes as string[] | undefined) ?? []).some((g) => g === gmId || sig(registry.get(g) as JsonObject | undefined) === mine);
  // Order: this gamemode's list, else the list of the gamemode it mirrors (same boards and rules).
  const order = (gm.openingBooks as string[] | undefined) ?? (registry.list("gamemode").map((e) => registry.get(e.id) as JsonObject | undefined).find((g) => g && g.id !== gmId && sig(g) === mine && Array.isArray(g.openingBooks))?.openingBooks as string[] | undefined) ?? [];
  const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  return registry
    .list("opening_book")
    .filter(fits)
    .sort((a, b) => rank(a.id) - rank(b.id))
    .map((e) => registry.get(e.id) as JsonObject);
}

/**
 * The opening book used in a game: the chosen one ("none" for no book), else the default — the
 * first available.
 */
export function applicableBooks(registry: ContentRegistry, session: GameSession, choice?: string | null): JsonObject[] {
  if (choice === "none") return [];
  const all = availableBooks(registry, session.world.gamemode as JsonObject | undefined);
  const chosen = choice ? all.find((b) => b.id === choice) : undefined;
  return chosen ? [chosen] : all.slice(0, 1);
}
