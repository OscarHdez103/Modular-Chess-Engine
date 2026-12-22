/**
 * Saved games and replays: the extended game format (docs/guides/saves-and-sharing.md).
 *
 * A saved game is self-contained: the immutable rule snapshot it was played with (definitions and
 * inlined assets), the initial state, the current state (variables, effects, clocks, RNG, pending
 * choices, trigger state, toggles, action history with canonical keys and choice answers…) and
 * presentation data (annotations, seats). It keeps working after its packs change, are disabled or
 * deleted. Loading treats the file as untrusted: sizes are bounded, structure is checked, and the
 * history is replayed from the initial state to confirm the stored state (tampering or content that
 * no longer reproduces the game is reported).
 *
 * The same serialization is the base for Phase 6B session transfer (host → guests).
 */
import type { RuleSnapshot } from "../content/snapshot.js";
import type { JsonValue } from "../core/json.js";
import { resumeSession, type Runtime } from "../runtime/bootstrap.js";
import type { GameSession } from "../session/session.js";
import type { GameState } from "../state/types.js";

export const GAME_FORMAT = "modular-chess/game";
export const GAME_FORMAT_VERSION = 1;

/** Bounds for untrusted files. */
export const SAVE_LIMITS = { maxBytes: 32 * 1024 * 1024, maxDefinitions: 5000, maxActions: 20000, maxPieces: 4096, maxPlayers: 64 };

export type SaveKind = "manual" | "autosave" | "finished" | "imported" | "study";

/** An analysis-playground study: the tree of lines tried (keys + notation, comments). */
export interface StudyRecord {
  nodes: { id: string; parent: string | null; key: string; san: string; children: string[]; comment?: string }[];
  current: string[];
  /** Players the engine played for in the study. */
  engines?: Record<string, JsonValue>;
}

/** Summary shown in lists (kept small; stored next to the game). */
export interface SaveMeta {
  id: string;
  name: string;
  kind: SaveKind;
  createdAt: number;
  updatedAt: number;
  gamemode: string;
  gamemodeName: string;
  startingBoard: string;
  players: { id: string; name: string; color: string; controller: string }[];
  /** "1-0", "½-½", "Black won (checkmate)"… or null while the game goes on. */
  result: string | null;
  plies: number;
  /** Local profile the game belongs to (each profile has its own saves, history and Continue). */
  profile?: string;
  /** Time spent playing so far (statistics; pauses are not counted). */
  playMs?: number;
  /** Short position text for previews (FEN where the gamemode has one). */
  preview?: string;
  tags?: string[];
}

/** How each seat was controlled (bot choices by player; absent = human). Bots are re-created on load. */
export type SeatConfig = Record<string, JsonValue>;

export interface SavedGame {
  format: typeof GAME_FORMAT;
  version: number;
  meta: SaveMeta;
  content: { snapshot: RuleSnapshot; gamemode: string; startingBoard: string };
  initial: GameState;
  state: GameState;
  /** Seat controllers ("human", "bot:<profile>@<strength>", …) and the setup that started the game. */
  setup: { controllers: SeatConfig; seed: string; params: Record<string, JsonValue>; clock: string | null; fen?: string | null };
  /** Comments keyed by position index (after that many actions). */
  annotations: Record<string, string>;
  /** Positions as seen by an online player (games with hidden information, tag "view"). */
  views?: GameState[];
  /** Analysis-playground study (kind "study"): every line tried. */
  study?: StudyRecord;
}

export interface SerializeOptions {
  id?: string;
  name?: string;
  kind?: SaveKind;
  createdAt?: number;
  profile?: string;
  playMs?: number;
  controllers?: SeatConfig;
  seed?: string;
  clock?: string | null;
  fen?: string | null;
  annotations?: Map<number, string> | Record<string, string>;
  tags?: string[];
  /** Positions seen so far (online view saves). */
  views?: GameState[];
  study?: StudyRecord;
}

/** Unique-id suffix (not game randomness: ids never influence play). */
export function randomSuffix(): string {
  const a = new Uint32Array(1);
  globalThis.crypto.getRandomValues(a);
  return a[0]!.toString(36);
}

export function newSaveId(): string {
  return `g${Date.now().toString(36)}${randomSuffix()}`;
}

/** Text describing a result for lists. */
export function resultText(state: GameState): string | null {
  const r = state.result;
  if (!r) return null;
  if (r.status === "drawn") return `Draw (${r.reason})`;
  if (r.status === "won") return `${r.winners.map((w) => state.players[w]?.name ?? w).join(", ")} won (${r.reason})`;
  return `Ended (${r.reason})`;
}

/**
 * Serializes a game. `initial` is the starting state (for replays and verification). Running clocks
 * are stored paused at the moment of saving.
 */
export function serializeGame(session: GameSession, initial: GameState, o: SerializeOptions = {}): SavedGame {
  const state = structuredClone(session.state);
  const meta = (state.clocks._meta ?? {}) as { paused?: boolean };
  if (session.clocks.enabled() && !state.result) {
    // Freeze every running clock at its current reading.
    const now = session.now();
    for (const [k, e] of Object.entries(state.clocks)) {
      const c = e as { active?: boolean; lastUpdate?: number; remainingMs?: number; turnElapsedMs?: number };
      if (k === "_meta" || !c.active || typeof c.lastUpdate !== "number" || meta.paused) continue;
      const spent = Math.max(0, now - c.lastUpdate);
      if (typeof c.remainingMs === "number") c.remainingMs -= spent;
      if (typeof c.turnElapsedMs === "number") c.turnElapsedMs += spent;
      c.lastUpdate = now;
    }
  }
  const w = session.world;
  const now = Date.now();
  const ann = o.annotations instanceof Map ? Object.fromEntries([...o.annotations].map(([k, v]) => [String(k), v])) : (o.annotations ?? {});
  let preview: string | undefined;
  try {
    preview = session.currentFen() ?? undefined;
  } catch {
    preview = undefined;
  }
  return {
    format: GAME_FORMAT,
    version: GAME_FORMAT_VERSION,
    meta: {
      id: o.id ?? newSaveId(),
      name: o.name ?? `${String(w.gamemode?.name ?? "Game")} — ${new Date(now).toLocaleString()}`,
      kind: o.kind ?? (state.result ? "finished" : "manual"),
      createdAt: o.createdAt ?? now,
      updatedAt: now,
      gamemode: String(w.gamemode?.id ?? ""),
      gamemodeName: String(w.gamemode?.name ?? "Game"),
      startingBoard: w.startingBoardId,
      players: state.playerOrder.map((id) => ({ id, name: state.players[id]!.name, color: String(state.players[id]!.pieceColor ?? "#888"), controller: o.controllers?.[id] ? `bot:${String((o.controllers[id] as { profile?: string }).profile ?? "")}` : state.players[id]!.controller === "automation" ? "automation" : "human" })),
      result: resultText(state),
      plies: state.history.actions.length,
      ...(o.profile ? { profile: o.profile } : {}),
      ...(o.playMs ? { playMs: Math.round(o.playMs) } : {}),
      ...(preview ? { preview } : {}),
      ...(o.tags ? { tags: o.tags } : {}),
    },
    content: { snapshot: w.snapshot, gamemode: String(w.gamemode?.id ?? ""), startingBoard: w.startingBoardId },
    initial: structuredClone(initial),
    state,
    setup: { controllers: o.controllers ?? {}, seed: o.seed ?? "", params: state.params, clock: o.clock ?? null, ...(o.fen !== undefined ? { fen: o.fen } : {}) },
    annotations: ann,
    ...(o.views ? { views: o.views.map((v) => structuredClone(v)) } : {}),
    ...(o.study ? { study: structuredClone(o.study) } : {}),
  };
}

export class SaveFormatError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Parses and structurally checks an untrusted saved game (no content is executed here). */
export function parseSavedGame(text: string): SavedGame {
  if (text.length > SAVE_LIMITS.maxBytes) throw new SaveFormatError(`The file is too large (${Math.round(text.length / 1048576)} MB; at most ${SAVE_LIMITS.maxBytes / 1048576} MB).`);
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (e) {
    throw new SaveFormatError(`Not a saved game (invalid JSON: ${(e as Error).message})`);
  }
  if (!isObj(v) || v.format !== GAME_FORMAT) throw new SaveFormatError(`Not a saved game (expected format "${GAME_FORMAT}")`);
  if (typeof v.version !== "number" || v.version > GAME_FORMAT_VERSION) throw new SaveFormatError(`Saved with a newer version of the format (${String(v.version)}); update the application.`);
  const c = v.content;
  if (!isObj(c) || !isObj(c.snapshot) || !isObj((c.snapshot as Record<string, unknown>).definitions) || typeof c.gamemode !== "string" || typeof c.startingBoard !== "string") throw new SaveFormatError("The saved game has no rule snapshot");
  const defs = (c.snapshot as { definitions: Record<string, unknown> }).definitions;
  if (Object.keys(defs).length > SAVE_LIMITS.maxDefinitions) throw new SaveFormatError("Too many definitions in the saved game");
  for (const [id, d] of Object.entries(defs)) if (!isObj(d) || !/^[a-z][a-z0-9_]*:[a-z_]+\/[A-Za-z0-9_\-/]+$/.test(id)) throw new SaveFormatError(`Invalid definition "${id.slice(0, 80)}" in the saved game`);
  if (!defs[c.gamemode] || !defs[c.startingBoard]) throw new SaveFormatError("The saved game's gamemode or starting board is missing from its snapshot");
  for (const key of ["initial", "state"] as const) {
    const st = v[key];
    if (!isObj(st) || !isObj(st.pieces) || !Array.isArray(st.playerOrder) || !isObj(st.history) || !Array.isArray((st.history as { actions?: unknown }).actions)) throw new SaveFormatError(`The saved game's ${key} state is incomplete`);
    if (Object.keys(st.pieces).length > SAVE_LIMITS.maxPieces || (st.playerOrder as unknown[]).length > SAVE_LIMITS.maxPlayers) throw new SaveFormatError("The saved game is too large");
    if (((st.history as { actions: unknown[] }).actions).length > SAVE_LIMITS.maxActions) throw new SaveFormatError("The saved game has too many actions");
  }
  if (!isObj(v.meta)) throw new SaveFormatError("The saved game has no description");
  const g = v as unknown as SavedGame;
  g.annotations = isObj(v.annotations) ? (v.annotations as Record<string, string>) : {};
  g.setup = isObj(v.setup) ? (v.setup as SavedGame["setup"]) : { controllers: {}, seed: "", params: {}, clock: null };
  return g;
}

export interface RestoredGame {
  session: GameSession;
  /** The position after each recorded action (index 0 = start), from replaying the history. */
  history: GameState[];
  /** A fresh session at the start of the game (for replays, branches and analysis). */
  replay: () => GameSession;
  /** The stored state matched the replayed history. */
  verified: boolean;
  problems: string[];
}

/** The parts of a state that must be identical after replaying (clock readings excluded). */
function comparable(st: GameState): string {
  const { clocks: _c, ...rest } = structuredClone(st) as GameState & Record<string, unknown>;
  void _c;
  // Engine move-quality notes are added after the fact; they are not part of the position.
  for (const a of (rest.history as GameState["history"]).actions) delete a.analysis;
  // Event numbering depends on how many events a session records (logging options), not on the game.
  const counters = rest.counters as Record<string, unknown> | undefined;
  if (counters) delete counters.event;
  return JSON.stringify(rest, Object.keys(flatKeys(rest)).sort());
}
function flatKeys(o: unknown, out: Record<string, true> = {}): Record<string, true> {
  if (Array.isArray(o)) o.forEach((x) => flatKeys(x, out));
  else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) (out[k] = true, flatKeys(v, out));
  return out;
}

/**
 * Restores a saved game with its own rule snapshot (independent of installed packs). The history
 * is replayed from the initial state; when it reproduces the stored state the game continues from
 * it, otherwise from the replayed position (the stored one is not trusted) and the problems are
 * reported.
 */
export function restoreGame(runtime: Runtime, g: SavedGame): RestoredGame {
  const { snapshot, gamemode, startingBoard } = g.content;
  const fresh = () => resumeSession(runtime, snapshot, gamemode, startingBoard, structuredClone(g.initial));
  const problems: string[] = [];
  const r = fresh();
  const history: GameState[] = [structuredClone(r.state)];
  const records = g.state.history.actions;
  for (let i = 0; i < records.length; i++) {
    // The last action may still wait for its choice (saved during the promotion dialog).
    const out = r.replayRecord(records[i]!, { allowPending: i === records.length - 1 });
    if (!out.ok) {
      problems.push(`Action ${i + 1} (${records[i]!.data.san ?? records[i]!.data.key}) could not be replayed: ${out.error ?? "illegal"}`);
      break;
    }
    history.push(structuredClone(r.state));
  }
  const replayedAll = history.length === records.length + 1;
  const verified = replayedAll && comparable(r.state) === comparable(g.state);
  // An online player's own view of a game with hidden information cannot be replayed (moves it
  // could not see are masked): its stored positions are what it saw, and are used as they are.
  const view = g.meta.tags?.includes("view") === true;
  if (view) {
    problems.length = 0;
    history.length = 0;
    history.push(...(g.views ?? []).map((v) => structuredClone(v)));
    if (!history.length) history.push(structuredClone(g.state));
  } else if (replayedAll && !verified) problems.push("The stored position differs from what its moves produce; the replayed position is used.");
  // Continue from the stored state when it is confirmed (keeps exact clock readings), else from the replay.
  const session = fresh();
  session.restoreState(verified || view ? g.state : r.state);
  if (verified) history[history.length - 1] = structuredClone(session.state);
  return { session, history, replay: () => fresh(), verified, problems };
}
