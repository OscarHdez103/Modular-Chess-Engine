/**
 * The authoritative game state (docs/ARCHITECTURE.md §5). Plain JSON-serialisable data only.
 */
import type { JsonObject, JsonValue } from "../core/json.js";
import type { RngState } from "../core/rng.js";

export type PlayerId = string;
export type PieceId = string;
export type CellId = string;
export type TeamId = string;
export type Vars = Record<string, JsonValue>;

export interface EffectInstance {
  id: string;
  effect: string;
  source: string | null;
  appliedPly: number;
  appliedTurn: number;
  stacks: number;
  remaining: number | null;
  vars: Vars;
}

export interface CellState {
  exists: boolean;
  blocked: boolean;
  /** Temporarily inaccessible until this ply (exclusive); null = accessible. */
  inaccessibleUntilPly: number | null;
  /** Ply at which the current inaccessible period began (for gradual restoration looks). */
  inaccessibleFromPly?: number | null;
  terrain: string | null;
  tags: string[];
  owner: PlayerId | null;
  color: string;
  vars: Vars;
  effects: EffectInstance[];
  /** Portal destination (content reads it as $cell.portal). */
  portal: CellId | null;
  /** Only matching pieces may enter or pass. */
  occupancy: { types?: string[]; tags?: string[]; players?: string[] } | null;
}

export type PieceLocation = "board" | "reserve" | "captured" | "removed";

export interface PieceInstance {
  id: PieceId;
  type: string;
  owner: PlayerId | null;
  /** Display colour override; null = owner's piece colour. */
  color: string | null;
  location: PieceLocation;
  cell: CellId | null;
  /** Player holding the piece in reserve, or the capturer for captured pieces. */
  heldBy: PlayerId | null;
  previousCell: CellId | null;
  /** The cell the piece was first placed on (its "home"); absent in games saved before it existed. */
  startCell?: CellId | null;
  moveCount: number;
  captureCount: number;
  createdPly: number;
  /**
   * Type changes in order (promotions, transformations, a capture's reserveAs). The first entry's
   * `from` is the type the piece entered the game with; `cause` says what changed it when it was
   * not an ordinary transformation (e.g. "reserve").
   */
  transformations: { from: string; to: string; ply: number; cause?: string }[];
  vars: Vars;
  effects: EffectInstance[];
}

export type PlayerStatus = "active" | "eliminated" | "resigned" | "won" | "lost" | "drawn";

export interface PlayerState {
  id: PlayerId;
  definition: string;
  name: string;
  color: string;
  pieceColor: string;
  team: TeamId | null;
  forward: [number, number];
  right: [number, number];
  regions: Record<string, string>;
  controller: string;
  status: PlayerStatus;
  vars: Vars;
  effects: EffectInstance[];
  abilities: string[];
  /** Turns this player has started (own-turn counter, e.g. for ability cooldowns). */
  turnsTaken?: number;
}

export interface TeamState {
  id: TeamId;
  players: PlayerId[];
  vars: Vars;
  effects: EffectInstance[];
}

export type Relationship = "friendly" | "hostile" | "neutral" | "allied" | "temporarilyAllied" | "independent";

export interface ControlState {
  phase: string;
  currentPlayer: PlayerId | null;
  turnNumber: number;
  moveNumber: number;
  ply: number;
  actionsThisTurn: number;
  turnOrder: PlayerId[];
  pendingChoice: JsonValue | null;
  /** Control-definition-specific state (Phase 2 state machine). */
  machine: JsonObject;
}

export interface ActionRecord {
  ply: number;
  player: PlayerId | null;
  kind: string;
  data: JsonObject;
  /** Engine analysis of this action (move quality), added asynchronously after it was played. */
  analysis?: MoveAnalysis;
}

export interface MoveAnalysis {
  /** book · brilliant · great · best · excellent · good · forced · inaccuracy · mistake · blunder */
  quality: string;
  /** Centipawns lost against the engine's best action (≥ 0). */
  loss: number;
  /** Evaluation before / after, centipawns from the mover's view. */
  before: number;
  after: number;
  /** Key of the engine's preferred action. */
  best: string | null;
  /** The engine's preferred action in notation, and the search depth of the comparison. */
  bestSan?: string | null;
  depth?: number;
  /** Opening line name when the action is a book move. */
  book?: string | null;
  /** Concrete consequences shown by the engine's lines (material lost, forks, mates, missed wins). */
  notes?: string[];
  /** What the move does in chess terms (captures, threats, forks, development…). */
  does?: string[];
  /** What the engine's preferred move would have done (for moves that were not it). */
  bestDoes?: string[];
  /** Review explanation: a short summary and structured findings (engines/insight). */
  summary?: string;
  insights?: Array<{ concept: string; label?: string; category: string; about: string; text: string; weight: number; cells?: string[]; arrows?: { from: string; to: string; tone?: string }[]; line?: { from: string; moves: string[] } }>;
  /** The engine's better line from the position before the move, and its best reply line after it (SAN). */
  bestLine?: string[];
  replyLine?: string[];
  /** An error judged across two different searches, waiting for a deeper search to confirm it. */
  provisional?: boolean;
  /** Evidence the classification is based on (engine and search depths); a change re-classifies. */
  basis?: string;
  engine: string;
}

export interface GameResult {
  status: "won" | "drawn" | "aborted";
  winners: PlayerId[];
  losers: PlayerId[];
  reason: string;
}

export interface GameState {
  stateVersion: 1;
  snapshotHash: string;
  startingBoard: string;
  board: {
    boardId: string;
    cells: Record<CellId, CellState>;
    /** Runtime adjacency overrides "from|dx,dy" → target cell (null removes a static link). */
    links: Record<string, CellId | null>;
    /** Runtime region edits (cells added to / removed from named regions). */
    regionEdits: Record<string, { added: CellId[]; removed: CellId[] }>;
  };
  pieces: Record<PieceId, PieceInstance>;
  /** Index cell → piece on that cell. Maintained only through state mutations. */
  occupancy: Record<CellId, PieceId>;
  players: Record<PlayerId, PlayerState>;
  playerOrder: PlayerId[];
  teams: Record<TeamId, TeamState>;
  /** Overrides keyed "a>b" (relationship of a towards b). */
  relationships: Record<string, Relationship>;
  vars: {
    game: Vars;
    turn: Vars;
    pieceType: Record<string, Vars>;
    triggers: Record<string, Vars>;
    engine: Record<PlayerId, Vars>;
  };
  memo: Record<string, JsonValue>;
  /** Effects on the whole game. */
  effects: EffectInstance[];
  /** Rule entries / triggers switched off at runtime (key → false). */
  toggles: { rules: Record<string, boolean>; triggers: Record<string, boolean> };
  /** Gamemode parameter values chosen for this game ($params). */
  params: Record<string, JsonValue>;
  /** Ability usage bookkeeping: "<ability>|<owner or piece>" → uses / last turn used. */
  abilityUses: Record<string, { uses: number; /** Owner's own-turn index (turnsTaken) of the last use. */ lastTurn: number }>;
  control: ControlState;
  clocks: Record<string, JsonObject>;
  history: {
    actions: ActionRecord[];
    positionCounts: Record<string, number>;
    /** FEN of the starting position when the notation defines a FEN mapping (PGN export). */
    initialFen?: string | null;
  };
  rng: RngState;
  result: GameResult | null;
  counters: { piece: number; event: number; action: number; effect: number };
  flags: { sandbox: boolean; modified: boolean };
  /** Settings of this game shared by every player (premoves, takebacks, training aids). Absent in older games. */
  options?: GameOptions;
}

/** Game settings that affect play and are the same for everyone in a game (not personal preferences). */
export interface GameOptions {
  /** Premoves may be queued. */
  premoves: boolean;
  /** Milliseconds charged to the mover's clock when a premove is played. */
  premoveCostMs: number;
  /** Moves may be taken back (local games; online games never). */
  takebacks: boolean;
  /** Training aids during play; null = what the gamemode allows. */
  assistance: { evaluation: boolean; moveQuality: boolean; suggestions: boolean } | null;
  /**
   * Online games: aids shown live to spectators only (never to the players). null = spectators get
   * the same aids as the players. Missing = all on (old saves and settings).
   */
  spectatorAids?: { evaluation: boolean; moveQuality: boolean; suggestions: boolean } | null;
}
