/**
 * Move insights (review explanations): structured, serialisable findings about a move, produced by
 * detectors from the engine's lines (principal variations played out on copies of the game) and
 * from rule queries (threats, material values, royal pieces). Nothing is claimed that the position
 * or the engine's lines do not show; detectors that do not apply to a gamemode are skipped.
 */

export type InsightCategory = "result" | "tactic" | "material" | "strategy" | "endgame" | "opening" | "rules";

/** Which move a finding is about. */
export type InsightAbout = "played" | "best" | "reply" | "position";

export interface InsightArrow {
  from: string;
  to: string;
  /** good: the move's idea · bad: the opponent's punishment · info: other lines and relations. */
  tone?: "good" | "bad" | "info";
}

export interface Insight {
  /** Concept id, e.g. "fork", "pin", "hanging-piece", "isolated-pawn" (see CONCEPTS). */
  concept: string;
  /** Display name (pack concepts; built-in ones are named in CONCEPTS). */
  label?: string;
  category: InsightCategory;
  about: InsightAbout;
  /** One sentence, plain language (no evaluation numbers). */
  text: string;
  /** 0–100: how much it explains the move's quality (the summary uses the highest). */
  weight: number;
  /** Cells to highlight on the board. */
  cells?: string[];
  arrows?: InsightArrow[];
  /** Moves that show it (SAN), starting in the position before the move or after it. */
  line?: { from: "before" | "after"; moves: string[] };
}

export interface MoveExplanation {
  /** One or two short sentences for the review panel. */
  summary: string;
  insights: Insight[];
}

/** Features of a gamemode that decide which concepts apply. */
export interface GameFeatures {
  /** Some piece is royal (check, checkmate, king safety). */
  royal: boolean;
  twoPlayers: boolean;
  /** Pieces tagged "pawn" exist (pawn structure, passed pawns, promotion races). */
  pawns: boolean;
  /** A rectangular grid with files and ranks (coordinates) and players with a forward direction. */
  grid: boolean;
  /** Piece-type tags present in the game (rook, bishop, knight …). */
  tags: Set<string>;
}

/** Gamemode / pack configuration of the review (gamemode.review). */
export interface ReviewConfig {
  /** Concept ids that do not apply to this gamemode. */
  disable: string[];
  /** Concepts provided by content packs (definition kind review_concept). */
  concepts: PackConcept[];
}

export interface PackConcept {
  id: string;
  name: string;
  category: InsightCategory;
  /** When it applies to a move: every given criterion must hold. */
  when: { actionTags?: string[]; abilities?: string[]; pieceTypes?: string[]; pieceTags?: string[]; captures?: boolean; check?: boolean };
  /** Text; {piece}, {san}, {from}, {to} and {ability} are replaced. */
  text: string;
  weight?: number;
}
