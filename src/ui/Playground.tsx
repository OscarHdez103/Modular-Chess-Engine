/**
 * Analysis playground (2026-12-22): a board for free analysis, separate from the developer test
 * mode. Setup: gamemode, starting board, a position (start, FEN or the game's own position text,
 * a saved game or study, or edited by hand), extensions, and which players (if any) an engine
 * plays. In the game screen: every side can be moved; moves at an earlier position start a new
 * line; the study tree keeps every line (variations, comments); the position editor, analysis
 * settings and study saving live in the panels below. No clocks, no statistics; experimenting
 * continues after the game ends in a position (the move list and the tree stay usable).
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { JsonValue } from "../core/json.js";
import type { ContentRegistry } from "../content/registry.js";
import type { Runtime } from "../runtime/bootstrap.js";
import type { SaveMeta } from "../persistence/save.js";
import { placementOf, type Placement } from "../persistence/placement.js";
import type { GameController } from "./controller.js";
import { botAvailability, botProfiles, type BotChoice, type EnginePlatform } from "./bots.js";
import { BoardPicker, GamemodePicker } from "./setup.js";
import { ExtensionsPanel } from "./screens.js";
import { effectiveGamemode, extensionsFor, resolveExtensions } from "../content/gamemode-extensions.js";
import { BackButton, ScreenHeader } from "./BackButton.js";
import type { BoardTheme } from "./Board.js";
import { ROOT, StudyTree, type StudyNode } from "./study.js";
import { PieceShape } from "./pieces.js";

export interface PlaygroundConfig {
  gamemode: string;
  startingBoard: string;
  /** Start from a FEN (or the gamemode's position text). */
  fen?: string;
  /** Start from an edited position. */
  placement?: Placement;
  /** Players an engine plays (bot profiles). */
  controllers: Record<string, BotChoice>;
  extensions?: string[];
  params?: Record<string, JsonValue>;
}

export function PlaygroundSetup({ runtime, registry, theme, platform, initial, saves, onStart, onOpenSave, onBack }: {
  runtime: Runtime;
  registry: ContentRegistry;
  theme: BoardTheme;
  platform: EnginePlatform;
  initial?: PlaygroundConfig | null;
  /** Saved games and studies of the profile. */
  saves: SaveMeta[];
  onStart(c: PlaygroundConfig): void;
  onOpenSave(id: string): void;
  onBack(): void;
}) {
  const first = registry.list("gamemode").find((g) => g.id === "standard:gamemode/classic")?.id ?? registry.list("gamemode")[0]?.id ?? "";
  const [gm, setGm] = useState(initial?.gamemode ?? first);
  const [exts, setExts] = useState<string[] | null>(initial?.extensions ?? null);
  const def = (useMemo(() => effectiveGamemode(registry, gm, exts), [registry, gm, exts]) ?? registry.get(gm)) as Record<string, unknown> | undefined;
  const boards = (def?.startingBoards ?? []) as string[];
  const [board, setBoard] = useState(initial?.startingBoard ?? "");
  const [source, setSource] = useState<"start" | "fen" | "saved">(initial?.fen ? "fen" : "start");
  const [fen, setFen] = useState(initial?.fen ?? "");
  const [controllers, setControllers] = useState<Record<string, BotChoice>>(initial?.controllers ?? {});
  const extList = useMemo(() => extensionsFor(registry, gm), [registry, gm]);
  const extState = useMemo(() => resolveExtensions(registry, gm, exts), [registry, gm, exts]);
  const probe = useMemo(() => {
    try {
      return gm ? runtime.createSession(gm, { startingBoard: board || boards[0], seed: "probe", clock: null, extensions: exts }) : null;
    } catch {
      return null;
    }
  }, [runtime, gm, board, boards, exts]);
  const engines = useMemo(() => botProfiles(registry).filter((b) => b.engine && botAvailability(registry, b.id, probe, platform).ok), [registry, probe, platform]);
  const fenError = useMemo(() => {
    if (source !== "fen" || !fen.trim()) return null;
    try {
      runtime.createSessionFromFen(gm, fen.trim(), { startingBoard: board || boards[0], seed: "probe", clock: null, extensions: exts });
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }, [source, fen, runtime, gm, board, boards, exts]);
  const players = probe ? probe.state.playerOrder : [];
  const pick = (id: string) => {
    setGm(id);
    setBoard("");
    setExts(null);
    setControllers({});
  };
  const start = () => onStart({ gamemode: gm, startingBoard: board || boards[0]!, controllers, ...(source === "fen" && fen.trim() ? { fen: fen.trim() } : {}), ...(extList.some((x) => x.mode !== "addition") ? { extensions: extState.applied.filter((id) => extList.find((x) => x.id === id)?.mode !== "addition") } : {}) });
  const studies = saves.filter((s) => s.kind === "study");
  const games = saves.filter((s) => s.kind !== "study");
  return (
    <div className="setup" data-testid="playground-setup">
      <ScreenHeader back={<BackButton onClick={onBack} testId="playground-back" />} title="Analysis board" />
      <div className="panel">
        <h3>Game mode</h3>
        <GamemodePicker registry={registry} value={gm} onPick={pick} />
        <BoardPicker runtime={runtime} registry={registry} gamemode={gm} value={board} onPick={setBoard} theme={theme} overridden={source === "fen" && !!fen.trim()} />
        <p className="muted small">Analysis board: move any side, take moves back, try variations, edit the position — with the engine's evaluation, lines and explanations. No clocks, nothing counts for your statistics.</p>
      </div>
      <div className="setup-side">
        {extList.length > 0 && <ExtensionsPanel list={extList} applied={extState.applied} problems={extState.problems} onChange={setExts} />}
        <div className="panel">
          <h3>Position</h3>
          <div className="row wrap small" role="radiogroup" aria-label="Starting position">
            <label className="row"><input type="radio" checked={source === "start"} onChange={() => setSource("start")} data-testid="pg-source-start" /> Starting position</label>
            <label className="row"><input type="radio" checked={source === "fen"} onChange={() => setSource("fen")} data-testid="pg-source-fen" /> FEN / position text</label>
            <label className="row"><input type="radio" checked={source === "saved"} onChange={() => setSource("saved")} data-testid="pg-source-saved" /> Saved game or study</label>
          </div>
          {source === "fen" && (
            <>
              <textarea className="mono" rows={2} value={fen} onChange={(e) => setFen(e.target.value)} placeholder="rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1" aria-label="FEN" data-testid="pg-fen" />
              {fenError && <div className="error small" data-testid="pg-fen-error">{fenError}</div>}
            </>
          )}
          {source === "saved" && (
            <div className="pg-saves" data-testid="pg-saves">
              {!saves.length && <div className="muted small">No saved games yet.</div>}
              {studies.length > 0 && <div className="muted tiny">Studies</div>}
              {studies.map((s) => <button key={s.id} className="link small" onClick={() => onOpenSave(s.id)} data-testid={`pg-open-${s.id}`}>📘 {s.name} <span className="muted">· {s.gamemodeName}</span></button>)}
              {games.length > 0 && <div className="muted tiny">Games (opened as a study of their moves)</div>}
              {games.slice(0, 30).map((s) => <button key={s.id} className="link small" onClick={() => onOpenSave(s.id)} data-testid={`pg-open-${s.id}`}>♟ {s.name} <span className="muted">· {s.gamemodeName} · {s.plies} moves</span></button>)}
            </div>
          )}
        </div>
        <div className="panel">
          <h3>Engine opponents</h3>
          <p className="muted small">Optional: an engine plays for the players you choose (everyone else is moved by you).</p>
          {players.map((p) => (
            <label key={p} className="row small">
              <span className="pg-player">{probe?.state.players[p]?.name ?? p}</span>
              <select value={controllers[p]?.profile ?? ""} onChange={(e) => setControllers((c) => { const n = { ...c }; if (e.target.value) n[p] = { profile: e.target.value, elo: "max" }; else delete n[p]; return n; })} aria-label={`${p} controller`} data-testid={`pg-engine-${p}`}>
                <option value="">You</option>
                {engines.map((b) => <option key={b.id} value={b.id}>🤖 {b.name}</option>)}
              </select>
            </label>
          ))}
        </div>
        <button className="btn-primary" onClick={start} disabled={!probe || !!fenError || (source === "fen" && !fen.trim()) || source === "saved"} data-testid="pg-start">Open analysis board</button>
      </div>
    </div>
  );
}

/** Keeps a study tree in step with the controller's current line. */
export function useStudy(ctl: GameController, tree: StudyTree): { current: string | null } {
  useSyncExternalStore((f) => ctl.subscribe(f), () => ctl.version);
  const sans = ctl.session.state.history.actions.map((a) => String((a.data as { san?: string }).san ?? ""));
  const keys = ctl.lineKeys;
  const ids = tree.addLine(keys.map((k, i) => ({ key: k, san: sans[i] ?? k })));
  const shown = ctl.branch ? null : ctl.displayedIndex;
  return { current: shown === null || shown === 0 ? null : (ids[shown - 1] ?? null) };
}

const MARK: Record<string, string> = { brilliant: "!!", great: "!", inaccuracy: "?!", mistake: "?", blunder: "??", book: "📖" };

function TreeView({ tree, current, two, marks, onPick }: { tree: StudyTree; current: string | null; two: boolean; marks: Map<string, string>; onPick(id: string): void }) {
  const onPath = new Set(current ? tree.path(current) : []);
  const label = (n: StudyNode, ply: number, forceNum: boolean) => `${two ? (ply % 2 === 0 ? `${Math.floor(ply / 2) + 1}. ` : forceNum ? `${Math.floor(ply / 2) + 1}… ` : "") : ""}${n.san}`;
  const line = (start: string, ply: number, depth: number): React.ReactNode[] => {
    const out: React.ReactNode[] = [];
    let id: string | null = start;
    let p = ply;
    let first = true;
    while (id) {
      const n: StudyNode = tree.get(id)!;
      out.push(
        <button key={n.id} className={`tv-move${n.id === current ? " cur" : ""}${onPath.has(n.id) ? " path" : ""}`} onClick={() => onPick(n.id)} data-testid={`tv-${n.id}`} title={n.comment ?? ""}>
          {label(n, p, first)}{marks.get(n.id) && MARK[marks.get(n.id)!] ? <span className={`q q-${marks.get(n.id)}`}>{MARK[marks.get(n.id)!]}</span> : null}{n.comment ? " 💬" : ""}
        </button>,
      );
      first = false;
      const parent = tree.get(n.parent ?? ROOT)!;
      // Variations of this move (its siblings) follow it, in parentheses.
      if (parent.children[0] === n.id && parent.children.length > 1) {
        for (const alt of parent.children.slice(1)) {
          out.push(<span key={`v${alt}`} className={`tv-var d${Math.min(depth, 3)}`}>( {line(alt, p, depth + 1)} )</span>);
        }
        first = true;
      }
      id = n.children[0] ?? null;
      p++;
    }
    return out;
  };
  const rootFirst = tree.root.children[0];
  if (!rootFirst) return <div className="muted small tree-empty" data-testid="study-tree">No moves yet — move a piece on the board.</div>;
  // The root's other children are variations of the first move.
  return <div className="tree-view" data-testid="study-tree">{line(rootFirst, 0, 0)}</div>;
}

/** Position editor: place, move and remove pieces, choose who moves; applied as a new study. */
function PositionEditor({ ctl, onApply, onCancel }: { ctl: GameController; onApply(p: Placement): void; onCancel(): void }) {
  const s = ctl.shownPosition ?? ctl.session;
  const [pl, setPl] = useState<Placement>(() => placementOf(s.state));
  const types = useMemo(() => Object.keys(s.world.snapshot.definitions).filter((id) => id.includes(":piece/")), [s]);
  const [type, setType] = useState(types.find((t) => /pawn$/.test(t)) ?? types[0] ?? "");
  const [owner, setOwner] = useState(s.state.playerOrder[0]!);
  const [tool, setTool] = useState<"place" | "erase" | "move">("place");
  const [held, setHeld] = useState<string | null>(null);
  const topo = s.world.topology;
  const cells = topo.allCellIds.filter((c) => s.state.board.cells[c]?.exists);
  const coords = cells.map((c) => topo.coordOf(c)!);
  const minX = Math.min(...coords.map((c) => c[0]));
  const maxX = Math.max(...coords.map((c) => c[0]));
  const minY = Math.min(...coords.map((c) => c[1]));
  const maxY = Math.max(...coords.map((c) => c[1]));
  const at = new Map(pl.pieces.map((p, i) => [p.cell, i]));
  const click = (cell: string) => {
    const i = at.get(cell);
    if (tool === "erase") return i !== undefined && setPl({ ...pl, pieces: pl.pieces.filter((_, k) => k !== i) });
    if (tool === "move") {
      if (held === null) return i !== undefined && setHeld(cell);
      const from = at.get(held);
      setHeld(null);
      if (from === undefined || held === cell) return;
      return setPl({ ...pl, pieces: pl.pieces.filter((_, k) => k !== i).map((p) => (p.cell === held ? { ...p, cell } : p)) });
    }
    const rest = pl.pieces.filter((_, k) => k !== i);
    setPl({ ...pl, pieces: [...rest, { type, owner, cell }] });
  };
  const colorOf = (p: string) => String(s.state.players[p]?.pieceColor ?? p);
  const S = 52;
  return (
    <div className="pg-editor" data-testid="position-editor">
      <div className="row wrap small">
        {(["place", "move", "erase"] as const).map((t) => <button key={t} className={`btn-sm ${tool === t ? "btn-primary" : "btn-secondary"}`} onClick={() => { setTool(t); setHeld(null); }} data-testid={`pe-tool-${t}`}>{t === "place" ? "✚ Place" : t === "move" ? "✥ Move" : "✕ Remove"}</button>)}
        <button className="btn-ghost btn-sm" onClick={() => setPl({ ...pl, pieces: [] })} data-testid="pe-clear">Clear board</button>
      </div>
      <div className="row wrap small">
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Piece type" data-testid="pe-type">{types.map((t) => <option key={t} value={t}>{String(s.world.snapshot.definitions[t]?.name ?? t)}</option>)}</select>
        <select value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Owner" data-testid="pe-owner">{s.state.playerOrder.map((p) => <option key={p} value={p}>{s.state.players[p]?.name ?? p}</option>)}</select>
        <label className="row">To move <select value={pl.toMove} onChange={(e) => setPl({ ...pl, toMove: e.target.value })} aria-label="Player to move" data-testid="pe-to-move">{s.state.playerOrder.map((p) => <option key={p} value={p}>{s.state.players[p]?.name ?? p}</option>)}</select></label>
      </div>
      <svg viewBox={`0 0 ${(maxX - minX + 1) * S} ${(maxY - minY + 1) * S}`} className="pe-board" role="grid" aria-label="Position editor board">
        {cells.map((c) => {
          const [x, y] = topo.coordOf(c)!;
          const vx = (x - minX) * S;
          const vy = (maxY - y) * S;
          const i = at.get(c);
          const p = i !== undefined ? pl.pieces[i] : undefined;
          return (
            <g key={c} onClick={() => click(c)} data-pe-cell={c} style={{ cursor: "pointer" }}>
              <rect x={vx} y={vy} width={S} height={S} fill={(x + y) % 2 ? "#eeeed2" : "#769656"} stroke={held === c ? "#f0b400" : "none"} strokeWidth={3} />
              {p && <g transform={`translate(${vx} ${vy}) scale(${S / 100})`} pointerEvents="none"><PieceShape world={s.world} look={{ type: p.type, color: colorOf(p.owner), outline: "#333", label: "", owner: p.owner }} /></g>}
            </g>
          );
        })}
      </svg>
      <div className="row">
        <button className="btn-primary btn-sm" onClick={() => onApply(pl)} data-testid="pe-apply">Analyse this position</button>
        <button className="btn-ghost btn-sm" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

/** The analysis board's move list: the study tree (every line), with actions and a comment for the shown move. */
export function StudyView({ ctl, tree, current }: { ctl: GameController; tree: StudyTree; current: string | null }) {
  const two = ctl.session.state.playerOrder.length === 2;
  const node = current ? tree.get(current) : null;
  // Quality marks for moves of the current line (their analysis lives in the game's history).
  const path = current ? tree.path(current) : [];
  const line = ctl.lineKeys;
  const marks = new Map<string, string>();
  const full = tree.find(line);
  const onLine = full ? tree.path(full) : path;
  onLine.forEach((id, i) => {
    const q = ctl.session.state.history.actions[i]?.analysis?.quality;
    if (q) marks.set(id, q);
  });
  return (
    <div className="pg-variations" data-testid="study-view">
      <TreeView tree={tree} current={current} two={two} marks={marks} onPick={(id) => ctl.followLine(tree.keysOf(id))} />
      {node && (
        <div className="row wrap small tv-actions">
          {node.parent && tree.get(node.parent)!.children[0] !== node.id && <button className="btn-ghost btn-sm" onClick={() => { tree.promote(node.id); ctl.notify(); }} data-testid="tv-promote">⇡ Main line</button>}
          <button className="btn-ghost btn-sm" onClick={() => { const parent = node.parent; tree.remove(node.id); ctl.followLine(parent && parent !== ROOT ? tree.keysOf(parent) : []); }} data-testid="tv-delete">🗑 Delete from here</button>
        </div>
      )}
      {node && <CommentBox key={node.id} text={node.comment ?? ""} onSave={(t) => { tree.comment(node.id, t); ctl.notify(); }} />}
    </div>
  );
}

/** The analysis board's tools: position (edit, reset, FEN), analysis settings, engines, study. */
export function PlaygroundTools(o: {
  ctl: GameController;
  editing: boolean;
  setEditing(v: boolean): void;
  onEdit(p: Placement): void;
  onSave(name: string): void;
  onNewStudy(): void;
  depth: "fast" | "normal" | "deep";
  lines: number;
  onAnalysisSettings(depth: "fast" | "normal" | "deep", lines: number): void;
  onToggleEngine(player: string): void;
  engineSeats: Set<string>;
}) {
  const { ctl } = o;
  const fen = (ctl.shownPosition ?? ctl.session).currentFen();
  return (
    <section className="an-card pg-tools" data-testid="playground-tools">
      <div className="row wrap pg-tool-row">
        <button className="btn-secondary btn-sm" onClick={() => o.setEditing(true)} data-testid="pg-edit-position">✎ Edit position</button>
        <button className="btn-secondary btn-sm" onClick={() => ctl.followLine([])} data-testid="pg-reset" title="Back to the starting position (the study keeps every line)">⟲ Start</button>
        {fen ? <button className="btn-secondary btn-sm" onClick={() => void navigator.clipboard?.writeText(fen)} title={fen} data-testid="pg-copy-fen">⧉ FEN</button> : null}
        <button className="btn-ghost btn-sm" onClick={o.onNewStudy} data-testid="pg-new">New analysis…</button>
      </div>
      <div className="row wrap small pg-tool-row">
        <label className="row">Depth
          <select value={o.depth} onChange={(e) => o.onAnalysisSettings(e.target.value as "fast", o.lines)} data-testid="pg-depth">
            <option value="fast">Fast</option>
            <option value="normal">Normal</option>
            <option value="deep">Deep</option>
          </select>
        </label>
        <label className="row">Lines
          <select value={o.lines} onChange={(e) => o.onAnalysisSettings(o.depth, Number(e.target.value))} data-testid="pg-lines">{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select>
        </label>
        <span className="muted">Engine plays</span>
        {ctl.session.state.playerOrder.map((p) => (
          <label key={p} className="row"><input type="checkbox" checked={o.engineSeats.has(p)} onChange={() => o.onToggleEngine(p)} data-testid={`pg-engine-toggle-${p}`} /> {ctl.playerName(p)}</label>
        ))}
      </div>
      <SaveStudy onSave={o.onSave} />
      {o.editing && (
        <div className="modal" role="dialog" aria-label="Edit position" onKeyDown={(e) => e.key === "Escape" && o.setEditing(false)}>
          <div className="modal-box pe-modal">
            <h2>Edit position</h2>
            <PositionEditor ctl={ctl} onApply={(p) => { o.setEditing(false); o.onEdit(p); }} onCancel={() => o.setEditing(false)} />
          </div>
        </div>
      )}
    </section>
  );
}

function CommentBox({ text, onSave }: { text: string; onSave(t: string): void }) {
  const [v, setV] = useState(text);
  useEffect(() => setV(text), [text]);
  return (
    <textarea className="pg-comment" rows={2} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== text && onSave(v)} placeholder="Comment on this move…" aria-label="Comment on this move" data-testid="tv-comment" />
  );
}

function SaveStudy({ onSave }: { onSave(name: string): void }) {
  const [name, setName] = useState(`Study ${new Date().toLocaleDateString()}`);
  return (
    <form className="row small" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onSave(name.trim()); }}>
      <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Study name" data-testid="study-name" maxLength={120} />
      <button className="btn-primary btn-sm" type="submit" data-testid="study-save">💾 Save study</button>
    </form>
  );
}

/** Renders the playground game screen with the study kept in step (hooks need a component). */
export function StudyBinder({ ctl, tree, children }: { ctl: GameController; tree: StudyTree; children(current: string | null): React.ReactNode }) {
  const { current } = useStudy(ctl, tree);
  return <>{children(current)}</>;
}
