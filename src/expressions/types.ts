/**
 * Static types of the expression language (spec §6). The checker is *gradual*: `any` is
 * compatible with everything, and only definite mismatches are reported.
 */

export type ScalarTypeName =
  | "any"
  | "number"
  | "integer"
  | "boolean"
  | "string"
  | "null"
  | "coordinate"
  | "cell"
  | "piece"
  | "player"
  | "team"
  | "pieceType"
  | "state"
  | "event"
  | "object";

export type ExprType =
  | { t: ScalarTypeName }
  | { t: "list"; of: ExprType }
  | { t: "union"; of: ExprType[] };

export const T = {
  any: { t: "any" } as ExprType,
  number: { t: "number" } as ExprType,
  integer: { t: "integer" } as ExprType,
  boolean: { t: "boolean" } as ExprType,
  string: { t: "string" } as ExprType,
  null: { t: "null" } as ExprType,
  coordinate: { t: "coordinate" } as ExprType,
  cell: { t: "cell" } as ExprType,
  piece: { t: "piece" } as ExprType,
  player: { t: "player" } as ExprType,
  team: { t: "team" } as ExprType,
  pieceType: { t: "pieceType" } as ExprType,
  state: { t: "state" } as ExprType,
  event: { t: "event" } as ExprType,
  object: { t: "object" } as ExprType,
  list: (of: ExprType = { t: "any" }): ExprType => ({ t: "list", of }),
  union: (...of: ExprType[]): ExprType => ({ t: "union", of }),
  nullable: (of: ExprType): ExprType => normaliseType({ t: "union", of: [of, { t: "null" }] }),
};

/** Flattens nested unions and removes duplicate members. */
export function normaliseType(type: ExprType): ExprType {
  if (type.t !== "union") return type;
  const flat: ExprType[] = [];
  const visit = (t: ExprType) => {
    if (t.t === "union") t.of.forEach(visit);
    else if (!flat.some((x) => typeToString(x) === typeToString(t))) flat.push(t);
  };
  visit(type);
  if (flat.some((t) => t.t === "any")) return { t: "any" };
  return flat.length === 1 ? flat[0]! : { t: "union", of: flat };
}

/** The type without its null member (for "may be null" diagnostics). */
export function withoutNull(type: ExprType): ExprType {
  if (type.t !== "union") return type;
  const rest = type.of.filter((t) => t.t !== "null");
  return rest.length === 1 ? rest[0]! : normaliseType({ t: "union", of: rest });
}

/** Parses "integer", "list<piece>", "piece|null", "list<list<cell>>". */
export function parseType(text: string): ExprType {
  const s = text.trim();
  const parts = splitTopLevel(s, "|");
  if (parts.length > 1) return { t: "union", of: parts.map(parseType) };
  const m = /^list<(.+)>$/.exec(s);
  if (m) return { t: "list", of: parseType(m[1]!) };
  if (s === "direction") return T.coordinate;
  if (s === "list") return T.list();
  const scalars: ScalarTypeName[] = [
    "any", "number", "integer", "boolean", "string", "null", "coordinate", "cell", "piece",
    "player", "team", "pieceType", "state", "event", "object",
  ];
  if ((scalars as string[]).includes(s)) return { t: s as ScalarTypeName };
  throw new Error(`Unknown expression type "${text}"`);
}

function splitTopLevel(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "<") depth++;
    if (ch === ">") depth--;
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

export function typeToString(type: ExprType): string {
  if (type.t === "list") return `list<${typeToString(type.of)}>`;
  if (type.t === "union") return type.of.map(typeToString).join("|");
  return type.t;
}

/** Can a value of type `from` be used where `to` is expected? (gradual) */
export function isAssignable(from: ExprType, to: ExprType): boolean {
  if (from.t === "any" || to.t === "any") return true;
  if (from.t === "union") return from.of.every((t) => isAssignable(t, to));
  if (to.t === "union") return to.of.some((t) => isAssignable(from, t));
  if (from.t === to.t) {
    if (from.t === "list" && to.t === "list") return isAssignable(from.of, to.of);
    return true;
  }
  if (from.t === "integer" && to.t === "number") return true;
  // A list of numbers literal may serve as a coordinate (e.g. [1, 0]).
  if (from.t === "list" && to.t === "coordinate") return isAssignable(from.of, T.number);
  if (from.t === "coordinate" && to.t === "list") return isAssignable(T.integer, to.of);
  // References are compared/used by id: a string may stand in for a player/pieceType/cell id.
  if (from.t === "string" && ["player", "pieceType", "cell", "team"].includes(to.t)) return true;
  return false;
}

/** Could the two types ever hold equal values? Used to flag nonsense comparisons. */
export function isComparable(a: ExprType, b: ExprType): boolean {
  return isAssignable(a, b) || isAssignable(b, a);
}

export function isNumeric(t: ExprType): boolean {
  return isAssignable(t, T.number);
}

/** Result type of arithmetic: integer if both integer, otherwise number. */
export function arithmeticResult(types: ExprType[]): ExprType {
  if (types.every((t) => t.t === "integer")) return T.integer;
  // Gradual typing: unknown operands with otherwise-integer operands give an unknown result.
  if (types.some((t) => t.t === "any") && types.every((t) => t.t === "integer" || t.t === "any")) return T.any;
  return T.number;
}

export function elementType(t: ExprType): ExprType {
  if (t.t === "list") return t.of;
  if (t.t === "coordinate") return T.integer;
  return T.any;
}
