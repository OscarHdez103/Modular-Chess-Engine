/**
 * Action registry and executor.
 *
 * - Every action runs inside a writer savepoint. `onFailure: "abort"` (default) propagates the
 *   error so the enclosing root action rolls back completely (spec §17 transactional);
 *   `"skip"` rolls back only that action and continues.
 * - Nesting depth and loop iterations are bounded by Limits (spec §16, §37).
 * - Expressions in actions are effectful: randomness is drawn from the authoritative RNG at the
 *   moment the action executes (spec §7 "when an action is committed / when a trigger fires").
 */
import { LimitExceededError } from "../core/errors.js";
import { isPlainObject } from "../core/json.js";
import { makeRef } from "../expressions/values.js";
import { ActionError, type ActionHost, type ActionPrimitive, type ActionRunContext } from "./types.js";

export class ActionRegistry {
  private readonly prims = new Map<string, ActionPrimitive>();
  register(p: ActionPrimitive): void {
    if (this.prims.has(p.type)) throw new Error(`Action "${p.type}" already registered`);
    this.prims.set(p.type, p);
  }
  get(type: string): ActionPrimitive | undefined {
    return this.prims.get(type);
  }
  list(): ActionPrimitive[] {
    return [...this.prims.values()].sort((a, b) => a.type.localeCompare(b.type));
  }
}

export interface ActionLogEntry {
  type: string;
  ok: boolean;
  error?: string;
  depth: number;
}

export class ActionExecutor {
  /** Diagnostic trail of the most recent root execution (debugging, spec §32 "why an action failed"). */
  readonly trail: ActionLogEntry[] = [];

  constructor(private readonly registry: ActionRegistry) {}

  /** Runs a list (or single) of actions as one transaction. Throws on abort (state rolled back). */
  execute(host: ActionHost, actions: unknown, bindings: Record<string, unknown>): void {
    this.trail.length = 0;
    host.writer.transaction(() => this.runList(host, actions, { ...defaultBindings(host), ...bindings }, 0));
  }

  private runList(host: ActionHost, actions: unknown, parentBindings: Record<string, unknown>, depth: number): void {
    if (actions === undefined || actions === null) return;
    const list = Array.isArray(actions) ? actions : [actions];
    const scope = { ...parentBindings };
    const limits = host.world.limits;
    if (depth > limits.eventDepth) throw new LimitExceededError("actionDepth", depth, limits.eventDepth);
    for (const raw of list) {
      const node = normalise(raw);
      const prim = this.registry.get(String(node.type));
      if (!prim) throw new ActionError(`Unknown action type "${String(node.type)}"`, String(node.type));
      const policy = node.onFailure === "skip" ? "skip" : "abort";
      const ctx = this.context(host, scope, depth, prim.type);
      try {
        host.writer.transaction(() => prim.execute(node, ctx));
        this.trail.push({ type: prim.type, ok: true, depth });
      } catch (e) {
        this.trail.push({ type: prim.type, ok: false, error: (e as Error).message, depth });
        if (policy === "abort" || e instanceof LimitExceededError) throw e;
      }
    }
  }

  private context(host: ActionHost, scope: Record<string, unknown>, depth: number, type: string): ActionRunContext {
    const world = host.world;
    const self = this;
    return {
      host,
      get bindings() {
        return scope;
      },
      depth,
      eval(expr, extra) {
        return host.writer.withRng((rng) => world.evaluator(host.state, { purity: "effectful", writer: host.writer, rng }).evaluate(expr, extra ? { ...scope, ...extra } : scope));
      },
      test(condition, extra) {
        if (condition === undefined) return true;
        const expr = world.expandCondition(condition);
        return world.evaluator(host.state, { purity: "pure" }).evaluate(expr, extra ? { ...scope, ...extra } : scope) === true;
      },
      run(actions, extra) {
        self.runList(host, actions, extra ? { ...scope, ...extra } : scope, depth + 1);
      },
      setBinding(name, value) {
        scope[name] = value;
      },
      fail(message): never {
        throw new ActionError(`${type}: ${message}`, type);
      },
    };
  }
}

function normalise(raw: unknown): Record<string, unknown> {
  if (typeof raw === "string") return { type: "call", action: raw };
  if (!isPlainObject(raw)) throw new ActionError(`An action must be an object with a "type" (got ${JSON.stringify(raw)})`, "?");
  return raw;
}

export function defaultBindings(host: ActionHost): Record<string, unknown> {
  const cp = host.state.control.currentPlayer;
  return {
    state: makeRef("state", "state"),
    params: host.state.params,
    player: cp ? makeRef("player", cp) : null,
    actingPlayer: cp ? makeRef("player", cp) : null,
  };
}
