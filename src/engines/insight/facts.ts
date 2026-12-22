/**
 * Rule-based facts about a position for the insight detectors: threats (memoised per position),
 * material values, hanging pieces, geometry on grid boards and lines played out on copies.
 * Everything comes from the rules engine, so it holds for any gamemode's pieces and movement.
 */
import type { GameSession } from "../../session/session.js";
import type { PieceInstance } from "../../state/types.js";
import { takeOffBoard } from "../../state/mutations.js";
import type { GameFeatures } from "./types.js";

export interface StepRecord {
  piece: string | null;
  pieceType?: string;
  from: string | null;
  to: string | null;
  captures: string[];
  tags: string[];
  san: string;
  kind: string;
  ability?: string | null;
  choices?: Record<string, string>;
}

/** Royal pieces count as far more valuable than anything else in exchanges. */
export const ROYAL_VALUE = 100;

export class Facts {
  private threatCache = new Map<string, Map<string, string[]>>();
  constructor(readonly s: GameSession) {}

  get state() {
    return this.s.state;
  }

  /** Cells attacked (or defended) by `player`'s pieces → the pieces doing it. */
  threats(player: string): Map<string, string[]> {
    let m = this.threatCache.get(player);
    if (!m) {
      try {
        m = this.s.rules.threatMap(player);
      } catch {
        m = new Map();
      }
      this.threatCache.set(player, m);
    }
    return m;
  }

  piece(id: string): PieceInstance | undefined {
    return this.s.state.pieces[id];
  }

  onBoard(id: string): boolean {
    const p = this.s.state.pieces[id];
    return !!p && p.location === "board" && !!p.cell;
  }

  royal(id: string): boolean {
    const p = this.s.state.pieces[id];
    try {
      return !!p && this.s.rules.isRoyal(p);
    } catch {
      return false;
    }
  }

  value(id: string): number {
    if (!this.s.state.pieces[id]) return 0;
    return this.royal(id) ? ROYAL_VALUE : this.s.rules.materialValue(id);
  }

  name(id: string): string {
    const p = this.s.state.pieces[id];
    return p ? this.s.world.pieceType(p.type).name.toLowerCase() : "piece";
  }

  tags(id: string): readonly string[] {
    const p = this.s.state.pieces[id];
    return p ? this.s.world.pieceType(p.type).tags : [];
  }

  hasTag(id: string, tag: string): boolean {
    return this.tags(id).includes(tag);
  }

  pieces(player: string): PieceInstance[] {
    return Object.values(this.s.state.pieces).filter((p) => p.location === "board" && p.owner === player && !!p.cell);
  }

  at(cell: string): PieceInstance | undefined {
    const id = this.s.state.occupancy[cell];
    return id ? this.s.state.pieces[id] : undefined;
  }

  opponents(player: string): string[] {
    return this.s.state.playerOrder.filter((p) => p !== player && this.s.state.players[p]?.status !== "eliminated");
  }

  /** Pieces of the other players attacking `cell` (of a piece owned by `owner`). */
  attackers(cell: string, owner: string): string[] {
    return this.opponents(owner).flatMap((o) => this.threats(o).get(cell) ?? []);
  }

  /** Pieces of `owner` defending `cell` (other than the piece standing there). */
  defenders(cell: string, owner: string): string[] {
    const here = this.s.state.occupancy[cell];
    return (this.threats(owner).get(cell) ?? []).filter((id) => id !== here);
  }

  /**
   * A piece that can be won: attacked and either undefended or attacked by a cheaper piece.
   * Royal pieces are never "hanging" (check is its own concept).
   */
  hanging(id: string): boolean {
    const p = this.s.state.pieces[id];
    if (!p?.cell || !p.owner || p.location !== "board" || this.royal(id)) return false;
    const v = this.value(id);
    if (v < 1) return false;
    const att = this.attackers(p.cell, p.owner);
    if (!att.length) return false;
    if (!this.defenders(p.cell, p.owner).length) return true;
    return Math.min(...att.map((a) => this.value(a))) < v;
  }

  inCheck(player: string): boolean {
    try {
      return this.s.rules.inCheck(player);
    } catch {
      return false;
    }
  }

  material(player: string): number {
    let v = 0;
    for (const p of this.pieces(player)) if (!this.royal(p.id)) v += this.s.rules.materialValue(p.id);
    return v;
  }

  /** Material of `player` minus that of everyone else. */
  balance(player: string): number {
    return this.material(player) - this.opponents(player).reduce((n, o) => n + this.material(o), 0);
  }

  coord(cell: string): [number, number] | null {
    const c = this.s.world.topology.coordOf(cell);
    return c ? [c[0], c[1]] : null;
  }

  cellAt(x: number, y: number): string | null {
    const id = this.s.world.topology.idAt([x, y] as never);
    return id && this.s.state.board.cells[id]?.exists ? id : null;
  }

  forward(player: string): [number, number] {
    const f = this.s.state.players[player]?.forward as [number, number] | undefined;
    return f ?? [0, 1];
  }

  /** Cells of a player's named region (e.g. "promotion", "home"), or an empty set. */
  region(player: string, name: string): Set<string> {
    const mapped = this.s.state.players[player]?.regions?.[name] ?? name;
    return new Set(this.s.world.regionSet(mapped) ?? []);
  }

  /** The same position with one piece taken off the board (to test pins, skewers and x-rays). */
  without(id: string): Facts | null {
    const f = this.s.fork();
    try {
      f.writer.transaction(() => takeOffBoard(f.writer, id, "captured"));
      f.writer.commit();
      f.writer.replaced();
    } catch {
      return null;
    }
    return new Facts(f);
  }

  /** Pseudo-legal moves of a player (mobility), any turn. */
  mobility(player: string): number {
    try {
      return this.s.rules.pseudoLegal(player).length;
    } catch {
      return 0;
    }
  }
}

/** What the gamemode has (decides which concepts apply). */
export function featuresOf(s: GameSession): GameFeatures {
  const tags = new Set<string>();
  let royal = false;
  for (const p of Object.values(s.state.pieces)) {
    const t = s.world.pieceType(p.type);
    for (const x of t.tags) tags.add(x);
    try {
      if (s.rules.isRoyal(p)) royal = true;
    } catch {
      /* not royal */
    }
  }
  const topo = s.world.topology;
  const grid = topo.allCellIds.length > 0 && topo.allCellIds.every((id) => !!topo.coordOf(id)) && s.state.playerOrder.every((p) => Array.isArray(s.state.players[p]?.forward));
  return { royal, twoPlayers: s.state.playerOrder.length === 2, pawns: tags.has("pawn"), grid, tags };
}

/** A line played out on a copy: positions after each ply and what happened. */
export interface Playout {
  start: GameSession;
  plies: { san: string; player: string; rec: StepRecord; before: GameSession; after: GameSession }[];
  end: GameSession;
}

export function recordOf(s: GameSession): StepRecord | null {
  const a = s.state.history.actions.at(-1);
  if (!a) return null;
  const d = a.data as Partial<StepRecord>;
  return { piece: d.piece ?? null, ...(d.pieceType ? { pieceType: d.pieceType } : {}), from: d.from ?? null, to: d.to ?? null, captures: d.captures ?? [], tags: d.tags ?? [], san: d.san ?? "", kind: a.kind, ability: d.ability ?? null, ...(d.choices ? { choices: d.choices } : {}) };
}

/** Plays up to `plies` SAN moves of a line on copies (stops at the first the rules reject). */
export function playOut(start: GameSession, pv: string[], plies = 6): Playout {
  const out: Playout = { start, plies: [], end: start };
  let cur = start;
  for (const san of pv.slice(0, plies)) {
    if (cur.result) break;
    const p = cur.actingPlayers()[0];
    if (!p) break;
    const next = cur.fork();
    if (!next.submit(san, { player: p }).ok) break;
    const rec = recordOf(next);
    if (!rec) break;
    out.plies.push({ san, player: p, rec, before: cur, after: next });
    cur = next;
  }
  out.end = cur;
  return out;
}

/** Pieces present on the board in `a` and gone in `b`, by owner. */
export function lostBetween(a: GameSession, b: GameSession): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const p of Object.values(a.state.pieces)) {
    if (p.location !== "board" || !p.owner) continue;
    const q = b.state.pieces[p.id];
    if (!q || q.location !== "board") out.set(p.owner, [...(out.get(p.owner) ?? []), p.id]);
  }
  return out;
}

export const article = (w: string) => (/^[aeiou]/.test(w) ? `an ${w}` : `a ${w}`);
export const list = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
