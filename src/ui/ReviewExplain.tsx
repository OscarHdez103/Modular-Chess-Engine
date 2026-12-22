/**
 * Review explanation of the shown move: the quality mark and one or two short sentences; the
 * better move as a button; "Show on the board" plays the line that explains it as a variation
 * (step through it with the arrows). Details list the findings; pointing at one highlights its
 * squares and arrows on the board. No move sequences in the text.
 */
import { useState } from "react";
import type { MoveAnalysis } from "../state/types.js";
import { CONCEPTS } from "../engines/insight/index.js";
import { qualityInfo } from "../engines/quality.js";

type Finding = NonNullable<MoveAnalysis["insights"]>[number];
export interface Highlight {
  cells: string[];
  arrows: { from: string; to: string; tone?: string }[];
}

const BAD = new Set(["inaccuracy", "mistake", "blunder"]);

export function ReviewExplain({ analysis, san, onHighlight, onLine, explained }: {
  analysis: MoveAnalysis;
  san: string;
  onHighlight(h: Highlight | null): void;
  /** Explores `moves` (up to index `upto`) from the position before the move or after it. */
  onLine(from: "before" | "after", moves: string[], upto: number): void;
  /** Fallback text for records without a summary (older saves). */
  explained: string;
}) {
  const [open, setOpen] = useState(false);
  const q = qualityInfo(analysis.quality);
  const insights = (analysis.insights ?? []) as Finding[];
  const bad = BAD.has(analysis.quality);
  // The line that shows the point: the punishment of an error, or the move's own idea.
  const key = insights.find((x) => x.line?.moves.length && (bad ? x.about !== "best" : x.about === "played"));
  const better = analysis.bestSan && analysis.bestSan !== san ? analysis.bestSan : null;
  const highlight = (x: Finding) => (x.cells?.length || x.arrows?.length ? () => onHighlight({ cells: x.cells ?? [], arrows: x.arrows ?? [] }) : undefined);
  return (
    <div className="explain" data-testid="quality-explain" onMouseLeave={() => onHighlight(null)}>
      <div className="explain-head">
        {q ? <span className="q-pill" style={{ background: q.color }}>{q.badge} {q.label}</span> : null}
        <b className="explain-san">{san}</b>
        {analysis.provisional ? <span className="muted tiny" data-testid="provisional" title="Judged from two different searches; a deeper search is checking it.">checking…</span> : null}
      </div>
      <p className="explain-text" data-testid="explain-summary" onMouseEnter={key ? highlight(key) : undefined}>{analysis.summary ?? explained}</p>
      {(better || key) && (
        <div className="explain-actions">
          {better && bad && (
            <button className="btn-secondary btn-sm" onClick={() => onLine("before", analysis.bestLine?.length ? analysis.bestLine : [better], 0)} data-testid="explain-best" title="Play the better move on the board">Best: {better}</button>
          )}
          {key?.line && (
            <button className="btn-ghost btn-sm" onClick={() => onLine(key.line!.from as "before" | "after", key.line!.moves, key.line!.moves.length - 1)} data-testid="explain-show" title="Play the line that shows it as a variation; step through it with the arrow keys">▶ Show on the board</button>
          )}
        </div>
      )}
      {insights.length > 1 && (
        <>
          <button className="link small explain-more" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="explain-more">{open ? "Fewer details" : "More details"}</button>
          {open && (
            <ul className="explain-details" data-testid="explain-details">
              {insights.map((x, i) => (
                <li key={i} data-concept={x.concept} onMouseEnter={highlight(x)} onFocus={highlight(x)} onMouseLeave={() => onHighlight(null)} tabIndex={0}>
                  <span className={`concept-tag cat-${x.category}`}>{x.label ?? CONCEPTS[x.concept]?.label ?? x.concept.split("/").pop()}</span>
                  <span className="explain-detail-text">{x.text}</span>
                  {x.line?.moves.length ? <button className="btn-icon tiny-btn" onClick={() => onLine(x.line!.from as "before" | "after", x.line!.moves, x.line!.moves.length - 1)} title="Show on the board" aria-label={`Show “${x.text}” on the board`}>▶</button> : null}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
