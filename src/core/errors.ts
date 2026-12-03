/** Error types thrown by the runtime. All carry a stable code for diagnostics. */

export class EngineError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "EngineError";
  }
}

/** Thrown when a configured safety limit (spec §37) is exceeded. */
export class LimitExceededError extends EngineError {
  constructor(limit: string, value: number, max: number) {
    super("limit.exceeded", `Safety limit "${limit}" exceeded (${value} > ${max}).`, { limit, value, max });
    this.name = "LimitExceededError";
  }
}

export class ExpressionError extends EngineError {
  constructor(message: string, readonly path: string = "", details: Record<string, unknown> = {}) {
    super("expression.error", path ? `${message} (at ${path})` : message, details);
    this.name = "ExpressionError";
  }
}

export class StateError extends EngineError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super("state.error", message, details);
    this.name = "StateError";
  }
}
