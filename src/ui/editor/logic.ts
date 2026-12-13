/**
 * Logic helpers for the editor: what every context binding means, which bindings a field can
 * use, the fields of each value type (for `$piece.moveCount` style paths), and human-readable
 * summaries of expressions, conditions, actions, triggers, effects, abilities and rule sets.
 * Summaries are derived from the JSON itself, so they always describe what will run.
 */
import { FIELD_CATALOG } from "../../expressions/catalog.js";
import { typeToString, type ExprType } from "../../expressions/types.js";
import type { ContentExtensions } from "../../content/extensions.js";
import type { JsonObject } from "../../core/json.js";

/** What each binding name represents (shown in autocomplete and the bindings help). */
export const BINDING_DOCS: Record<string, string> = {
  state: "The whole game: turn, phase, variables, players (e.g. $state.turnNumber).",
  params: "The gamemode's setup parameters chosen before the game (e.g. $params.timeLimit).",
  player: "The player concerned: the acting player, or the player of the event.",
  owner: "The owner of $piece.",
  actingPlayer: "The player who performed the action that caused this.",
  affectedPlayer: "The player affected, e.g. the owner of a captured piece.",
  lastPlayer: "The player who acted last.",
  piece: "The piece concerned: the moving piece, the piece of the event or the piece with this effect/ability.",
  movingPiece: "The piece being moved.",
  capturedPiece: "The piece that was captured (the victim).",
  capturingPiece: "The piece that captured.",
  source: "The piece that caused this (e.g. the owner of an effect).",
  created: "The piece that was just created.",
  cell: "The cell concerned (e.g. where a capture happened).",
  origin: "The cell the move started from.",
  destination: "The cell the move goes to.",
  from: "The move's start cell.",
  to: "The move's target cell.",
  path: "The cells passed through (excluding origin and destination).",
  captured: "All pieces captured by the action.",
  tags: "Tags of the action (e.g. castling, promotion).",
  action: "The action being performed (kind, from, to, captures…).",
  event: "The event itself: $event.type, $event.timing and every payload field.",
  move: "The move record.",
  effect: "The effect instance (its duration, data).",
  target: "The chosen target of an ability.",
  targets: "All chosen targets of an ability (by name).",
  candidate: "The candidate move a bot or filter is evaluating.",
  choice: "The option a player chose.",
  item: "The current element inside a loop (forEach, map, filter).",
  index: "The position of $item in the loop (0-based).",
  trigger: "The trigger that is running.",
  result: "The result of the previous step.",
  analysis: "Engine analysis (bot profiles).",
  steps: "How many steps the movement has taken.",
  vector: "The movement vector [right, forward].",
  occupant: "The piece on the destination cell, if any.",
  assignment: "The placement assignment being built.",
  order: "The turn order (player ids).",
  cells: "A list of cells.",
  opponents: "The other players still in the game (end conditions: the opponents of $player).",
  winners: "The players who won (game.ended).",
  losers: "The players who lost (game.ended).",
  reason: "Why it happened, e.g. checkmate, stalemate, timeout, resignation.",
  status: "How the game ended: won, drawn or aborted.",
  remainingPlayers: "The players still in the game after an elimination.",
  checkers: "The pieces giving check.",
  turnNumber: "The turn number.",
  ply: "The number of actions played so far.",
};

/** Common names people try, and the binding that holds that value. */
export const BINDING_ALIASES: Record<string, string> = {
  victim: "capturedPiece", killed: "capturedPiece", taken: "capturedPiece", prey: "capturedPiece",
  attacker: "capturingPiece", killer: "capturingPiece", capturer: "capturingPiece",
  mover: "movingPiece", self: "piece", me: "piece", target: "target", square: "cell",
  start: "origin", end: "destination", current: "player", currentPlayer: "player", opponent: "affectedPlayer",
};

/** Where a context is used (the x-context names of schemas). */
export const CONTEXT_DOCS: Record<string, string> = {
  condition: "conditions of triggers, abilities and rules",
  endCondition: "end conditions and draw claims ($player is the player to act, $lastPlayer moved last, $opponents are the others)",
  trigger: "a trigger's conditions and actions (its event's payload plus $state, $params, $player, $event)",
  action: "actions (evaluated when the action runs; may use random values)",
  movement: "movement rule conditions (evaluated per candidate move)",
  capture: "the type a captured piece takes in a reserve ($capturedPiece, $capturingPiece, $player)",
  pieceStatic: "per-piece movement parameters (evaluated once per piece)",
  pieceAppearance: "how a piece is drawn (indicators; evaluated after every action)",
  initialization: "initial values (evaluated once when the game starts)",
  derivedVariable: "derived variables (recomputed from other values)",
  bot: "bot settings (evaluated during the bot's turn)",
  move: "move filters",
  generator: "placement generators",
  static: "constant values",
};

export interface BindingInfo {
  name: string;
  type: string;
  description: string;
  /** From the trigger's event payload. */
  fromEvent?: boolean;
}

/** Bindings available in a context (plus the event payload of a trigger). */
export function bindingsFor(ext: ContentExtensions, context: string | undefined, eventPayload?: Record<string, string>): BindingInfo[] {
  // Inside a trigger only the trigger basics and its event's payload are bound.
  const ctx = eventPayload && (!context || context === "condition" || context === "action") ? ext.context("trigger") : context ? ext.context(context) : undefined;
  const base = ctx?.bindings ?? ext.context("condition")?.bindings ?? {};
  const out: BindingInfo[] = [];
  const seen = new Set<string>();
  for (const [name, t] of Object.entries(eventPayload ?? {})) {
    if (name === "turnNumber" || name === "ply") continue;
    out.push({ name, type: t, description: `${BINDING_DOCS[name] ?? "Event payload field."} (from the event)`, fromEvent: true });
    seen.add(name);
  }
  for (const [name, t] of Object.entries(base)) {
    if (seen.has(name)) continue;
    out.push({ name, type: typeToString(t as ExprType), description: BINDING_DOCS[name] ?? "" });
  }
  return out;
}

/** Fields of a value type, for path completion ("piece" → moveCount, owner, …). */
export function fieldsOf(type: string): { name: string; type: string; description: string }[] {
  const base = type.split("|").find((x) => x !== "null") ?? type;
  const cat = FIELD_CATALOG[base];
  if (!cat) return [];
  return Object.entries(cat).map(([name, f]) => ({ name, type: typeToString(f.type), description: f.description }));
}

/** Type of a `$name.a.b` path, following the field catalogue (null when unknown). */
export function typeOfPath(path: string, bindings: BindingInfo[]): string | null {
  const m = /^\$([A-Za-z_]\w*)((?:\.\w+)*)$/.exec(path);
  if (!m) return null;
  let t = bindings.find((b) => b.name === m[1])?.type ?? null;
  for (const part of m[2]!.split(".").filter(Boolean)) {
    if (!t) return null;
    t = fieldsOf(t).find((f) => f.name === part)?.type ?? (t === "object" || t === "any" ? "any" : null);
  }
  return t;
}

// ───────────────────────────── summaries ─────────────────────────────

type Lookup = (id: string) => unknown;
const isObj = (v: unknown): v is JsonObject => !!v && typeof v === "object" && !Array.isArray(v);
const nameOf = (lookup: Lookup, id: unknown) => {
  const s = String(id);
  const d = lookup(s) as { name?: string } | undefined;
  return d?.name ? String(d.name) : s.includes(":") ? s.split("/").pop()!.replace(/_/g, " ") : s;
};
const words = (k: string) => k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();

const BIN: Record<string, string> = { add: "+", subtract: "−", multiply: "×", divide: "÷", mod: "mod" };
const CMP: Record<string, string> = { equal: "=", eq: "=", notEqual: "≠", ne: "≠", greater: ">", gt: ">", greaterOrEqual: "≥", gte: "≥", less: "<", lt: "<", lessOrEqual: "≤", lte: "≤" };

/** An expression in words, e.g. {"op":"add","args":["$piece.moveCount",1]} → "piece's move count + 1". */
export function describeExpr(e: unknown, lookup: Lookup = () => undefined, depth = 0): string {
  if (depth > 6) return "…";
  if (e === null) return "nothing";
  if (typeof e === "boolean") return e ? "true" : "false";
  if (typeof e === "number") return String(e);
  if (typeof e === "string") {
    if (e.startsWith("$$")) return `"${e.slice(1)}"`;
    if (e.startsWith("$")) {
      const [head, ...rest] = e.slice(1).split(".");
      return [words(head!), ...rest.map(words)].join("'s ");
    }
    if (e.includes(":")) return nameOf(lookup, e);
    return `"${e}"`;
  }
  if (Array.isArray(e)) return `[${e.map((x) => describeExpr(x, lookup, depth + 1)).join(", ")}]`;
  if (!isObj(e)) return String(e);
  const d = (x: unknown) => describeExpr(x, lookup, depth + 1);
  if (typeof e.op !== "string") return `{${Object.entries(e).map(([k, v]) => `${words(k)}: ${d(v)}`).join(", ")}}`;
  const args = (e.args ?? []) as unknown[];
  const cmp = (sym: string) => args.map(d).join(` ${sym} `);
  switch (e.op) {
    case "literal": return d(e.value);
    case "add": case "subtract": case "multiply": case "divide": case "mod": return `(${cmp(BIN[String(e.op)]!)})`;
    case "and": return args.map(d).join(" and ");
    case "or": return `(${args.map(d).join(" or ")})`;
    case "xor": return `exactly one of ${args.map(d).join(", ")}`;
    case "not": return `not ${d(e.value)}`;
    case "eq": return cmp("=");
    case "neq": return cmp("≠");
    case "gt": return cmp(">");
    case "gte": return cmp("≥");
    case "lt": return cmp("<");
    case "lte": return cmp("≤");
    case "compare": return `${d(e.left)} ${CMP[String(e.operator)] ?? String(e.operator)} ${d(e.right)}`;
    case "if": return `if ${d(e.condition)} then ${d(e.then)} else ${d(e.else ?? null)}`;
    case "coalesce": return args.length === 2 && (typeof args[1] !== "object" || args[1] === null) ? `${d(args[0])} (${d(args[1])} if missing)` : `first non-empty of ${args.map(d).join(", ")}`;
    case "min": case "max": return `${e.op} of ${args.map(d).join(", ")}`;
    case "abs": return `|${d(e.value)}|`;
    case "round": return `${d(e.value)} rounded${e.mode ? ` ${String(e.mode)}` : ""}`;
    case "clamp": return `${d(e.value)} kept between ${d(e.min)} and ${d(e.max)}`;
    case "count": return `number of ${d(e.list)}${e.where !== undefined ? ` where ${d(e.where)}` : ""}`;
    case "filter": case "select": return `${d(e.list)} where ${d(e.where)}`;
    case "any": return `any of ${d(e.list)} with ${d(e.where)}`;
    case "all": return `all of ${d(e.list)} have ${d(e.where)}`;
    case "map": return `${d(e.value)} for each of ${d(e.list)}`;
    case "sum": return `sum of ${d(e.list)}`;
    case "first": case "last": return `${e.op} of ${d(e.list)}`;
    case "contains": return `${d(e.list)} contains ${d(e.value)}`;
    case "get": return `${d(e.object)}'s ${d(e.key)}`;
    case "randomInt": return `a random whole number from ${d(e.min)} to ${d(e.max)}`;
    case "randomFloat": return `a random number from ${d(e.min ?? 0)} to ${d(e.max ?? 1)}`;
    case "chance": return `true with probability ${d(e.probability)}`;
    case "randomBool": return "true or false at random";
    case "choice": return Array.isArray(e.values) ? `a random one of ${(e.values as unknown[]).map(d).join(", ")}` : `a random element of ${d(e.values)}`;
    case "weightedChoice": return "a weighted random choice";
    case "shuffle": return `${d(e.list)} shuffled`;
    case "sample": return `${d(e.count)} random elements of ${d(e.list)}`;
    case "variable": return `${e.scope && e.scope !== "game" ? `${String(e.scope)} ` : ""}variable “${String(e.key)}”${e.target !== undefined ? ` of ${d(e.target)}` : ""}`;
    case "once": return `${d(e.value)} (computed once, remembered as “${String(e.key)}”)`;
    case "pieces": return `pieces${e.owner !== undefined ? ` of ${d(e.owner)}` : ""}${e.type !== undefined ? ` of type ${d(e.type)}` : ""}${e.tag !== undefined ? ` tagged ${d(e.tag)}` : ""}${e.region !== undefined ? ` in ${d(e.region)}` : ""}`;
    case "player": return `player ${d(e.id)}`;
    case "pieceType": return nameOf(lookup, e.id);
    case "cell": return e.id !== undefined ? `cell ${d(e.id)}` : `cell at ${d(e.at)}`;
    case "inCheck": return `${d(e.player)} is in check`;
    case "threatened": return `${d(e.cell)} is attacked${e.by !== undefined ? ` by ${d(e.by)}` : ""}`;
    case "attackers": return `attackers of ${d(e.cell)}`;
    case "distance": return `distance from ${d(e.from)} to ${d(e.to)}`;
    case "adjacent": return `${d(e.a)} is next to ${d(e.b)}`;
    case "neighbors": return `cells next to ${d(e.cell)}`;
    case "offset": return `${d(e.cell)} moved by ${d(e.vector)}`;
    case "inRegion": return `${d(e.cell)} is in region ${d(e.region)}`;
    case "positionCount": return "times this position occurred";
    case "legalActions": return `legal actions${e.player !== undefined ? ` of ${d(e.player)}` : ""}`;
    case "range": return `numbers from ${d(e.from ?? 0)} to ${d(e.to)}`;
    case "call": return `“${nameOf(lookup, e.expression)}”${e.args ? ` with ${Object.entries(e.args as object).map(([k, v]) => `${k} = ${d(v)}`).join(", ")}` : ""}`;
    default: {
      const ps = Object.entries(e).filter(([k]) => k !== "op").map(([k, v]) => `${words(k)}: ${d(v)}`);
      return `${words(String(e.op))}(${ps.join(", ")})`;
    }
  }
}

/** A condition node in words. */
export function describeCondition(c: unknown, lookup: Lookup = () => undefined, depth = 0): string {
  if (c === undefined || c === true) return "always";
  if (c === false) return "never";
  if (Array.isArray(c)) return c.map((x) => describeCondition(x, lookup, depth + 1)).join(" and ");
  if (!isObj(c)) return describeExpr(c, lookup);
  if ("op" in c) return describeExpr(c, lookup);
  const sub = (x: unknown) => describeCondition(x, lookup, depth + 1);
  const list = (Array.isArray(c.conditions) ? c.conditions : []).map(sub);
  switch (c.type) {
    case "all": return list.length ? list.join(" and ") : "always";
    case "any": return list.length ? `(${list.join(" or ")})` : "never";
    case "none": return `none of: ${list.join("; ")}`;
    case "not": return `not (${sub(c.condition)})`;
    case "ref": return `“${nameOf(lookup, c.condition)}”${c.args ? ` with ${Object.entries(c.args as object).map(([k, v]) => `${k} = ${describeExpr(v, lookup)}`).join(", ")}` : ""}`;
    case "compare": return `${describeExpr(c.left, lookup)} ${CMP[String(c.operator)] ?? String(c.operator)} ${describeExpr(c.right, lookup)}`;
    case "expression": return describeExpr(c.value, lookup);
    case "exactly": return `exactly ${String(c.count)} of: ${list.join("; ")}`;
    case "check": return `${describeExpr(c.player ?? "$player", lookup)} is in check`;
    case "checkmate": return `${describeExpr(c.player ?? "$player", lookup)} is checkmated`;
    case "stalemate": return `${describeExpr(c.player ?? "$player", lookup)} is stalemated`;
    case "cellEmpty": return `${describeExpr(c.cell, lookup)} is empty`;
    case "cellOccupied": return `${describeExpr(c.cell, lookup)} is occupied${c.by !== undefined ? ` by ${describeExpr(c.by, lookup)}` : ""}`;
    case "pieceType": return `${describeExpr(c.piece ?? "$piece", lookup)} is a ${((c.types ?? []) as unknown[]).map((t) => nameOf(lookup, t)).join(" or ")}`;
    case "pieceHasMoved": return `${describeExpr(c.piece ?? "$piece", lookup)} has moved`;
    case "pieceHasTag": return `${describeExpr(c.piece ?? "$piece", lookup)} has tag ${JSON.stringify(c.tags)}`;
    case "pieceInRegion": case "cellInRegion": return `${describeExpr(c.piece ?? c.cell, lookup)} is in region ${describeExpr(c.region, lookup)}`;
    case "pieceThreatened": return `${describeExpr(c.piece ?? "$piece", lookup)} is attacked`;
    case "pieceHasEffect": return `${describeExpr(c.piece ?? "$piece", lookup)} has effect “${nameOf(lookup, c.effect)}”`;
    case "currentPlayer": return `it is ${describeExpr(c.player, lookup)}'s turn`;
    case "gamePhase": return `the phase is ${((c.phases ?? []) as unknown[]).join(" or ")}`;
    case "anyPiece": return `some piece of ${describeExpr(c.pieces, lookup)} satisfies: ${sub(c.condition)}`;
    case "everyPiece": return `every piece of ${describeExpr(c.pieces, lookup)} satisfies: ${sub(c.condition)}`;
    default: {
      const op = c.operator !== undefined ? ` ${CMP[String(c.operator)] ?? String(c.operator)} ${describeExpr(c.value, lookup)}` : "";
      const ps = Object.entries(c).filter(([k]) => !["type", "comment", "operator", "value"].includes(k)).map(([k, v]) => `${words(k)} ${describeExpr(v, lookup)}`);
      return `${words(String(c.type))}${ps.length ? ` (${ps.join(", ")})` : ""}${op}`;
    }
  }
}

/** One action in words (nested blocks are summarised recursively). */
export function describeAction(a: unknown, lookup: Lookup = () => undefined, depth = 0): string {
  if (!isObj(a)) return describeExpr(a, lookup);
  const d = (x: unknown) => describeExpr(x, lookup);
  const seq = (x: unknown) => describeActions(x, lookup, depth + 1).join("; then ");
  const who = (x: unknown, dflt = "$player") => d(x ?? dflt);
  switch (a.type) {
    case "movePiece": return `move ${who(a.piece, "$piece")} to ${d(a.to)}`;
    case "teleportPiece": return `teleport ${who(a.piece, "$piece")} to ${d(a.to)}`;
    case "capturePiece": return `capture ${d(a.piece)}${a.by !== undefined ? ` (by ${d(a.by)})` : ""}`;
    case "removePiece": return `remove ${d(a.piece)} from the board`;
    case "createPiece": return `create a ${a.pieceType ? nameOf(lookup, a.pieceType) : d(a.pieceTypeFrom)} for ${who(a.owner)} on ${d(a.cell)}`;
    case "duplicatePiece": return `copy ${d(a.piece)} onto ${d(a.cell)}`;
    case "transformPiece": return `turn ${who(a.piece, "$piece")} into ${typeof a.to === "string" && a.to.includes(":") ? nameOf(lookup, a.to) : d(a.to)}`;
    case "changeOwner": return `give ${d(a.piece)} to ${d(a.owner)}`;
    case "swapPieces": return `swap ${d(a.a)} and ${d(a.b)}`;
    case "toReserve": return `put ${d(a.piece)} into ${who(a.player)}'s reserve`;
    case "dropFromReserve": return `drop ${a.pieceType ? nameOf(lookup, a.pieceType) : d(a.piece)} from the reserve onto ${d(a.cell)}`;
    case "returnCaptured": return `bring ${d(a.piece)} back onto ${d(a.cell)}`;
    case "modifyVariable": return `${String(a.operation ?? "set")} ${a.scope && a.scope !== "game" ? `${String(a.scope)} ` : ""}variable “${String(a.key)}”${a.target !== undefined ? ` of ${d(a.target)}` : ""} ${a.operation === "set" || !a.operation ? "to" : "by"} ${d(a.value)}`;
    case "awardPoints": return `${who(a.player)} gains ${d(a.amount)} ${String(a.key ?? "points")}`;
    case "removePoints": return `${who(a.player)} loses ${d(a.amount)} ${String(a.key ?? "points")}`;
    case "grantExtraTurn": return `${who(a.player)} gets ${d(a.turns ?? 1)} extra turn(s) right after this one`;
    case "skipTurn": return `${who(a.player)} skips the next ${d(a.turns ?? 1)} turn(s)`;
    case "endTurn": return "end the turn now";
    case "setCurrentPlayer": return `${d(a.player)} moves next`;
    case "setTurnOrder": return `turn order becomes ${d(a.players)}`;
    case "setPhase": return `switch to phase “${String(a.phase)}”`;
    case "setRuleEnabled": return `${a.enabled === false ? "disable" : "enable"} rule “${String(a.rule)}”`;
    case "setTriggerEnabled": return `${a.enabled === false ? "disable" : "enable"} trigger “${nameOf(lookup, a.trigger)}”`;
    case "applyEffect": return `apply effect “${nameOf(lookup, a.effect)}” to ${d(a.target ?? "$piece")}${a.duration ? ` for ${describeExpr((a.duration as JsonObject).amount ?? a.duration, lookup)} ${String((a.duration as JsonObject).unit ?? "")}` : ""}`;
    case "removeEffect": return `remove effect “${nameOf(lookup, a.effect)}” from ${d(a.target ?? "$piece")}`;
    case "grantAbility": return `${who(a.player)} gains ability “${nameOf(lookup, a.ability)}”`;
    case "revokeAbility": return `${who(a.player)} loses ability “${nameOf(lookup, a.ability)}”`;
    case "declareWinner": return `${d(a.players)} win${a.reason ? ` (${d(a.reason)})` : ""}`;
    case "declareLoser": return `${d(a.players)} lose${a.reason ? ` (${d(a.reason)})` : ""}`;
    case "declareDraw": return `the game is drawn${a.reason ? ` (${d(a.reason)})` : ""}`;
    case "eliminatePlayer": return `${who(a.player)} is eliminated${a.reason ? ` (${d(a.reason)})` : ""}`;
    case "endGame": return `end the game${a.reason ? ` (${d(a.reason)})` : ""}`;
    case "blockCell": return `block ${d(a.cell)}`;
    case "unblockCell": return `unblock ${d(a.cell)}`;
    case "showMessage": case "notify": return `show ${d(a.text)}`;
    case "playSound": return `play sound ${d(a.sound)}`;
    case "highlightCell": return `highlight ${d(a.cell)}`;
    case "emitEvent": return `send event “${String(a.event)}”`;
    case "call": return `run “${nameOf(lookup, a.action)}”${a.args ? ` with ${Object.entries(a.args as object).map(([k, v]) => `$${k} = ${d(v)}`).join(", ")}` : ""}`;
    case "if": return `if ${describeCondition(a.condition, lookup)}: ${seq(a.then)}${a.else ? `; otherwise: ${seq(a.else)}` : ""}`;
    case "sequence": return seq(a.actions);
    case "forEach": return `for each $${String(a.as ?? "item")} in ${d(a.list)}: ${seq(a.actions)}`;
    case "repeat": return `${d(a.times)} times: ${seq(a.actions)}`;
    case "let": return `remember ${Object.entries((a.bindings ?? {}) as object).map(([k, v]) => `$${k} = ${d(v)}`).join(", ")}`;
    case "randomBranch": return `pick one of ${((a.branches ?? []) as unknown[]).length} branches at random`;
    case "requestChoice": return `${who(a.player)} chooses: ${d(a.prompt)}`;
    case "fail": return `fail: ${d(a.message)}`;
    case "requestBotMove": return `ask the engine for ${who(a.player)}'s best move`;
    default: {
      const ps = Object.entries(a).filter(([k]) => !["type", "comment", "onFailure"].includes(k)).map(([k, v]) => `${words(k)}: ${Array.isArray(v) && v.some(isObj) ? "…" : d(v)}`);
      return `${words(String(a.type))}${ps.length ? ` (${ps.join(", ")})` : ""}`;
    }
  }
}

export function describeActions(list: unknown, lookup: Lookup = () => undefined, depth = 0): string[] {
  if (depth > 5) return ["…"];
  return (Array.isArray(list) ? list : list ? [list] : []).map((a) => describeAction(a, lookup, depth));
}

const RULE_WORDS: Record<string, (r: JsonObject, lookup: Lookup) => string> = {
  disable: (r) => `removes the rule “${String(r.key)}” of an included rule set`,
  addMovement: (r, l) => `adds movement to ${list(r.pieces, l)}`,
  modifyMovement: (r, l) => `changes the movement of ${list(r.pieces, l)}`,
  transformation: (r, l) => `${list(r.pieces, l)} transform (promotion)${r.when ? ` when ${describeCondition(r.when, l)}` : ""}`,
  royalPieces: (r, l) => `${list(r.pieces, l)} are royal`,
  royalSafety: (r) => `royal pieces may not be left ${String(r.mode ?? "in check")}`,
  actionFilter: (r, l) => `${String(r.mode ?? "only allows")} actions matching ${describeCondition(r.match, l)}`,
  endCondition: (r, l) => `the game ends (${describeExpr(r.outcome, l)}) when ${describeCondition(r.condition, l)}${r.checkpoint ? `, checked ${String(r.checkpoint)}` : ""}`,
  drawClaim: (r, l) => `a draw may be claimed when ${describeCondition(r.condition, l)}`,
  positionKey: () => "defines what makes two positions identical (repetition)",
  drop: (r, l) => `pieces can be dropped from the reserve${r.pieces ? ` (${list(r.pieces, l)})` : ""}`,
  pass: (r, l) => `players may pass${r.when ? ` when ${describeCondition(r.when, l)}` : ""}`,
  triggers: (r, l) => `adds triggers ${list(r.triggers, l)}`,
  variables: (r) => `declares variables ${((r.variables ?? []) as JsonObject[]).map((x) => `“${String(x.key)}”`).join(", ")}`,
};
function list(v: unknown, lookup: Lookup): string {
  if (Array.isArray(v)) return v.map((x) => (typeof x === "string" && x.includes(":") ? nameOf(lookup, x) : describeExpr(x, lookup))).join(", ") || "—";
  return v === undefined ? "all pieces" : describeExpr(v, lookup);
}

/** A rule entry (of a rule set) in words. */
export function describeRule(r: unknown, lookup: Lookup = () => undefined): string {
  if (!isObj(r)) return String(r);
  const f = RULE_WORDS[String(r.type)];
  return f ? f(r, lookup) : `${words(String(r.type))} rule`;
}

/** Summary of a whole definition (shown at the top of the editor), one line per item. */
export function describeDefinition(kind: string, v: JsonObject, lookup: Lookup = () => undefined): string[] {
  const out: string[] = [];
  const acts = (x: unknown) => describeActions(x, lookup).map((s, i) => `  ${i + 1}. ${s}`);
  const params = (x: unknown) => {
    const ps = Array.isArray(x) ? (x as JsonObject[]).map((p) => `$${String(p.name)}`) : isObj(x) ? Object.keys(x).map((k) => `$${k}`) : [];
    if (ps.length) out.push(`Parameters: ${ps.join(", ")} (passed by whoever uses it).`);
  };
  switch (kind) {
    case "condition":
      out.push(`True when ${describeCondition(v.condition, lookup)}.`);
      params(v.parameters);
      break;
    case "action":
      out.push("Runs, in order:", ...acts(v.actions));
      params(v.parameters);
      break;
    case "expression":
      out.push(`Computes ${describeExpr(v.body, lookup)}${v.returns ? ` (a ${String(v.returns)})` : ""}.`);
      params(v.parameters);
      break;
    case "trigger": {
      const when = v.event ? `the event “${String(v.event)}” happens` : v.checkpoint ? `the checkpoint “${String(v.checkpoint)}” is reached` : "?";
      out.push(`When ${when}${v.timing ? ` (${String(v.timing)})` : ""}${v.conditions !== undefined ? `, and ${describeCondition(v.conditions, lookup)}` : ""}:`);
      out.push(...acts(v.actions));
      const extra = [
        v.enabled === false && "starts disabled",
        v.once && "runs only once per game",
        v.activationLimit !== undefined && `at most ${String(v.activationLimit)} times`,
        v.cooldownPlies !== undefined && `waits ${String(v.cooldownPlies)} plies between activations`,
        v.every !== undefined && `every ${String(v.every)}`,
        v.players !== undefined && `only for ${describeExpr(v.players, lookup)}`,
      ].filter(Boolean);
      if (extra.length) out.push(`${extra.join("; ")}.`);
      out.push(`Order: priority ${String(v.priority ?? 0)} — higher priorities run first; equal priorities run in the order the gamemode and its rule sets list their triggers.`);
      break;
    }
    case "effect":
      out.push(`Applies to a ${String(v.target ?? "piece")}${v.duration ? ` for ${isObj(v.duration) ? `${describeExpr(v.duration.amount ?? "", lookup)} ${String(v.duration.unit)}` : describeExpr(v.duration, lookup)}` : ""}${v.stacking ? `, stacking: ${String(v.stacking)}` : ""}.`);
      if (Array.isArray(v.modifiers) && v.modifiers.length) out.push(`While active: ${(v.modifiers as JsonObject[]).map((m) => words(String(m.type))).join(", ")}.`);
      if (v.conditions !== undefined) out.push(`Only active while ${describeCondition(v.conditions, lookup)}.`);
      if (v.onApply) out.push("When applied:", ...acts(v.onApply));
      if (v.onExpire) out.push("When it expires:", ...acts(v.onExpire));
      if (v.removeWhen !== undefined) out.push(`Removed when ${describeCondition(v.removeWhen, lookup)}.`);
      if (Array.isArray(v.expireOn) && v.expireOn.length) out.push(`Removed on: ${(v.expireOn as string[]).join(", ")}.`);
      break;
    case "ability":
      out.push(`${v.activation === undefined || v.activation === true ? "Usable on your turn" : `Usable when ${describeCondition(v.activation, lookup)}`}${v.consumesTurn === false ? " (does not use up the turn)" : ""}.`);
      if (Array.isArray(v.targets) && v.targets.length) out.push(`The player picks: ${(v.targets as JsonObject[]).map((t) => `$${String(t.name)} (a ${String(t.kind)} from ${describeExpr(t.from, lookup)})`).join(", ")}.`);
      if (Array.isArray(v.cost) && v.cost.length) out.push(`Costs ${(v.cost as JsonObject[]).map((c) => `${describeExpr(c.amount, lookup)} ${String(c.key)}`).join(", ")}.`);
      if (v.cooldownTurns !== undefined || v.maxUses !== undefined) out.push([v.cooldownTurns !== undefined && `cooldown ${String(v.cooldownTurns)} turns`, v.maxUses !== undefined && `at most ${String(v.maxUses)} uses`].filter(Boolean).join(", ") + ".");
      out.push("Then:", ...acts(v.actions));
      break;
    case "ruleset": {
      const inc = (v.includes ?? []) as string[];
      if (inc.length) out.push(`First includes: ${inc.map((x) => nameOf(lookup, x)).join(" → ")} (later entries with the same key replace earlier ones).`);
      ((v.rules ?? []) as JsonObject[]).forEach((r, i) => out.push(`  ${i + 1}. ${r.key ? `[${String(r.key)}] ` : ""}${describeRule(r, lookup)}`));
      break;
    }
    case "control": {
      const phases = (v.phases ?? []) as JsonObject[];
      out.push(`Turn order: ${v.turnOrder !== undefined ? describeExpr(v.turnOrder, lookup) : "as the players are listed"}${v.orderMode && v.orderMode !== "fixed" ? ` (${String(v.orderMode)})` : ""}; first player ${v.initialPlayer !== undefined ? describeExpr(v.initialPlayer, lookup) : "the first in order"}.`);
      out.push(`${describeExpr(v.actionsPerTurn ?? 1, lookup)} action(s) per turn${v.skipEliminated === false ? "" : "; eliminated players are skipped"}.`);
      if (phases.length) out.push(`Phases (starting in “${String(v.initialPhase ?? phases[0]?.id)}”):`);
      for (const p of phases) out.push(`  • ${String(p.id)}: ${((p.permits ?? []) as string[]).join(", ") || "any action"}${((p.transitions ?? []) as JsonObject[]).map((t) => ` → ${String(t.to)}${t.when !== undefined ? ` when ${describeCondition(t.when, lookup)}` : ""}${t.at ? ` at ${String(t.at)}` : ""}`).join("")}`);
      break;
    }
    case "variable": {
      const x = (v.variable ?? {}) as JsonObject;
      out.push(`A ${String(x.type ?? "integer")} ${String(x.scope ?? "game")} variable “${String(x.key ?? "?")}”, starting at ${describeExpr(x.default ?? null, lookup)}${x.min !== undefined || x.max !== undefined ? `, kept between ${String(x.min ?? "−∞")} and ${String(x.max ?? "∞")}` : ""}.`);
      out.push(`Read it with {"op": "variable", "scope": "${String(x.scope ?? "game")}", "key": "${String(x.key ?? "")}"}; change it with the modifyVariable action.`);
      break;
    }
  }
  return out;
}
