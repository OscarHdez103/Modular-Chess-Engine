/**
 * Piece editor previews (spec §31 "Piece editor"): the piece's appearance for every player colour,
 * and an interactive movement-testing board. The test uses the real rules (unsaved changes
 * included): legal moves, captures, attacked squares and geometrically reachable but forbidden
 * destinations are told apart. Click squares to add friendly or enemy pieces as obstacles.
 */
import { useMemo, useState } from "react";
import type { JsonObject } from "../../core/json.js";
import type { ContentRegistry } from "../../content/registry.js";
import { createPiece } from "../../state/mutations.js";
import { applyFen } from "../../persistence/fen.js";
import type { Runtime } from "../../runtime/bootstrap.js";
import { PieceIcon, PieceShape } from "../pieces.js";
import { lookupWorld } from "../DefIcon.js";

/** The piece in every player's colours, on light and dark squares. */
export function AppearancePreview({ pieceId, lookup, players }: { pieceId: string; lookup: (id: string) => unknown; players: JsonObject[] }) {
  const world = useMemo(() => lookupWorld(lookup), [lookup]);
  return (
    <div className="ed-appearance" data-testid="appearance-preview">
      {players.map((p) => {
        const color = String(p.color ?? "#ccc");
        const look = { type: pieceId, color, outline: "#262421", label: String(p.name ?? ""), owner: String(p.playerId ?? ""), player: String(p.id) };
        return (
          <figure key={String(p.id)} title={String(p.name ?? "")}>
            <div className="sq light">
              <PieceIcon world={worldWithPlayer(world, p)} look={look as never} set="vector" size={54} />
            </div>
            <div className="sq dark">
              <PieceIcon world={worldWithPlayer(world, p)} look={look as never} set="vector" size={54} />
            </div>
            <figcaption>{String(p.name ?? p.playerId)}</figcaption>
          </figure>
        );
      })}
    </div>
  );
}


/** Player colours (pieceColors) are looked up by the owner id among the definitions. */
function worldWithPlayer(world: ReturnType<typeof lookupWorld>, p: JsonObject) {
  const defs = world.snapshot.definitions as Record<string, unknown>;
  return {
    ...world,
    snapshot: {
      definitions: new Proxy(defs, {
        get: (t, k) => (k === String(p.id) ? p : (t as Record<string | symbol, unknown>)[k]),
        ownKeys: () => [String(p.id)],
        getOwnPropertyDescriptor: (_t, k) => (k === String(p.id) ? { configurable: true, enumerable: true, value: p } : undefined),
      }),
    },
  } as typeof world;
}

type Extra = "friend" | "enemy";

/** Interactive movement test on a gamemode's board (default: Standard Chess). */
export function MovementTester({ runtime, registry, pieceId, gamemodes }: { runtime: Runtime; registry: ContentRegistry; pieceId: string; gamemodes: string[] }) {
  const [gm, setGm] = useState(gamemodes[0] ?? "standard:gamemode/classic");
  const [side, setSide] = useState(0);
  const [at, setAt] = useState<string | null>(null);
  const [extras, setExtras] = useState<Record<string, Extra>>({});
  const [selected, setSelected] = useState<string | null>(null);

  const test = useMemo(() => {
    try {
      const snap = runtime.content.snapshot([gm, pieceId]);
      if ("diagnostics" in snap) return { error: snap.diagnostics.map((d) => d.message).join("; ") };
      const base = runtime.createSession(gm, { seed: "tester", snapshot: snap.snapshot, clock: null });
      const order = base.state.playerOrder;
      const me = order[side % order.length]!;
      const enemy = order.find((p) => p !== me)!;
      const cells = Object.keys(base.state.board.cells).filter((c) => base.state.board.cells[c]!.exists);
      const topo = base.world.topology;
      const coords = cells.map((c) => [c, topo.coordOf(c)!] as const).filter(([, c]) => c);
      const xs = coords.map(([, c]) => c[0]);
      const ys = coords.map(([, c]) => c[1]);
      const cx = Math.round((Math.min(...xs) + Math.max(...xs)) / 2);
      const cy = Math.round((Math.min(...ys) + Math.max(...ys)) / 2);
      const center = coords.slice().sort((a, b) => Math.hypot(a[1][0] - cx, a[1][1] - cy) - Math.hypot(b[1][0] - cx, b[1][1] - cy))[0]![0];
      const here = at && cells.includes(at) ? at : center;
      const s = runtime.createSession(gm, {
        seed: "tester",
        snapshot: snap.snapshot,
        clock: null,
        setup: (x) => {
          // Empty board with only what the test needs: the piece, the players' royal pieces (far away), obstacles.
          let first = me;
          try {
            first = applyFen(x.world, x.state, x.writer, `8/8/8/8/8/8/8/8 ${me === order[0] ? "w" : "b"} - - 0 1`).firstPlayer;
          } catch {
            for (const id of Object.keys(x.state.pieces)) {
              const p = x.state.pieces[id]!;
              if (p.cell) x.writer.delete(x.state.occupancy, p.cell);
              x.writer.delete(x.state.pieces, id);
            }
          }
          createPiece(x.writer, { type: pieceId, owner: me, cell: here });
          const royal = Object.entries(x.world.snapshot.definitions).find(([id, d]) => id.includes(":piece/") && (d as { royal?: boolean }).royal)?.[0];
          const corners = coords.slice().sort((a, b) => b[1][0] + b[1][1] - (a[1][0] + a[1][1]));
          if (royal && royal !== pieceId) {
            const far = corners.filter(([c]) => c !== here && !extras[c]);
            createPiece(x.writer, { type: royal, owner: enemy, cell: far[0]![0] });
            createPiece(x.writer, { type: royal, owner: me, cell: far[far.length - 1]![0] });
          }
          const pawn = Object.keys(x.world.snapshot.definitions).find((id) => id.endsWith(":piece/pawn")) ?? pieceId;
          for (const [c, k] of Object.entries(extras)) if (c !== here && !x.state.occupancy[c]) createPiece(x.writer, { type: pawn, owner: k === "friend" ? me : enemy, cell: c });
          return { firstPlayer: first };
        },
      });
      // The test board never ends (e.g. "insufficient material" with a lone minor piece).
      if (s.state.result) {
        s.writer.transaction(() => s.writer.set(s.state, "result", null));
        s.writer.commit();
      }
      const pid = s.state.occupancy[here]!;
      const legal = s.legalActions(me).filter((a) => a.from === here);
      const geometric = s.rules.premoves(me, s.state).filter((a) => a.from === here);
      const attacked = new Set([...s.rules.threatMap(me)].filter(([, ids]) => ids.includes(pid)).map(([c]) => c));
      return { s, me, here, legal, geometric, attacked, coords, error: null };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [runtime, gm, pieceId, side, at, extras]);

  if ("error" in test && test.error) return <div className="ed-error">Cannot test movement here: {test.error}</div>;
  const { s, me, here, legal, geometric, attacked, coords } = test as unknown as {
    s: import("../../session/session.js").GameSession;
    me: string;
    here: string;
    legal: import("../../rules/types.js").GameAction[];
    geometric: import("../../rules/types.js").GameAction[];
    attacked: Set<string>;
    coords: (readonly [string, readonly number[]])[];
  };
  const xs = coords.map(([, c]) => c[0]!);
  const ys = coords.map(([, c]) => c[1]!);
  const minX = Math.min(...xs), maxY = Math.max(...ys);
  const W = Math.max(...xs) - minX + 1, H = maxY - Math.min(...ys) + 1;
  const pos = (c: readonly number[]) => [(c[0]! - minX) * 100, (maxY - c[1]!) * 100] as const;
  const moveTo = new Set(legal.filter((a) => !a.captures.length).map((a) => a.to));
  const captureTo = new Set(legal.filter((a) => a.captures.length).map((a) => a.to));
  const invalid = new Set(geometric.map((a) => a.to).filter((c) => c && !moveTo.has(c) && !captureTo.has(c)));
  const world = s.world;
  const order = s.state.playerOrder;

  const click = (cell: string) => {
    if (cell === here) return setSelected(selected ? null : cell);
    if (selected) {
      setAt(cell);
      setSelected(null);
      setExtras((e) => Object.fromEntries(Object.entries(e).filter(([c]) => c !== cell)));
      return;
    }
    setExtras((e) => {
      const cur = e[cell];
      const next = { ...e };
      if (!cur) next[cell] = "friend";
      else if (cur === "friend") next[cell] = "enemy";
      else delete next[cell];
      return next;
    });
  };

  return (
    <div className="ed-tester" data-testid="movement-tester">
      <div className="ed-tester-tools">
        <label>
          Rules of{" "}
          <select value={gm} onChange={(e) => setGm(e.target.value)}>
            {[...new Set([...gamemodes, "standard:gamemode/classic"])].filter((g) => registry.has(g)).map((g) => (
              <option key={g} value={g}>
                {String(registry.get(g)?.name ?? g)}
              </option>
            ))}
          </select>
        </label>
        <button className="btn-secondary btn-sm" onClick={() => setSide((v) => v + 1)}>Switch side ({String(s.state.players[me]?.name ?? me)})</button>
        <button className="btn-ghost btn-sm" onClick={() => (setExtras({}), setAt(null))}>Reset</button>
      </div>
      <svg className="ed-tester-board" viewBox={`0 0 ${W * 100} ${H * 100}`} role="grid" aria-label="Movement test board">
        {coords.map(([id, c]) => {
          const [x, y] = pos(c);
          const dark = (c[0]! + c[1]!) % 2 === 0;
          return (
            <g key={id} data-cell={id} onClick={() => click(id)} style={{ cursor: "pointer" }}>
              <rect x={x} y={y} width={100} height={100} fill={dark ? "#769656" : "#eeeed2"} />
              {attacked.has(id) && <rect x={x} y={y} width={100} height={100} fill="#e6802a" opacity={0.22} />}
              {id === here && <rect x={x + 3} y={y + 3} width={94} height={94} fill="none" stroke={selected ? "#2f7fd1" : "#f4d23c"} strokeWidth={6} />}
            </g>
          );
        })}
        {Object.values(s.state.pieces).filter((p) => p.location === "board" && p.cell).map((p) => {
          const c = coords.find(([id]) => id === p.cell)?.[1];
          if (!c) return null;
          const [x, y] = pos(c);
          const idx = order.indexOf(p.owner ?? "");
          return (
            <g key={p.id} transform={`translate(${x} ${y})`} pointerEvents="none" opacity={p.type === s.state.pieces[s.state.occupancy[here]!]?.type && p.cell === here ? 1 : 0.92}>
              <PieceShape world={world} look={{ type: p.type, color: idx === 0 ? "#f5f5f5" : "#2b2b2b", outline: "#262421", label: "", owner: p.owner } as never} set="vector" />
            </g>
          );
        })}
        {coords.map(([id, c]) => {
          const [x, y] = pos(c);
          if (moveTo.has(id)) return <circle key={`m${id}`} data-mark="move" cx={x + 50} cy={y + 50} r={15} fill="#2f7fd1" opacity={0.75} pointerEvents="none" />;
          if (captureTo.has(id)) return <circle key={`c${id}`} data-mark="capture" cx={x + 50} cy={y + 50} r={42} fill="none" stroke="#d63b3b" strokeWidth={8} opacity={0.85} pointerEvents="none" />;
          if (invalid.has(id)) return <text key={`i${id}`} data-mark="invalid" x={x + 50} y={y + 64} textAnchor="middle" fontSize={40} fill="#8a1c1c" opacity={0.7} pointerEvents="none">✕</text>;
          return null;
        })}
      </svg>
      <ul className="ed-legend">
        <li><i className="dot move" /> legal move ({moveTo.size})</li>
        <li><i className="dot capture" /> capture ({captureTo.size})</li>
        <li><i className="dot attack" /> attacked square</li>
        <li><i className="dot invalid" /> reachable but forbidden ({invalid.size})</li>
      </ul>
      <p className="ed-help">Click the piece, then a square, to move it. Click other squares to add a friendly pawn, then an enemy pawn, then clear.</p>
    </div>
  );
}
