export * from "./types.js";
export * from "./piece-ops.js";
export * from "./executor.js";
export * from "./primitives.js";

import { ActionRegistry } from "./executor.js";
import { registerActionPrimitives } from "./primitives.js";

export function createActionRegistry(): ActionRegistry {
  const r = new ActionRegistry();
  registerActionPrimitives(r);
  return r;
}
