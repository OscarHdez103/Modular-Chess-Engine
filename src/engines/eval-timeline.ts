/**
 * Evaluation timeline of a game (review chart, 2026-12-18): the evaluation of every position as the
 * analysis service knows it, and the few moments worth marking. Pure functions over the existing
 * analysis results (no extra searches). Two-player games give one advantage curve (the first
 * player's view); other games give one curve per player, known at the positions where that player
 * acts (engine scores are from the acting player's view, so other players' values are not implied).
 */
import { expectedPoints } from "./quality.js";
import { MATE } from "./types.js";

export interface TimelineSource {
  /** Number of actions in the game (positions 0 … n). */
  n: number;
  players: string[];
  /** Evaluation of position i from a player's view (centipawns), null when not known. */
  evalAt(i: number, player: string): number | null;
  /** Player to act in position i, when analysed. */
  toMoveAt(i: number): string | null;
  /** Why position i has no evaluation (unavailable), else null. */
  unavailableAt(i: number): string | null;
  analysed(i: number): boolean;
}

export interface TimelinePoint {
  i: number;
  /** Centipawns from the series' player view; null = not known (pending or unavailable). */
  v: number | null;
  pending: boolean;
  unavailable?: string;
}

export interface TimelineSeries {
  player: string;
  points: TimelinePoint[];
}

export interface Timeline {
  mode: "two" | "multi";
  series: TimelineSeries[];
  /** Positions analysed so far / in total. */
  done: number;
  total: number;
}

export function buildTimeline(src: TimelineSource): Timeline {
  const total = src.n + 1;
  let done = 0;
  for (let i = 0; i <= src.n; i++) if (src.analysed(i)) done++;
  const point = (i: number, player: string): TimelinePoint => {
    const un = src.unavailableAt(i);
    const v = un ? null : src.evalAt(i, player);
    return { i, v, pending: !src.analysed(i), ...(un ? { unavailable: un } : {}) };
  };
  if (src.players.length === 2) {
    const p = src.players[0]!;
    return { mode: "two", series: [{ player: p, points: Array.from({ length: total }, (_, i) => point(i, p)) }], done, total };
  }
  const series = src.players.map((p) => ({ player: p, points: [] as TimelinePoint[] }));
  for (let i = 0; i <= src.n; i++) {
    const who = src.toMoveAt(i);
    const s = who ? series.find((x) => x.player === who) : undefined;
    if (s) s.points.push(point(i, who!));
  }
  return { mode: "multi", series, done, total };
}

/** Height of an evaluation on the chart, 0 (losing) … 1 (winning); mates at the ends. */
export function evalHeight(cp: number): number {
  if (Math.abs(cp) >= MATE - 1000) return cp > 0 ? 1 : 0;
  return 0.5 + 0.5 * Math.tanh(cp / 600);
}

/** A move as the review knows it (index = position after the move, 1-based). */
export interface TimelineMove {
  index: number;
  player: string | null;
  quality?: string;
  /** Evaluation before / after, from the mover's view (centipawns). */
  before?: number;
  after?: number;
}

export interface KeyMoment {
  index: number;
  kind: "brilliant" | "great" | "blunder" | "mistake" | "decisive";
  /** How important (for choosing which to show). */
  weight: number;
}

const BASE: Record<string, number> = { brilliant: 1, great: 0.6, blunder: 0.55, mistake: 0.25 };

/**
 * The moments worth a marker: brilliant and great moves, blunders, clear mistakes, and the moment the
 * game was decided — at most a handful (more for longer games), never crowded together, so the chart
 * stays readable. Inaccuracies and ordinary moves are never marked.
 */
export function keyMoments(moves: TimelineMove[], timeline: Timeline | null = null): KeyMoment[] {
  const n = moves.length;
  const cand: KeyMoment[] = [];
  for (const m of moves) {
    const q = m.quality;
    if (!q || !(q in BASE)) continue;
    const swing = m.before !== undefined && m.after !== undefined ? Math.abs(expectedPoints(m.after) - expectedPoints(m.before)) : 0;
    if (q === "mistake" && swing < 0.1) continue;
    cand.push({ index: m.index, kind: q as KeyMoment["kind"], weight: BASE[q]! + swing });
  }
  // The decisive moment (two players): after it the game stayed decided for the same side.
  if (timeline?.mode === "two") {
    const pts = timeline.series[0]!.points;
    const known = pts.filter((p) => p.v !== null);
    const last = known[known.length - 1];
    if (last && known.length >= 6) {
      const side = expectedPoints(last.v!) >= 0.85 ? 1 : expectedPoints(last.v!) <= 0.15 ? -1 : 0;
      if (side) {
        let k = known.length - 1;
        while (k > 0 && (side > 0 ? expectedPoints(known[k - 1]!.v!) >= 0.85 : expectedPoints(known[k - 1]!.v!) <= 0.15)) k--;
        const at = known[k]!.i;
        if (at > 0 && at < n && !cand.some((c) => Math.abs(c.index - at) <= 1)) cand.push({ index: at, kind: "decisive", weight: 0.7 });
      }
    }
  }
  const limit = Math.max(2, Math.min(10, Math.round(n / 8)));
  const gap = Math.max(2, Math.floor(n / 20));
  const out: KeyMoment[] = [];
  for (const c of cand.sort((a, b) => b.weight - a.weight)) {
    if (out.length >= limit) break;
    if (out.some((o) => Math.abs(o.index - c.index) <= gap)) continue;
    out.push(c);
  }
  return out.sort((a, b) => a.index - b.index);
}
