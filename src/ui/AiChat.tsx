/**
 * The AI conversation for one pack (shared by the AI screen and the editor's AI panel): turns,
 * live progress with cancel, proposals with per-file selection and diffs, answers to questions,
 * apply / reject / undo. State lives in the AI store, so it survives leaving the screen.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Stage } from "../authoring/assistant.js";
import { aiStore, useAiConversations, type AiTurn } from "./ai-store.js";
import { downloadText } from "./download.js";

/** A small line diff (old → new) for the review. */
export function lineDiff(a: string, b: string): { op: " " | "-" | "+"; text: string }[] {
  const x = a ? a.split("\n") : [];
  const y = b.split("\n");
  if (x.length * y.length > 250_000) return [...x.map((t) => ({ op: "-" as const, text: t })), ...y.map((t) => ({ op: "+" as const, text: t }))];
  const n = x.length, m = y.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i]![j] = x[i] === y[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
  const out: { op: " " | "-" | "+"; text: string }[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { out.push({ op: " ", text: x[i]! }); i++; j++; }
    else if (L[i + 1]![j]! >= L[i]![j + 1]!) out.push({ op: "-", text: x[i++]! });
    else out.push({ op: "+", text: y[j++]! });
  }
  while (i < n) out.push({ op: "-", text: x[i++]! });
  while (j < m) out.push({ op: "+", text: y[j++]! });
  return out;
}

export function stageText(s: Stage | { stage: "loading" }): string {
  switch (s.stage) {
    case "loading": return "Loading the model…";
    case "planning": return "Planning…";
    case "writing": return `Writing · ${s.tokens} tokens${s.of > 1 ? ` · try ${s.attempt}/${s.of}` : ""}`;
    case "validating": return "Checking…";
    case "fixing": return `Fixing ${s.errors} problem${s.errors === 1 ? "" : "s"} · try ${s.attempt}/${s.of}`;
  }
}

export interface ChatContext {
  context?: string;
  attachments?: string[];
}

export function AiChat({ packId, name, isNew, origin, ready, notReady, getContext, attachBar, placeholder, onOpenFile, onPlay, compact }: {
  packId: string;
  name: string;
  isNew: boolean;
  origin: "ai" | "editor";
  ready: boolean;
  notReady?: React.ReactNode;
  getContext?: () => Promise<ChatContext> | ChatContext;
  attachBar?: React.ReactNode;
  placeholder?: string;
  onOpenFile?: (file: string) => void;
  onPlay?: (gamemode: string) => void;
  compact?: boolean;
}) {
  const convs = useAiConversations();
  const conv = convs.find((c) => c.packId === packId) ?? null;
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [peek, setPeek] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const running = conv?.running ?? null;
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "nearest" });
  }, [conv?.turns.length, running?.stage.stage]);
  // This conversation is on screen: its results are seen (the global indicator stops showing it).
  useEffect(() => {
    aiStore.setViewing(packId);
    return () => aiStore.setViewing(null);
  }, [packId]);
  useEffect(() => {
    if (conv?.unseen) aiStore.setViewing(packId);
  }, [conv?.unseen, packId]);

  const send = async () => {
    const text = prompt.trim();
    if (!text || running || !ready) return;
    setError(null);
    setPrompt("");
    const ctx = (await getContext?.()) ?? {};
    void aiStore.send(packId, text, { name, isNew, origin, ...(ctx.context ? { context: ctx.context } : {}), ...(ctx.attachments ? { attachments: ctx.attachments } : {}) }).catch((e) => {
      setError((e as Error).message);
      setPrompt((p) => p || text); // a refused request keeps its text
    });
  };
  const act = (f: () => Promise<void>) => void f().catch((e) => setError((e as Error).message));

  return (
    <div className={`ai-chat${compact ? " compact" : ""}`} data-testid="ai-chat">
      <div className="ai-turns">
        {!conv?.turns.length && <div className="ai-empty muted small">Describe a piece, rule or gamemode — or ask a question about this pack.</div>}
        {conv?.turns.map((t) => <TurnView key={t.id} t={t} packId={packId} onOpenFile={onOpenFile} onPlay={onPlay} act={act} />)}
        {running && (
          <div className="ai-stage" data-testid="ai-stage" role="status">
            <span className="spinner" /> <span>{stageText(running.stage)}</span>
            {running.stage.stage === "writing" && <button className="icon-btn" title={peek ? "Hide the text" : "Show the text"} onClick={() => setPeek(!peek)}>👁</button>}
            <button className="icon-btn danger" title="Cancel" aria-label="Cancel" onClick={() => aiStore.cancel(packId)} data-testid="ai-cancel">■</button>
            {running.stage.stage === "writing" && peek && <pre className="ai-log tiny">{running.stage.text.slice(-1200)}</pre>}
          </div>
        )}
        <div ref={end} />
      </div>
      {error && <div className="error small" role="alert">{error}</div>}
      {attachBar}
      <div className="ai-composer">
        <textarea
          rows={compact ? 2 : 3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder={placeholder ?? (conv?.turns.length ? "Refine it…" : "What should the AI make?")}
          disabled={!!running}
          data-testid="ai-prompt"
        />
        <div className="ai-composer-tools">
          {conv?.undo.length ? <button className="icon-btn" title={`Undo “${conv.undo.at(-1)!.label}”`} onClick={() => act(() => aiStore.undo(packId))} data-testid="ai-undo">↶</button> : null}
          {conv && !running && conv.turns.length > 0 && <button className="icon-btn" title="New conversation" onClick={() => aiStore.clear(packId)} data-testid="ai-clear">⟲</button>}
          <button className="btn-primary ai-send" disabled={!prompt.trim() || !!running || !ready} onClick={() => void send()} title={ready ? "Send (Enter)" : "Set up a model first"} data-testid="ai-send">
            {conv?.turns.length ? "Refine" : "Create"} ➤
          </button>
        </div>
      </div>
      {!ready && notReady}
    </div>
  );
}

function TurnView({ t, packId, onOpenFile, onPlay, act }: { t: AiTurn; packId: string; onOpenFile?: (f: string) => void; onPlay?: (g: string) => void; act: (f: () => Promise<void>) => void }) {
  const p = t.proposal;
  const files = useMemo(() => (p ? [...Object.keys(p.files), ...p.deleted] : []), [p]);
  const [sel, setSel] = useState<Set<string>>(() => new Set(files));
  useEffect(() => {
    setSel(new Set(files));
  }, [files]);
  const [open, setOpen] = useState<string | null>(null);
  const errors = p?.report.problems.filter((x) => x.severity === "error") ?? [];
  const warnings = p?.report.problems.filter((x) => x.severity === "warning") ?? [];
  const gamemodes = p?.report.gamemodes.filter((g) => g.ok).map((g) => g.id) ?? [];
  return (
    <div className="ai-turn">
      <div className="ai-user">
        {t.request}
        {t.attachments.length > 0 && <div className="ai-chips">{t.attachments.map((a) => <span key={a} className="chip">📎 {a}</span>)}</div>}
      </div>
      {t.notice && <div className="ai-bot ai-warn small" data-testid="ai-notice">⚠ {t.notice}</div>}
      {t.error && <div className="ai-bot error small">{t.error}</div>}
      {p?.answer && <div className="ai-bot ai-answer" data-testid="ai-answer">{p.answer}</div>}
      {p && !p.answer && (
        <div className={`ai-bot ai-proposal ${p.valid ? "valid" : "invalid"}`} data-testid="ai-proposal" data-valid={p.valid ? "1" : "0"}>
          <div className="ai-head">
            <span className={`ai-badge ${p.valid ? "ok" : "bad"}`} title={p.report.summary}>{p.valid ? "✓ valid" : `✗ ${errors.length}`}</span>
            <b>{p.summary}</b>
            {(p.attempts > 1 || p.autoFixes.length > 0) && <span className="muted tiny" title={p.autoFixes.join("\n")}>{p.attempts > 1 ? ` · ${p.attempts} tries` : ""}{p.autoFixes.length ? ` · ${p.autoFixes.length} auto-fixes` : ""}</span>}
          </div>
          <ul className="ai-files">
            {files.map((f) => {
              const deleted = p.deleted.includes(f);
              return (
                <li key={f}>
                  {t.state === "pending" && files.length > 1 && <input type="checkbox" checked={sel.has(f)} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(f); else n.delete(f); setSel(n); }} aria-label={`Include ${f}`} data-testid="ai-file-check" />}
                  <button className="link" onClick={() => setOpen(open === f ? null : f)} data-testid="ai-file">
                    <span className={`ai-op ${deleted ? "del" : p.before[f] === null ? "add" : "mod"}`}>{deleted ? "−" : p.before[f] === null ? "+" : "✎"}</span> {f}
                  </button>
                  {t.state !== "pending" && t.skipped?.includes(f) && <span className="muted tiny"> skipped</span>}
                  {open === f && !deleted && <Diff before={p.before[f] ?? ""} after={p.files[f]!} />}
                </li>
              );
            })}
          </ul>
          {errors.length > 0 && <ul className="ai-problems small">{errors.slice(0, 8).map((e, i) => <li key={i}>{e.file ? <code>{e.file}</code> : null} {e.message}</li>)}</ul>}
          {warnings.length > 0 && <details className="small"><summary>{warnings.length} warning{warnings.length === 1 ? "" : "s"}</summary><ul>{warnings.map((w, i) => <li key={i}>{w.file ? <code>{w.file}</code> : null} {w.message}</li>)}</ul></details>}
          {t.applyError && <div className="error small">{t.applyError}</div>}
          <div className="ai-actions">
            {t.state === "pending" && (
              <>
                <button className="btn-primary btn-sm" disabled={!p.valid || !sel.size} title={p.valid ? (sel.size < files.length ? "Apply the selected files (checked again first)" : "Apply") : "Only a valid proposal can be applied: refine it"} onClick={() => act(() => aiStore.apply(packId, t.id, sel.size < files.length ? [...sel] : undefined))} data-testid="ai-apply">
                  ✓ {sel.size < files.length ? `Apply ${sel.size}` : "Apply"}
                </button>
                {!p.valid && (
                  <button className="btn-secondary btn-sm" title="Write the files as they are (errors included) and fix them yourself in the editor; Undo takes them back" onClick={() => act(() => aiStore.apply(packId, t.id, sel.size < files.length ? [...sel] : undefined, { anyway: true }))} data-testid="ai-apply-anyway">
                    ✎ Apply anyway, fix in the editor
                  </button>
                )}
                <button className="btn-ghost btn-sm" onClick={() => act(() => aiStore.reject(packId, t.id))} data-testid="ai-reject">✕ Reject</button>
              </>
            )}
            {t.state === "applied" && <span className="ai-badge ok">applied</span>}
            {t.state === "partial" && <span className="ai-badge ok">partly applied</span>}
            {t.state === "rejected" && <span className="ai-badge">rejected</span>}
            {t.withErrors && <span className="ai-badge bad" title="Applied with errors: open the files in the editor to fix them">with errors</span>}
            {(t.state === "applied" || t.state === "partial") && onOpenFile && [(t.withErrors ? errors.find((e) => e.file && e.file in p.merged)?.file : undefined) ?? Object.keys(p.files).filter((f) => f !== "manifest.json")[0]].filter((f): f is string => !!f).map((f) => <button key={f} className="btn-ghost btn-sm" onClick={() => onOpenFile(f)} data-testid="ai-open-editor">✎ {t.withErrors ? "Fix in the editor" : "Open"}</button>)}
            {(t.state === "applied" || t.state === "partial") && onPlay && gamemodes.slice(0, 2).map((g) => <button key={g} className="btn-ghost btn-sm" onClick={() => onPlay(g)} data-testid="ai-play">▶ {g.split("/").pop()}</button>)}
            {!p.valid && <button className="icon-btn" title="Download as a JSON bundle (the editor's Import JSON bundle reads it)" data-testid="ai-download" onClick={() => downloadText(`${packId}.pack.json`, JSON.stringify({ files: Object.fromEntries(Object.entries(p.merged).map(([f, x]) => [f, JSON.parse(x)])) }, null, 2))}>⤓</button>}
          </div>
        </div>
      )}
    </div>
  );
}

function Diff({ before, after }: { before: string; after: string }) {
  const lines = useMemo(() => lineDiff(before, after), [before, after]);
  return <pre className="ai-diff tiny" data-testid="ai-diff">{lines.map((l, i) => <div key={i} className={l.op === "+" ? "add" : l.op === "-" ? "del" : ""}>{l.op} {l.text}</div>)}</pre>;
}

/** The global indicator: AI requests running or finished while their screen is not shown. */
export function AiActivity({ hiddenFor, onOpen }: { hiddenFor: (c: { origin: "ai" | "editor"; packId: string }) => boolean; onOpen: (c: { origin: "ai" | "editor"; packId: string }) => void }) {
  const convs = useAiConversations().filter((c) => (c.running || c.unseen) && !hiddenFor(c));
  if (!convs.length) return null;
  return (
    <div className="ai-activity" data-testid="ai-activity" role="status">
      {convs.map((c) => (
        <button key={c.packId} className={`ai-activity-chip${c.running ? " busy" : " done"}`} onClick={() => onOpen(c)} title="Open the AI conversation" data-testid="ai-activity-chip">
          {c.running ? <span className="spinner" /> : <span>✨</span>}
          <span>{c.running ? stageText(c.running.stage) : c.turns.at(-1)?.error ? "AI stopped" : "AI result ready"}</span>
          <span className="muted">· {c.name}</span>
        </button>
      ))}
    </div>
  );
}
