/**
 * Configurable safety limits (spec §16, §37). Every potentially unbounded computation driven by
 * content is bounded by one of these. Exceeding a limit raises LimitExceededError, which the
 * caller turns into a diagnostic and (for game actions) a transaction rollback.
 */
export interface Limits {
  /** Max operator evaluations in one top-level expression evaluation. */
  expressionSteps: number;
  /** Max nested reusable-expression calls. */
  expressionCallDepth: number;
  /** Max elements in any list produced by an expression. */
  collectionSize: number;
  /** Max steps a ray may take (also bounded by revisiting a cell on wrapped boards). */
  rayLength: number;
  /** Max cells on a board (including potential cells of expanding boards). */
  boardCells: number;
  /** Max nested event depth. */
  eventDepth: number;
  /** Max events emitted during a single root action. */
  eventsPerRootAction: number;
  /** Max handler/trigger activations during a single root action. */
  handlerActivationsPerRootAction: number;
  /** Max iterations of a bounded loop action. */
  loopIterations: number;
  /** Max movement candidates generated for one piece. */
  candidatesPerPiece: number;
}

export const DEFAULT_LIMITS: Readonly<Limits> = Object.freeze({
  expressionSteps: 100_000,
  expressionCallDepth: 32,
  collectionSize: 10_000,
  rayLength: 1_024,
  boardCells: 16_384,
  eventDepth: 32,
  eventsPerRootAction: 5_000,
  handlerActivationsPerRootAction: 5_000,
  loopIterations: 1_000,
  candidatesPerPiece: 10_000,
});

export function makeLimits(overrides: Partial<Limits> = {}): Limits {
  return { ...DEFAULT_LIMITS, ...overrides };
}
