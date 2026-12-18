/**
 * The main screen's board (Phase 7B): slow engine games from interesting middlegame positions
 * (never the initial position), about one move a second. When a game is decided — a large advantage, a mate in sight, few
 * pieces left, or a result — it fades out and another position fades in, endlessly. It looks like
 * the static main-screen board apart from the moves, cannot be clicked, searches briefly between
 * long pauses on the engine's own worker, pauses while the window is hidden and stops entirely
 * when the main screen is left (the component unmounts).
 */
import { useEffect, useRef, useState } from "react";
import type { ContentRegistry } from "../content/registry.js";
import type { Runtime } from "../runtime/bootstrap.js";
import type { GameSession } from "../session/session.js";
import type { EngineProvider } from "../engines/types.js";
import { analysisEngineFor, createProvider, type EnginePlatform } from "./bots.js";
import { roleMarkup, type Glyph } from "./pieces.js";

/** Middlegames reached by well-known opening lines (20 plies each; generated and checked by tests). */
export const MENU_POSITIONS: readonly string[] = [
  "r1bq1rk1/2pnbppp/p2p1n2/1p2p3/3PP3/1BP2N1P/PP3PP1/RNBQR1K1 w - - 1 11",
  "r2q1rk1/1p1nbppp/p2pbn2/4p3/4P3/1NN1BP2/PPPQ2PP/2KR1B1R w - - 5 11",
  "rnb2rk1/p1p1qpp1/1p5p/3p4/3P4/4PN2/PP3PPP/R2QKB1R w KQ - 0 11",
  "r1bq1rk1/pppnn1bp/3p2p1/3Ppp2/2P1P3/2NN4/PP2BPPP/R1BQ1RK1 w - f6 0 11",
  "r1b1k1r1/ppq1np1Q/2n1p3/3pP3/3p4/P1P5/2P1NPPP/R1B1KB1R w KQq - 2 11",
  "r2qkbnr/pp1n1pp1/2p1p2p/7P/3P4/3Q1NN1/PPP2PP1/R1B1K2R w KQkq - 0 11",
  "r1bqr1k1/bpp2pp1/p1np1n1p/4p3/4P3/1BPP1N1P/PP1N1PP1/R1BQR1K1 w - - 2 11",
  "r2q1rk1/ppp1b1pp/1nn1bp2/4p3/1P6/P1NP1NP1/4PPBP/R1BQ1RK1 w - - 0 11",
  "rn1q1rk1/p4ppp/bp2pn2/2p3B1/Q2P4/P4N2/1P2PPPP/R3KB1R w KQ c6 0 11",
  "r1b2rk1/ppq1ppbp/2n3p1/2p5/2BPP3/2P1B3/P3NPPP/R2Q1RK1 w - - 6 11",
  "r3k2r/p1ppqpbp/b1p3p1/3nP3/2P2P2/1P6/P3Q1PP/RNB1KB1R w KQkq - 1 11",
  "2rq1rk1/pp1bppbp/2np1np1/8/2BNP3/2N1BP2/PPPQ2PP/2KR3R w - - 7 11",
  "r2q1rk1/pp1n1ppp/2p1pnb1/8/PbBPP3/2N2N2/1P2QPPP/R1B2RK1 w - - 1 11",
  "r2q1rk1/pb2nppp/1p1bpn2/2ppN3/3P1P2/2PBP1B1/PP1N2PP/R2QK2R w KQ - 1 11",
  "r1b1qrk1/1p2b1pp/n1pppn2/p4p2/2PP4/BPN1PNP1/P4PBP/R2Q1RK1 w - - 0 11",
  "r1bqr1k1/pp3pbp/n2p1np1/2pP4/4P3/2N5/PP1NBPPP/R1BQ1RK1 w - - 8 11",
  "r2q1rk1/ppp1bppp/8/3p1b2/1nPPn3/2N2N2/PP2BPPP/R1BQ1RK1 w - - 5 11",
  "1rbq1rk1/1pn1ppbp/p2p1np1/2pP4/P3PP2/2NB1N2/1PP3PP/R1B1QRK1 w - - 0 11",
  "rn1q1rk1/2p1bppp/p3pn2/1p6/3Pb3/5NP1/PPQBPPBP/RN3RK1 w - - 4 11",
  "r2qk2r/ppp2ppp/2n1b3/b2n4/2BP4/1Q3N2/P4PPP/RNB2RK1 w kq - 2 11",
  "1rbq1rk1/pp2npbp/3pp1p1/2p5/3nPP2/2NPBNP1/PPPQ2BP/R4RK1 w - - 8 11",
  "r2qk2r/p2nbppp/bpp1p3/3p4/2PP4/1PB3P1/P3PPBP/RN1QK2R w KQkq - 0 11",
  "rnb1k1nr/pp3p1p/2pp1q1b/8/3PP1pP/2N3N1/PPP3B1/R1BQK2R w KQkq - 1 11",
  "r1b1kb1r/ppp2pp1/2p5/4Pn1p/8/2N2N1P/PPP2PP1/R1B2RK1 w - h6 0 11"
];

const GAMEMODE = "standard:gamemode/classic";
/**
 * A move about every second: the pause after a move (longer than the slide, so movements never
 * overlap) plus the engine's short search; the fade between games and the pause on a decided one.
 */
export const MENU_TIMING = { moveMs: 830, thinkMs: 150, slideMs: 480, fadeMs: 1200, decidedHoldMs: 2200 };
const GLYPHS = new Set<Glyph>(["king", "queen", "rook", "bishop", "knight", "pawn"]);

/** Decided: mate in sight, a large advantage, few pieces left, a result, or long enough. */
export function menuGameDecided(s: GameSession, lastScore: { score: number; mate?: number | null } | null): boolean {
  if (s.state.result) return true;
  if (lastScore && (lastScore.mate !== undefined && lastScore.mate !== null)) return true;
  if (lastScore && Math.abs(lastScore.score) >= 600) return true;
  const pieces = Object.values(s.state.pieces).filter((p) => p.location === "board").length;
  return pieces <= 8 || s.state.history.actions.length >= 70;
}

interface View {
  pieces: { id: string; glyph: Glyph; white: boolean; x: number; y: number }[];
  last: { from: [number, number]; to: [number, number] } | null;
}

function viewOf(s: GameSession): View {
  const topo = s.world.topology;
  const white = s.state.playerOrder[0];
  const xy = (cell: string): [number, number] => {
    const c = topo.coordOf(cell)!;
    return [c[0] * 100, (7 - c[1]) * 100];
  };
  const pieces = Object.values(s.state.pieces)
    .filter((p) => p.location === "board" && p.cell)
    .map((p) => {
      const g = p.type.split("/").pop() as Glyph;
      const [x, y] = xy(p.cell!);
      return { id: p.id, glyph: GLYPHS.has(g) ? g : "pawn", white: p.owner === white, x, y };
    });
  const rec = s.state.history.actions.at(-1);
  const from = rec?.data.from as string | null | undefined;
  const to = rec?.data.to as string | null | undefined;
  return { pieces, last: from && to ? { from: xy(from), to: xy(to) } : null };
}

/** The animated board; falls back to the static picture (`fallback`) when it cannot run. */
export function MenuBoard({ runtime, registry, platform, light, dark, animate, reducedMotion, fallback }: { runtime: Runtime | null; registry: ContentRegistry | null; platform: EnginePlatform; light: string; dark: string; animate: boolean; reducedMotion: boolean; fallback: React.ReactNode }) {
  const [view, setView] = useState<View | null>(null);
  const [shown, setShown] = useState(false);
  const failed = useRef(false);
  useEffect(() => {
    if (!animate || !runtime || !registry || failed.current) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let abort: AbortController | null = null;
    let provider: EngineProvider | null = null;
    let session: GameSession | null = null;
    let order = Math.floor(Math.random() * MENU_POSITIONS.length);
    let last: { score: number; mate?: number | null } | null = null;
    const wait = (ms: number, then: () => void) => {
      timer = setTimeout(() => {
        timer = null;
        if (stopped) return;
        // Paused while the window is hidden; resumes when it is shown again.
        if (document.visibilityState === "hidden") return void document.addEventListener("visibilitychange", function again() { document.removeEventListener("visibilitychange", again); if (!stopped) wait(300, then); });
        then();
      }, ms);
    };
    const newGame = () => {
      try {
        session = runtime.createSessionFromFen(GAMEMODE, MENU_POSITIONS[order++ % MENU_POSITIONS.length]!, { seed: `menu${order}`, clock: null });
        last = null;
        if (!provider) {
          const pick = analysisEngineFor(registry, session, platform);
          if (!pick) throw new Error("no engine");
          provider = createProvider(pick.id, pick.engine, platform, { threads: 1, hashMb: 16 });
        }
        setView(viewOf(session));
        requestAnimationFrame(() => !stopped && setShown(true));
        wait(MENU_TIMING.moveMs + MENU_TIMING.fadeMs, step);
      } catch {
        failed.current = true;
        setView(null);
      }
    };
    const step = () => {
      const s = session!;
      if (menuGameDecided(s, last)) {
        // Let the decisive position be seen, then fade into the next game.
        return wait(MENU_TIMING.decidedHoldMs, () => {
          setShown(false);
          wait(MENU_TIMING.fadeMs, newGame);
        });
      }
      const player = s.state.control.currentPlayer!;
      abort = new AbortController();
      provider!
        .analyse({ session: s, player, limits: { timeMs: MENU_TIMING.thinkMs, depth: 10 }, multiPV: 3, signal: abort.signal })
        .then((r) => {
          if (stopped) return;
          const best = r.ranked[0];
          // A little variety: any line close to the best one.
          const close = r.ranked.filter((x) => best && x.score >= best.score - 25 && x.mate === best.mate);
          const pick = close[Math.floor(Math.random() * close.length)] ?? best;
          const res = pick ? s.submit(pick.key) : { ok: false };
          last = best ? { score: best.score, mate: best.mate ?? null } : null;
          if (!res.ok) last = { score: 10_000 };
          setView(viewOf(s));
          wait(MENU_TIMING.moveMs, step);
        })
        .catch(() => {
          if (stopped) return;
          failed.current = true;
          setView(null);
        });
    };
    newGame();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      abort?.abort();
      (provider as EngineProvider | null)?.dispose();
    };
  }, [animate, runtime, registry, platform]);
  if (!animate || !view) return <>{fallback}</>;
  const slide = reducedMotion ? "none" : `transform ${MENU_TIMING.slideMs}ms cubic-bezier(.3,.7,.3,1)`;
  return (
    <svg viewBox="0 0 800 800" aria-hidden data-testid="menu-board" data-pieces={view.pieces.length} pointerEvents="none">
      {Array.from({ length: 64 }, (_, i) => <rect key={i} x={(i % 8) * 100} y={Math.floor(i / 8) * 100} width={100} height={100} fill={((i % 8) + Math.floor(i / 8)) % 2 === 0 ? light : dark} />)}
      <g style={{ opacity: shown ? 1 : 0, transition: `opacity ${MENU_TIMING.fadeMs}ms ease` }} data-shown={shown ? "1" : "0"}>
        {view.last && (
          <>
            <rect x={view.last.from[0]} y={view.last.from[1]} width={100} height={100} fill="rgba(255,255,51,.45)" />
            <rect x={view.last.to[0]} y={view.last.to[1]} width={100} height={100} fill="rgba(255,255,51,.45)" />
          </>
        )}
        {view.pieces.map((p) => (
          <g key={p.id} style={{ transform: `translate(${p.x}px, ${p.y}px)`, transition: slide }}>
            <svg width={100} height={100} viewBox={roleMarkup(p.glyph, p.white).viewBox} dangerouslySetInnerHTML={{ __html: roleMarkup(p.glyph, p.white).markup }} />
          </g>
        ))}
      </g>
    </svg>
  );
}
