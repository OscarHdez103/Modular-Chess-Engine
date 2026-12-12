/**
 * Starting-position editor (spec §31 "Starting-board editor"): drag pieces from a palette onto the
 * board (or click to place), drag pieces to move them, remove tool, player colour selection,
 * clear / reset, mirror and rotate, random placement, FEN import/export, and per-piece properties
 * (variables, colour). Initial variables, reserves, generators and effects remain in the form.
 */
import { suggestable } from "./hidden-packs.js";
import { useMemo, useState, type DragEvent } from "react";
import type { JsonObject, JsonValue } from "../../core/json.js";
import { GridTopology } from "../../board/topology.js";
import { DEFAULT_LIMITS } from "../../core/limits.js";
import { DEFINITION_SCHEMAS } from "../../content/schema/definitions.js";
import { PieceShape } from "../pieces.js";
import { lookupWorld } from "../DefIcon.js";
import { DefIcon } from "../DefIcon.js";
import { ObjectFields, type FormContext } from "./form.js";

type Placed = JsonObject & { type: string; owner: string; cell: string | [number, number] };
type Tool = "place" | "move" | "erase";

const NAMED: Record<string, string> = { white: "#f5f5f5", black: "#2b2b2b", red: "#d63b3b", blue: "#3b6fd6", green: "#3d9a4a", yellow: "#f2cf3c" };

export function PositionEditor({ value, onChange, ctx, saved }: { value: JsonObject; onChange(v: JsonObject): void; ctx: FormContext; saved: JsonObject | null }) {
  const boardDef = ctx.lookup(String(value.board ?? "")) as JsonObject | undefined;
  const topo = useMemo(() => {
    try {
      return boardDef ? new GridTopology(boardDef, DEFAULT_LIMITS as never) : null;
    } catch {
      return null;
    }
  }, [boardDef]);
  const playerDefs = useMemo(
    () => ((value.players as string[] | undefined) ?? ["standard:player/white", "standard:player/black"]).map((id) => ({ id, ...((ctx.lookup(id) ?? {}) as JsonObject) })) as (JsonObject & { id: string })[],
    [value.players, ctx],
  );
  const players = playerDefs.map((p) => String(p.playerId ?? p.id.split("/").pop()));
  const [owner, setOwner] = useState(players[0] ?? "white");
  const [type, setType] = useState<string>("standard:piece/pawn");
  const [tool, setTool] = useState<Tool>("place");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [fen, setFen] = useState<string | null>(null);
  const ro = ctx.readOnly;
  const world = useMemo(() => lookupWorld(ctx.lookup), [ctx.lookup]);
  const pieces = (value.pieces ?? []) as Placed[];

  if (!topo) return <div className="ed-banner err">Choose a valid board (General → Board) to edit the position.</div>;
  const cells = topo.initialCells().filter((c) => c.exists);
  const xs = cells.map((c) => c.coord[0]);
  const ys = cells.map((c) => c.coord[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const W = maxX - minX + 1, H = maxY - minY + 1;
  const S = 50;
  const idOf = (c: Placed["cell"]) => (Array.isArray(c) ? topo.idAt(c as never) : c) ?? String(c);
  const at = new Map(pieces.map((p, i) => [idOf(p.cell), i]));
  const defOf = (pid: string | null) => playerDefs.find((p) => String(p.playerId) === pid)?.id ?? null;
  const colorOf = (pid: string) => {
    const d = playerDefs.find((p) => String(p.playerId) === pid);
    const pc = d?.pieceColors as { fill?: string } | undefined;
    const c = String(d?.color ?? pid);
    return pc?.fill ?? (c.startsWith("#") ? c : (NAMED[c] ?? "#888"));
  };
  const storedFen = typeof value.fen === "string" && value.fen.trim() ? value.fen : null;
  // A stored FEN follows the piece list (its other fields — side to move, castling… — are kept).
  const set = (list: Placed[]) => onChange({ ...value, pieces: list as JsonValue[], ...(storedFen ? { fen: [toFen(list), ...storedFen.trim().split(/\s+/).slice(1)].join(" ") } : {}) });
  const put = (cell: string, t = type, o = owner) => {
    if (ro) return;
    const rest = pieces.filter((p) => idOf(p.cell) !== cell);
    set([...rest, { type: t, owner: o, cell }]);
  };
  const remove = (cell: string) => !ro && set(pieces.filter((p) => idOf(p.cell) !== cell));
  const move = (from: string, to: string) => {
    if (ro || from === to) return;
    set(pieces.filter((p) => idOf(p.cell) !== to).map((p) => (idOf(p.cell) === from ? { ...p, cell: to } : p)));
    setSel(to);
  };
  const clickCell = (cell: string) => {
    const i = at.get(cell);
    if (tool === "erase") return remove(cell);
    if (tool === "move") {
      if (sel && i === undefined) return move(sel, cell);
      return setSel(i === undefined ? null : cell);
    }
    if (i !== undefined && pieces[i]!.type === type && pieces[i]!.owner === owner) return setSel(cell);
    put(cell);
    setSel(cell);
  };
  const onDrop = (cell: string, e: DragEvent) => {
    e.preventDefault();
    const d = e.dataTransfer.getData("text/plain");
    if (d.startsWith("palette:")) put(cell, d.slice(8));
    else if (d.startsWith("cell:")) move(d.slice(5), cell);
  };
  const transform = (f: (x: number, y: number) => [number, number], swapOwners: boolean) => {
    const out: Placed[] = [];
    for (const p of pieces) {
      const c = topo.coordOf(idOf(p.cell));
      if (!c) continue;
      const [nx, ny] = f(c[0], c[1]);
      const id = topo.idAt([nx, ny] as never);
      if (!id) continue;
      out.push({ ...p, cell: id, owner: swapOwners && players.length === 2 ? players[1 - players.indexOf(p.owner)] ?? p.owner : p.owner });
    }
    set(out);
  };
  const mirrorSide = () => {
    // Copies the selected player's pieces to the other side (vertical mirror, other owner).
    if (players.length < 2) return;
    const other = players.find((p) => p !== owner)!;
    const mine = pieces.filter((p) => p.owner === owner);
    const copies = mine.map((p) => {
      const c = topo.coordOf(idOf(p.cell))!;
      return { ...p, owner: other, cell: topo.idAt([c[0], maxY - (c[1] - minY)] as never) ?? idOf(p.cell) };
    });
    set([...pieces.filter((p) => p.owner !== other), ...copies]);
  };
  const shuffle = () => {
    // Shuffles the selected player's pieces among the cells they occupy.
    const mine = pieces.filter((p) => p.owner === owner);
    const cellsOf = mine.map((p) => idOf(p.cell));
    for (let i = cellsOf.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [cellsOf[i], cellsOf[j]] = [cellsOf[j]!, cellsOf[i]!];
    }
    set([...pieces.filter((p) => p.owner !== owner), ...mine.map((p, i) => ({ ...p, cell: cellsOf[i]! }))]);
  };
  const symbolOf = (t: string) => {
    const d = ctx.lookup(t) as { symbol?: string } | undefined;
    return (d?.symbol || "?").slice(0, 1);
  };
  const toFen = (list: Placed[] = pieces) => {
    const at = new Map(list.map((p, i) => [idOf(p.cell), i]));
    const rows: string[] = [];
    for (let y = maxY; y >= minY; y--) {
      let row = "";
      let empty = 0;
      for (let x = minX; x <= maxX; x++) {
        const id = topo.idAt([x, y] as never);
        const i = id ? at.get(id) : undefined;
        if (i === undefined) empty++;
        else {
          if (empty) (row += String(empty), (empty = 0));
          const p = list[i]!;
          const s = symbolOf(p.type);
          row += players.indexOf(p.owner) === 0 ? s.toUpperCase() : s.toLowerCase();
        }
      }
      if (empty) row += String(empty);
      rows.push(row);
    }
    return rows.join("/");
  };
  const fromFen = (text: string) => {
    const bySymbol = new Map<string, string>();
    for (const e of ctx.registry.list("piece")) {
      const s = symbolOf(e.id).toUpperCase();
      if (!bySymbol.has(s) || e.id.startsWith("standard:")) bySymbol.set(s, e.id);
    }
    const out: Placed[] = [];
    const rows = text.trim().split(/\s+/)[0]!.split("/");
    rows.forEach((row, i) => {
      const y = maxY - i;
      let x = minX;
      for (const ch of row.match(/\d+|./g) ?? []) {
        if (/\d/.test(ch)) x += Number(ch);
        else {
          const t = bySymbol.get(ch.toUpperCase());
          const id = topo.idAt([x, y] as never);
          if (t && id) out.push({ type: t, owner: ch === ch.toUpperCase() ? players[0]! : players[1] ?? players[0]!, cell: id });
          x++;
        }
      }
    });
    // The FEN is kept with the position (side to move, castling, en passant, counters).
    const full = text.trim().split(/\s+/).length > 1 ? text.trim() : `${text.trim()} w - - 0 1`;
    onChange({ ...value, pieces: out as JsonValue[], fen: full });
    setFen(null);
  };
  const fenMismatch = storedFen !== null && pieces.length > 0 && storedFen.trim().split(/\s+/)[0] !== toFen();

  const palette = ctx.registry.list("piece").filter((e) => suggestable(e.id)).filter((e) => `${String(e.raw.name ?? e.id)} ${e.id}`.toLowerCase().includes(q.toLowerCase()));
  const used = new Set(pieces.map((p) => p.type));
  palette.sort((a, b) => Number(used.has(b.id)) - Number(used.has(a.id)) || Number(b.id.startsWith("standard:")) - Number(a.id.startsWith("standard:")));
  const selPiece = sel !== null && at.has(sel) ? pieces[at.get(sel)!]! : null;
  const pieceSchema = (DEFINITION_SCHEMAS.starting_board as unknown as { properties: { pieces: { items: never } } }).properties.pieces.items;

  return (
    <div className="ed-position" data-testid="position-editor">
      <aside className="ed-palette">
        <div className="seg wrap" role="radiogroup" aria-label="Player">
          {players.map((p) => (
            <button key={p} role="radio" aria-selected={owner === p} onClick={() => setOwner(p)} data-player={p}>
              <i className="swatch" style={{ background: colorOf(p) }} /> {String(playerDefs.find((d) => String(d.playerId) === p)?.name ?? p)}
            </button>
          ))}
        </div>
        <input type="search" placeholder="Search pieces…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="ed-palette-grid">
          {palette.map((e) => (
            <button
              key={e.id}
              draggable={!ro}
              onDragStart={(ev) => ev.dataTransfer.setData("text/plain", `palette:${e.id}`)}
              className={type === e.id ? "on" : ""}
              onClick={() => { setType(e.id); setTool("place"); }}
              title={`${String(e.raw.name ?? e.id)} — drag onto the board or click, then click squares`}
              data-palette={e.id}
            >
              <svg viewBox="0 0 100 100" width={34} height={34}><PieceShape world={world} look={{ type: e.id, color: colorOf(owner), outline: "#262421", label: symbolOf(e.id), owner, player: defOf(owner) } as never} set="vector" /></svg>
              <span>{String(e.raw.name ?? e.id)}</span>
            </button>
          ))}
        </div>
      </aside>
      <div className="ed-position-main">
        <div className="ed-board-bar">
          <div className="seg" role="toolbar" aria-label="Position tools">
            {([["place", "✚ Place"], ["move", "✥ Move"], ["erase", "⌫ Remove"]] as [Tool, string][]).map(([t, l]) => (
              <button key={t} aria-selected={tool === t} disabled={ro} onClick={() => setTool(t)} data-tool={t}>{l}</button>
            ))}
          </div>
          {!ro && (
            <div className="ed-row-btns">
              <button className="btn-ghost btn-sm" onClick={() => set([])}>Clear</button>
              <button className="btn-ghost btn-sm" disabled={!saved} onClick={() => saved && onChange({ ...value, pieces: (saved.pieces ?? []) as JsonValue[] })}>Reset</button>
              <button className="btn-ghost btn-sm" title="Copy this player's pieces to the opposite side" onClick={mirrorSide}>⇅ Mirror side</button>
              <button className="btn-ghost btn-sm" onClick={() => transform((x, y) => [maxX - (x - minX), y], false)}>⇆ Flip</button>
              <button className="btn-ghost btn-sm" onClick={() => transform((x, y) => [maxX - (x - minX), maxY - (y - minY)], true)}>↻ Rotate 180°</button>
              <button className="btn-ghost btn-sm" title="Shuffle this player's pieces among their squares" onClick={shuffle}>🎲 Shuffle</button>
              <button className="btn-ghost btn-sm" onClick={() => setFen(storedFen ?? toFen())} data-testid="fen-button">FEN…</button>
            </div>
          )}
        </div>
        <svg className="ed-position-board" viewBox={`0 0 ${W * S} ${H * S}`} role="grid" aria-label="Starting position">
          {cells.map((c) => {
            const x = (c.coord[0] - minX) * S;
            const y = (maxY - c.coord[1]) * S;
            const i = at.get(c.id);
            const p = i !== undefined ? pieces[i] : undefined;
            const light = (c.coord[0] + c.coord[1]) % 2 === 1;
            return (
              <g key={c.id} data-cell={c.id} onClick={() => clickCell(c.id)} onContextMenu={(e) => { e.preventDefault(); remove(c.id); }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => onDrop(c.id, e)}>
                <rect x={x} y={y} width={S} height={S} fill={c.color && c.color !== "light" && c.color !== "dark" ? c.color : light ? "#eeeed2" : "#769656"} />
                {sel === c.id && <rect x={x + 2} y={y + 2} width={S - 4} height={S - 4} fill="none" stroke="#f4d23c" strokeWidth={3} />}
                {p && (
                  <foreignObject x={x} y={y} width={S} height={S}>
                    <div draggable={!ro} onDragStart={(e) => e.dataTransfer.setData("text/plain", `cell:${c.id}`)} style={{ width: S, height: S, cursor: ro ? "default" : "grab" }} data-piece={p.type}>
                      <svg viewBox="0 0 100 100" width={S} height={S}>
                        <PieceShape world={world} look={{ type: p.type, color: typeof p.color === "string" ? p.color : colorOf(p.owner), outline: "#262421", label: symbolOf(p.type), owner: p.owner, player: defOf(p.owner) } as never} set="vector" />
                      </svg>
                    </div>
                  </foreignObject>
                )}
              </g>
            );
          })}
        </svg>
        <div className="muted small">{pieces.length} pieces · {players.map((p) => `${pieces.filter((x) => x.owner === p).length} ${String(playerDefs.find((d) => String(d.playerId) === p)?.name ?? p)}`).join(" · ")} · right-click removes a piece</div>
        {fenMismatch && (
          <div className="ed-banner warn" data-testid="fen-mismatch">
            The starting board's FEN does not match its pieces; the game uses the pieces (the FEN is only used when there is no piece list).
            {!ro && <button className="btn-secondary btn-sm" onClick={() => onChange({ ...value, fen: [toFen(), ...storedFen!.trim().split(/\s+/).slice(1)].join(" ") })} data-testid="fen-update">Update the FEN</button>}
            {!ro && <button className="btn-ghost btn-sm" onClick={() => fromFen(storedFen!)}>Set the pieces from the FEN</button>}
            {!ro && <button className="btn-ghost btn-sm" onClick={() => { const { fen: _f, ...rest } = value; onChange(rest); }}>Remove the FEN</button>}
          </div>
        )}
        {fen !== null && (
          <div className="ed-fen">
            <input className="mono" value={fen} onChange={(e) => setFen(e.target.value)} aria-label="FEN" data-testid="fen-input" />
            <button className="btn-secondary btn-sm" onClick={() => void navigator.clipboard?.writeText(fen)}>Copy</button>
            <button className="btn-primary btn-sm" onClick={() => fromFen(fen)} data-testid="fen-apply">Apply</button>
            <button className="btn-ghost btn-sm" onClick={() => setFen(null)}>Close</button>
          </div>
        )}
        {selPiece && (
          <div className="ed-cellprops">
            <div className="ed-ov-h"><DefIcon icon={selPiece.type} lookup={ctx.lookup} size={18} /> {String((ctx.lookup(selPiece.type) as { name?: string } | undefined)?.name ?? selPiece.type)} on {sel}</div>
            <ObjectFields schema={pieceSchema} value={selPiece} onChange={(nv) => set(pieces.map((p) => (p === selPiece ? (nv as Placed) : p)))} ctx={ctx} skip={["cell"]} />
          </div>
        )}
      </div>
    </div>
  );
}
