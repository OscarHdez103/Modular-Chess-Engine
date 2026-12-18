/**
 * Game setup building blocks shared by "Play" (local games) and the multiplayer lobby: gamemode
 * browser, starting positions, time controls, gamemode parameters and game options. One
 * implementation, two screens (spec §28 lobby, §29 game settings).
 */
import { useMemo, useState } from "react";
import type { ContentRegistry } from "../content/registry.js";
import type { JsonValue } from "../core/json.js";
import type { Runtime } from "../runtime/bootstrap.js";
import type { GameSession } from "../session/session.js";
import { DEFAULT_GAME_OPTIONS, type GameOptions } from "../session/options.js";
import type { BoardTheme } from "./Board.js";
import { DefIcon } from "./DefIcon.js";
import { PieceShape } from "./pieces.js";
import { CellLayerShape, cellLayers, customCellColor, type CellLayer } from "./cell-appearance.js";

export interface Param {
  key: string;
  label: string;
  description?: string;
  type: "integer" | "number" | "boolean" | "string" | "choice" | "pieceType";
  default: JsonValue;
  min?: number;
  max?: number;
  step?: number;
  options?: { value: JsonValue; label: string; description?: string }[];
  showWhen?: { param: string; values: JsonValue[] };
}

/** Parameters offered now: those whose showWhen matches the current values. */
export function shownParams(params: Param[], values: Record<string, JsonValue>): Param[] {
  const valueOf = (k: string) => {
    const p = params.find((x) => x.key === k);
    return k in values ? values[k] : p?.default;
  };
  return params.filter((p) => !p.showWhen || p.showWhen.values.some((v) => JSON.stringify(v) === JSON.stringify(valueOf(p.showWhen!.param))));
}

/** Generated fallback when a gamemode declares no `icon`: the first letter of its name. */
export function modeIcon(_id: string, def: Record<string, unknown> | undefined): string {
  return String(def?.name ?? "?").trim().charAt(0).toUpperCase() || "♞";
}

/** Clock definitions grouped by speed for the time-control chips. */
export function clockGroup(def: Record<string, unknown> | undefined): { group: string; icon: string } {
  const t = String(def?.type ?? "none");
  const sec = Number(def?.initialSeconds ?? 0);
  if (t === "none" || !sec) return { group: "Unlimited", icon: "∞" };
  if (sec < 180) return { group: "Bullet", icon: "⚡" };
  if (sec < 600) return { group: "Blitz", icon: "🔥" };
  if (sec < 1800) return { group: "Rapid", icon: "⏱" };
  return { group: "Classical", icon: "♛" };
}

/** Static preview of a gamemode's starting position (any board shape). */
export function MiniBoard({ runtime, gamemode, startingBoard, theme, make }: { runtime?: Runtime | null; gamemode: string; startingBoard: string; theme: BoardTheme; /** Builds the preview session (e.g. from received session content) instead of the runtime's content. */ make?: () => GameSession | null }) {
  const session = useMemo(() => {
    try {
      return make ? make() : (runtime?.createSession(gamemode, { startingBoard, seed: "preview" }) ?? null);
    } catch {
      return null;
    }
  }, [runtime, gamemode, startingBoard, make]);
  const looks = useMemo(() => (session ? cellLayers(session.world, session.state) : new Map<string, CellLayer[]>()), [session]);
  if (!session) return null;
  const st = session.state;
  const topo = session.world.topology;
  const coords = Object.keys(st.board.cells).map((id) => [id, topo.coordOf(id)!] as const).filter(([, c]) => c);
  const minX = Math.min(...coords.map(([, c]) => c[0])), maxX = Math.max(...coords.map(([, c]) => c[0]));
  const minY = Math.min(...coords.map(([, c]) => c[1])), maxY = Math.max(...coords.map(([, c]) => c[1]));
  const W = maxX - minX + 1, H = maxY - minY + 1;
  const at = (c: readonly number[]) => [(c[0]! - minX) * 100, (maxY - c[1]!) * 100] as const;
  return (
    <svg className="mini-board" viewBox={`0 0 ${W * 100} ${H * 100}`} aria-label="Starting position preview">
      {coords.map(([id, c]) => {
        if (!st.board.cells[id]!.exists) return null;
        const [x, y] = at(c);
        return (
          <g key={id}>
            <rect x={x} y={y} width={100} height={100} fill={customCellColor(st.board.cells[id]!.color) ?? ((c[0] - minX + c[1] - minY) % 2 === 1 ? theme.light : theme.dark)} />
            {(looks.get(id) ?? []).map((l) => <CellLayerShape key={l.key} layer={l} x={x} y={y} cell={id} animationsOn={false} />)}
          </g>
        );
      })}
      {Object.values(st.pieces).filter((p) => p.location === "board" && p.cell).map((p) => {
        const [x, y] = at(topo.coordOf(p.cell!)!);
        const order = st.playerOrder.indexOf(p.owner ?? "");
        const base = st.players[p.owner ?? ""]?.pieceColor ?? "#888";
        const color = order === 0 && theme.pieceLight ? theme.pieceLight : order === 1 && theme.pieceDark ? theme.pieceDark : base;
        const t = session.world.pieceType(p.type);
        return (
          <g key={p.id} transform={`translate(${x} ${y})`}>
            <PieceShape world={session.world} look={{ type: p.type, color, outline: theme.outline, label: t.symbol || t.name[0]!, owner: p.owner }} />
          </g>
        );
      })}
    </svg>
  );
}


type Entry = ReturnType<ContentRegistry["list"]>[number];

/** Category of a gamemode: its own category, else its pack's gamemodeCategory or name. */
export function categoryOf(registry: ContentRegistry, g: Entry): string {
  const d = g.resolved as { category?: string } | undefined;
  const m = registry.packs.get(g.packId)?.manifest as { gamemodeCategory?: string; name?: string } | null | undefined;
  return String(d?.category ?? m?.gamemodeCategory ?? m?.name ?? g.packId);
}

/** Searchable, categorised gamemode browser. */
export function GamemodePicker({ registry, value, onPick, filter, compact }: { registry: ContentRegistry; value: string; onPick: (id: string) => void; filter?: (e: Entry) => boolean; compact?: boolean }) {
  const gamemodes = registry
    .list("gamemode")
    .filter((g) => g.status === "valid" && (!filter || filter(g)))
    .sort((a, b) => (a.packId === "standard" ? -1 : 0) - (b.packId === "standard" ? -1 : 0) || String(a.resolved?.name).localeCompare(String(b.resolved?.name)));
  const categories = useMemo(() => {
    const c = new Map<string, number>();
    for (const g of gamemodes) c.set(categoryOf(registry, g), (c.get(categoryOf(registry, g)) ?? 0) + 1);
    return [...c].sort((a, b) => (a[0] === "Standard" ? -1 : b[0] === "Standard" ? 1 : a[0].localeCompare(b[0])));
  }, [registry, gamemodes.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState("");
  const [tag, setTag] = useState("");
  const inCat = gamemodes.filter((g) => !cat || categoryOf(registry, g) === cat);
  const tagList = [...new Set(inCat.flatMap((g) => ((g.resolved as { tags?: string[] } | undefined)?.tags ?? []).filter((t) => t !== "example")))].sort().slice(0, 24);
  const shown = inCat.filter((g) => {
    const d = g.resolved as { name?: string; description?: string; tags?: string[] } | undefined;
    if (tag && !(d?.tags ?? []).includes(tag)) return false;
    const hay = `${d?.name ?? ""} ${d?.description ?? ""} ${(d?.tags ?? []).join(" ")} ${categoryOf(registry, g)} ${g.id}`.toLowerCase();
    return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
  });
  return (
    <div className={`mode-picker${compact ? " compact" : ""}`}>
      <div className="mode-find">
        <input type="search" placeholder={`Search ${gamemodes.length} game modes (name, rules, tags)…`} value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search game modes" data-testid="mode-search" />
      </div>
      <div className="mode-cats" role="tablist" aria-label="Categories">
        {["", ...categories.map(([c]) => c)].map((c) => (
          <button key={c || "all"} role="tab" aria-selected={cat === c} className="time-tab" onClick={() => setCat(c)} data-testid={`mode-cat-${c || "all"}`}>
            {c || "All"} <span className="muted small">{c ? categories.find(([x]) => x === c)![1] : gamemodes.length}</span>
          </button>
        ))}
      </div>
      {tagList.length > 0 && (
        <div className="chips mode-tags" aria-label="Filter by tag">
          {tagList.map((t) => <button key={t} className="tagchip" aria-pressed={tag === t} onClick={() => setTag(tag === t ? "" : t)}>{t.replace(/_/g, " ")}</button>)}
        </div>
      )}
      <div className="mode-grid" role="radiogroup" aria-label="Game mode">
        {shown.length === 0 && <div className="muted small">No game mode matches.</div>}
        {shown.map((g) => {
          const d = g.resolved as Record<string, unknown> | undefined;
          return (
            <button key={g.id} className="mode-card" role="radio" aria-pressed={g.id === value} aria-checked={g.id === value} data-testid={`mode-${g.id}`} title={String(d?.description ?? "")} onClick={() => onPick(g.id)}>
              <span className="ico"><DefIcon icon={d?.icon} lookup={(x) => registry.get(x)} size={26} className="mode-img" fallback={modeIcon(g.id, { ...d, icon: undefined })} /></span>
              <span className="t">{String(d?.name ?? g.id)}</span>
              <span className="d">{String(d?.description ?? "")}</span>
              {!cat && <span className="muted tiny">{categoryOf(registry, g)}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Starting-position cards with previews. */
export function BoardPicker({ runtime, registry, gamemode, value, onPick, theme, overridden }: { runtime: Runtime; registry: ContentRegistry; gamemode: string; value: string; onPick: (id: string) => void; theme: BoardTheme; overridden?: boolean }) {
  const boards = ((registry.get(gamemode) as { startingBoards?: string[] } | undefined)?.startingBoards ?? []) as string[];
  if (!boards.length) return null;
  return (
    <div className="board-pick">
      <h3>Starting position {boards.length > 1 && <span className="muted small">— {boards.length} for this game mode</span>}</h3>
      <div className="board-cards" role="radiogroup" aria-label="Starting position">
        {boards.map((b) => {
          const sb = registry.get(b) as { name?: string; description?: string; players?: string[]; board?: string } | undefined;
          const bd = registry.get(String(sb?.board ?? "")) as { name?: string; width?: number; height?: number; dimensions?: { width?: number; height?: number } } | undefined;
          const size = bd?.dimensions?.width ? `${bd.dimensions.width}×${bd.dimensions.height}` : bd?.width ? `${bd.width}×${bd.height}` : "";
          const on = (value || boards[0]) === b && !overridden;
          const shownPlayers = (sb?.players ?? []).filter((pid) => !(registry.get(pid) as { display?: { hidden?: boolean } } | undefined)?.display?.hidden);
          return (
            <button key={b} className="board-card" role="radio" aria-checked={on} aria-pressed={on} data-testid={`board-${b}`} onClick={() => onPick(b)} title={sb?.description}>
              <MiniBoard runtime={runtime} gamemode={gamemode} startingBoard={b} theme={theme} />
              <span className="t">{String(sb?.name ?? b)}</span>
              {sb?.description ? <span className="d">{sb.description}</span> : null}
              <span className="muted tiny">
                {[bd?.name && size && String(bd.name).includes(size) ? bd.name : [bd?.name, size].filter(Boolean).join(" "), `${shownPlayers.length} players`].filter(Boolean).join(" · ")}
                {shownPlayers.map((pid) => <i key={pid} className="dot" style={{ background: String((registry.get(pid) as { color?: string } | undefined)?.color ?? "#888") }} />)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Time-control chips grouped by speed. `value` is the effective clock (null = untimed). */
export function TimeControlPicker({ registry, clocks, value, onPick }: { registry: ContentRegistry; clocks: string[]; value: string | null; onPick: (id: string) => void }) {
  const groups = new Map<string, { icon: string; ids: string[] }>();
  for (const c of clocks) {
    const g = clockGroup(registry.get(c) as Record<string, unknown> | undefined);
    if (!groups.has(g.group)) groups.set(g.group, { icon: g.icon, ids: [] });
    groups.get(g.group)!.ids.push(c);
  }
  const [tab, setTab] = useState<string | null>(null);
  const selected = [...groups].find(([, g]) => g.ids.includes(value ?? ""))?.[0];
  const active = tab && groups.has(tab) ? tab : (selected ?? [...groups.keys()][0] ?? "");
  return (
    <div className="time-picker" aria-label="Time control">
      <div className="time-tabs" role="tablist">
        {[...groups].map(([name, g]) => (
          <button key={name} role="tab" className="time-tab" aria-selected={name === active} onClick={() => setTab(name)}>
            <span className="ico">{g.icon}</span>{name}
          </button>
        ))}
      </div>
      <div className="chips time-chips">
        {(groups.get(active)?.ids ?? []).map((c) => (
          <button key={c} className="chip" aria-pressed={c === value} data-testid={`clock-${c}`} onClick={() => onPick(c)}>
            {String(registry.get(c)?.name ?? c)}
          </button>
        ))}
      </div>
      <div className="muted small">Selected: <strong>{String(registry.get(value ?? "")?.name ?? "No clock")}</strong>{(registry.get(value ?? "") as { startOn?: string } | undefined)?.startOn === "firstAction" ? " · starts after the first move" : ""}</div>
    </div>
  );
}

/** The gamemode's own parameters ($params): options as selection lists, descriptions shown, showWhen respected. */
export function RulesEditor({ params, values, onChange, pieceTypes }: { params: Param[]; values: Record<string, JsonValue>; onChange: (v: Record<string, JsonValue>) => void; pieceTypes?: { id: string; name: string }[] }) {
  if (!params.length) return null;
  return (
    <div className="rules-editor">
      {shownParams(params, values).map((p) => {
        const v = p.key in values ? values[p.key] : p.default;
        const set = (x: JsonValue) => onChange({ ...values, [p.key]: x });
        const options = p.options?.length ? p.options : p.type === "pieceType" && pieceTypes?.length ? pieceTypes.map((t) => ({ value: t.id as JsonValue, label: t.name })) : null;
        const chosen = options?.find((o) => JSON.stringify(o.value) === JSON.stringify(v));
        const help = (chosen as { description?: string } | undefined)?.description ?? p.description;
        return (
          <div key={p.key} className="rule-param" data-testid={`param-${p.key}`}>
            <label title={p.description} className={p.type === "boolean" && !options ? "check" : ""}>
              {p.type === "boolean" && !options && <input type="checkbox" checked={v === true} onChange={(e) => set(e.target.checked)} />}
              {p.label}
              {options ? (
                <select value={JSON.stringify(v)} onChange={(e) => set(JSON.parse(e.target.value) as JsonValue)} data-testid={`param-${p.key}-select`}>
                  {!chosen && <option value={JSON.stringify(v)}>{String(v)}</option>}
                  {options.map((o) => <option key={JSON.stringify(o.value)} value={JSON.stringify(o.value)}>{o.label}</option>)}
                </select>
              ) : (
                <>
                  {(p.type === "integer" || p.type === "number") && <input type="number" value={Number(v)} min={p.min} max={p.max} step={p.step ?? (p.type === "integer" ? 1 : "any")} onChange={(e) => set(Number(e.target.value))} />}
                  {(p.type === "string" || p.type === "pieceType" || p.type === "choice") && <input value={String(v ?? "")} onChange={(e) => set(e.target.value)} />}
                </>
              )}
            </label>
            {help && <div className="muted tiny param-help">{help}</div>}
          </div>
        );
      })}
    </div>
  );
}

const AIDS: { key: "evaluation" | "moveQuality" | "suggestions"; icon: string; label: string }[] = [
  { key: "evaluation", icon: "📊", label: "Evaluation bar" },
  { key: "moveQuality", icon: "❗", label: "Move-quality marks" },
  { key: "suggestions", icon: "➹", label: "Best-move arrows" },
];

type Aids = { evaluation: boolean; moveQuality: boolean; suggestions: boolean };

/** A switch plus one chip per aid; turning a chip on also turns the switch on. */
function AidsCard({ icon, title, hint, value, fallback, onChange, testId, switchTestId, whom }: { icon: string; title: string; hint: string; value: Aids | null; fallback: Aids; onChange(v: Aids | null): void; testId: string; switchTestId?: string; whom: string }) {
  const shown = value ?? fallback;
  return (
    <div className={`opt-card aids${value ? "" : " off"}`} data-testid={`${testId}-card`}>
      <div className="aids-head">
        <label className="switch" title={hint}>
          <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked ? { ...shown } : null)} data-testid={switchTestId ?? `${testId}s-custom`} /> <span className="track" />
          <span>{icon} {title}</span>
        </label>
        <span className="muted tiny">{hint}</span>
      </div>
      <div className="aid-chips">
        {AIDS.map((a) => (
          <button key={a.key} type="button" className="chip" aria-pressed={shown[a.key]} title={value ? `${a.label} ${whom}` : `${a.label}: click to choose`} onClick={() => onChange({ ...shown, [a.key]: !shown[a.key] })} data-testid={`${testId}-${a.key}`}>
            {a.icon} {a.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Game options shared by everyone in the game (premoves, takebacks, training aids). */
export function GameOptionsEditor({ value, onChange, gamemode, online, readOnly }: { value: GameOptions; onChange?: (o: GameOptions) => void; gamemode?: { assistance?: unknown } | null; online?: boolean; readOnly?: boolean }) {
  const o = value ?? DEFAULT_GAME_OPTIONS;
  const set = (p: Partial<GameOptions>) => onChange?.({ ...o, ...p });
  const gmAids = (gamemode?.assistance ?? {}) as Record<string, boolean | undefined>;
  const aids = o.assistance ?? { evaluation: gmAids.evaluation === true, moveQuality: gmAids.moveQuality === true, suggestions: gmAids.suggestions === true };
  return (
    <fieldset className="game-options" disabled={readOnly} data-testid="game-options">
      <div className="opt-card">
        <label className="switch" title="Players may queue moves while waiting for their turn">
          <input type="checkbox" checked={o.premoves} onChange={(e) => set({ premoves: e.target.checked })} data-testid="opt-premoves" /> <span className="track" />
          <span>⏩ Premoves</span>
        </label>
        {o.premoves && (
          <label className="opt-range" title="Time taken from the mover's clock when a premove is played">
            <input type="range" min={0} max={3000} step={100} value={o.premoveCostMs} onChange={(e) => set({ premoveCostMs: Number(e.target.value) })} aria-label="Premove clock cost" data-testid="opt-premove-cost" />
            <span className="val" data-testid="opt-premove-cost-value">{(o.premoveCostMs / 1000).toFixed(1)} s</span>
          </label>
        )}
      </div>
      <div className="opt-card">
        <label className="switch" title={online ? "Online games never allow takebacks" : "Moves may be taken back"}>
          <input type="checkbox" checked={o.takebacks && !online} disabled={online} onChange={(e) => set({ takebacks: e.target.checked })} data-testid="opt-takebacks" /> <span className="track" />
          <span>↶ Takebacks</span>
        </label>
        {online && <span className="muted tiny">not online</span>}
      </div>
      {online && (
        <AidsCard
          icon="👁"
          title="Spectator aids"
          hint="Shown live only to people watching, never to the players. Off: spectators see what the players see."
          value={o.spectatorAids ?? null}
          fallback={o.spectatorAids ?? aids}
          onChange={(v) => set({ spectatorAids: v })}
          testId="opt-spectator"
          whom="for spectators"
        />
      )}
      <AidsCard
        icon="🎓"
        title={online ? "Player aids" : "Training aids"}
        hint={`Training aids for the players during play. Off: what the game mode allows.${online ? " Everyone can review with the engine after the game." : ""}`}
        value={o.assistance}
        fallback={aids}
        onChange={(v) => set({ assistance: v })}
        testId="opt-aid"
        switchTestId="opt-aids-custom"
        whom="during play"
      />
    </fieldset>
  );
}
