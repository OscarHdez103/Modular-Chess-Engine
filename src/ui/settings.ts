/** Persistent interface settings (spec §39) and the platform services the UI relies on. */
import type { KeyValueStore } from "../persistence/store.js";
import type { LanBridge } from "../networking/routes.js";
import type { ContentFileSystem } from "../content/fs.js";
import type { ContentSource } from "../content/loader.js";
import type { JsonObject } from "../core/json.js";
import type { EngineProvider, UciTransportFactory } from "../engines/types.js";
import type { PieceSet } from "./pieces.js";
import type { SoundSet } from "./sound.js";
import { DEFAULT_GAME_OPTIONS, type GameOptions } from "../session/options.js";

export interface Settings {
  theme: string;
  pieceSet: PieceSet;
  soundVolume: number;
  muted: boolean;
  soundSet: SoundSet;
  musicVolume: number;
  animationMs: number;
  reducedMotion: boolean;
  /** Visuals from content (particles, pop-ups, projectiles, coin flips…): all, calm (no particles or motion, pop-ups and highlights only) or off (a short message instead). */
  visualEffects: "full" | "calm" | "off";
  showLegalMoves: boolean;
  showCoordinates: boolean;
  showLastMove: boolean;
  showCheck: boolean;
  premoves: boolean;
  /** Game options last used when setting up a game (remembered for the next one; the game's own copy is what applies). */
  lastGameOptions: GameOptions;
  autoQueen: boolean;
  /** Board rotation in degrees (0, 90, 180, 270) applied on top of the viewing player's side. */
  boardRotation: number;
  autoFlip: boolean;
  boardSize: number;
  uiScale: number;
  arrowColors: string[];
  highlightColors: string[];
  keyboardShortcuts: boolean;
  language: string;
  engineThreads: number;
  engineMemoryMb: number;
  /** Background analysis: evaluation bar and move-quality marks. */
  engineAnalysis: boolean;
  showEvaluation: boolean;
  /** Move-quality marks (move list and the moved piece). */
  showMoveQuality: boolean;
  /** Engine best-move arrows (0 = off, up to 3 ranked moves). */
  bestMoveArrows: number;
  autosave: boolean;
  debug: boolean;
  lowTimeSeconds: number;
  /** Game-panel messages disappear after the next move or after this many seconds (0 = only on a move). */
  noticeSeconds: number;
  /**
   * Connection helpers for games with friends (STUN/TURN servers), one per line:
   * "stun:host:port" or "turn:host:port username password". Empty by default: none is used.
   */
  iceServers: string;
  /** Optional signalling relay (ws:// or wss://) for joining lobbies across the internet by code. Empty = none. */
  relayUrl: string;
  /** Engine for analysis and review; "" = the strongest compatible one, chosen automatically. */
  analysisEngine: string;
  /** Use the project's online service (joining by code over the internet). */
  onlineService: boolean;
  /** Content packs switched off on the Content Packs screen (ids). */
  disabledPacks: string[];
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "standard:theme/green",
  pieceSet: "vector",
  soundVolume: 0.6,
  muted: false,
  soundSet: "classic",
  musicVolume: 0.4,
  animationMs: 160,
  reducedMotion: false,
  visualEffects: "full",
  showLegalMoves: true,
  showCoordinates: true,
  showLastMove: true,
  showCheck: true,
  premoves: true,
  lastGameOptions: { ...DEFAULT_GAME_OPTIONS },
  autoQueen: false,
  boardRotation: 0,
  autoFlip: false,
  boardSize: 640,
  uiScale: 1,
  arrowColors: [],
  highlightColors: [],
  keyboardShortcuts: true,
  language: "en",
  engineThreads: 2,
  engineMemoryMb: 64,
  engineAnalysis: true,
  showEvaluation: true,
  showMoveQuality: true,
  bestMoveArrows: 1,
  autosave: true,
  debug: false,
  lowTimeSeconds: 10,
  noticeSeconds: 6,
  iceServers: "",
  relayUrl: "",
  analysisEngine: "",
  onlineService: true,
  disabledPacks: [],
};

export function normaliseSettings(raw: unknown): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS };
  if (raw && typeof raw === "object") {
    for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
      const v = (raw as Record<string, unknown>)[k];
      if (v !== undefined && typeof v === typeof DEFAULT_SETTINGS[k] && Array.isArray(v) === Array.isArray(DEFAULT_SETTINGS[k])) (out as unknown as Record<string, unknown>)[k] = v;
    }
  }
  return out;
}

/** What a platform (web build, Electron) provides to the interface. */
export interface PlatformServices {
  name: "web" | "desktop";
  loadSettings(): Promise<unknown>;
  saveSettings(s: Settings): Promise<void>;
  /** Content sources: protected built-ins plus the user's packs. */
  contentSources(): Promise<ContentSource[]>;
  /** The user's custom content (writable; the editor saves here), once contentSources() ran. */
  customContent?: () => ContentFileSystem | null;
  /** Reads the user's custom content again from storage (detects changes made outside the app). */
  refreshCustomContent?: () => Promise<Record<string, string>>;
  /** Shows a content file in the system file manager (desktop only). */
  revealFile?: (builtin: boolean, path: string) => void;
  /** Bundled documentation files (name → markdown). */
  documentation(): Promise<Record<string, string>>;
  /** Starts a bundled UCI engine (e.g. Stockfish) for the engine layer, where the platform can. */
  uciTransport?: UciTransportFactory;
  /** Why a bundled UCI build cannot run here (null = it can). */
  uciSupport?: (binary: string) => string | null;
  /** The built-in engine off the interface thread (a worker), where the platform can. */
  genericEngine?: (id: string, def: JsonObject) => EngineProvider;
  /** Local data: saved games, history and profiles (desktop: files; browser: IndexedDB). */
  storage?: KeyValueStore;
  /** Lobby hosting and discovery on the local network (desktop). */
  lan?: LanBridge;
  /** Exit the application, where applicable. */
  exit?: () => void;
}
