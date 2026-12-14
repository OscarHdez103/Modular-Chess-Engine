/**
 * Movement generation types. Movement is geometric / pseudo-legal (spec §20 levels 1–3 and the
 * premove level 5): full legality (royal safety, filters, …) is decided by src/rules.
 */
import type { Vec } from "../board/topology.js";
import type { OccupantRelation } from "../state/relations.js";
import type { CellId, PieceId } from "../state/types.js";

/**
 * moves    – pseudo-legal candidates
 * threats  – cells the piece attacks (occupancy of the destination ignored)
 * premoves – cells the piece could move to if the position changed (blockers and occupancy ignored)
 */
export type GenerationMode = "moves" | "threats" | "premoves";

export type CaptureOutcome = "remove" | "reserve" | "convert";

export interface PartnerMove {
  pieceId: PieceId;
  from: CellId;
  to: CellId;
}

export interface MoveCandidate {
  pieceId: PieceId;
  /** Rule `id` (or "rule<index>"). */
  ruleId: string;
  /** Globally unique rule key: "<source definition>#<rule id>". */
  ruleKey: string;
  ruleIndex: number;
  ruleType: string;
  from: CellId;
  /** Destination (for relocate=false: the targeted cell; the piece stays on `from`). */
  to: CellId;
  path: CellId[];
  steps: number;
  vector: Vec;
  captures: PieceId[];
  captureOutcome: CaptureOutcome;
  /** Type taken by pieces this move puts into a reserve (absent = unchanged). */
  captureReserveAs?: ReserveAs;
  occupant: PieceId | null;
  occupantRelation: OccupantRelation | null;
  /** False: the piece does not move (e.g. captures from a distance). */
  relocate: boolean;
  /** Other pieces moving with this one (castling). */
  partners: PartnerMove[];
  /** Intermediate cells of multi-stage movement. */
  stages: CellId[];
  tags: string[];
  consumesTurn: boolean;
  mandatory: boolean;
  /** Choices the player makes with a move of this rule (raw specs; see movement schema "choices"). */
  choices: MoveChoiceSpec[] | null;
  /** Notation override (e.g. "O-O"). */
  notation: string | null;
  /** How a player chooses this move on the board (see MoveInteraction); absent = an ordinary click or drag. */
  interaction?: MoveInteraction;
  /** Actions executed with the move (from the rule's onExecute). */
  onExecute: unknown[] | null;
}

export interface DestinationRule {
  empty: boolean;
  enemy: boolean;
  friendly: boolean;
  neutral: boolean;
}

export interface PathRule {
  jumpMissingCells: boolean;
  passThrough: PassThrough;
  screens: { count: number; relations: OccupantRelation[] } | null;
}

/**
 * Pieces a movement may pass through (continue beyond): by relation, limited by count (fixed or
 * computed) and by a filter (types, tags, a condition on the passed piece).
 */
export interface PassThrough {
  friendly: boolean;
  enemy: boolean;
  neutral: boolean;
  /** Pieces that must have been passed before a destination counts (integer or expression). */
  min?: unknown;
  /** Most pieces the movement may pass (integer or expression). */
  max?: unknown;
  /** Only these pieces can be passed. */
  pieces?: { types?: string[]; tags?: string[]; notTags?: string[]; condition?: unknown };
}

/**
 * Which type a piece captured into a reserve takes: "current" (unchanged), "original" (the type it
 * had before its first transformation, e.g. a promoted queen returns as a pawn) or an expression
 * giving a piece type (bindings: $capturedPiece, $capturingPiece, $player).
 */
export type ReserveAs = "current" | "original" | { expression: unknown };

export type CaptureRule =
  | { target: "none" }
  | { target: "destination"; required: boolean; outcome: CaptureOutcome; reserveAs?: ReserveAs }
  | { target: "path"; relations: OccupantRelation[]; required: boolean; outcome: CaptureOutcome; reserveAs?: ReserveAs }
  | { target: "offset"; offset: Vec; frame: "absolute" | "relative"; relations: OccupantRelation[]; required: boolean; outcome: CaptureOutcome; reserveAs?: ReserveAs };

/**
 * How a move (or ability) is chosen on the board: "primary" — an ordinary click/drag on the target
 * (default); "secondary" — a right-click (or long-press / the hint button on touch screens) on the
 * target, so it can share a target with an ordinary move (a sniper's shot vs its capture);
 * "self" — a right-click / long-press on the piece itself (abilities without a target).
 */
export interface MoveInteraction {
  input: "primary" | "secondary" | "self";
  label?: string;
  hint?: string;
  icon?: string;
}

/** A movement rule after defaults are applied. */
export interface CompiledRule {
  interaction?: MoveInteraction;
  index: number;
  id: string;
  key: string;
  source: string;
  type: string;
  frame: "absolute" | "relative";
  vectors: Vec[];
  minSteps: unknown;
  maxSteps: unknown;
  /** Added to maxSteps by effects (movement range modifiers). */
  maxStepsDelta: number;
  /** Absolute cap on ray length from effects (movementRange.max), if any. */
  maxStepsCap?: number;
  destination: DestinationRule;
  path: PathRule;
  capture: CaptureRule;
  relocate: boolean;
  threatens: boolean;
  when: unknown;
  enabledWhen: unknown;
  tags: string[];
  consumesTurn: boolean;
  mandatory: boolean;
  choices: MoveChoiceSpec[] | null;
  notation: string | null;
  onExecute: unknown[] | null;
  /** True if the rule has no dynamic parts (enables fast attack detection). */
  simple: boolean;
  raw: Record<string, unknown>;
  /** Per-orientation absolute vector cache. */
  absCache: Map<string, Vec[]>;
}

/** A choice made with a move: a value from `options` (or computed by `optionsFrom`). */
export interface MoveChoiceSpec {
  key: string;
  prompt?: string;
  options?: { value: string | number | boolean; label?: string }[];
  optionsFrom?: unknown;
}
