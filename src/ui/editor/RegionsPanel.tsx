/**
 * Player regions in the editor: what each role means, which board region it points at (with the
 * cells highlighted), where the region is defined and which rules use the role.
 *
 * Three separate things (docs/content-basics.md § Regions):
 *  - a board DEFINES named regions (`board.regions`, plus automatic ones: rank_N, file_x, all, …);
 *  - a player ASSIGNS roles to region names (`player.regions`: { "promotion": "red_promotion" });
 *  - rules USE a role or a name (`"region": "promotion"`): with a player in context, a role is
 *    resolved through that player's mapping, so one rule serves every seat.
 */
import { useMemo, useState } from "react";
import type { JsonObject } from "../../core/json.js";
import { GridTopology, RegionTable } from "../../board/index.js";
import { DEFAULT_LIMITS } from "../../core/limits.js";
import type { ContentRegistry } from "../../content/registry.js";
import type { FormContext } from "./form.js";

/** Roles the built-in rules understand (packs may add their own: any name a rule asks for). */
export const REGION_ROLES: Record<string, string> = {
  promotion: "Where this player's pawns (pieces with a promotion rule) promote. Standard: rank 8 for White, rank 1 for Black.",
  pawnStart: "Where this player's pawns may make their first double step from.",
  home: "This player's back rank (castling and home-row rules).",
};

export interface BoardRegions {
  topo: GridTopology;
  exists: Set<string>;
  table: RegionTable;
  names: string[];
  cells(name: string): Set<string>;
}

/** Region table of a board definition (null when the board cannot be built). */
export function boardRegions(boardDef: JsonObject | undefined | null): BoardRegions | null {
  if (!boardDef) return null;
  try {
    const topo = new GridTopology(boardDef as never, DEFAULT_LIMITS as never);
    const existing = new Set(topo.initialCells().filter((c) => c.exists).map((c) => c.id));
    const table = new RegionTable(topo, (boardDef.regions ?? {}) as never, existing);
    const cells = (name: string) => {
      try {
        // As in play: only cells that exist at the start (a rank of a cross-shaped board is shorter).
        return new Set([...table.get(name)].filter((id) => existing.has(id)));
      } catch {
        return new Set<string>();
      }
    };
    return { topo, table, exists: existing, names: table.names(), cells };
  } catch {
    return null;
  }
}

/** A small board with the region's cells highlighted. */
export function RegionMap({ br, cells, size = 150 }: { br: BoardRegions; cells: Set<string>; size?: number }) {
  const { minX, minY, maxX, maxY } = br.topo.bounds;
  const W = maxX - minX + 1;
  const H = maxY - minY + 1;
  const S = size / Math.max(W, H);
  return (
    <svg width={W * S} height={H * S} viewBox={`0 0 ${W * S} ${H * S}`} className="ed-region-map" role="img" aria-label={`${cells.size} highlighted cells`}>
      {br.topo.allCellIds.map((id) => {
        const [x, y] = br.topo.coordOf(id)!;
        const on = cells.has(id);
        if (!br.exists.has(id)) return null;
        return <rect key={id} x={(x - minX) * S} y={(maxY - y) * S} width={S - 0.5} height={S - 0.5} fill={on ? "#4aa3ff" : (x + y) % 2 ? "#5b6370" : "#3c424c"} opacity={on ? 0.95 : 0.7}><title>{id}</title></rect>;
      })}
    </svg>
  );
}

/** Boards this player sits at: through starting boards listing it, and gamemodes listing it. */
export function boardsOfPlayer(registry: ContentRegistry, playerId: string, lookup: (id: string) => unknown): string[] {
  type SB = { players?: string[]; board?: string; extends?: string };
  const field = <K extends keyof SB>(id: string, k: K, depth = 0): SB[K] | undefined => {
    const d = lookup(id) as SB | undefined;
    return d?.[k] ?? (d?.extends && depth < 8 ? field(d.extends, k, depth + 1) : undefined);
  };
  const out = new Set<string>();
  for (const e of registry.list("starting_board")) {
    const board = field(e.id, "board");
    if (board && (field(e.id, "players") ?? ["standard:player/white", "standard:player/black"]).includes(playerId)) out.add(board);
  }
  for (const e of registry.list("gamemode")) {
    const g = lookup(e.id) as { players?: string[]; startingBoards?: string[] } | undefined;
    if (!g?.players?.includes(playerId)) continue;
    for (const sb of g.startingBoards ?? []) { const board = field(sb, "board"); if (board) out.add(board); }
  }
  return [...out];
}

/** Definitions with a "region" (or regions list) field naming `name` (role or region name). */
export function regionUsers(registry: ContentRegistry, name: string): { id: string; pointer: string }[] {
  const out: { id: string; pointer: string }[] = [];
  const walk = (v: unknown, ptr: string, id: string) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${ptr}/${i}`, id));
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if ((k === "region" || k === "base") && x === name) out.push({ id, pointer: `${ptr}/${k}` });
        else walk(x, `${ptr}/${k}`, id);
      }
    }
  };
  for (const e of registry.list()) if (e.kind !== "board" && e.kind !== "player") walk(e.raw, "", e.id);
  return out;
}

/** Players assigning a role to region `name`. */
export function playersAssigning(registry: ContentRegistry, name: string): { id: string; role: string }[] {
  const out: { id: string; role: string }[] = [];
  for (const e of registry.list("player")) for (const [role, r] of Object.entries(((e.raw as JsonObject).regions ?? {}) as Record<string, string>)) if (r === name) out.push({ id: e.id, role });
  return out;
}

/** The player's region roles: role → region, with explanation, cells on the board and users. */
export function PlayerRegions({ value, onChange, ctx, selfId }: { value: JsonObject; onChange(v: JsonObject): void; ctx: FormContext; selfId: string | null }) {
  const roles = (value.regions ?? {}) as Record<string, string>;
  const boards = useMemo(() => (selfId ? boardsOfPlayer(ctx.registry, selfId, ctx.lookup) : []), [ctx.registry, ctx.lookup, selfId]);
  // Every board can be chosen (the player may be used with a board no starting board pairs it with yet).
  const allBoards = useMemo(() => ctx.registry.list("board").map((e) => e.id).sort((a, b) => boardLabel(a).localeCompare(boardLabel(b))), [ctx.registry]); // eslint-disable-line react-hooks/exhaustive-deps
  const [boardId, setBoardId] = useState(boards[0] ?? (allBoards.includes("standard:board/classic") ? "standard:board/classic" : allBoards[0] ?? "standard:board/classic"));
  function boardLabel(b: string): string {
    const d = ctx.lookup(b) as { name?: string; dimensions?: { width?: number; height?: number } } | undefined;
    const name = String(d?.name ?? b);
    const size = d?.dimensions?.width ? `${d.dimensions.width}×${d.dimensions.height}` : "";
    return size && !name.includes(size) ? `${name} (${size})` : name;
  }
  const boardOption = (b: string) => <option key={b} value={b}>{boardLabel(b)}</option>;
  const br = useMemo(() => boardRegions(ctx.lookup(boardId) as JsonObject | undefined), [ctx, boardId]);
  const [shown, setShown] = useState<string | null>(Object.keys(roles)[0] ?? null);
  const [newRole, setNewRole] = useState("");
  const ro = ctx.readOnly;
  const set = (next: Record<string, string>) => onChange({ ...value, regions: next });
  const shownCells = shown && roles[shown] && br ? br.cells(roles[shown]!) : new Set<string>();
  return (
    <div className="ed-regions" data-testid="player-regions">
      <p className="muted small">
        A <b>role</b> (left) is the name rules use, e.g. a pawn's promotion rule asks for <code>"promotion"</code>. This player maps each role to a <b>region</b> (right) that a board defines (in its
        Regions, or automatic: <code>rank_N</code>, <code>file_x</code>, <code>all</code>, <code>light</code>, <code>dark</code>, <code>corners</code>, <code>center</code>). The same rule then works for every seat.
      </p>
      <label className="ed-ctl inline small">
        <span>Board</span>
        <select value={boardId} onChange={(e) => setBoardId(e.target.value)} data-testid="regions-board">
          {boards.length > 0 && <optgroup label="Boards this player sits at">{boards.map(boardOption)}</optgroup>}
          <optgroup label={boards.length ? "Other boards" : "All boards"}>{allBoards.filter((b) => !boards.includes(b)).map(boardOption)}</optgroup>
        </select>
        <button className="link small" onClick={() => ctx.openDefinition(boardId)} title="Open the board, where regions are defined">Open board ↗</button>
      </label>
      <div className="ed-regions-body">
        <table className="ed-regions-table">
          <thead><tr><th>Role</th><th>Region on the board</th><th>Cells</th><th>Used by</th></tr></thead>
          <tbody>
            {Object.entries(roles).map(([role, region]) => {
              const cells = br?.cells(region) ?? new Set<string>();
              const known = br ? br.names.includes(region) : true;
              const users = regionUsers(ctx.registry, role);
              return (
                <tr key={role} className={shown === role ? "on" : ""} onMouseEnter={() => setShown(role)} data-testid={`region-role-${role}`}>
                  <td title={REGION_ROLES[role] ?? "A role defined by your rules."}>
                    <b>{role}</b>
                    <div className="muted tiny">{REGION_ROLES[role] ?? "Custom role: rules that name it use this region."}</div>
                  </td>
                  <td>
                    {ro ? <code>{region}</code> : (
                      <select value={region} aria-label={`Region for ${role}`} onChange={(e) => set({ ...roles, [role]: e.target.value })}>
                        {!known && <option value={region}>{region} (not on this board)</option>}
                        {(br?.names ?? [region]).map((n) => <option key={n} value={n}>{n}</option>)}
                      </select>
                    )}
                    {!known && <div className="error tiny">This board has no region "{region}".</div>}
                  </td>
                  <td className="small">{cells.size ? `${cells.size}: ${[...cells].slice(0, 8).join(" ")}${cells.size > 8 ? " …" : ""}` : "—"}</td>
                  <td className="small">
                    {users.length === 0 ? <span className="muted">no rule names it</span> : [...new Set(users.map((u) => u.id))].slice(0, 4).map((id) => (
                      <button key={id} className="link" onClick={() => ctx.openDefinition(id)}>{String((ctx.lookup(id) as { name?: string } | undefined)?.name ?? id)}</button>
                    ))}
                    {!ro && <button className="ed-mini" title="Remove role" aria-label={`Remove ${role}`} onClick={() => { const n = { ...roles }; delete n[role]; set(n); }}>✕</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {br && <div className="ed-regions-map">{shown && <div className="muted tiny">{shown} → {roles[shown]}</div>}<RegionMap br={br} cells={shownCells} /></div>}
      </div>
      {!ro && (
        <div className="ed-row-btns">
          <input list="ed-region-roles" placeholder="role, e.g. promotion" value={newRole} onChange={(e) => setNewRole(e.target.value.replace(/[^A-Za-z0-9_]/g, "_"))} aria-label="New role" data-testid="regions-new-role" />
          <datalist id="ed-region-roles">{Object.keys(REGION_ROLES).filter((r) => !roles[r]).map((r) => <option key={r} value={r} />)}</datalist>
          <button className="btn-secondary btn-sm" disabled={!newRole || !!roles[newRole]} onClick={() => { set({ ...roles, [newRole]: br?.names.includes(`rank_1`) ? "rank_1" : br?.names[0] ?? "all" }); setShown(newRole); setNewRole(""); }}>＋ Add role</button>
        </div>
      )}
    </div>
  );
}
