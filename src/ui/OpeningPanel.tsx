/**
 * Opening book panel (review and playground, 2026-12-22): the opening's name, whether the shown
 * move was a book move and where the game left the book, the book's continuations from the shown
 * position (book weight shares, names, the engine's view of each), alternatives to the move played,
 * optional arrows on the board; in the playground also search by name, typical ideas where a book
 * line has them, and practice against the book.
 */
import { useEffect, useState } from "react";
import type { OpeningTree, Continuation } from "../engines/opening-tree.js";
import type { PositionLines } from "../engines/analysis.js";
import type { GameSession } from "../session/session.js";
import type { GameController } from "./controller.js";

const bare = (san: string) => san.replace(/[+#!?]+$/, "");
export const sansOf = (s: GameSession) => s.state.history.actions.map((a) => bare(String((a.data as { san?: string }).san ?? "")));
const ARROWS_KEY = "modular-chess.book-arrows";

export interface BookArrow {
  from: string;
  to: string;
  label: string;
}

/** Book arrows on/off (remembered). */
export function useBookArrows(): [boolean, (v: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(ARROWS_KEY) !== "0";
    } catch {
      return true;
    }
  });
  return [on, (v) => {
    setOn(v);
    try {
      localStorage.setItem(ARROWS_KEY, v ? "1" : "0");
    } catch {
      /* not kept */
    }
  }];
}

/** Legal actions of `s` matching book SAN moves → arrows (moves the rules reject are skipped). */
export function bookArrows(s: GameSession | null, moves: Continuation[]): BookArrow[] {
  if (!s || !moves.length) return [];
  const p = s.actingPlayers()[0];
  if (!p) return [];
  const legal = s.legalActions(p);
  const out: BookArrow[] = [];
  for (const m of moves) {
    const a = legal.find((x) => bare(s.sanOf(x)) === m.san);
    if (a?.from && a.to) out.push({ from: a.from, to: a.to, label: `${m.san} · book ${Math.round(m.share * 100)}%` });
  }
  return out;
}

export function OpeningPanel({ ctl, tree, lines, explorer, arrowsOn, onArrows, onPlay }: {
  ctl: GameController;
  tree: OpeningTree;
  /** Engine lines of the shown position (to compare book moves with the engine). */
  lines: PositionLines | null;
  /** Playground: search, ideas, practice. */
  explorer: boolean;
  arrowsOn: boolean;
  onArrows(v: boolean): void;
  /** Plays SAN moves from the shown position, from the one before it, or from the start. */
  onPlay(moves: string[], from: "here" | "previous" | "start"): void;
}) {
  const [q, setQ] = useState("");
  const shown = ctl.shownPosition;
  const history = shown ? sansOf(shown) : [];
  const name = tree.nameAt(history);
  const inBook = tree.bookPlies(history) === history.length;
  const here = inBook ? tree.continuations(history) : [];
  const prev = history.length ? tree.continuations(history.slice(0, -1)) : [];
  const played = history.at(-1);
  // Where the game (the whole line) leaves the book.
  const line = sansOf(ctl.branch ? ctl.branch.session : ctl.session);
  const leftAt = tree.bookPlies(line);
  const two = ctl.session.state.playerOrder.length === 2;
  const moveName = (ply: number, san: string) => (two ? `${Math.floor(ply / 2) + 1}${ply % 2 === 0 ? "." : "…"} ${san}` : `${ply + 1}. ${san}`);
  const engineView = (san: string) => {
    const l = lines?.lines.find((x) => bare(x.san) === san);
    return l ? `${l.score >= 0 ? "+" : ""}${(l.score / 100).toFixed(2)}` : null;
  };
  const results = explorer ? tree.search(q, 12) : [];
  const ideas = inBook ? (tree.at(history)?.ideas ?? []) : [];

  // Practice: the book answers for the other side while the line stays in the book.
  const [practice, setPractice] = useState<string | null>(null);
  const [practiceNote, setPracticeNote] = useState<string | null>(null);
  useEffect(() => {
    if (!practice || !explorer || ctl.branch || !ctl.live) return;
    const s = ctl.session;
    const toMove = s.actingPlayers()[0];
    const h = sansOf(s);
    if (tree.bookPlies(h) < h.length) {
      const exp = tree.continuations(h.slice(0, -1)).map((c) => c.san);
      setPracticeNote(exp.length ? `Out of book: the book plays ${exp.slice(0, 4).join(", ")} here.` : "The book ends here.");
      return;
    }
    setPracticeNote(null);
    if (toMove === practice || s.result) return;
    const next = tree.continuations(h);
    if (!next.length) {
      setPracticeNote("End of the book line — well done.");
      return;
    }
    // Weighted choice among the book moves.
    let x = Math.random() * next.reduce((n, c) => n + c.weight, 0);
    const pick = next.find((c) => (x -= c.weight) <= 0) ?? next[0]!;
    const t = setTimeout(() => onPlay([pick.san], "here"), 450);
    return () => clearTimeout(t);
  }, [practice, explorer, ctl.version, tree]); // eslint-disable-line react-hooks/exhaustive-deps

  if (tree.empty) return <div className="muted small" data-testid="opening-none">No opening book covers this game.</div>;
  return (
    <div className="opening-panel" data-testid="opening-panel">
      <div className="op-name" data-testid="opening-name">
        {name.name ? <b>{name.name}</b> : <span className="muted">{history.length ? "Unnamed position" : "Starting position"}</span>}
        {name.eco ? <span className="badge">{name.eco}</span> : null}
      </div>
      <div className="muted small" data-testid="opening-status">
        {!history.length ? "Every book line starts here." : inBook ? `${played ? `${played} is a book move. ` : ""}Book position.` : `Out of book since ${moveName(leftAt, line[leftAt] ?? "")}${leftAt < history.length - 1 ? "" : " (this move)"}.`}
      </div>
      {here.length > 0 && (
        <div className="op-moves">
          <div className="row small"><span className="muted">Book moves here</span>
            <label className="row tiny op-arrows"><input type="checkbox" checked={arrowsOn} onChange={(e) => onArrows(e.target.checked)} data-testid="book-arrows" /> arrows</label>
          </div>
          <ul data-testid="book-moves">
            {here.slice(0, 8).map((c) => {
              const ev = engineView(c.san);
              return (
                <li key={c.san}>
                  <button className="pv-move" onClick={() => onPlay([c.san], "here")} data-testid={`book-move-${c.san}`} title={c.name ?? ""}>📖 {c.san}</button>
                  <span className="op-share" title="Share of the book's weight from this position (the book's own figures)"><i style={{ width: `${Math.round(c.share * 100)}%` }} /></span>
                  <span className="tiny muted">{Math.round(c.share * 100)}%</span>
                  {c.name ? <span className="tiny op-line-name">{c.name}</span> : null}
                  <span className={`tiny ${ev ? "" : "muted"}`} title="The engine's score for this move, when it is among the engine's lines">{ev ? `engine ${ev}` : ""}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {!explorer && history.length > 0 && prev.length > 1 && (
        <div className="small" data-testid="book-alternatives">
          <span className="muted">Book alternatives to {played}: </span>
          {prev.filter((c) => c.san !== played).slice(0, 5).map((c) => (
            <button key={c.san} className="pv-move" onClick={() => onPlay([c.san], "previous")} title={c.name ?? "Explore this book move"}>{c.san}</button>
          ))}
        </div>
      )}
      {ideas.length > 0 && <div className="small op-ideas" data-testid="opening-ideas">💡 {ideas.join(" ")}</div>}
      {explorer && (
        <>
          <input type="search" className="op-search" placeholder="Search openings by name…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search openings" data-testid="opening-search" />
          {results.length > 0 && (
            <ul className="op-results" data-testid="opening-results">
              {results.map((r) => (
                <li key={r.name}><button className="link small" onClick={() => onPlay(r.moves, "start")} title={r.moves.join(" ")}>{r.name}</button> <span className="tiny muted">{r.moves.length} moves</span></li>
              ))}
            </ul>
          )}
          <div className="row small op-practice">
            <span className="muted">Practice the book as</span>
            <select value={practice ?? ""} onChange={(e) => setPractice(e.target.value || null)} aria-label="Practice side" data-testid="opening-practice">
              <option value="">off</option>
              {ctl.session.state.playerOrder.map((p) => <option key={p} value={p}>{ctl.playerName(p)}</option>)}
            </select>
          </div>
          {practice && practiceNote && <div className="small op-note" data-testid="practice-note">{practiceNote}</div>}
        </>
      )}
    </div>
  );
}
