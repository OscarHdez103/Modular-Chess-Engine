/**
 * Reading and modifying scoped variables (spec §13): type checks, min/max (clamp or error),
 * read-only and derived variables, and the modify operations
 * set / add / subtract / multiply / divide / min / max / clamp / reset / toggle / append / remove.
 *
 * Writes go through the StateWriter (transactional). Each write returns a VariableChange record
 * which the caller turns into a `variable.changed` event.
 */
import { EngineError } from "../core/errors.js";
import { deepClone, type JsonValue } from "../core/json.js";
import type { ExprType } from "../expressions/types.js";
import { isRef, valuesEqual } from "../expressions/values.js";
import type { GameState, Vars } from "../state/types.js";
import type { StateWriter } from "../state/writer.js";
import type { VariableCatalog, VariableDecl, VariableScope } from "./catalog.js";

export type ModifyOperation = "set" | "add" | "subtract" | "multiply" | "divide" | "min" | "max" | "clamp" | "reset" | "toggle" | "append" | "remove";

export const MODIFY_OPERATIONS: readonly ModifyOperation[] = ["set", "add", "subtract", "multiply", "divide", "min", "max", "clamp", "reset", "toggle", "append", "remove"];

export interface VariableChange {
  scope: VariableScope;
  target: string | null;
  key: string;
  oldValue: JsonValue;
  newValue: JsonValue;
}

export class VariableError extends EngineError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super("variable.error", message, details);
  }
}

/** Owner key used for declaration lookup (piece type for piece scope, player id for player scope). */
export function declOwner(state: GameState, scope: VariableScope, target: string | null): string {
  if (scope === "piece" && target) return state.pieces[target]?.type ?? "";
  if (scope === "pieceType" && target) return target;
  if (scope === "player" && target) return target;
  return "";
}

/** The Vars container of a scope/target, creating lazily-allocated containers through the writer. */
export function container(state: GameState, scope: VariableScope, target: string | null, w?: StateWriter): Vars | undefined {
  const need = (what: string) => {
    if (!target) throw new VariableError(`A ${what} target is required for ${scope} variables.`);
    return target;
  };
  switch (scope) {
    case "game":
      return state.vars.game;
    case "turn":
      return state.vars.turn;
    case "player":
      return state.players[need("player")]?.vars;
    case "team":
      return state.teams[need("team")]?.vars;
    case "piece":
      return state.pieces[need("piece")]?.vars;
    case "cell":
      return state.board.cells[need("cell")]?.vars;
    case "pieceType":
    case "trigger":
    case "engine": {
      const bag = scope === "pieceType" ? state.vars.pieceType : scope === "trigger" ? state.vars.triggers : state.vars.engine;
      const t = need(scope);
      if (!bag[t] && w) w.set(bag, t, {});
      return bag[t];
    }
    default:
      throw new VariableError(`${scope} variables are not stored in the game state.`);
  }
}

export function valueMatchesType(value: unknown, type: ExprType): boolean {
  switch (type.t) {
    case "any":
    case "object":
      return true;
    case "null":
      return value === null;
    case "integer":
      return Number.isInteger(value);
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "string":
      return typeof value === "string";
    case "coordinate":
      return Array.isArray(value) && value.length === 2 && value.every(Number.isInteger);
    case "list":
      return Array.isArray(value) && value.every((v) => valueMatchesType(v, type.of));
    case "union":
      return type.of.some((t) => valueMatchesType(value, t));
    case "cell":
    case "piece":
    case "player":
    case "team":
    case "pieceType":
      return (isRef(value) && value.ref === type.t) || typeof value === "string" || value === null;
    default:
      return true;
  }
}

export function readVariable(catalog: VariableCatalog, state: GameState, scope: VariableScope, key: string, target: string | null): JsonValue {
  const decl = catalog.lookup(scope, key, declOwner(state, scope, target));
  const c = container(state, scope, target);
  if (c && key in c) return c[key]!;
  if (decl) return deepClone(decl.default) as JsonValue;
  throw new VariableError(`Unknown ${scope} variable "${key}"${target ? ` on ${target}` : ""}. Declare it before use.`, { scope, key, target });
}

/**
 * Applies a modify operation. `operand` is already evaluated. Throws VariableError for
 * read-only/derived variables, type mismatches and out-of-range values with bounds "error".
 */
export function modifyVariable(
  catalog: VariableCatalog,
  w: StateWriter,
  scope: VariableScope,
  key: string,
  target: string | null,
  op: ModifyOperation,
  operand: unknown,
  opts: { bypassReadOnly?: boolean } = {},
): VariableChange {
  const state = w.state;
  const decl = catalog.lookup(scope, key, declOwner(state, scope, target));
  if (!decl) throw new VariableError(`Cannot modify undeclared ${scope} variable "${key}".`, { scope, key, target });
  if (decl.derived !== undefined) throw new VariableError(`Variable "${key}" is derived (computed) and cannot be modified.`);
  if (decl.readOnly && !opts.bypassReadOnly) throw new VariableError(`Variable "${key}" is read-only.`);
  const c = container(state, scope, target, w);
  if (!c) throw new VariableError(`No ${scope} "${target}" exists.`);
  const old = (key in c ? c[key] : deepClone(decl.default)) as JsonValue;
  let next = computeNext(decl, op, old, operand);
  next = applyBounds(decl, next);
  if (!valueMatchesType(next, decl.type)) {
    throw new VariableError(`Variable "${key}" expects ${decl.typeText} but would receive ${JSON.stringify(next)}.`);
  }
  if (decl.type.t === "integer" && typeof next === "number" && !Number.isInteger(next)) {
    throw new VariableError(`Variable "${key}" is an integer; ${op} produced ${next}. Use "round" in the operand.`);
  }
  w.set(c, key, deepClone(next) as JsonValue);
  return { scope, target, key, oldValue: old, newValue: next as JsonValue };
}

function computeNext(decl: VariableDecl, op: ModifyOperation, old: JsonValue, operand: unknown): unknown {
  const n = (v: unknown, what: string) => {
    if (typeof v !== "number") throw new VariableError(`${op} on "${decl.key}" needs a numeric ${what}.`);
    return v;
  };
  switch (op) {
    case "set":
      return operand;
    case "reset":
      return deepClone(decl.default);
    case "add":
      return n(old, "value") + n(operand, "operand");
    case "subtract":
      return n(old, "value") - n(operand, "operand");
    case "multiply":
      return n(old, "value") * n(operand, "operand");
    case "divide": {
      const d = n(operand, "operand");
      if (d === 0) throw new VariableError(`Division by zero modifying "${decl.key}".`);
      return n(old, "value") / d;
    }
    case "min":
      return Math.min(n(old, "value"), n(operand, "operand"));
    case "max":
      return Math.max(n(old, "value"), n(operand, "operand"));
    case "clamp": {
      const o = operand as { min?: number; max?: number };
      return Math.min(o.max ?? Infinity, Math.max(o.min ?? -Infinity, n(old, "value")));
    }
    case "toggle":
      if (typeof old !== "boolean") throw new VariableError(`toggle needs a boolean variable ("${decl.key}").`);
      return !old;
    case "append":
      if (!Array.isArray(old)) throw new VariableError(`append needs a list variable ("${decl.key}").`);
      return [...old, operand];
    case "remove":
      if (!Array.isArray(old)) throw new VariableError(`remove needs a list variable ("${decl.key}").`);
      return old.filter((x) => !valuesEqual(x, operand));
  }
}

function applyBounds(decl: VariableDecl, v: unknown): unknown {
  if (typeof v !== "number") return v;
  const lo = decl.min ?? -Infinity;
  const hi = decl.max ?? Infinity;
  if (v >= lo && v <= hi) return v;
  if (decl.bounds === "error") throw new VariableError(`Variable "${decl.key}" must stay within [${decl.min ?? "-∞"}, ${decl.max ?? "∞"}] (got ${v}).`);
  return Math.min(hi, Math.max(lo, v));
}
