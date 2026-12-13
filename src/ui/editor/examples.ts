/**
 * Parameter examples for the editor: a small valid value for every parameter of an operation,
 * condition, action, rule, trigger, movement or other primitive, built from its schema (explicit
 * `examples`/`default`/`enum` first, then the parameter's type and name). Used in the type
 * pickers ("e.g." column, "All parameters" example) and beside fields ("e.g." chips that insert).
 */
import type { OperatorSpec, ParamSpec } from "../../expressions/registry.js";
import { typeToString } from "../../expressions/types.js";

type Schema = Record<string, unknown>;

/** By parameter name, when the name's usual meaning fits the type: a value reading naturally in standard content. */
const BY_NAME: [RegExp, (type: string) => unknown][] = [
  [/^(owner|player|forPlayer|winner|loser|by)$/i, (t) => (fits(t, "player") ? "$player" : undefined)],
  [/^(piece|movingPiece|attacker|victim|target|by)$/i, (t) => (fits(t, "piece") ? "$piece" : undefined)],
  [/^(cell|from|to|destination|origin|through|square)$/i, (t) => (t === "cell" ? CELL("e4") : t === "string" ? "e4" : t === "list<cell>" ? CELLS : undefined)],
  [/^(cells)$/i, (t) => (t === "list<cell>" ? CELLS : t === "array" ? ["e4", "d5"] : undefined)],
  [/^(region)$/i, (t) => (fits(t, "string") ? "promotion" : undefined)],
  [/^(tag)$/i, (t) => (fits(t, "string") ? "royal" : undefined)],
  [/^(tags)$/i, (t) => (t === "array" || t === "list<string>" ? ["pawn"] : undefined)],
  [/^(probability|chance)$/i, (t) => (fits(t, "number") ? 0.5 : undefined)],
  [/^(min)$/i, (t) => (fits(t, "integer") || fits(t, "number") ? 1 : undefined)],
  [/^(max)$/i, (t) => (fits(t, "integer") || fits(t, "number") ? 6 : undefined)],
  [/^(key|name|variable)$/i, (t) => (fits(t, "string") ? "score" : undefined)],
  [/^(scope)$/i, (t) => (fits(t, "string") ? "player" : undefined)],
  [/^(message|text|label|title|prompt|reason)$/i, (t) => (fits(t, "string") ? "Well played!" : undefined)],
  [/^(as|storeAs)$/i, (t) => (fits(t, "string") ? "p" : undefined)],
  [/^(list|items|pieces)$/i, (t) => (t === "list<piece>" || t === "list<any>" || t === "any" ? "$owner.pieces" : undefined)],
];
/** The parameter accepts values of `want` (exact, or any). */
const fits = (t: string, want: string) => t === want || t === "any";

/** A cell in an expression ("e4" is a plain string there). */
const CELL = (id: string) => ({ op: "cell", id });
/** A list of cells in an expression. */
const CELLS = { op: "regionCells", region: "center" };

const REF_DEFAULTS: Record<string, string> = { piece: "standard:piece/queen", board: "standard:board/classic", player: "standard:player/white", gamemode: "standard:gamemode/classic", starting_board: "standard:starting_board/classic", control: "standard:control/alternating_turns", condition: "standard:condition/insufficient_material" };
let refResolver: ((kind: string) => string | undefined) | null = null;
/** Lets examples name real definitions of a kind (the editor passes the loaded content). */
export function setExampleRefs(f: ((kind: string) => string | undefined) | null): void {
  refResolver = f;
}
/** The id an example should reference: from the standard pack if possible, then the examples pack. */
export function preferredRef(entries: { id: string; packId: string }[]): string | undefined {
  return (entries.find((e) => e.packId === "standard") ?? entries.find((e) => e.packId === "examples") ?? entries[0])?.id;
}
let contextNames: ((context: string) => string[]) | null = null;
/** Lets examples of fields evaluated in another context (x-context) use that context's bindings. */
export function setExampleContexts(f: ((context: string) => string[]) | null): void {
  contextNames = f;
}
const refExample = (kind: string): string => REF_DEFAULTS[kind] ?? refResolver?.(kind) ?? `standard:${kind}/…`;

/** Example by expression type ("integer", "player|null", "list<piece>", "player|list<player>", …). */
export function exampleOfType(type: string, name = ""): unknown {
  const alts = type.split("|").filter((x) => x !== "null");
  const t = alts.length === 1 ? alts[0]! : alts.find((x) => !x.startsWith("list<")) ?? alts[0] ?? "any";
  for (const [re, f] of BY_NAME) if (re.test(name)) { const v = f(t); if (v !== undefined) return v; }
  if (t === "boolean") return true;
  if (t === "integer") return 2;
  if (t === "number") return 0.5;
  if (t === "string") return "text";
  if (t === "player") return "$player";
  if (t === "piece") return "$piece";
  if (t === "cell") return CELL("e4");
  if (t === "coordinate") return [4, 3];
  if (t === "pieceType") return { op: "pieceType", id: "standard:piece/queen" };
  if (t.startsWith("list<")) {
    const inner = t.slice(5, -1);
    if (inner === "piece") return "$owner.pieces";
    if (inner === "cell") return CELLS;
    if (inner === "player") return "$state.players";
    if (inner === "integer" || inner === "number") return [1, 2, 3];
    return [exampleOfType(inner)];
  }
  return 1;
}

/** Example of a JSON-schema field (definitions, conditions, actions, rules, movement, …). */
export function exampleOfSchema(s: Schema | undefined, name = ""): unknown {
  if (!s) return undefined;
  const xc = s["x-context"] as string | undefined;
  if (xc && contextNames) return adaptExample(exampleOfSchemaIn(s, name), contextNames(xc));
  return exampleOfSchemaIn(s, name);
}

function exampleOfSchemaIn(s: Schema, name: string): unknown {
  const ex = s.examples as unknown[] | undefined;
  if (Array.isArray(ex) && ex.length) return ex[0];
  if (s.const !== undefined) return s.const;
  if (s.default !== undefined) return s.default;
  if (Array.isArray(s.enum) && s.enum.length) return s.enum[0];
  const ref = s["x-ref"] as { kind?: string } | undefined;
  if (ref?.kind) return refExample(ref.kind);
  if (s["x-condition"] !== undefined) return { type: "pieceCount", owner: "$player", pieceType: "standard:piece/queen", operator: "greaterOrEqual", value: 1 };
  if (s["x-expression"] !== undefined) return exampleOfType(String(s["x-expression"] || "any"), name);
  if (s["x-primitive"] === "region") return { type: "rank", rank: 8 };
  if (s["x-primitive"] === "action") return { type: "showMessage", message: "Well played!" };
  if (s["x-primitive"] === "movement") return { type: "leap", vectors: [[1, 2]] };
  const any = (s.anyOf ?? s.oneOf) as Schema[] | undefined;
  if (any?.length) return exampleOfSchema(any.find((x) => x.type !== "null") ?? any[0], name);
  const t = Array.isArray(s.type) ? (s.type as string[]).find((x) => x !== "null") : (s.type as string | undefined);
  if (t === "object") {
    const props = (s.properties ?? {}) as Record<string, Schema>;
    const req = new Set((s.required as string[] | undefined) ?? []);
    const out: Record<string, unknown> = {};
    for (const [k, p] of Object.entries(props)) if (req.has(k)) out[k] = exampleOfSchema(p, k);
    return out;
  }
  if (t === "array") {
    const named = BY_NAME.find(([re]) => re.test(name))?.[1]("array");
    if (Array.isArray(named)) return named;
    const items = s.items as Schema | undefined;
    // Pairs of integers (vectors, coordinates): a knight-like [1, 2].
    if (items?.type === "integer" && s.minItems === 2) return [1, 2];
    const item = exampleOfSchema(items, name.replace(/s$/, ""));
    if (item === undefined) return [];
    return Array.from({ length: Math.max(1, Number(s.minItems ?? 1)) }, () => structuredClone(item));
  }
  if (t === "boolean" || t === "integer" || t === "number" || t === "string") {
    const v = exampleOfType(t, name);
    if (t === "integer" && typeof s.minimum === "number" && typeof v === "number" && v < s.minimum) return s.minimum;
    return v;
  }
  return undefined;
}

/** Example of one operation parameter. */
export function exampleOfParam(name: string, p: ParamSpec): unknown {
  if (p.kind === "literal") {
    if (p.default !== undefined) return p.default;
    if (p.refKind) return refExample(p.refKind.split("|")[0]!);
    return exampleOfSchema(p.schema, name);
  }
  if (p.kind === "exprList") return [exampleOfType(typeToString(p.type), name), exampleOfType(typeToString(p.type), name)];
  if (p.kind === "body") return { op: "eq", args: ["$item.type", "standard:piece/pawn"] };
  return exampleOfType(typeToString(p.type), name);
}

/** An operation with every parameter filled in (starting from its own example, when it has one). */
export function fullOpExample(spec: OperatorSpec): Record<string, unknown> {
  const out: Record<string, unknown> = { ...((spec.example as Record<string, unknown> | undefined) ?? {}), op: spec.op };
  for (const [k, p] of Object.entries(spec.params)) {
    if (out[k] !== undefined) continue;
    const v = exampleOfParam(k, p);
    if (v !== undefined) out[k] = v;
  }
  // A body refers to the element by the name the operation binds.
  for (const [k, p] of Object.entries(spec.params)) if (p.kind === "body" && typeof out.as === "string" && out.as !== "item") out[k] = JSON.parse(JSON.stringify(out[k]).replace(/\$item\b/g, `$${out.as}`));
  return out;
}

/** A primitive (condition, action, rule, movement, …) with every parameter filled in. */
export function fullSchemaExample(type: string, schema: Schema): Record<string, unknown> {
  const out: Record<string, unknown> = { type };
  for (const [k, p] of Object.entries((schema.properties ?? {}) as Record<string, Schema>)) {
    if (k === "type" || k === "comment" || k === "onFailure") continue;
    const v = exampleOfSchema(p, k);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** A primitive with only its required parameters filled in. */
export function minimalSchemaExample(type: string, schema: Schema): Record<string, unknown> {
  const out: Record<string, unknown> = { type };
  for (const k of (schema.required as string[] | undefined) ?? []) if (k !== "type") out[k] = exampleOfSchema(((schema.properties ?? {}) as Record<string, Schema>)[k], k);
  return out;
}

/** Short text of an example value. */
export const showExample = (v: unknown): string => (typeof v === "string" ? JSON.stringify(v) : JSON.stringify(v));

/** Stand-ins for bindings an example uses, when the place it goes does not bind them. */
const STAND_INS: Record<string, string[]> = {
  $player: ["$owner", "$lastPlayer", "$actingPlayer"],
  $owner: ["$player", "$piece.owner"],
  $piece: ["$movingPiece", "$occupant", "$created"],
};

/**
 * Rewrites an example's bindings to ones available where it will be inserted (e.g. "$player" →
 * "$owner" inside a movement rule). `names` are the visible bindings, with or without "$".
 */
export function adaptExample<T>(value: T, names: string[] | null | undefined): T {
  if (!names?.length) return value;
  const have = new Set(names.map((n) => (n.startsWith("$") ? n : `$${n}`)));
  const swap = (b: string): string => {
    if (have.has(b)) return b;
    for (const alt of STAND_INS[b] ?? []) if (have.has(alt.split(".")[0]!)) return alt;
    return b;
  };
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return v.replace(/^\$[A-Za-z_]+/, (m) => swap(m));
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}
