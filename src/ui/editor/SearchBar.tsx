/**
 * Find and replace in the visual editor (Ctrl+F / Ctrl+H). Matches inside collapsed sections are
 * revealed (their cards and blocks open), scrolled to and highlighted. Replace only changes
 * editable values; read-only (built-in) documents can be searched but not changed.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { JsonObject, JsonValue } from "../../core/json.js";
import { findInJson, replaceInJson, type SearchHit } from "./search.js";

export function SearchBar({ value, readOnly, replaceOpen, onClose, onReplace, onReveal, initial }: { value: JsonObject; readOnly: boolean; replaceOpen: boolean; onClose(): void; onReplace(v: JsonValue, note: string): void; onReveal(hit: SearchHit | null): void; /** Opens on this query and match (from the editor's deep search). */ initial?: { query: string; caseSensitive: boolean; wholeWord: boolean; pointer: string; start: number } }) {
  const [q, setQ] = useState(initial?.query ?? "");
  const [r, setR] = useState("");
  const [cs, setCs] = useState(initial?.caseSensitive ?? false);
  const [ww, setWw] = useState(initial?.wholeWord ?? false);
  const [showReplace, setShowReplace] = useState(replaceOpen);
  const [i, setI] = useState(() => {
    if (!initial) return 0;
    const at = findInJson(value, initial.query, { caseSensitive: initial.caseSensitive, wholeWord: initial.wholeWord }).findIndex((h) => h.pointer === initial.pointer && h.start === initial.start);
    return Math.max(0, at);
  });
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => setShowReplace((x) => x || replaceOpen), [replaceOpen]);
  useEffect(() => input.current?.select(), [replaceOpen]);
  const opts = { caseSensitive: cs, wholeWord: ww };
  const hits = useMemo(() => findInJson(value, q, opts), [value, q, cs, ww]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = hits.length ? hits[Math.min(i, hits.length - 1)]! : null;
  useEffect(() => onReveal(cur), [cur?.pointer, cur?.start, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (d: number) => hits.length && setI((x) => (x + d + hits.length) % hits.length);
  const replaceOne = () => {
    if (!cur) return;
    if (!cur.replaceable) return onReplace(value, cur.kind === "key" ? "Property names are not replaced (rename fields in JSON)." : "This value cannot be replaced here.");
    const res = replaceInJson(value, q, r, opts, cur);
    onReplace(res.value, res.skipped[0] ? `Not replaced: ${res.skipped[0]}` : "");
  };
  const replaceAll = () => {
    const res = replaceInJson(value, q, r, opts);
    onReplace(res.value, `${res.replaced} replaced${res.skipped.length ? `; skipped: ${res.skipped.join("; ")}` : ""}.`);
  };
  return (
    <div className="ed-search" role="search" data-testid="ed-search-bar" onKeyDown={(e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
    }}>
      <div className="ed-search-row">
        <button className="ed-mini" aria-label={showReplace ? "Hide replace" : "Show replace"} onClick={() => setShowReplace((x) => !x)} disabled={readOnly}>{showReplace ? "▾" : "▸"}</button>
        <input ref={input} autoFocus placeholder="Find in this definition" value={q} onChange={(e) => { setQ(e.target.value); setI(0); }} aria-label="Find" data-testid="ed-find"
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); go(e.shiftKey ? -1 : 1); } }} />
        <button className={`ed-mini${cs ? " on" : ""}`} title="Match case" aria-pressed={cs} onClick={() => setCs((x) => !x)}>Aa</button>
        <button className={`ed-mini${ww ? " on" : ""}`} title="Whole word" aria-pressed={ww} onClick={() => setWw((x) => !x)}>ab|</button>
        <span className="muted small" data-testid="ed-find-count">{q ? (hits.length ? `${Math.min(i, hits.length - 1) + 1} of ${hits.length}` : "no results") : ""}</span>
        <button className="ed-mini" aria-label="Previous match" disabled={!hits.length} onClick={() => go(-1)}>↑</button>
        <button className="ed-mini" aria-label="Next match" disabled={!hits.length} onClick={() => go(1)}>↓</button>
        <button className="ed-mini" aria-label="Close search" onClick={onClose}>✕</button>
      </div>
      {showReplace && !readOnly && (
        <div className="ed-search-row">
          <span className="ed-mini-spacer" />
          <input placeholder="Replace with" value={r} onChange={(e) => setR(e.target.value)} aria-label="Replace" data-testid="ed-replace"
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); replaceOne(); } }} />
          <button className="btn-ghost btn-sm" disabled={!cur} onClick={replaceOne} data-testid="ed-replace-one">Replace</button>
          <button className="btn-ghost btn-sm" disabled={!hits.some((h) => h.replaceable)} onClick={replaceAll} data-testid="ed-replace-all">Replace all</button>
        </div>
      )}
      {cur && !cur.replaceable && showReplace && !readOnly && <div className="muted small">{cur.kind === "key" ? "This match is a property name: not replaceable here." : "This value is not replaceable here (identifier or schema version)."}</div>}
      {readOnly && <div className="muted small">Built-in content: search only (duplicate it to make changes).</div>}
    </div>
  );
}
