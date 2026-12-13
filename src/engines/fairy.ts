/**
 * Fairy-Stockfish translation (spec §26 R26.25): turns a gamemode's JSON definitions into a
 * Fairy-Stockfish variant configuration (variants.ini section), a position (FEN with pockets) and
 * move mapping — or explains why it cannot. Only rules with an exact Fairy-Stockfish equivalent
 * are accepted, so the engine is never fed a game it does not understand (R26.46).
 *
 * Translated:
 *  - rectangular boards up to 12×10 without holes, wrapping, portals, terrain or blocked cells;
 *  - two players, alternating turns, the first moving "up";
 *  - pieces: the standard six by identity; custom pieces whose movement rules are leaps, rays
 *    (optionally limited range) and cannon-style hops, with move-only / capture-only modes and
 *    directional subsets of orthogonal/diagonal atoms, plus lame leapers (xiangqi-style "path"
 *    horses) — written as Betza notation (customPieceN);
 *  - the standard rulesets (check/checkmate/stalemate, castling with tag-selected partners,
 *    en passant, promotion to the gamemode's options, draw rules), King Capture (extinction)
 *    and reserves (captures to hand, drops).
 * Anything else (triggers, abilities, effects, expression-driven movement, unknown rule entries,
 * pass-through movement …) makes the gamemode incompatible; the reasons are shown to the user.
 */
import type { JsonObject } from "../core/json.js";
import * as TAGS from "../core/tags.js";
import type { GameAction } from "../rules/types.js";
import { compileRulesets } from "../rules/compile.js";
import type { GameSession } from "../session/session.js";
import type { GameWorld } from "../state/world.js";

export interface FairyTranslation {
  variant: string;
  ini: string;
  /** Piece type → lowercase letter. */
  letters: Map<string, string>;
  drops: boolean;
  /** Captured promoted pieces return as pawns: promoted pieces are marked "~" in the FEN. */
  demote?: boolean;
  width: number;
  height: number;
}

/**
 * full: Fairy-Stockfish knows every rule. partial: it plays/analyses an approximation (listed in
 * `approximations`) — its moves are still validated by the rules engine and its evaluations are
 * marked approximate. Unsupported gamemodes carry the reasons.
 */
export type FairyResult = { ok: true; level: "full" | "partial"; t: FairyTranslation; approximations: string[] } | { ok: false; reasons: string[] };

const STANDARD: Record<string, string> = {
  "standard:piece/king": "k",
  "standard:piece/queen": "q",
  "standard:piece/rook": "r",
  "standard:piece/bishop": "b",
  "standard:piece/knight": "n",
  "standard:piece/pawn": "p",
};

/** Rule entries with an exact Fairy-Stockfish meaning (by key and type). */
/**
 * How an engine that plays one move of a position at a time fits a control definition:
 * null = plain alternation; a text = only who moves next differs (several moves per turn, an order
 * of turns, a random order), which an engine can follow move by move — each position is sent with
 * the player to move, so it plans each move as if the turn ended after it; "other" = phases or
 * mechanics it cannot follow.
 */
export function turnOrderFit(c: JsonObject): string | null | "other" {
  const meta = ["schemaVersion", "id", "name", "description", "author", "tags", "license", "version", "comment", "icon", "extends"];
  const order = ["initialPlayer", "actionsPerTurn", "phases", "skipEliminated", "turnOrder", "orderMode"];
  const phases = (c.phases ?? []) as JsonObject[];
  if (Object.keys(c).some((k) => !meta.includes(k) && !order.includes(k))) return "other";
  if (phases.length > 1 || phases.some((ph) => Object.keys(ph).some((k) => k !== "id" && k !== "permits"))) return "other";
  const several = c.actionsPerTurn !== undefined && c.actionsPerTurn !== 1;
  const reordered = c.orderMode !== undefined && c.orderMode !== "sequential";
  if (!several && !reordered) return null;
  return several ? "several moves per turn: the engine plans each move as if the turn ended after it" : "the turn order is not plain alternation: the engine plans each move as if the opponent moved next";
}

const KNOWN_RULES: Record<string, string> = {
  position_key: "positionKey",
  resignation: "triggers",
  standard_timeout: "triggers",
  en_passant_variable: "variables",
  record_double_step: "modifyMovement",
  en_passant: "addMovement",
  castling: "addMovement",
  castling_without_attack_checks: "modifyMovement",
  promotion: "transformation",
  royal_safety: "royalSafety",
  checkmate: "endCondition",
  stalemate: "endCondition",
  no_legal_action: "endCondition",
  halfmove_clock: "variables",
  halfmove_trigger: "triggers",
  fivefold: "endCondition",
  seventy_five_moves: "endCondition",
  dead_position: "endCondition",
  casual_auto_claim: "endCondition",
  threefold: "drawClaim",
  fifty_moves: "drawClaim",
  king_captured: "triggers",
  captures_to_reserve: "modifyMovement",
  drops: "drop",
};

const cache = new WeakMap<GameWorld, FairyResult>();

export function translateFairy(session: GameSession): FairyResult {
  const w = session.world;
  let r = cache.get(w);
  if (!r) {
    r = translate(session);
    cache.set(w, r);
  }
  return r;
}

type Vec = [number, number];

function expand(raw: JsonObject): Vec[] {
  const base = ((raw.vectors ?? []) as Vec[]).map((v) => [v[0], v[1]] as Vec);
  const sym = (raw.symmetry as string) ?? "none";
  const out: Vec[] = [];
  const add = (v: Vec) => {
    if (!out.some((o) => o[0] === v[0] && o[1] === v[1])) out.push(v);
  };
  for (const [x, y] of base) {
    add([x, y]);
    if (sym === "mirror") add([-x, y]);
    if (sym === "rotate4" || sym === "rotate8") {
      add([-y, x]);
      add([-x, -y]);
      add([y, -x]);
    }
    if (sym === "rotate8") {
      add([-x, y]);
      add([-y, -x]);
      add([x, -y]);
      add([y, x]);
    }
  }
  return out;
}

const ATOMS: Record<string, string> = { "0,1": "W", "1,1": "F", "0,2": "D", "1,2": "N", "2,2": "A", "0,3": "H", "1,3": "C", "2,3": "Z", "3,3": "G" };

/** Betza for a set of vectors of one atom; null if the subset has no simple Betza form. */
function atomBetza(vs: Vec[]): string | null {
  const [a, b] = [Math.abs(vs[0]![0]), Math.abs(vs[0]![1])].sort((x, y) => x - y) as [number, number];
  const atom = ATOMS[`${a},${b}`];
  if (!atom) return null;
  const full = a === 0 || a === b ? 4 : 8;
  if (vs.length === full) return atom;
  if (a === 0) {
    // Orthogonal: f b l r per vector.
    const dir = (v: Vec) => (v[1] > 0 ? "f" : v[1] < 0 ? "b" : v[0] < 0 ? "l" : "r");
    const ds = new Set(vs.map(dir));
    if (ds.size === 2 && ds.has("l") && ds.has("r")) return `s${atom}`;
    if (ds.size === 2 && ds.has("f") && ds.has("b")) return `v${atom}`;
    return [...ds].map((d) => `${d}${atom}`).join("");
  }
  if (a === b) {
    const dir = (v: Vec) => `${v[1] > 0 ? "f" : "b"}${v[0] < 0 ? "l" : "r"}`;
    const ds = new Set(vs.map(dir));
    if (ds.size === 2 && ds.has("fl") && ds.has("fr")) return `f${atom}`;
    if (ds.size === 2 && ds.has("bl") && ds.has("br")) return `b${atom}`;
    return [...ds].map((d) => `${d}${atom}`).join("");
  }
  if (vs.length === 4 && vs.every((v) => v[1] > 0)) return `f${atom}`;
  if (vs.length === 4 && vs.every((v) => v[1] < 0)) return `b${atom}`;
  return null;
}

/**
 * Betza notation of a piece definition, or a reason it cannot be expressed. With `lenient`, rules
 * that have no exact equivalent are approximated (pass-through ignored, computed ranges unlimited,
 * unknown movement skipped …) and the result is marked `approximate`.
 */
export function pieceBetza(def: JsonObject, lenient = false): { betza: string; approximate: boolean; notes: string[] } | { reason: string } {
  const parts: string[] = [];
  const notes: string[] = [];
  const name = String(def.name ?? def.id);
  /** Records an inexact construct: fatal unless lenient. */
  const inexact = (why: string): boolean => {
    if (!lenient) return true;
    notes.push(`${name}: ${why}`);
    return false;
  };
  const hint = def.engine as { betza?: string; exact?: boolean } | undefined;
  if (hint?.betza) return { betza: hint.betza, approximate: hint.exact !== true, notes: hint.exact === true ? [] : [`${name}: movement approximated by its declared Betza "${hint.betza}"`] };
  for (const rule of (def.movementRules ?? []) as JsonObject[]) {
    const id = String(rule.id ?? rule.type);
    const allowed = new Set(["id", "type", "vectors", "symmetry", "maxSteps", "minSteps", "destination", "capture", "threatens", "path", "tags", "description", "notation", "frame", "steps"]);
    const extra = Object.keys(rule).filter((k) => !allowed.has(k));
    if (extra.length && inexact(`movement "${id}" also uses ${extra.join(", ")} (ignored)`)) return { reason: `${name}: movement "${id}" uses ${extra.join(", ")}` };
    const dest = (rule.destination ?? {}) as { empty?: boolean; enemy?: boolean; friendly?: boolean };
    const moveOnly = dest.enemy === false || rule.capture === "none";
    const captureOnly = dest.empty === false;
    if (moveOnly && captureOnly) continue; // neither moves nor captures: nothing to express
    const mode = moveOnly ? "m" : captureOnly ? "c" : "";
    const path = (rule.path ?? {}) as { screens?: { count?: number }; passThrough?: unknown; jumpMissingCells?: boolean };
    if (path.passThrough && inexact("passing through pieces is treated as being blocked")) return { reason: `${name}: passing through pieces has no Fairy-Stockfish equivalent` };
    let screens = path.screens?.count ?? 0;
    if ((screens > 1 || (path.screens && Object.keys(path.screens).some((k) => k !== "count"))) && inexact(`movement "${id}": screen rule simplified to one hop`)) return { reason: `${name}: movement "${id}" uses a screen rule Fairy-Stockfish lacks` };
    screens = Math.min(screens, 1);
    if (rule.frame === "absolute" && inexact("absolute directions treated as relative")) return { reason: `${name}: absolute-direction movement` };
    if (rule.type === "path") {
      const steps = (rule.steps ?? []) as Vec[];
      const sym = rule.symmetry;
      const key = JSON.stringify(steps);
      // Lame leapers: one orthogonal step then one diagonal step outwards (xiangqi horse = nN), or two diagonal steps (elephant = nA).
      if (sym === "rotate8" && key === "[[0,1],[1,1]]") parts.push(`${mode}nN`);
      else if (sym === "rotate4" && key === "[[1,1],[1,1]]") parts.push(`${mode}nA`);
      else if (inexact(`path movement "${id}" ignored`)) return { reason: `${name}: path movement "${id}" has no Fairy-Stockfish equivalent` };
      continue;
    }
    if (rule.type !== "leap" && rule.type !== "ray") {
      if (inexact(`${String(rule.type)} movement "${id}" ignored`)) return { reason: `${name}: ${String(rule.type)} movement "${id}" has no Fairy-Stockfish equivalent` };
      continue;
    }
    const vs = expand(rule);
    const groups = new Map<string, Vec[]>();
    for (const v of vs) {
      const k = [Math.abs(v[0]), Math.abs(v[1])].sort((x, y) => x - y).join(",");
      groups.set(k, [...(groups.get(k) ?? []), v]);
    }
    for (const g of groups.values()) {
      let b = atomBetza(g);
      if (!b) {
        const [x, y] = [Math.abs(g[0]![0]), Math.abs(g[0]![1])].sort((p, q) => p - q) as [number, number];
        const atom = ATOMS[`${x},${y}`];
        if (!atom || inexact(`movement "${id}": directions widened to all of ${atom}`)) return { reason: `${name}: movement "${id}" has directions Fairy-Stockfish cannot express` };
        b = atom;
      }
      if (rule.type === "leap") {
        if (screens && inexact("hopping leap treated as a plain leap")) return { reason: `${name}: hopping leaps are not supported` };
        parts.push(`${mode}${b}`);
        continue;
      }
      let max = rule.maxSteps ?? "unlimited";
      const min = Number(rule.minSteps ?? 1);
      if (typeof max === "object") {
        if (inexact(`movement "${id}": computed range treated as unlimited`)) return { reason: `${name}: movement "${id}" has a computed range` };
        max = "unlimited";
      }
      if (min !== 1 && inexact(`movement "${id}": minimum range ignored`)) return { reason: `${name}: minimum ranges are not supported` };
      const atom = b.replace(/^[fblrsv]+/, "");
      const dirs = b.slice(0, b.length - atom.length);
      if (b.length > dirs.length + atom.length && inexact(`movement "${id}": mixed directions widened`)) return { reason: `${name}: mixed directional rays are not supported` };
      if (atom !== "W" && atom !== "F" && max !== "unlimited") {
        if (inexact(`movement "${id}": limited ${atom} rider treated as unlimited`)) return { reason: `${name}: limited-range ${atom} riders are not supported` };
        max = "unlimited";
      }
      const range = max === "unlimited" ? (atom === "W" ? "R" : atom === "F" ? "B" : `${atom}${atom}`) : `${atom}${Number(max)}`;
      parts.push(`${mode}${screens ? "p" : ""}${b.length > dirs.length + atom.length ? "" : dirs}${range}`);
    }
  }
  if (!parts.length) return { reason: `${name} has no movement Fairy-Stockfish can express` };
  return { betza: parts.join(""), approximate: notes.length > 0, notes };
}

function translate(session: GameSession): FairyResult {
  const w = session.world;
  const gm = w.gamemode!;
  const reasons: string[] = [];
  const approx: string[] = [];
  const cfg = (gm.engineCompatibility ?? {}) as { allowPartial?: boolean; pieceApproximations?: Record<string, string> };
  const state = session.state;
  if (state.playerOrder.length !== 2) reasons.push("Fairy-Stockfish plays two-player games only");
  {
    const t = turnOrderFit(w.def(String(gm.control)));
    if (t === "other") reasons.push("the turn order is not simple alternation");
    else if (t) approx.push(t);
  }
  if (((gm.triggers ?? []) as unknown[]).length) approx.push("the gamemode's own triggers are ignored");
  if (((gm.abilityGrants ?? []) as unknown[]).length) approx.push("abilities are not considered");
  if (((gm.customEvents ?? []) as unknown[]).length) approx.push("custom events are ignored");
  if (((w.startingBoard.initialEffects ?? []) as unknown[]).length) approx.push("starting effects are ignored");

  // Board.
  const topo = w.topology as unknown as { width: number; height: number; wrapX: boolean; wrapY: boolean; allCellIds: readonly string[]; idAt(c: Vec): string | undefined; coordOf(id: string): Vec | undefined };
  const W = topo.width;
  const H = topo.height;
  if (w.topology.kind !== "grid") reasons.push("only grid boards are supported");
  if (W > 12 || H > 10) reasons.push(`the board is ${W}×${H}; Fairy-Stockfish supports up to 12×10`);
  if (topo.wrapX || topo.wrapY) reasons.push("wrapping board edges");
  const bd = w.boardDef as JsonObject;
  if (bd.links || bd.portals) reasons.push("board links or portals");
  for (let y = 0; y < H && !reasons.some((r) => r.startsWith("holes")); y++) {
    for (let x = 0; x < W; x++) {
      const id = topo.idAt([x, y]);
      const c = id ? state.board.cells[id] : undefined;
      if (!c || !c.exists) {
        reasons.push("holes in the board");
        break;
      }
      if (c.blocked || c.terrain) {
        approx.push("blocked and terrain cells are ignored");
        break;
      }
    }
  }
  const players = state.playerOrder;
  if (players.length === 2) {
    const [a, b] = players.map((p) => state.players[p]!);
    if (JSON.stringify(a!.forward) !== "[0,1]" || JSON.stringify(b!.forward) !== "[0,-1]") reasons.push("the first player must move up the board and the second down");
  }

  // Rules.
  const compiled = compileRulesets(w.snapshot, (gm.rulesets ?? []) as string[]);
  const s: Record<string, string | boolean> = {};
  let kingRoyal = true;
  let extinction = false;
  let castling = false;
  let drops = false;
  let demote = false;
  let promotion: string[] = [];
  for (const e of compiled.entries) {
    if (e.when?.length) {
      approx.push(`rule "${e.key}" only applies under a condition (amended by ${e.amendedBy?.join(", ")}); the engine applies it always`);
    }
    const want = KNOWN_RULES[e.key];
    if (!want || want !== e.raw.type) {
      approx.push(`rule "${e.key}" (${String(e.raw.type)}) is ignored`);
      continue;
    }
    switch (e.key) {
      case "royal_safety":
        if (e.raw.mode === "ignore") kingRoyal = false;
        else if (e.raw.mode !== "all") reasons.push(`royal safety "${String(e.raw.mode)}"`);
        break;
      case "king_captured":
        extinction = true;
        break;
      case "castling":
        castling = true;
        break;
      case "captures_to_reserve": {
        // Fairy-Stockfish demotes captured promoted pieces (marked "~" in the FEN) unless dropLoop.
        const ra = ((e.raw.set as { capture?: { reserveAs?: unknown } } | undefined)?.capture?.reserveAs ?? "current") as unknown;
        if (ra === "original") demote = true;
        else if (ra !== "current") {
          demote = true;
          approx.push("a computed reserve type is played as \"original\" (promoted pieces return as pawns)");
        }
        break;
      }
      case "drops":
        drops = true;
        if (e.raw.when !== undefined || (e.raw.region ?? "all") !== "all") approx.push("drop restrictions are ignored");
        break;
      case "promotion": {
        if (e.raw.mode && e.raw.mode !== "mandatory") approx.push("promotion treated as mandatory");
        if (e.raw.optionsFrom !== undefined) approx.push("computed promotion options are ignored");
        promotion = [...((e.raw.options ?? []) as string[])];
        break;
      }
    }
  }
  if (!kingRoyal && !extinction) reasons.push("without royal safety the game needs a king-capture rule");
  // With royal safety a king can never be captured, so a king-capture rule changes nothing.
  if (kingRoyal) extinction = false;
  if (Object.keys(w.snapshot.definitions).some((id) => id.includes(":effect/"))) approx.push("effects are ignored");

  // Pieces.
  const letters = new Map<string, string>();
  const custom: string[] = [];
  const used = new Set(Object.values(STANDARD));
  const pieceIds = Object.keys(w.snapshot.definitions).filter((id) => id.includes(":piece/"));
  for (const id of pieceIds) {
    const t = w.pieceType(id);
    if (STANDARD[id]) {
      letters.set(id, STANDARD[id]!);
      continue;
    }
    if (t.royal) {
      reasons.push(`${t.name}: custom royal pieces are not supported`);
      continue;
    }
    const forced = cfg.pieceApproximations?.[id];
    let b = forced ? { betza: forced, approximate: true, notes: [`${t.name}: approximated as "${forced}" (gamemode setting)`] } : pieceBetza(t.def);
    if ("reason" in b) {
      const lenient = pieceBetza(t.def, true);
      if ("reason" in lenient) {
        reasons.push(b.reason);
        continue;
      }
      b = lenient;
    }
    approx.push(...b.notes);
    let l = t.symbol.toLowerCase();
    if (!/^[a-z]$/.test(l) || used.has(l)) l = "abcdefghijlmostuvwxyz".split("").find((c) => !used.has(c)) ?? "";
    if (!l) {
      reasons.push("too many piece types");
      continue;
    }
    used.add(l);
    letters.set(id, l);
    custom.push(`${l}:${b.betza}`);
  }
  if (custom.length > 25) reasons.push("too many custom pieces");
  if (pieceIds.some((id) => id === "standard:piece/pawn")) {
    // The standard pawn's start and promotion rows must be the usual ones.
    const pr = (p: string, role: string) => {
      const name = (state.players[p]!.regions as Record<string, string> | undefined)?.[role];
      return name ? [...(w.regionSet(name) ?? [])].map((c) => topo.coordOf(c)![1]) : [];
    };
    const [a, b] = players;
    if (a && b) {
      const ok = pr(a, "pawnStart").every((y) => y === 1) && pr(b, "pawnStart").every((y) => y === H - 2) && pr(a, "promotion").every((y) => y === H - 1) && pr(b, "promotion").every((y) => y === 0);
      if (!ok) approx.push("pawn start/promotion rows differ from chess");
    }
  }
  if (reasons.length) return { ok: false, reasons: [...new Set(reasons)] };
  if (approx.length && cfg.allowPartial === false) return { ok: false, reasons: [...new Set(approx)].map((a) => `${a} (partial compatibility is disabled for this gamemode)`) };

  const promoLetters = promotion.map((p) => letters.get(p)).filter(Boolean) as string[];
  const promoEntry = compiled.get("promotion");
  if (promoEntry?.raw.optionTags !== undefined) {
    const { tagsMatch } = TAGS;
    for (const id of pieceIds) {
      const l = letters.get(id)!;
      if (!promoLetters.includes(l) && tagsMatch(promoEntry.raw.optionTags as never, w.pieceType(id).tags)) promoLetters.push(l);
    }
  }
  const partnerLetters = pieceIds.filter((id) => w.pieceType(id).tags.includes("castling_partner")).map((id) => letters.get(id)!);
  const variant = `mc${hash(JSON.stringify([W, H, custom, promoLetters, partnerLetters, kingRoyal, extinction, castling, drops, demote]))}`;
  const fileLetter = (x: number) => String.fromCharCode(97 + x);
  const lines = [`[${variant}:chess]`, `maxRank = ${H}`, `maxFile = ${fileLetter(W - 1)}`];
  custom.forEach((c, i) => lines.push(`customPiece${i + 1} = ${c}`));
  lines.push(`promotionPieceTypes = ${promoLetters.join("")}`);
  lines.push(`castling = ${castling}`);
  if (castling) lines.push(`castlingRookPieces = ${partnerLetters.join("")}`);
  if (!kingRoyal) lines.push("king = -", "commoner = k", "castlingKingPiece = k");
  if (extinction) lines.push("extinctionValue = loss", "extinctionPieceTypes = k");
  if (drops) lines.push("pieceDrops = true", "capturesToHand = true", "firstRankPawnDrops = true", "promotionZonePawnDrops = true");
  // Captured promoted pieces: back to pawns (Crazyhouse) or unchanged (dropLoop, "Loop chess").
  if (drops && !demote) lines.push("dropLoop = true");
  lines.push(`startFen = ${fairyFen(session, { variant, ini: "", letters, drops, demote, width: W, height: H }, true)}`);
  const unique = [...new Set(approx)];
  return { ok: true, level: unique.length ? "partial" : "full", approximations: unique, t: { variant, ini: `${lines.join("\n")}\n`, letters, drops, demote, width: W, height: H } };
}

function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h.toString(36);
}

const fileLetter = (x: number) => String.fromCharCode(97 + x);

export function squareOf(session: GameSession, cell: string): string | null {
  const c = session.world.topology.coordOf(cell);
  return c ? `${fileLetter(c[0])}${c[1] + 1}` : null;
}

export function cellOf(session: GameSession, square: string): string | null {
  const m = /^([a-z])(\d+)$/.exec(square);
  if (!m) return null;
  return session.world.topology.idAt([m[1]!.charCodeAt(0) - 97, Number(m[2]) - 1]) ?? null;
}

/** Position as Fairy-Stockfish FEN (pockets in brackets, Shredder castling letters). */
export function fairyFen(session: GameSession, t: FairyTranslation, initial = false): string {
  const w = session.world;
  const st = session.state;
  const [first, second] = st.playerOrder;
  const rows: string[] = [];
  for (let y = t.height - 1; y >= 0; y--) {
    let row = "";
    let empty = 0;
    for (let x = 0; x < t.width; x++) {
      const occ = st.occupancy[w.topology.idAt([x, y])!];
      if (!occ) {
        empty++;
        continue;
      }
      if (empty) row += String(empty);
      empty = 0;
      const p = st.pieces[occ]!;
      const l = t.letters.get(p.type) ?? "?";
      row += p.owner === first ? l.toUpperCase() : l;
      if (t.demote && t.drops && p.transformations.length && p.transformations[0]!.from !== p.type) row += "~";
    }
    if (empty) row += String(empty);
    rows.push(row);
  }
  let pocket = "";
  if (t.drops) {
    const held = Object.values(st.pieces).filter((p) => p.location === "reserve");
    pocket = `[${held.map((p) => ((p.heldBy ?? p.owner) === first ? t.letters.get(p.type)!.toUpperCase() : t.letters.get(p.type)!)).join("")}]`;
  }
  const side = st.control.currentPlayer === second ? "b" : "w";
  let castling = "";
  for (const owner of [first, second]) {
    const king = Object.values(st.pieces).find((p) => p.owner === owner && p.location === "board" && p.type === "standard:piece/king");
    if (!king || king.moveCount > 0) continue;
    const ky = w.topology.coordOf(king.cell!)![1];
    for (const p of Object.values(st.pieces)) {
      if (p.owner !== owner || p.location !== "board" || p.moveCount > 0 || !w.pieceType(p.type).tags.includes("castling_partner")) continue;
      const [px, py] = w.topology.coordOf(p.cell!)!;
      if (py !== ky) continue;
      const l = fileLetter(px);
      castling += owner === first ? l.toUpperCase() : l;
    }
  }
  let ep = "-";
  const v = st.vars.game.enPassant as { ply?: number; cell?: { id: string } } | null | undefined;
  if (!initial && v && Number(v.ply) === st.control.ply - 1 && v.cell) ep = squareOf(session, v.cell.id) ?? "-";
  const half = Number(st.vars.game.halfmoveClock ?? 0);
  return `${rows.join("/")}${pocket} ${side} ${castling ? sortCastling(castling) : "-"} ${ep} ${initial ? 0 : half} ${initial ? 1 : st.control.moveNumber}`;
}

const sortCastling = (c: string) => [...c].sort((a, b) => (a === a.toUpperCase() ? 0 : 1) - (b === b.toUpperCase() ? 0 : 1) || b.localeCompare(a)).join("");

/** UCI move text for a legal action (searchmoves), or null. */
export function uciOfAction(session: GameSession, a: GameAction, t?: FairyTranslation): string | null {
  if (a.kind === "drop" && t && a.piece && a.to) {
    const p = session.state.pieces[a.piece];
    const l = p ? t.letters.get(p.type) : undefined;
    const sq = squareOf(session, a.to);
    return l && sq ? `${l.toUpperCase()}@${sq}` : null;
  }
  if (!a.from || !a.to) return null;
  const partner = a.candidate?.partners?.[0];
  const from = squareOf(session, a.from);
  const to = squareOf(session, partner?.from ?? a.to);
  if (!from || !to) return null;
  const choice = Object.values(a.choices ?? {})[0];
  if (choice !== undefined) {
    const l = t?.letters.get(String(choice)) ?? String((session.world.snapshot.definitions[String(choice)] as { symbol?: string } | undefined)?.symbol ?? "").toLowerCase();
    return `${from}${to}${l}`;
  }
  return `${from}${to}`;
}
