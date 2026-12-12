/**
 * Automated engine-versus-engine matches (spec §28 R28.29–R28.30, R37.6): plays a series of games
 * between bot seats through the authoritative session (every action validated), alternating
 * sides, and collects results and statistics. Runs asynchronously; cancellable; games longer than
 * `maxPlies` are adjudicated as draws ("move limit").
 */
import type { GameSession } from "../session/session.js";
import { BotRunner, type BotSeat } from "./runner.js";

export interface MatchGame {
  index: number;
  /** Bot label per player of this game. */
  seats: Record<string, string>;
  result: "won" | "drawn" | "aborted";
  winners: string[];
  /** Winning bot labels. */
  winnerBots: string[];
  reason: string;
  plies: number;
  ms: number;
  errors: string[];
  moves: string[];
}

export interface MatchStats {
  games: number;
  /** Per bot label. */
  bots: Record<string, { wins: number; losses: number; draws: number; score: number; asFirst: { wins: number; games: number } }>;
  reasons: Record<string, number>;
  averagePlies: number;
  averageMsPerPly: number;
  errors: number;
}

export interface MatchOptions {
  games: number;
  /** Bot labels in seat order (e.g. ["Stockfish 1500", "Built-in L6"]). Sides alternate each game. */
  labels: string[];
  /** A fresh session for game i (seed varies per game). */
  createSession(i: number): GameSession;
  /** Seats for game i: player → bot (bot label order already rotated by the caller's `labels`). */
  createSeats(i: number, session: GameSession, assignment: Record<string, number>): Map<string, BotSeat>;
  maxPlies?: number;
  alternate?: boolean;
  /** Adjudication: a game ends when every bot agrees for `plies` consecutive decisions that one side is ahead by ≥ `cp`. */
  adjudicate?: { cp: number; plies: number };
  signal?: AbortSignal;
  onGame?(g: MatchGame, stats: MatchStats): void;
  /** A game starts (to show it while it is played). */
  onStart?(index: number, session: GameSession, labels: Record<string, string>): void;
  /** A move was played in game `index`. */
  onMove?(index: number, session: GameSession): void;
  /** Pause between moves in ms, read before every move (0 = as fast as the bots play). */
  pace?(): number;
}

export function emptyStats(labels: string[]): MatchStats {
  return {
    games: 0,
    bots: Object.fromEntries(labels.map((l) => [l, { wins: 0, losses: 0, draws: 0, score: 0, asFirst: { wins: 0, games: 0 } }])),
    reasons: {},
    averagePlies: 0,
    averageMsPerPly: 0,
    errors: 0,
  };
}

export function addGame(stats: MatchStats, g: MatchGame, firstPlayer: string): void {
  const n = stats.games;
  stats.games++;
  stats.averagePlies = (stats.averagePlies * n + g.plies) / stats.games;
  stats.averageMsPerPly = (stats.averageMsPerPly * n + (g.plies ? g.ms / g.plies : 0)) / stats.games;
  stats.reasons[g.reason] = (stats.reasons[g.reason] ?? 0) + 1;
  stats.errors += g.errors.length;
  for (const [player, label] of Object.entries(g.seats)) {
    const b = (stats.bots[label] ??= { wins: 0, losses: 0, draws: 0, score: 0, asFirst: { wins: 0, games: 0 } });
    if (player === firstPlayer) b.asFirst.games++;
    if (g.result === "drawn" || g.result === "aborted") {
      b.draws++;
      b.score += 0.5;
    } else if (g.winners.includes(player)) {
      b.wins++;
      b.score += 1;
      if (player === firstPlayer) b.asFirst.wins++;
    } else b.losses++;
  }
}

/** Plays one game to the end; resolves with its record. */
export function playGame(index: number, session: GameSession, seats: Map<string, BotSeat>, labels: Record<string, string>, maxPlies: number, signal?: AbortSignal, adjudicate?: { cp: number; plies: number }, watch?: { onMove?(index: number, session: GameSession): void; pace?(): number }): Promise<MatchGame> {
  // Automated games skip the bots' cosmetic thinking delay.
  for (const seat of seats.values()) {
    seat.profile = { ...seat.profile, personality: { thinkDelayMs: 0 } };
    seat.settings = { ...seat.settings, thinkDelayMs: 0 };
  }
  return new Promise((resolve) => {
    const t0 = Date.now();
    const errors: string[] = [];
    let done = false;
    const runner = new BotRunner(session, seats, {
      play: (key, player) => {
        const ok = session.submit(key, { player }).ok;
        if (ok) watch?.onMove?.(index, session);
        const wait = watch?.pace?.() ?? 0;
        if (wait > 0) setTimeout(step, wait);
        else queueMicrotask(step);
        return ok;
      },
      choose: (v) => {
        session.resolveChoice(v);
        watch?.onMove?.(index, session);
        queueMicrotask(step);
      },
      onError: (_p, m) => errors.push(m),
      onDecision: (player, info) => {
        if (!adjudicate) return;
        const top = info.result.ranked[0];
        if (!top) return;
        // Track who the bots think is winning (scores are from the deciding player's view).
        const leader = top.score >= adjudicate.cp ? player : top.score <= -adjudicate.cp ? session.state.playerOrder.find((p) => p !== player)! : null;
        streak = leader && leader === lastLeader ? streak + 1 : leader ? 1 : 0;
        lastLeader = leader;
        if (leader && streak >= adjudicate.plies) queueMicrotask(() => finish("won", [leader], "adjudicated"));
      },
    }, { defaultTimeoutMs: 60_000 });
    let streak = 0;
    let lastLeader: string | null = null;
    const finish = (result: MatchGame["result"], winners: string[], reason: string) => {
      if (done) return;
      done = true;
      runner.cancel();
      resolve({
        index,
        seats: labels,
        result,
        winners,
        winnerBots: winners.map((w) => labels[w]!).filter(Boolean),
        reason,
        plies: session.state.history.actions.length,
        ms: Date.now() - t0,
        errors,
        moves: session.state.history.actions.map((a) => String((a.data as { san?: string; key?: string }).san ?? (a.data as { key?: string }).key)),
      });
    };
    signal?.addEventListener("abort", () => finish("aborted", [], "cancelled"), { once: true });
    let idle = 0;
    function step() {
      if (done) return;
      const r = session.result;
      if (r) return finish(r.status, r.winners, r.reason);
      if (session.state.history.actions.length >= maxPlies) return finish("drawn", [], "move limit");
      const before = runner.thinking;
      runner.poke();
      if (!runner.thinking && !before && !session.pendingChoice) {
        // No bot can act (e.g. a human seat or a stuck position): give up rather than hang.
        if (++idle > 3) return finish("aborted", [], "no bot can act");
        setTimeout(step, 50);
      } else idle = 0;
    }
    step();
  });
}

/** Runs a whole match. */
export async function runMatch(opts: MatchOptions): Promise<{ games: MatchGame[]; stats: MatchStats }> {
  const stats = emptyStats(opts.labels);
  const games: MatchGame[] = [];
  for (let i = 0; i < opts.games; i++) {
    if (opts.signal?.aborted) break;
    const session = opts.createSession(i);
    const order = session.state.playerOrder;
    const rot = opts.alternate === false ? 0 : i % opts.labels.length;
    const assignment: Record<string, number> = {};
    const labels: Record<string, string> = {};
    order.forEach((p, k) => {
      const bot = (k + rot) % opts.labels.length;
      assignment[p] = bot;
      labels[p] = opts.labels[bot]!;
    });
    const seats = opts.createSeats(i, session, assignment);
    opts.onStart?.(i, session, labels);
    const g = await playGame(i, session, seats, labels, opts.maxPlies ?? 300, opts.signal, opts.adjudicate, { ...(opts.onMove ? { onMove: opts.onMove } : {}), ...(opts.pace ? { pace: opts.pace } : {}) });
    for (const s of new Set([...seats.values()].map((x) => x.provider))) s.dispose();
    games.push(g);
    addGame(stats, g, order[0]!);
    opts.onGame?.(g, stats);
  }
  return { games, stats };
}
