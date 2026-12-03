export * from "./types.js";
export * from "./values.js";
export * from "./syntax.js";
export * from "./registry.js";
export * from "./evaluator.js";
export * from "./checker.js";
export * from "./catalog.js";
export { CORE_OPERATORS, registerCoreOperators } from "./operators.js";
export { GAME_OPERATORS } from "./operators-game.js";

import { OperatorRegistry } from "./registry.js";
import { registerCoreOperators } from "./operators.js";
import { GAME_OPERATORS } from "./operators-game.js";

/** A registry pre-loaded with all built-in operators. */
export function createOperatorRegistry(): OperatorRegistry {
  const r = new OperatorRegistry();
  registerCoreOperators(r);
  for (const op of GAME_OPERATORS) r.register(op);
  return r;
}
