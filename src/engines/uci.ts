/**
 * UCI engine provider (spec §26 R26.12–R26.13), e.g. Stockfish. Only used for games the engine
 * definition declares compatible (see compat.ts). The position is sent as FEN; every move the
 * engine returns is mapped back onto the rules engine's own legal actions — a move that does not
 * match a legal action is rejected, never played.
 */
import type { JsonObject } from "../core/json.js";
import { log } from "../core/log.js";
const uciLog = (level: "debug" | "warn", m: string) => log("engine", level, m);
import type { GameAction } from "../rules/types.js";
import type { GameSession } from "../session/session.js";
import { cellOf, fairyFen, translateFairy, uciOfAction, type FairyTranslation } from "./fairy.js";
import { EngineAbortedError, MATE, type EngineProvider, type RankedAction, type SearchRequest, type SearchResult, type UciTransport, type UciTransportFactory } from "./types.js";

interface UciDef {
  binary: string;
  variants?: "fairy";
  options?: Record<string, string | number | boolean>;
  skillOption?: string;
  skillRange?: [number, number];
  eloOptions?: { limit: string; elo: string; min: number; max: number };
}

/**
 * Maps a UCI move (e2e4, e7e8q, e1h1 for Chess960 castling, P@e4 drops) onto a legal action, or
 * null. Squares are board coordinates (file letter + rank), so any rectangular board works.
 */
export function actionForUci(session: GameSession, legal: GameAction[], uci: string, t?: FairyTranslation): GameAction | null {
  const letterOf = (type: string) => t?.letters.get(type) ?? String((session.world.snapshot.definitions[type] as { symbol?: string } | undefined)?.symbol ?? "").toLowerCase();
  const drop = /^([A-Za-z])@([a-z]\d+)$/.exec(uci);
  if (drop) {
    const to = cellOf(session, drop[2]!);
    return legal.find((a) => a.kind === "drop" && a.to === to && a.piece && letterOf(session.state.pieces[a.piece]!.type) === drop[1]!.toLowerCase()) ?? null;
  }
  const m = /^([a-z]\d+)([a-z]\d+)([a-z])?$/.exec(uci);
  if (!m) return null;
  const from = cellOf(session, m[1]!);
  const to = cellOf(session, m[2]!);
  const promo = m[3];
  if (!from || !to) return null;
  const candidates = legal.filter((a) => a.from === from && (a.to === to || a.candidate?.partners.some((p) => p.from === to)));
  if (!promo) return candidates.find((a) => !a.choices || Object.keys(a.choices).length === 0) ?? candidates[0] ?? null;
  return candidates.find((a) => Object.values(a.choices ?? {}).some((c) => letterOf(String(c)) === promo)) ?? null;
}

/**
 * A FEN every UCI engine accepts: an en-passant square is kept only where the player to move could
 * capture (rank 6 for White, rank 3 for Black). Turn orders with several moves per turn otherwise
 * leave the mover's own double step there.
 */
export function uciSafeFen(fen: string, height = 8): string {
  const f = fen.split(" ");
  if (f.length < 4 || f[3] === "-") return fen;
  const rank = f[3]!.replace(/^[a-z]+/, "");
  const ok = (f[1] === "w" && rank === String(height - 2)) || (f[1] === "b" && rank === "3");
  if (!ok) f[3] = "-";
  return f.join(" ");
}

export class UciEngine implements EngineProvider {
  private transport: UciTransport | null = null;
  private listeners = new Set<(line: string) => void>();
  private ready: Promise<void> | null = null;
  private busy: Promise<unknown> = Promise.resolve();
  private loadedVariant: string | null = null;
  /**
   * Settles when the engine has answered a stopped search with its "bestmove". UCI engines answer
   * "isready" during a search, so without this a stopped search's late info lines and bestmove
   * (for the previous position) were read as the next search's results ("Engine move … is not a
   * legal action here" during game review).
   */
  private drained: Promise<void> = Promise.resolve();

  constructor(
    readonly id: string,
    private readonly def: JsonObject,
    private readonly factory: UciTransportFactory,
  ) {}

  private get uci(): UciDef {
    return this.def.uci as unknown as UciDef;
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    this.transport = this.factory(this.uci.binary);
    this.transport.onLine((line) => {
      for (const l of [...this.listeners]) l(line);
    });
    this.ready = this.waitFor("uciok", () => this.transport!.send("uci")).then(() => {
      this.transport!.send("setoption name UCI_Chess960 value true");
      for (const [k, v] of Object.entries(this.uci.options ?? {})) this.transport!.send(`setoption name ${k} value ${v}`);
      return this.waitFor("readyok", () => this.transport!.send("isready"));
    }).then(() => undefined);
    return this.ready;
  }

  private waitFor(token: string, send: () => void, signal?: AbortSignal, onLine?: (l: string) => void): Promise<string> {
    return new Promise((resolve, reject) => {
      const listener = (line: string) => {
        onLine?.(line);
        if (line.startsWith(token)) {
          this.listeners.delete(listener);
          signal?.removeEventListener("abort", onAbort);
          resolve(line);
        }
      };
      this.listeners.add(listener);
      // Only a search still running is stopped (an abort after "bestmove" must not wait for another).
      const onAbort = () => {
        this.transport?.send("stop");
        // Let the engine finish its "bestmove" for the stopped search before the next one.
        this.listeners.delete(listener);
        if (token === "bestmove") {
          this.drained = new Promise<void>((done) => {
            // An engine that cannot interrupt its search (some single-threaded WebAssembly builds)
            // would later answer the stopped search as if it were the next one: after 3 s it is
            // restarted instead, so the next search starts clean.
            const timer = setTimeout(() => {
              this.listeners.delete(drain);
              uciLog("warn", `${this.id}: no bestmove after stop within 3 s; restarting the engine`);
              this.restart();
              done();
            }, 3000);
            const drain = (l: string) => {
              if (!l.startsWith("bestmove")) return;
              clearTimeout(timer);
              this.listeners.delete(drain);
              done();
            };
            this.listeners.add(drain);
          });
        }
        reject(new EngineAbortedError());
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      send();
    });
  }

  analyse(req: SearchRequest): Promise<SearchResult> {
    // One search at a time per engine instance.
    const run = this.busy.then(() => this.search(req), () => this.search(req));
    this.busy = run.catch(() => undefined);
    return run;
  }

  private async search(req: SearchRequest): Promise<SearchResult> {
    if (req.signal.aborted) throw new EngineAbortedError();
    await this.start();
    await this.drained;
    if (req.signal.aborted) throw new EngineAbortedError();
    const t = this.transport!;
    const s = req.session;
    let fen: string | null;
    let tr: FairyTranslation | undefined;
    let approximate = false;
    if (this.uci.variants === "fairy") {
      const r = translateFairy(s);
      if (!r.ok) throw new Error(`Fairy-Stockfish cannot play this gamemode: ${r.reasons.join("; ")}`);
      tr = r.t;
      approximate = r.level === "partial";
      if (this.loadedVariant !== tr.variant) {
        if (!t.writeFile) throw new Error("This platform cannot configure Fairy-Stockfish variants");
        t.writeFile("/variants.ini", tr.ini);
        t.send("setoption name VariantPath value /variants.ini");
        t.send(`setoption name UCI_Variant value ${tr.variant}`);
        this.loadedVariant = tr.variant;
      }
      fen = fairyFen(s, tr);
    } else fen = s.currentFen();
    if (!fen) throw new Error("UCI engines need a FEN-expressible position");
    fen = uciSafeFen(fen, tr?.height ?? 8);
    // Turn orders where a player moves twice: the opponent may be left in check with this player to
    // move, which no UCI engine accepts as a position.
    for (const p of s.state.playerOrder) if (p !== req.player && s.state.players[p]?.status === "active" && s.rules.royalsOf(p).length && s.inCheck(p)) throw new Error("This position (the opponent is in check and it is not their move) cannot be sent to a UCI engine");
    const legalNow = s.rules.legal(req.player);
    const restrict = req.restrictTo ? legalNow.filter((a) => req.restrictTo!.includes(a.key)).map((a) => uciOfAction(s, a, tr)).filter(Boolean) : [];
    const multi = Math.max(1, Math.min(req.multiPV, req.restrictTo ? restrict.length || 1 : legalNow.length || 1));
    t.send(`setoption name MultiPV value ${multi}`);
    const u = this.uci;
    if (u.eloOptions) {
      const e = u.eloOptions;
      const on = req.targetElo !== undefined;
      t.send(`setoption name ${e.limit} value ${on}`);
      if (on) t.send(`setoption name ${e.elo} value ${Math.max(e.min, Math.min(e.max, req.targetElo!))}`);
    }
    await this.waitFor("readyok", () => t.send("isready"), req.signal);
    t.send(`position fen ${fen}`);
    uciLog("debug", `${this.id}: position fen ${fen} · multipv ${multi}${req.targetElo !== undefined ? ` · elo ${req.targetElo}` : ""}`);
    const lim = req.limits;
    const go = ["go", lim.depth ? `depth ${lim.depth}` : "", lim.timeMs ? `movetime ${lim.timeMs}` : "", lim.nodes ? `nodes ${lim.nodes}` : "", !lim.depth && !lim.timeMs && !lim.nodes ? "depth 10" : "", restrict.length ? `searchmoves ${restrict.join(" ")}` : ""].filter(Boolean).join(" ");
    const lines = new Map<number, { move: string; cp: number; mate: number | null; depth: number; pv: string[] }>();
    let nodes = 0;
    let lastEmit = 0;
    let emittedDepth = 0;
    const legal = legalNow;
    const toRanked = (withPv: boolean): RankedAction[] => {
      const ranked: RankedAction[] = [];
      const seen = new Set<string>();
      for (const [, l] of [...lines].sort((a, b) => a[0] - b[0])) {
        const a = actionForUci(s, legal, l.move, tr);
        if (!a) {
          // A stale or approximate (partial-translation) line the real rules forbid: dropped.
          uciLog(approximate ? "debug" : "warn", `${this.id}: line ${l.move} (depth ${l.depth}) is not legal in ${fen}; skipped`);
          continue;
        }
        if (seen.has(a.key)) continue;
        seen.add(a.key);
        ranked.push({ key: a.key, score: l.cp, mate: l.mate, depth: l.depth, ...(withPv ? { pv: pvToSan(s, l.pv, tr) } : {}) });
      }
      return ranked;
    };
    const best = await this.waitFor(
      "bestmove",
      () => t.send(go),
      req.signal,
      (line) => {
        if (/\b(upperbound|lowerbound)\b/.test(line)) return; // aspiration-window bounds are not evaluations
        const m = /^info .*?\bdepth (\d+)\b.*?\bmultipv (\d+)\b.*?\bscore (cp|mate) (-?\d+).*?\bnodes (\d+).*?\bpv (.+)$/.exec(line) ?? /^info .*?\bdepth (\d+)\b.*?\bscore (cp|mate) (-?\d+).*?\bnodes (\d+).*?\bpv (.+)$/.exec(line);
        if (!m) return;
        const withPv = m.length === 7;
        const depth = Number(m[1]);
        const idx = withPv ? Number(m[2]) : 1;
        const kind = withPv ? m[3] : m[2];
        const val = Number(withPv ? m[4] : m[3]);
        nodes = Number(withPv ? m[5] : m[4]);
        const pv = (withPv ? m[6] : m[5])!.trim().split(/\s+/);
        lines.set(idx, { move: pv[0]!, depth, pv, cp: kind === "cp" ? val : Math.sign(val) * (MATE - Math.abs(val) * 2), mate: kind === "mate" ? val : null });
        // A depth is complete when its last line arrives; report it (throttled) for progressive display.
        if (req.onProgress && idx === multi && depth > emittedDepth && Date.now() - lastEmit > 250) {
          lastEmit = Date.now();
          emittedDepth = depth;
          const ranked = toRanked(true);
          if (ranked.length) req.onProgress({ ranked, depth, nodes, provider: this.id, ...(approximate ? { approximate: true } : {}) });
        }
      },
    );
    const ranked = toRanked(!!req.onProgress || req.multiPV > 1);
    const bm = /^bestmove (\S+)/.exec(best)?.[1];
    if (!ranked.length && bm && bm !== "(none)") {
      const a = actionForUci(s, legal, bm, tr);
      if (!a) throw new Error(`Engine move ${bm} is not a legal action in ${fen}`);
      ranked.push({ key: a.key, score: 0 });
    }
    if (!ranked.length) throw new Error(approximate ? "The engine's approximation suggested no legal action" : `The engine suggested no legal action in ${fen}`);
    const chosen = bm && bm !== "(none)" ? actionForUci(s, legal, bm, tr) : null;
    if (approximate) {
      /* ranked actions are legal; evaluations are approximate (custom mechanics ignored) */
    }
    return { ranked, depth: Math.max(0, ...[...lines.values()].map((l) => l.depth)), nodes, provider: this.id, ...(chosen ? { best: chosen.key } : {}), ...(approximate ? { approximate: true } : {}) };
  }

  /** Ends the engine process; the next search starts a fresh one. */
  private restart(): void {
    const t = this.transport;
    this.transport = null;
    this.ready = null;
    this.listeners.clear();
    try {
      t?.send("quit");
      t?.terminate();
    } catch {
      /* already gone */
    }
  }

  dispose(): void {
    this.transport?.send("quit");
    this.transport?.terminate();
    this.transport = null;
    this.ready = null;
    this.loadedVariant = null;
  }
}

/** A UCI principal variation as SAN (played on a fork; stops at the first move the rules reject). */
function pvToSan(s: GameSession, pv: string[], tr: FairyTranslation | undefined, max = 12): string[] {
  const out: string[] = [];
  let f: GameSession | null = null;
  try {
    f = s.fork();
    for (const mv of pv.slice(0, max)) {
      const p = f.actingPlayers()[0];
      if (!p || f.result) break;
      const a = actionForUci(f, f.legalActions(p), mv, tr);
      if (!a) break;
      out.push(f.sanOf(a));
      if (!f.submit(a.key, { player: p }).ok) break;
    }
  } catch {
    /* partial continuation is fine */
  }
  return out;
}
