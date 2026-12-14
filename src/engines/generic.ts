/**
 * Generic fallback engine (spec §26 R26.26–R26.44): searches the application's own legal actions
 * (moves, drops, abilities, passes — everything the rules engine offers) on a forked session, so
 * it plays every gamemode, including ones no external engine understands (custom triggers,
 * abilities, effects, non-standard turn order). Existing engines were evaluated first:
 * Stockfish and Fairy-Stockfish are used where the rules can be expressed for them; general
 * game-playing systems (Ludii, GGP players) cannot run in-process or read this content model.
 *
 * Search: iterative-deepening alpha-beta (players other than the requester are treated as
 * opponents, so extra turns and multiplayer games work), principal-move ordering from a
 * position table, MVV-LVA capture ordering, killer moves, and a bounded capture quiescence
 * search. Evaluation (configurable heuristics): material (with per-tag multipliers), mobility,
 * threats, piece safety and an objective expression. Terminal positions come from the
 * gamemode's own end conditions (triggers that end the game need "includeSimulated" to be
 * foreseen); a royal piece is worth its material value.
 *
 * Resource limits: depth, time, nodes, a cap on table size; the search yields to the event loop
 * every few milliseconds so cancellation is honoured (it runs in a worker in the app).
 */
import type { JsonObject } from "../core/json.js";
import { createRngState } from "../core/rng.js";
import { tagsMatch, type TagMatch } from "../core/tags.js";
import { makeRef } from "../expressions/values.js";
import type { GameAction } from "../rules/types.js";
import type { GameSession } from "../session/session.js";
import type { GameResult } from "../state/types.js";
import { EngineAbortedError, MATE, type EngineProvider, type RankedAction, type SearchRequest, type SearchResult } from "./types.js";

interface Weights {
  material: number;
  mobility: number;
  threats: number;
  safety: number;
  /** Centipawns per step closer to the board centre (cheap positional term). */
  centrality: number;
  objective?: unknown;
  /** Material multipliers by tag, e.g. [{ "tags": ["royal"], "multiplier": 0 }]. */
  tagWeights?: { tags: TagMatch; multiplier: number }[];
  /** Centipawns the engine gives up to avoid a draw (repetitions, draw rules); default 20. */
  contempt?: number;
  /** Quiescence (capture) search depth. */
  quiescence?: number;
  /**
   * Search algorithm: alphabeta (default; two-player and paranoid multiplayer search) or mcts
   * (Monte Carlo Tree Search with UCT; each iteration re-seeds the game's random generator, so
   * random rule outcomes are sampled — a stochastic search for games with chance).
   */
  algorithm?: "alphabeta" | "mcts";
  /** MCTS: playout length in plies before the heuristic evaluation decides. */
  playoutPlies?: number;
}

class Stop extends Error {}

const yieldNow = () => new Promise<void>((r) => setTimeout(r, 0));
const MAX_TABLE = 200_000;
/** Captures more than this (centipawns) below the window are not searched in quiescence. */
const DELTA_MARGIN = 200;
/** Transposition-table bounds. */
const EXACT = 0;
const LOWER = 1;
const UPPER = 2;

/** Material lead (centipawns) from which the stronger side is rewarded for cornering the weaker royal. */
const MOPUP_LEAD = 400;
const MOPUP_EDGE = 10;
const MOPUP_NEAR = 6;

export class GenericEngine implements EngineProvider {
  constructor(
    readonly id: string,
    private readonly def: JsonObject,
  ) {}

  dispose(): void {}

  async analyse(req: SearchRequest): Promise<SearchResult> {
    const s = req.session.fork();
    const me = req.player;
    const h = (this.def.heuristics ?? {}) as Partial<Weights>;
    // Engine defaults, then the gamemode's own (engineEvaluation), then the bot profile's.
    const gm = ((req.session.world.gamemode as { engineEvaluation?: Partial<Weights> } | null)?.engineEvaluation ?? {}) as Partial<Weights>;
    const w: Weights = { material: 1, mobility: 0, threats: 0, safety: 0, centrality: 4, quiescence: 8, ...h, ...gm, ...((req.evaluation ?? {}) as Partial<Weights>) };
    const start = Date.now();
    const deadline = req.limits.timeMs ? start + req.limits.timeMs : Infinity;
    const maxDepth = Math.min(64, req.limits.depth ?? (req.limits.timeMs || req.limits.nodes ? 64 : 2));
    const nodeLimit = req.limits.nodes ?? Infinity;
    let nodes = 0;
    let lastYield = Date.now();
    const opponents = s.state.playerOrder.filter((p) => p !== me);
    const table = new Map<string, string>(); // position → best action key (move ordering only)
    // position → searched score with its depth and bound (exact / at least / at most, for `me`)
    const scores = new Map<string, { depth: number; score: number; flag: number; best: string | undefined }>();
    const killers: (string | undefined)[][] = [];
    const typeMul = new Map<string, number>();
    const mul = (type: string) => {
      let m = typeMul.get(type);
      if (m === undefined) {
        m = 1;
        for (const tw of w.tagWeights ?? []) if (tagsMatch(tw.tags, s.world.pieceType(type).tags)) m *= tw.multiplier;
        typeMul.set(type, m);
      }
      return m;
    };

    const check = async () => {
      nodes++;
      if ((nodes & 31) === 0) {
        const now = Date.now();
        if (now - lastYield > 15) {
          await yieldNow();
          lastYield = Date.now();
        }
        if (req.signal.aborted) throw new EngineAbortedError();
        if (now > deadline) throw new Stop();
      }
      if (nodes > nodeLimit) throw new Stop();
    };

    // Contempt: a draw counts as slightly bad for the searching side, so it plays on (avoids
    // repeating a position) unless it is clearly worse; legitimate draws still happen.
    const drawScore = -Number(w.contempt ?? 20);
    const terminal = (r: GameResult, ply: number): number => {
      if (r.status === "drawn") return drawScore;
      if (r.winners.includes(me)) return MATE - ply;
      return -(MATE - ply);
    };

    const value = (id: string) => {
      const p = s.state.pieces[id];
      return p ? s.rules.materialValue(id) * 100 * mul(p.type) : 0;
    };

    const topo = s.world.topology;
    const coords = topo.allCellIds.map((id) => topo.coordOf(id)!);
    const cx = (Math.min(...coords.map((c) => c[0])) + Math.max(...coords.map((c) => c[0]))) / 2;
    const cy = (Math.min(...coords.map((c) => c[1])) + Math.max(...coords.map((c) => c[1]))) / 2;
    const centre = new Map(topo.allCellIds.map((id) => {
      const [x, y] = topo.coordOf(id)!;
      return [id, -(Math.abs(x - cx) + Math.abs(y - cy))];
    }));
    const chebyshev = (a: string, b: string) => {
      const p = topo.coordOf(a)!;
      const q = topo.coordOf(b)!;
      return Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]));
    };
    const evaluate = (): number => {
      const st = s.state;
      let score = 0;
      let balance = 0;
      const royals: { mine: boolean; cell: string }[] = [];
      for (const p of Object.values(st.pieces)) {
        if (!p.owner || (p.location !== "board" && p.location !== "reserve")) continue;
        const t = s.world.pieceType(p.type);
        const owner = p.location === "reserve" ? (p.heldBy ?? p.owner) : p.owner;
        let v = 0;
        // Royal pieces count with their material value like any other (standard kings are worth 0).
        const m = value(p.id) * w.material * (p.location === "reserve" ? 0.9 : 1);
        v += m;
        balance += owner === me ? m : -m;
        if (t.royal && p.cell) royals.push({ mine: owner === me, cell: p.cell });
        if (w.centrality && p.cell && !t.royal) v += (centre.get(p.cell) ?? 0) * w.centrality;
        score += owner === me ? v : -v;
      }
      // Converting a winning advantage: with a clear material lead, the weaker side's royal piece
      // is better driven to the edge and approached (needed to finish games such as K+Q vs K
      // instead of shuffling); the defending side, seeing the same term, keeps its king central.
      if (Math.abs(balance) >= MOPUP_LEAD && royals.length >= 2) {
        const strong = balance > 0;
        for (const r of royals) {
          if (r.mine === strong) continue;
          let near = 0;
          for (const o of royals) if (o.mine === strong) near = Math.max(near, -chebyshev(o.cell, r.cell));
          const v = -(centre.get(r.cell) ?? 0) * MOPUP_EDGE + near * MOPUP_NEAR;
          score += strong ? v : -v;
        }
      }
      if (w.mobility) {
        const mine = s.rules.pseudoLegal(me).length;
        const theirs = opponents.reduce((n, o) => n + s.rules.pseudoLegal(o).length, 0) / Math.max(1, opponents.length);
        score += (mine - theirs) * 100 * w.mobility;
      }
      if (w.threats || w.safety) {
        const myThreats = s.rules.threatMap(me);
        for (const o of opponents) {
          const theirThreats = s.rules.threatMap(o);
          for (const [cell] of myThreats) {
            const id = st.occupancy[cell];
            if (id && st.pieces[id]?.owner === o) score += value(id) * w.threats * (theirThreats.has(cell) ? 0.5 : 1);
          }
          for (const [cell] of theirThreats) {
            const id = st.occupancy[cell];
            if (id && st.pieces[id]?.owner === me && !myThreats.has(cell)) score -= value(id) * w.safety;
          }
        }
      }
      if (w.objective !== undefined) {
        const ev = s.world.evaluator(st, { purity: "pure" });
        const v = ev.evaluate(w.objective, { state: makeRef("state", "state"), params: st.params, player: makeRef("player", me), lastPlayer: null, opponents: st.playerOrder.filter((p) => p !== me && st.players[p]?.status === "active").map((p) => makeRef("player", p)) });
        if (typeof v === "number") score += v;
      }
      return score;
    };

    /** Ordering: table move, captures by MVV-LVA, promotions/drops/abilities, killers, the rest. */
    const order = (acts: GameAction[], ply: number, hint?: string) => {
      const k = killers[ply] ?? [];
      const rank = (a: GameAction) => {
        if (a.key === hint) return 1e9;
        let r = 0;
        if (a.captures.length) {
          const victim = a.captures.reduce((n, id) => n + value(id), 0);
          const attacker = a.piece ? value(a.piece) : 0;
          r += 1e6 + victim * 10 - attacker / 10;
        }
        if (a.choices && Object.keys(a.choices).length) r += 5e5;
        if (a.key === k[0] || a.key === k[1]) r += 1e5;
        return r;
      };
      return acts.map((a) => [a, rank(a)] as const).sort((x, y) => y[1] - x[1]).map((x) => x[0]);
    };

    const remember = (key: string, best: string) => {
      if (table.size < MAX_TABLE) table.set(key, best);
    };

    // Repetition draws: the gamemode ends or lets players claim a draw on repeated positions.
    const repetitionDraws = [...s.rules.entries("endCondition"), ...s.rules.entries("drawClaim")].some((e) => /positionRepetition|positionCount/.test(JSON.stringify(e.raw)));
    const path: string[] = [];
    // Check only constrains moves when the gamemode protects royal pieces (royalSafety not "ignore").
    const checkMatters = s.rules.entries("royalSafety").some((e) => e.raw.mode !== "ignore");
    const quiesce = async (ply: number, qdepth: number, alpha: number, beta: number, mover: string): Promise<number> => {
      const maximizing = mover === me;
      // In check, standing pat is not an option: every legal reply is searched (mates are seen).
      let inCheck = false;
      try {
        inCheck = qdepth > 0 && checkMatters && s.rules.inCheck(mover);
      } catch {
        /* no royal concept in this gamemode */
      }
      if (inCheck) {
        const replies = s.rules.legal(mover);
        if (!replies.length) {
          const r = s.endResultForSearch();
          return r ? terminal(r, ply) : evaluate();
        }
        let best = maximizing ? -Infinity : Infinity;
        for (const a of order(replies, ply)) {
          await check();
          const mark = s.writer.beginSimulation();
          let v: number;
          try {
            s.applyForSearch(a);
            v = await node(0, ply + 1, alpha, beta, qdepth - 1);
          } finally {
            s.writer.endSimulation(mark);
          }
          if (maximizing ? v > best : v < best) best = v;
          if (maximizing) alpha = Math.max(alpha, v);
          else beta = Math.min(beta, v);
          if (beta <= alpha) break;
        }
        return best;
      }
      const stand = evaluate();
      if (qdepth <= 0) return stand;
      if (maximizing) {
        if (stand >= beta) return stand;
        alpha = Math.max(alpha, stand);
      } else {
        if (stand <= alpha) return stand;
        beta = Math.min(beta, stand);
      }
      const caps = s.rules.legal(mover).filter((a) => a.captures.length > 0);
      let best = stand;
      for (const a of order(caps, ply)) {
        // Delta pruning: a capture that cannot lift the score into the window is not searched.
        const gain = a.captures.reduce((n, id) => n + value(id), 0) + DELTA_MARGIN;
        if (maximizing ? stand + gain < alpha : stand - gain > beta) continue;
        await check();
        const mark = s.writer.beginSimulation();
        let v: number;
        try {
          s.applyForSearch(a);
          v = await node(0, ply + 1, alpha, beta, qdepth - 1);
        } finally {
          s.writer.endSimulation(mark);
        }
        if (maximizing) {
          if (v > best) best = v;
          alpha = Math.max(alpha, v);
        } else {
          if (v < best) best = v;
          beta = Math.min(beta, v);
        }
        if (beta <= alpha) break;
      }
      return best;
    };

    const node = async (depth: number, ply: number, alpha: number, beta: number, qdepth: number): Promise<number> => {
      await check();
      // Only the gamemode's own end conditions decide the game: capturing a royal piece is worth
      // what the rules (and the piece's material value) make it worth, nothing more.
      const r = s.endResultForSearch();
      if (r) return terminal(r, ply);
      const mover = s.actingPlayers()[0];
      if (!mover) return evaluate();
      const key = s.positionKey();
      // A position that already occurred (in the game or earlier on this line) counts as a draw
      // when the gamemode draws by repetition: the side that is ahead avoids repeating, and keeps
      // making progress instead of shuffling into a repetition draw.
      if (repetitionDraws && ply > 0 && (path.includes(key) || (s.state.history.positionCounts[key] ?? 0) > 0)) return drawScore;
      if (depth <= 0) return quiesce(ply, qdepth, alpha, beta, mover);
      path.push(key);
      try {
        return await expand(key, depth, ply, alpha, beta, qdepth, mover);
      } finally {
        path.pop();
      }
    };

    const expand = async (key: string, depth: number, ply: number, alpha: number, beta: number, qdepth: number, mover: string): Promise<number> => {
      // Transposition table: a result searched at least as deep can answer (or narrow) this node.
      const hit = scores.get(key);
      if (hit && hit.depth >= depth) {
        if (hit.flag === EXACT) return hit.score;
        if (hit.flag === LOWER && hit.score >= beta) return hit.score;
        if (hit.flag === UPPER && hit.score <= alpha) return hit.score;
      }
      const legal = s.rules.legal(mover);
      if (!legal.length) return evaluate();
      const a0 = alpha;
      const b0 = beta;
      const maximizing = mover === me;
      let best = maximizing ? -Infinity : Infinity;
      let bestKey: string | undefined;
      let i = 0;
      for (const a of order(legal, ply, table.get(key) ?? hit?.best)) {
        const mark = s.writer.beginSimulation();
        let v: number;
        try {
          s.applyForSearch(a);
          // Late quiet moves are first searched one ply shallower; re-searched fully if they look good.
          const reduce = depth >= 3 && i >= 4 && !a.captures.length && !(a.choices && Object.keys(a.choices).length) ? 1 : 0;
          v = await node(depth - 1 - reduce, ply + 1, alpha, beta, qdepth);
          if (reduce && (maximizing ? v > alpha : v < beta)) v = await node(depth - 1, ply + 1, alpha, beta, qdepth);
        } finally {
          s.writer.endSimulation(mark);
        }
        i++;
        if (maximizing ? v > best : v < best) {
          best = v;
          bestKey = a.key;
        }
        if (maximizing) alpha = Math.max(alpha, v);
        else beta = Math.min(beta, v);
        if (beta <= alpha) {
          if (!a.captures.length) {
            const k = (killers[ply] ??= []);
            if (k[0] !== a.key) {
              k[1] = k[0];
              k[0] = a.key;
            }
          }
          break;
        }
      }
      if (bestKey) remember(key, bestKey);
      // Mate scores depend on the distance from the root: not reused from another ply.
      if (Math.abs(best) < MATE - 1000 && scores.size < MAX_TABLE) scores.set(key, { depth, score: best, flag: best <= a0 ? UPPER : best >= b0 ? LOWER : EXACT, best: bestKey });
      return best;
    };

    let rootLegal = s.rules.legal(me);
    if (req.restrictTo) {
      const allow = new Set(req.restrictTo);
      rootLegal = rootLegal.filter((a) => allow.has(a.key));
    }
    if (w.algorithm === "mcts") return this.mcts(s, me, rootLegal, req, w, { evaluate, check, terminal, deadline, nodeLimit, nodes: () => nodes });
    // Full-window scores for every root action when several are wanted (strategies rank them);
    // otherwise alpha-beta at the root too (other actions get upper bounds, still in order).
    const exactAll = req.multiPV > 1;
    let ranked: RankedAction[] = order(rootLegal, 0).map((a) => ({ key: a.key, score: 0 }));
    path.push(s.positionKey());
    let completed = 0;
    let stopped = false;
    for (let depth = 1; depth <= maxDepth && rootLegal.length && !stopped; depth++) {
      const next: RankedAction[] = [];
      let alpha = -Infinity;
      try {
        for (const r of ranked) {
          const a = rootLegal.find((x) => x.key === r.key)!;
          const mark = s.writer.beginSimulation();
          try {
            s.applyForSearch(a);
            next.push({ key: a.key, score: await node(depth - 1, 1, exactAll ? -Infinity : alpha, Infinity, w.quiescence ?? 4) });
          } finally {
            s.writer.endSimulation(mark);
          }
          alpha = Math.max(alpha, next[next.length - 1]!.score);
        }
      } catch (e) {
        if (!(e instanceof Stop)) throw e;
        stopped = true;
        // A partial iteration still improves the ranking when its first (principal) action was searched.
        if (next.length && next[0]!.key === ranked[0]!.key) {
          const seen = new Set(next.map((x) => x.key));
          ranked = [...next.sort((x, y) => y.score - x.score), ...ranked.filter((x) => !seen.has(x.key))];
        }
        break;
      }
      ranked = next.sort((x, y) => y.score - x.score);
      completed = depth;
      if (req.onProgress) {
        const top = ranked.slice(0, Math.max(1, req.multiPV)).map((r) => {
          const a = rootLegal.find((x) => x.key === r.key);
          return { ...r, depth, pv: a ? [s.sanOf(a)] : [] };
        });
        req.onProgress({ ranked: top, depth, nodes, provider: this.id });
      }
      if (Math.abs(ranked[0]!.score) > MATE - 1000) break; // forced mate found
    }
    for (const r of ranked) if (Math.abs(r.score) > MATE - 1000) r.mate = Math.sign(r.score) * Math.ceil((MATE - Math.abs(r.score)) / 2);
    // Every legal action is ranked (strategies such as "random among the best N" need them all).
    return { ranked, depth: completed, nodes, provider: this.id };
  }

  /** Monte Carlo Tree Search (UCT) over the same legal actions, with sampled randomness. */
  private async mcts(
    s: GameSession,
    me: string,
    rootLegal: GameAction[],
    req: SearchRequest,
    w: Weights,
    h: { evaluate(): number; check(): Promise<void>; terminal(r: GameResult, ply: number): number; deadline: number; nodeLimit: number; nodes(): number },
  ): Promise<SearchResult> {
    interface Node { key: string | null; mover: string; visits: number; value: number; children: Node[] | null; untried: GameAction[] | null }
    const root: Node = { key: null, mover: me, visits: 0, value: 0, children: [], untried: [...rootLegal] };
    const maxIterations = req.limits.depth ? req.limits.depth * 200 : Infinity;
    const toWin = (cp: number) => 1 / (1 + Math.exp(-cp / 400)); // centipawns → win probability for `me`
    const playout = w.playoutPlies ?? 6;
    let iterations = 0;
    let rng = (s.state.rng as { draws?: number }).draws ?? 0;
    try {
      while (iterations < maxIterations && rootLegal.length) {
        await h.check();
        iterations++;
        const mark = s.writer.beginSimulation();
        try {
          // Sample a different random future each iteration (chance outcomes).
          s.writer.set(s.state, "rng", createRngState(`mcts-${iterations}-${rng++}`) as never);
          const path: Node[] = [root];
          let node = root;
          let ply = 0;
          let result: number | null = null;
          // Selection.
          while (node.untried && node.untried.length === 0 && node.children && node.children.length) {
            const parentVisits = node.visits;
            const sign = node.mover === me ? 1 : -1;
            node = node.children.reduce((best, c) => {
              const q = sign > 0 ? c.value / c.visits : 1 - c.value / c.visits;
              const u = q + 1.4 * Math.sqrt(Math.log(parentVisits) / c.visits);
              const bq = sign > 0 ? best.value / best.visits : 1 - best.value / best.visits;
              return u > bq + 1.4 * Math.sqrt(Math.log(parentVisits) / best.visits) ? c : best;
            });
            const a = s.rules.legal(s.actingPlayers()[0] ?? me).find((x) => x.key === node.key);
            if (!a) break;
            s.applyForSearch(a);
            ply++;
            path.push(node);
          }
          // Expansion.
          const r0 = s.endResultForSearch();
          if (r0) result = toWin(h.terminal(r0, ply));
          else if (node.untried === null) {
            const mover = s.actingPlayers()[0];
            node.untried = mover ? [...s.rules.legal(mover)] : [];
            node.children = [];
          }
          if (result === null && node.untried && node.untried.length) {
            const a = node.untried.splice(Math.floor(((iterations * 2654435761) >>> 0) % node.untried.length), 1)[0]!;
            const mover = s.actingPlayers()[0] ?? me;
            s.applyForSearch(a);
            ply++;
            const child: Node = { key: a.key, mover: s.actingPlayers()[0] ?? mover, visits: 0, value: 0, children: null, untried: null };
            node.children!.push(child);
            path.push(child);
          }
          // Playout: a few random plies, then the heuristic evaluation.
          if (result === null) {
            for (let i = 0; i < playout; i++) {
              const r = s.endResultForSearch();
              if (r) {
                result = toWin(h.terminal(r, ply));
                break;
              }
              const mover = s.actingPlayers()[0];
              const legal = mover ? s.rules.legal(mover) : [];
              if (!legal.length) break;
              s.applyForSearch(legal[((iterations * 40503 + i * 7919) >>> 0) % legal.length]!);
              ply++;
            }
            if (result === null) result = toWin(h.evaluate());
          }
          for (const n of path) {
            n.visits++;
            n.value += result;
          }
        } finally {
          s.writer.endSimulation(mark);
        }
      }
    } catch (e) {
      if (!(e instanceof Stop)) throw e;
    }
    const ranked: RankedAction[] = (root.children ?? [])
      .map((c) => ({ key: c.key!, score: Math.round(400 * Math.log((c.value / c.visits + 1e-6) / (1 - c.value / c.visits + 1e-6))), visits: c.visits }))
      .sort((a, b) => b.visits - a.visits || b.score - a.score)
      .map(({ key, score }) => ({ key, score }));
    for (const a of rootLegal) if (!ranked.some((r) => r.key === a.key)) ranked.push({ key: a.key, score: -MATE / 2 });
    return { ranked, depth: 0, nodes: h.nodes(), provider: this.id };
  }
}
