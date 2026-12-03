export * from "./registry.js";
export * from "./primitives.js";

import { ConditionRegistry } from "./registry.js";
import { registerConditionPrimitives } from "./primitives.js";

export function createConditionRegistry(): ConditionRegistry {
  const r = new ConditionRegistry();
  registerConditionPrimitives(r);
  return r;
}
