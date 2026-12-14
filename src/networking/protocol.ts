/**
 * Private multiplayer protocol (Phase 6B, spec §28). JSON messages over a Transport. Every
 * incoming message is checked here before anything else sees it: type, field types and sizes.
 */
import { NET_LIMITS } from "./codec.js";
import { activityOpOk, type ActivityOp, type ActivityView } from "./activity.js";
import type { GameOptions } from "../state/types.js";

export const PROTOCOL_VERSION = 2;

export interface ProfileCard {
  /** Persistent local identity of the player's profile (random, public; not a secret). */
  id?: string;
  name: string;
  /** Profile colour and a short line about the player. */
  color?: string;
  motto?: string;
  /** Emoji or small image data URL. */
  avatar: string;
  stats?: { games: number; wins: number; losses: number; draws: number };
}

export type SeatOccupant = { kind: "human"; participant: string } | { kind: "bot"; profile: string; elo?: number | "max"; label: string } | null;

/** How empty seats are filled with bots when a game starts. */
export interface AutofillConfig {
  /** off: empty seats block the start; default: one bot everywhere; random: random compatible bots. */
  mode: "off" | "default" | "random";
  profile: string;
  elo?: number | "max";
  /** Random mode: Elo range of the bots picked. */
  eloMin?: number;
  eloMax?: number;
}

export interface SeatView {
  player: string;
  name: string;
  color: string;
  team: string | null;
  occupant: SeatOccupant;
  /** Kept as it is when seats are shuffled. */
  locked?: boolean;
  /** A person may play it / a bot may play it (from the player definition). */
  human?: boolean;
  bot?: boolean;
}

export interface ParticipantView {
  id: string;
  profile: ProfileCard;
  ready: boolean;
  connected: boolean;
  host: boolean;
  /** Seats this participant plays (empty = spectator). */
  seats: string[];
  latencyMs?: number;
  /** Join order (host succession follows it). */
  order?: number;
  /** Can take over as host if the host leaves. */
  canHost?: boolean;
  /** Waiting for the host's approval. */
  pending?: boolean;
  content?: "ready" | "syncing";
}

export interface LobbySettings {
  gamemode: string;
  gamemodeName: string;
  gamemodeDescription: string;
  startingBoard: string;
  startingBoardName: string;
  clock: string | null;
  clockName: string;
  params: Record<string, unknown>;
  /** Hash of the rule snapshot guests need (content transfer). */
  contentHash: string | null;
  /** Gamemodes the host can switch to (id, name, description), for browsing in the lobby. */
  catalogue: { id: string; name: string; description: string }[];
  /** Options shared by everyone in the game (premoves and their clock cost, training aids). */
  options: GameOptions;
  /** Bots for empty seats. */
  autofill: AutofillConfig;
  /** Seats are shuffled when each game starts. */
  shuffleEachGame?: boolean;
}

export interface ChatLine {
  from: string;
  name: string;
  text: string;
  at: number;
  system?: boolean;
}

export interface LobbyView {
  /** Stable id of the lobby (saves and statistics; survives host changes). */
  lobbyId: string;
  name: string;
  hostId: string;
  /** Lobby code (shared with friends), when this participant may see it. */
  code?: string;
  /** Ways to reach the lobby (host's routes), for sharing. */
  share?: string[];
  locked: boolean;
  /** New players wait for the host's approval. */
  approval: boolean;
  /** Who takes over if the host leaves (participant ids in order). */
  succession: string[];
  /** Increases at every host change. */
  epoch: number;
  activity: ActivityView;
  participants: ParticipantView[];
  seats: SeatView[];
  settings: LobbySettings;
  phase: "lobby" | "game";
  gameId: string | null;
  gamesPlayed: number;
  chat: ChatLine[];
  /** Results of earlier games in this lobby. */
  results: { gameId: string; gamemodeName: string; summary: string }[];
}

export type MoveInputWire = string | { from: string; to: string; choice?: string };

/** What the next host needs to carry on (sent to the deputy only). Tokens only as hashes. */
export interface LobbyBackup {
  lobby: LobbyView;
  hostKey: string;
  code: string;
  codeIssuedAt: number;
  participants: { id: string; profile: ProfileCard; tokenHash: string; ready: boolean; order: number; contentHash: string | null }[];
  banned: { identities: string[]; tokenHashes: string[] };
  game: null | {
    gameId: string;
    contentHash: string;
    gamemode: string;
    startingBoard: string;
    seq: number;
    /** Full state (packed) when the game has no hidden information. */
    state?: string;
    /** Full state encrypted with a key held by another participant (games with hidden information). */
    sealed?: { iv: string; data: string };
    keyHolder?: string;
  };
}

/** Guest → host. */
export type GuestMessage =
  | { type: "hello"; v: number; code: string; token?: string; profile: ProfileCard; canHost?: boolean; epoch?: number }
  | { type: "ready"; ready: boolean }
  | { type: "chat"; text: string }
  | { type: "seat"; seat: string | null }
  | { type: "submit"; gameId: string; ply: number; input: MoveInputWire; thinkMs: number; premove?: boolean }
  | { type: "choice"; gameId: string; ply: number; value: unknown; thinkMs: number }
  | { type: "flag"; gameId: string; ply: number; thinkMs: number }
  | { type: "resign"; gameId: string; player: string }
  | { type: "draw"; gameId: string; player: string; op: "offer" | "accept" | "decline" | "claim" }
  | { type: "content-ok"; hash: string }
  | { type: "sync"; gameId: string }
  | { type: "ping"; t: number }
  | { type: "activity"; a: ActivityOp }
  /** Key holder → new host after a host change: unlocks the saved game. */
  | { type: "key"; gameId: string; key: string }
  | { type: "profile"; profile: ProfileCard }
  | { type: "leave" };

/** Host → guest. */
export type HostMessage =
  | { type: "welcome"; you: string; token: string; lobby: LobbyView }
  | { type: "lobby"; lobby: LobbyView }
  | { type: "chat"; line: ChatLine }
  | { type: "content-begin"; hash: string; chunks: number; bytes: number }
  | { type: "content-chunk"; hash: string; i: number; data: string }
  | { type: "game"; gameId: string; contentHash: string; gamemode: string; startingBoard: string; seq: number; state: string; turnElapsedMs: number; reason?: string; visuals?: { kind: string; data: Record<string, unknown>; ply?: number; seq?: number }[] }
  | { type: "refused"; gameId: string; ply: number; error: string }
  | { type: "error"; message: string }
  | { type: "pong"; t: number }
  | { type: "activity"; activity: ActivityView }
  | { type: "pending" }
  /** To the deputy: everything needed to take over. */
  | { type: "standby"; backup: LobbyBackup }
  /** To the key holder: the key of the current game's sealed backup. */
  | { type: "key"; gameId: string; key: string }
  /** Why the connection ends: kicked/banned/closed/refused/full/locked/version/moved (host transferred). */
  | { type: "bye"; reason: string; code?: "kicked" | "closed" | "refused" | "full" | "locked" | "version" | "moved" | "expired" | "stale"; to?: string };

const isStr = (v: unknown, max = 200): v is string => typeof v === "string" && v.length <= max;
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isIdish = (v: unknown) => isStr(v, 120) && /^[A-Za-z0-9_:\-/#.]*$/.test(v as string);

function profileOk(p: unknown): p is ProfileCard {
  if (!p || typeof p !== "object") return false;
  const x = p as ProfileCard;
  return isStr(x.name, NET_LIMITS.nameChars) && isStr(x.avatar, 300 * 1024) && (x.avatar.length < 16 || /^data:image\/(png|jpeg|gif|webp);base64,/.test(x.avatar)) && (x.id === undefined || isIdish(x.id)) && (x.color === undefined || isStr(x.color, 30)) && (x.motto === undefined || isStr(x.motto, 120));
}

function inputOk(i: unknown): i is MoveInputWire {
  if (typeof i === "string") return i.length <= 400;
  if (!i || typeof i !== "object") return false;
  const x = i as { from: unknown; to: unknown; choice?: unknown };
  return isIdish(x.from) && isIdish(x.to) && (x.choice === undefined || isStr(x.choice, 200));
}

/** Parses and checks a guest message; null when malformed (the host ignores it). */
export function parseGuestMessage(text: string): GuestMessage | null {
  if (typeof text !== "string" || text.length > NET_LIMITS.messageBytes) return null;
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!m || typeof m !== "object") return null;
  const ms = (v: unknown) => isNum(v) && v >= 0 && v < 1e9;
  const ply = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;
  switch (m.type) {
    case "hello":
      return m.v === PROTOCOL_VERSION && isStr(m.code, 40) && (m.token === undefined || isStr(m.token, 100)) && profileOk(m.profile) && (m.epoch === undefined || isNum(m.epoch)) ? (m as never) : null;
    case "ready":
      return typeof m.ready === "boolean" ? (m as never) : null;
    case "chat":
      return isStr(m.text, NET_LIMITS.chatChars) && m.text.trim() ? (m as never) : null;
    case "seat":
      return m.seat === null || isIdish(m.seat) ? (m as never) : null;
    case "submit":
      return isIdish(m.gameId) && ply(m.ply) && inputOk(m.input) && ms(m.thinkMs) && (m.premove === undefined || typeof m.premove === "boolean") ? (m as never) : null;
    case "choice":
      return isIdish(m.gameId) && ply(m.ply) && ms(m.thinkMs) && JSON.stringify(m.value ?? null).length < 2000 ? (m as never) : null;
    case "flag":
      return isIdish(m.gameId) && ply(m.ply) && ms(m.thinkMs) ? (m as never) : null;
    case "resign":
      return isIdish(m.gameId) && isIdish(m.player) ? (m as never) : null;
    case "draw":
      return isIdish(m.gameId) && isIdish(m.player) && ["offer", "accept", "decline", "claim"].includes(String(m.op)) ? (m as never) : null;
    case "content-ok":
      return isIdish(m.hash) ? (m as never) : null;
    case "sync":
      return isIdish(m.gameId) ? (m as never) : null;
    case "ping":
      return isNum(m.t) ? (m as never) : null;
    case "leave":
      return m as never;
    case "activity":
      return activityOpOk(m.a) ? (m as never) : null;
    case "key":
      return isIdish(m.gameId) && isStr(m.key, 200) ? (m as never) : null;
    case "profile":
      return profileOk(m.profile) ? (m as never) : null;
    default:
      return null;
  }
}

/** Parses a host message (guests trust the host they chose to join, but still bound sizes). */
export function parseHostMessage(text: string): HostMessage | null {
  if (typeof text !== "string" || text.length > NET_LIMITS.payloadBytes) return null;
  try {
    const m = JSON.parse(text) as HostMessage;
    return m && typeof m === "object" && typeof m.type === "string" ? m : null;
  } catch {
    return null;
  }
}
