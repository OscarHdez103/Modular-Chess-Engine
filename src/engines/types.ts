/**
 * Engine-provider interface (spec §26). Providers analyse a position of an authoritative
 * GameSession and return ranked action keys; they never change game state. Bots (bot profiles,
 * spec §27) decide which ranked action to play, and the session validates it like any input.
 */
import type { GameSession } from "../session/session.js";

export interface SearchLimits {
  depth?: number;
  timeMs?: number;
  nodes?: number;
}

/** A ranked action. Scores are centipawns from the requesting player's perspective. */
export interface RankedAction {
  key: string;
  score: number;
  /** Moves to mate (positive: the player mates; negative: gets mated), when known. */
  mate?: number | null;
  /** Predicted continuation in SAN, starting with this action (when the provider reports one). */
  pv?: string[];
  /** Depth this line was searched to (multi-PV lines can differ). */
  depth?: number;
}

export interface SearchRequest {
  /** Authoritative session; providers read it (or fork it) and must not mutate it. */
  session: GameSession;
  player: string;
  limits: SearchLimits;
  /** How many ranked actions are wanted (providers may return fewer, or all). */
  multiPV: number;
  targetElo?: number;
  /** Generic-engine evaluation weights (bot profile overrides). */
  evaluation?: Record<string, unknown>;
  /** Only these root actions are considered (per-candidate-group searches). */
  restrictTo?: string[];
  signal: AbortSignal;
  /**
   * Progressive results: called as the search deepens (each completed depth, throttled) with the
   * lines found so far. The final result is still the promise's value.
   */
  onProgress?(partial: SearchResult): void;
}

export interface SearchResult {
  ranked: RankedAction[];
  depth: number;
  nodes: number;
  provider: string;
  /**
   * The move the engine itself chose ("bestmove"). With native strength limiting (UCI_Elo / Skill
   * Level) the engine deliberately picks a weaker move than its top-scored line — that choice IS
   * the calibrated strength, so bots must play it rather than the highest-scored line.
   */
  best?: string;
  /** The engine played/analysed an approximation of the rules (partial compatibility). */
  approximate?: boolean;
  /** A fallback engine answered because the primary one could not. */
  fallback?: string;
}

export interface EngineProvider {
  readonly id: string;
  analyse(req: SearchRequest): Promise<SearchResult>;
  dispose(): void;
}

/** Line-based UCI channel to an external engine (worker, child process…), provided by the platform. */
export interface UciTransport {
  send(command: string): void;
  /** Writes a file into the engine's virtual file system (Fairy-Stockfish variants.ini). */
  writeFile?(path: string, content: string): void;
  onLine(listener: (line: string) => void): void;
  terminate(): void;
}
export type UciTransportFactory = (binary: string) => UciTransport;

/** Centipawn value used for mate scores (MATE − plies to mate). */
export const MATE = 100_000;

export class EngineAbortedError extends Error {
  constructor() {
    super("Engine search was cancelled");
    this.name = "EngineAbortedError";
  }
}
