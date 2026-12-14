/**
 * Move notation (spec §24 "standard algebraic notation"), generic over boards and pieces:
 * symbols come from piece definitions (overridable by a notation definition), disambiguation is
 * computed from the legal actions, castling-style rules provide their own notation ("O-O").
 */
import type { JsonObject } from "../core/json.js";
import type { GameAction } from "../rules/types.js";
import type { GameState } from "../state/types.js";
import type { GameWorld } from "../state/world.js";

export interface NotationDef {
  pieceSymbols?: Record<string, string>;
  omitSymbolTags?: string[];
  captureMark?: string;
  promotionPrefix?: string;
  checkMark?: string;
  mateMark?: string;
  dropMark?: string;
}

export function notationDef(world: GameWorld, id: string | null): NotationDef {
  if (!id) return {};
  return (world.snapshot.definitions[id] ?? {}) as JsonObject as NotationDef;
}

export function pieceSymbol(world: GameWorld, def: NotationDef, type: string): string {
  return def.pieceSymbols?.[type] ?? world.pieceType(type).symbol;
}

function cellParts(id: string): { file: string; rank: string } {
  const m = /^([a-z]+)(\d+)$/.exec(id);
  return m ? { file: m[1]!, rank: m[2]! } : { file: id, rank: id };
}

/** SAN without check suffix, computed in the position before the action. */
export function sanBase(world: GameWorld, state: GameState, def: NotationDef, action: GameAction, legal: GameAction[]): string {
  if (action.kind === "pass") return "--";
  if (action.kind === "ability") return `${String(world.snapshot.definitions[action.ability!]?.name ?? action.ability)}${action.to ? `@${action.to}` : ""}`;
  const type = state.pieces[action.piece!]!.type;
  const omit = (def.omitSymbolTags ?? []).some((t) => world.pieceType(type).tags.includes(t));
  const sym = omit ? "" : pieceSymbol(world, def, type);
  if (action.kind === "drop") return `${sym || pieceSymbol(world, def, type)}${def.dropMark ?? "@"}${action.to}`;
  const c = action.candidate!;
  // A rule's own notation; {piece}, {from} and {to} are filled in (e.g. "B*{to}" for a shot).
  if (c.notation) return c.notation.replace(/\{piece\}/g, sym).replace(/\{from\}/g, action.from ?? "").replace(/\{to\}/g, action.to ?? "");
  const capture = action.captures.length > 0;
  const x = def.captureMark ?? "x";
  let dis = "";
  const rivals = legal.filter((a) => a.kind === "move" && a.to === action.to && a.piece !== action.piece && state.pieces[a.piece!]?.type === type && !a.candidate?.notation);
  const from = cellParts(action.from!);
  if (omit) {
    if (capture) dis = from.file;
  } else if (rivals.length) {
    const rf = rivals.map((a) => cellParts(a.from!));
    if (!rf.some((r) => r.file === from.file)) dis = from.file;
    else if (!rf.some((r) => r.rank === from.rank)) dis = from.rank;
    else dis = action.from!;
  }
  let s = `${sym}${dis}${capture ? x : ""}${action.to}`;
  // A movement rule's own choices: "[value]" (the last part of an id), so every variant has its own notation.
  for (const v of Object.values(action.ruleChoices ?? {})) s += `[${v.split("/").pop()}]`;
  for (const choice of Object.values(action.choices ?? {})) {
    if (choice !== "none") s += `${def.promotionPrefix ?? "="}${pieceSymbol(world, def, choice)}`;
  }
  return s;
}
