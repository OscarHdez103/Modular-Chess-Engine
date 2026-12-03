import { Runtime } from "../../src/runtime/bootstrap.js";
import type { GameSession } from "../../src/session/session.js";
import { builtinSource } from "../helpers.js";

let shared: Promise<Runtime> | null = null;

/** One runtime (content loaded once) shared by the integration tests. */
export function runtime(): Promise<Runtime> {
  shared ??= (async () => {
    const r = new Runtime({ sources: [builtinSource()] });
    await r.content.reload();
    return r;
  })();
  return shared;
}

export const CLASSIC = "standard:gamemode/classic";
export const KING_CAPTURE = "examples:gamemode/king_capture";
export const CHESS960 = "examples:gamemode/chess960";
export const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export interface Clock {
  t: number;
  now: () => number;
}
export function fakeClock(start = 1_000_000): Clock {
  const c: Clock = { t: start, now: () => c.t };
  return c;
}

export async function fen(f: string, opts: { gamemode?: string; clock?: string | null; now?: () => number; params?: Record<string, never | boolean | number | string>; seed?: string } = {}): Promise<GameSession> {
  const r = await runtime();
  return r.createSessionFromFen(opts.gamemode ?? CLASSIC, f, { seed: opts.seed ?? "t", ...(opts.clock !== undefined ? { clock: opts.clock } : {}), ...(opts.now ? { now: opts.now } : {}), ...(opts.params ? { params: opts.params } : {}) });
}

export async function game(gamemode = CLASSIC, opts: { clock?: string | null; now?: () => number; seed?: string; params?: Record<string, never | boolean | number | string> } = {}): Promise<GameSession> {
  const r = await runtime();
  return r.createSession(gamemode, { seed: opts.seed ?? "t", ...(opts.clock !== undefined ? { clock: opts.clock } : {}), ...(opts.now ? { now: opts.now } : {}), ...(opts.params ? { params: opts.params } : {}) });
}

/** Plays moves given in SAN (or keys/from-to), failing loudly on the first illegal one. */
export function play(s: GameSession, ...moves: string[]): string[] {
  const sans: string[] = [];
  for (const m of moves) {
    const r = s.submit(m);
    if (!r.ok) throw new Error(`Move ${m} failed: ${r.error} (position ${s.currentFen()})`);
    sans.push(r.san!);
  }
  return sans;
}

/** Legal moves in SAN, sorted. */
export function sans(s: GameSession): string[] {
  const legal = s.legalActions();
  return legal.map((a) => s.sanOf(a, legal)).sort();
}
