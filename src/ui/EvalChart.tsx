/**
 * Evaluation chart of the game review (2026-12-18): how the advantage moved through the game, from
 * the analysis already running (no extra searches). Click or tap anywhere to go to that position;
 * hover or focus to see the move, evaluation and its quality. Only the moments that matter are
 * marked. Fills in as positions are analysed; pending and unavailable positions stay blank. The
 * main game's evaluations are shown even while a variation is explored (it never changes them).
 */
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { AnalysisService } from "../engines/analysis.js";
import { buildTimeline, evalHeight, keyMoments, type KeyMoment, type Timeline, type TimelinePoint } from "../engines/eval-timeline.js";
import { qualityInfo } from "../engines/quality.js";
import { MATE } from "../engines/types.js";
import type { GameController } from "./controller.js";

/** The evaluation shown for a position: the deeper search when there is one (as the evaluation bar). */
export function shownEval(a: AnalysisService, i: number, player: string): number | null {
  const L = a.linesAt(i);
  if (L?.lines[0] && L.toMove) return L.toMove === player ? L.lines[0].score : -L.lines[0].score;
  return a.evaluationAt(i, player);
}

export const fmtCp = (cp: number) => (Math.abs(cp) >= MATE - 1000 ? `${cp > 0 ? "" : "−"}M${Math.max(1, Math.ceil((MATE - Math.abs(cp)) / 2))}` : `${cp >= 0 ? "+" : "−"}${(Math.abs(cp) / 100).toFixed(2)}`);

const KEY = "modular-chess.review-chart";
const W = 1000;
const H = 100;
const MOMENT: Record<KeyMoment["kind"], { color: string; label: string; symbol: string }> = {
  brilliant: { color: qualityInfo("brilliant")!.color, label: "Brilliant", symbol: "!!" },
  great: { color: qualityInfo("great")!.color, label: "Great move", symbol: "!" },
  blunder: { color: qualityInfo("blunder")!.color, label: "Blunder", symbol: "??" },
  mistake: { color: qualityInfo("mistake")!.color, label: "Mistake", symbol: "?" },
  decisive: { color: "#e0e0e0", label: "Decisive moment", symbol: "◆" },
};

function loadCollapsed(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEY) === "collapsed";
  } catch {
    return false;
  }
}

/** Runs of consecutive known points (gaps where positions are pending or have no evaluation). */
function runs(points: TimelinePoint[]): TimelinePoint[][] {
  const out: TimelinePoint[][] = [];
  let cur: TimelinePoint[] = [];
  for (const p of points) {
    if (p.v === null) {
      if (cur.length) out.push(cur);
      cur = [];
    } else cur.push(p);
  }
  if (cur.length) out.push(cur);
  return out;
}

export function EvalChart({ ctl, firstAtBottom, showQuality, moveLabel }: {
  ctl: GameController;
  firstAtBottom: boolean;
  showQuality: boolean;
  /** "12. Nf3" for position i (the move that led to it), null when it must stay hidden. */
  moveLabel(i: number): string | null;
}) {
  const a = ctl.analysis!;
  const s = ctl.session;
  const st = s.state;
  const order = st.playerOrder;
  const n = st.history.actions.length;
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const toggle = () => {
    const v = !collapsed;
    setCollapsed(v);
    try {
      globalThis.localStorage?.setItem(KEY, v ? "collapsed" : "open");
    } catch {
      /* the choice lasts for this session */
    }
  };

  // Rebuilt on every analysis update (cheap: one pass over the game).
  const tl: Timeline = buildTimeline({ n, players: [...order], evalAt: (i, p) => shownEval(a, i, p), toMoveAt: (i) => a.toMoveAt(i), unavailableAt: (i) => a.unavailableAt(i), analysed: (i) => a.analysed(i) });
  const moments = showQuality
    ? keyMoments(
        st.history.actions.map((r, k) => ({ index: k + 1, player: r.player, ...(r.analysis ? { quality: r.analysis.quality, before: r.analysis.before, after: r.analysis.after } : {}) })),
        tl,
      )
    : [];
  // Players' colours, the plain white and black softened as on the board's evaluation bar.
  const colorOf = (p: string) => {
    const c = String(st.players[p]?.color ?? "#888");
    return /^(white|#fff(fff)?)$/i.test(c) ? "#ececec" : /^(black|#000(000)?)$/i.test(c) ? "#3b3936" : c;
  };
  const x = (i: number) => (n ? (i / n) * W : W / 2);
  const y = (v: number) => {
    const h = evalHeight(v);
    return (firstAtBottom ? 1 - h : h) * H;
  };
  const current = ctl.branch ? ctl.branch.from : ctl.displayedIndex;

  const shapes = (() => {
    if (tl.mode === "two") {
      const top = colorOf(order[firstAtBottom ? 1 : 0]!);
      const bottom = colorOf(order[firstAtBottom ? 0 : 1]!);
      return runs(tl.series[0]!.points).map((r, k) => {
        const half = n ? W / n / 2 : W / 2;
        const x0 = r.length === 1 ? Math.max(0, x(r[0]!.i) - half) : x(r[0]!.i);
        const x1 = r.length === 1 ? Math.min(W, x(r[0]!.i) + half) : x(r[r.length - 1]!.i);
        const line = r.length === 1 ? `L${x0},${y(r[0]!.v!)} L${x1},${y(r[0]!.v!)}` : r.map((p) => `L${x(p.i)},${y(p.v!)}`).join(" ");
        return (
          <g key={k}>
            <rect x={x0} y={0} width={x1 - x0} height={H} fill={top} />
            <path d={`M${x0},${H} ${line} L${x1},${H} Z`} fill={bottom} />
            <path d={`M${line.slice(1)}`} fill="none" stroke="#8a8784" strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
          </g>
        );
      });
    }
    return tl.series.flatMap((se) =>
      runs(se.points).map((r, k) => <path key={`${se.player}-${k}`} d={r.map((p, j) => `${j ? "L" : "M"}${x(p.i)},${y(p.v!)}`).join(" ") + (r.length === 1 ? ` l2,0` : "")} fill="none" stroke={colorOf(se.player)} strokeWidth={2.2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />),
    );
  })();

  /** The value of position i for the tooltip and markers: the first player's (two players) or the acting player's. */
  const valueAt = (i: number): { v: number | null; player: string } => {
    if (tl.mode === "two") return { v: tl.series[0]!.points[i]?.v ?? null, player: order[0]! };
    for (const se of tl.series) {
      const p = se.points.find((q) => q.i === i);
      if (p) return { v: p.v, player: se.player };
    }
    // Not this player's turn data: the mover of the move into i (multiplayer marker placement).
    const who = st.history.actions[i - 1]?.player ?? order[0]!;
    return { v: a.evaluationAt(i, who), player: who };
  };

  const indexAt = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    return Math.max(0, Math.min(n, Math.round(((clientX - r.left) / Math.max(1, r.width)) * n)));
  };
  const go = (i: number) => ctl.view(i >= n ? null : i);
  const onKey = (e: KeyboardEvent) => {
    const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : e.key === "Home" ? -Infinity : e.key === "End" ? Infinity : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation(); // the game screen's own arrow keys would step a second time
    go(Math.max(0, Math.min(n, (Number.isFinite(d) ? current + d : d < 0 ? 0 : n))));
  };

  const tipIndex = hover ?? null;
  const tip = tipIndex === null ? null : (() => {
    const { v, player } = valueAt(tipIndex);
    const rec = st.history.actions[tipIndex - 1];
    const q = showQuality && rec?.analysis ? qualityInfo(rec.analysis.quality) : null;
    const m = moments.find((k) => k.index === tipIndex);
    const un = a.unavailableAt(tipIndex);
    const label = tipIndex === 0 ? "Start" : moveLabel(tipIndex);
    const evalText = v !== null ? `${fmtCp(v)}${tl.mode === "multi" || order.length !== 2 ? ` for ${ctl.playerName(player)}` : ""}` : un ? "no evaluation" : "analysing…";
    return { label, evalText, q: m?.kind === "decisive" ? MOMENT.decisive.label : q?.label ?? null, color: m ? MOMENT[m.kind].color : q?.color };
  })();

  const pct = (i: number) => `${(x(i) / W) * 100}%`;
  const summary = tl.done < tl.total ? `analysing ${tl.done}/${tl.total}` : moments.length ? `${moments.length} key moment${moments.length === 1 ? "" : "s"}` : "";
  return (
    <section className={`eval-chart${collapsed ? " collapsed" : ""}`} aria-label="Evaluation chart" data-testid="eval-chart" data-mode={tl.mode} data-done={tl.done} data-total={tl.total}>
      <header>
        <button className="eval-chart-toggle" onClick={toggle} aria-expanded={!collapsed} data-testid="eval-chart-toggle" title={collapsed ? "Show the evaluation chart" : "Hide the evaluation chart"}>
          <span aria-hidden>{collapsed ? "▸" : "▾"}</span> Evaluation
        </button>
        <span className="muted tiny">{summary}</span>
      </header>
      {!collapsed && (
        <div
          ref={box}
          className="eval-chart-plot"
          role="slider"
          tabIndex={0}
          aria-label="Position in the game (click to go there)"
          aria-valuemin={0}
          aria-valuemax={n}
          aria-valuenow={current}
          aria-valuetext={current === 0 ? "start" : (moveLabel(current) ?? `position ${current}`)}
          data-testid="eval-chart-plot"
          onPointerMove={(e: PointerEvent) => setHover(indexAt(e.clientX))}
          onPointerLeave={() => setHover(null)}
          onPointerDown={(e: PointerEvent) => {
            const i = indexAt(e.clientX);
            setHover(i);
            go(i);
          }}
          onKeyDown={onKey}
          onFocus={() => setHover(null)}
        >
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
            {shapes}
            <line x1={0} x2={W} y1={H / 2} y2={H / 2} className="mid" vectorEffect="non-scaling-stroke" />
          </svg>
          <div className="eval-chart-cursor" style={{ left: pct(current) }} data-testid="eval-chart-cursor" data-index={current} />
          {hover !== null && <div className="eval-chart-hover" style={{ left: pct(hover) }} />}
          {moments.map((m) => {
            const { v } = valueAt(m.index);
            if (v === null) return null;
            const st2 = MOMENT[m.kind];
            return (
              <span
                key={m.index}
                className={`eval-chart-dot k-${m.kind}${m.index === current ? " cur" : ""}`}
                style={{ left: pct(m.index), top: `${(y(v) / H) * 100}%`, background: st2.color }}
                title={`${moveLabel(m.index) ?? ""} — ${st2.label}`}
                data-testid="eval-chart-moment"
                data-kind={m.kind}
                data-index={m.index}
              />
            );
          })}
          {tip && hover !== null && (
            <div className={`eval-chart-tip${hover > n * 0.6 ? " left" : hover < n * 0.25 ? " right" : ""}`} style={{ left: pct(hover) }} data-testid="eval-chart-tip" role="status">
              {tip.label && <b>{tip.label}</b>} <span className="ev">{tip.evalText}</span>
              {tip.q && <span className="q" style={{ color: tip.color }}> · {tip.q}</span>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
