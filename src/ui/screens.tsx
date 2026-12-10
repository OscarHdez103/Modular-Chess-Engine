/** Main menu, play setup, settings, content packs and documentation screens (spec §30, §39). */
import { DefIcon } from "./DefIcon.js";
import { botAvailability, botLabel, botProfiles, strengthControl, type BotChoice, type EnginePlatform } from "./bots.js";
import { botSettings } from "../engines/bots.js";
import { useEffect, useMemo, useState } from "react";
import type { ContentRegistry } from "../content/registry.js";
import type { Runtime } from "../runtime/bootstrap.js";
import type { JsonObject, JsonValue } from "../core/json.js";
import { DEFAULT_SETTINGS, type Settings } from "./settings.js";
import { SOUND_SETS } from "./sound.js";
import { listThemes } from "./theme.js";
import { glyphMarkup, PieceShape, type Glyph } from "./pieces.js";
import type { BoardTheme } from "./Board.js";

/** Decorative board for the menu (a game position drawn with the built-in piece set). */
function MenuHero({ light, dark }: { light: string; dark: string }) {
  const pos: [string, Glyph, boolean][] = [
    ["g1", "king", true], ["f1", "rook", true], ["e4", "pawn", true], ["d4", "pawn", true], ["c3", "knight", true], ["c4", "bishop", true], ["d1", "queen", true], ["f2", "pawn", true], ["g2", "pawn", true], ["h2", "pawn", true],
    ["g8", "king", false], ["f8", "rook", false], ["e5", "pawn", false], ["d6", "pawn", false], ["c6", "knight", false], ["f6", "knight", false], ["e7", "bishop", false], ["d8", "queen", false], ["f7", "pawn", false], ["g7", "pawn", false], ["h7", "pawn", false],
  ];
  return (
    <svg viewBox="0 0 800 800" aria-hidden>
      {Array.from({ length: 64 }, (_, i) => <rect key={i} x={(i % 8) * 100} y={Math.floor(i / 8) * 100} width={100} height={100} fill={((i % 8) + Math.floor(i / 8)) % 2 === 0 ? light : dark} />)}
      <rect x={400} y={300} width={100} height={100} fill="rgba(255,255,51,.45)" />
      <rect x={300} y={500} width={100} height={100} fill="rgba(255,255,51,.45)" />
      {pos.map(([cell, g, white]) => {
        const x = (cell.charCodeAt(0) - 97) * 100;
        const y = (8 - Number(cell[1])) * 100;
        return <svg key={cell} x={x} y={y} width={100} height={100} viewBox="0 0 45 45" dangerouslySetInnerHTML={{ __html: glyphMarkup(g, white ? "#ffffff" : "#000000", "#000000") }} />;
      })}
    </svg>
  );
}

export function MainMenu({ onPlay, onSettings, onPacks, onDocs, onMatches, onEditor, onExit, onLibrary, resume, board }: { onPlay: () => void; onSettings: () => void; onPacks: () => void; onDocs: () => void; onMatches?: () => void; onEditor?: () => void; onExit?: () => void; onLibrary?: () => void; resume?: { label: string; detail: string; onResume: () => void } | null; board: { light: string; dark: string } }) {
  return (
    <div className="menu" data-testid="main-menu">
      <div className="hero">
        <MenuHero light={board.light} dark={board.dark} />
      </div>
      <div>
        <h1>Modular Chess</h1>
        <p className="tag">Classic chess and every variant you can describe.</p>
        <div className="menu-items">
          {resume && (
            <button className="menu-card continue" data-testid="menu-continue" onClick={resume.onResume}>
              <span className="ico">⏵</span>
              <span><div className="t">Continue: {resume.label}</div><div className="d">{resume.detail}</div></span>
            </button>
          )}
          <button className="menu-card play" data-testid="menu-play" onClick={onPlay}>
            <span className="ico">♟</span>
            <span><div className="t">Play</div><div className="d">Standard, King Capture, Chess960 and more</div></span>
          </button>
          <button className="menu-card" data-testid="menu-editor" onClick={onEditor} disabled={!onEditor}>
            <span className="ico">✎</span>
            <span><div className="t">Open Editor</div><div className="d">Create pieces, boards, gamemodes and bots — visually</div></span>
          </button>
          <div className="menu-row">
            <button className="btn-secondary" onClick={onSettings} data-testid="menu-settings">⚙ Settings</button>
            <button className="btn-secondary" onClick={onPacks} data-testid="menu-packs">▦ Content packs</button>
            {onMatches && <button className="btn-secondary" onClick={onMatches} data-testid="menu-matches">⚔ Engine matches</button>}
          </div>
          <div className="menu-row">
            <button className="btn-ghost" onClick={onLibrary} disabled={!onLibrary} data-testid="menu-library">Saved games &amp; replays</button>
            <button className="btn-ghost" onClick={onDocs}>Docs</button>
            {onExit && <button className="btn-ghost" onClick={onExit}>Exit</button>}
          </div>
        </div>
      </div>
    </div>
  );
}

export interface PlayConfig {
  gamemode: string;
  startingBoard: string;
  clock: string | null;
  params: Record<string, JsonValue>;
  seed: string;
  names: Record<string, string>;
  /** Optional FEN start position (gamemodes whose notation defines a FEN mapping). */
  fen?: string;
  /** Bot-controlled players (absent = human). */
  controllers?: Record<string, BotChoice>;
  /** Names the user typed (generated names are recomputed). */
  manualNames?: Record<string, string>;
}

interface Param {
  key: string;
  label: string;
  description?: string;
  type: "integer" | "number" | "boolean" | "string" | "choice";
  default: JsonValue;
  min?: number;
  max?: number;
  step?: number;
  options?: { value: JsonValue; label: string }[];
}

/** Generated fallback when a gamemode declares no `icon`: the first letter of its name. */
function modeIcon(_id: string, def: Record<string, unknown> | undefined): string {
  return String(def?.name ?? "?").trim().charAt(0).toUpperCase() || "♞";
}

/** Clock definitions grouped by speed for the time-control chips. */
function clockGroup(def: Record<string, unknown> | undefined): { group: string; icon: string } {
  const t = String(def?.type ?? "none");
  const sec = Number(def?.initialSeconds ?? 0);
  if (t === "none" || !sec) return { group: "Unlimited", icon: "∞" };
  if (sec < 180) return { group: "Bullet", icon: "⚡" };
  if (sec < 600) return { group: "Blitz", icon: "🔥" };
  if (sec < 1800) return { group: "Rapid", icon: "⏱" };
  return { group: "Classical", icon: "♛" };
}

/** Static preview of a gamemode's starting position (any board shape). */
export function MiniBoard({ runtime, gamemode, startingBoard, theme }: { runtime: Runtime; gamemode: string; startingBoard: string; theme: BoardTheme }) {
  const session = useMemo(() => {
    try {
      return runtime.createSession(gamemode, { startingBoard, seed: "preview" });
    } catch {
      return null;
    }
  }, [runtime, gamemode, startingBoard]);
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
        return <rect key={id} x={x} y={y} width={100} height={100} fill={(c[0] - minX + c[1] - minY) % 2 === 1 ? theme.light : theme.dark} />;
      })}
      {Object.values(st.pieces).filter((p) => p.location === "board" && p.cell).map((p) => {
        const [x, y] = at(topo.coordOf(p.cell!)!);
        const order = st.playerOrder.indexOf(p.owner ?? "");
        const base = st.players[p.owner ?? ""]?.pieceColor ?? "#888";
        const color = order === 0 && theme.pieceLight ? theme.pieceLight : order === 1 && theme.pieceDark ? theme.pieceDark : base;
        const t = session.world.pieceType(p.type);
        return (
          <g key={p.id} transform={`translate(${x} ${y})`}>
            <PieceShape world={session.world} look={{ type: p.type, color, outline: theme.outline, label: t.symbol || t.name[0]!, owner: p.owner }} set="vector" />
          </g>
        );
      })}
    </svg>
  );
}

export function PlaySetup({ runtime, registry, initial, onStart, onBack, theme, platform }: { runtime: Runtime; registry: ContentRegistry; initial?: PlayConfig; onStart: (c: PlayConfig) => void; onBack: () => void; theme: BoardTheme; platform: EnginePlatform }) {
  const gamemodes = registry.list("gamemode").sort((a, b) => (a.packId === "standard" ? -1 : 0) - (b.packId === "standard" ? -1 : 0) || String(a.resolved?.name).localeCompare(String(b.resolved?.name)));
  const [gm, setGm] = useState(initial?.gamemode ?? (gamemodes.find((g) => g.id === "standard:gamemode/classic") ?? gamemodes[0])?.id ?? "");
  // Categories come from the content: a gamemode's category, else its pack's gamemodeCategory or name.
  const categoryOf = (g: (typeof gamemodes)[number]) => {
    const d = g.resolved as { category?: string } | undefined;
    const m = registry.packs.get(g.packId)?.manifest as { gamemodeCategory?: string; name?: string } | null | undefined;
    return String(d?.category ?? m?.gamemodeCategory ?? m?.name ?? g.packId);
  };
  const categories = useMemo(() => {
    const c = new Map<string, number>();
    for (const g of gamemodes) c.set(categoryOf(g), (c.get(categoryOf(g)) ?? 0) + 1);
    return [...c].sort((a, b) => (a[0] === "Standard" ? -1 : b[0] === "Standard" ? 1 : a[0].localeCompare(b[0])));
  }, [registry]); // eslint-disable-line react-hooks/exhaustive-deps
  const [modeQuery, setModeQuery] = useState("");
  const [modeCat, setModeCat] = useState("");
  const [modeTag, setModeTag] = useState("");
  const inCat = gamemodes.filter((g) => !modeCat || categoryOf(g) === modeCat);
  const tagList = [...new Set(inCat.flatMap((g) => ((g.resolved as { tags?: string[] } | undefined)?.tags ?? []).filter((t) => t !== "example")))].sort().slice(0, 24);
  const shownModes = inCat.filter((g) => {
    const d = g.resolved as { name?: string; description?: string; tags?: string[] } | undefined;
    if (modeTag && !(d?.tags ?? []).includes(modeTag)) return false;
    const hay = `${d?.name ?? ""} ${d?.description ?? ""} ${(d?.tags ?? []).join(" ")} ${categoryOf(g)} ${g.id}`.toLowerCase();
    return modeQuery.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
  });
  const def = registry.get(gm) as Record<string, unknown> | undefined;
  const boards = (def?.startingBoards ?? []) as string[];
  const clocks = (def?.clocks ?? []) as string[];
  const params = (def?.parameters ?? []) as Param[];
  const [board, setBoard] = useState(initial?.startingBoard ?? "");
  const [clock, setClock] = useState<string | null | undefined>(initial?.clock);
  const [values, setValues] = useState<Record<string, JsonValue>>(initial?.params ?? {});
  const [seed, setSeed] = useState(initial?.seed ?? "");
  /** Names the user typed; every other name is generated (player colour or bot description) and follows changes. */
  const [manualNames, setManualNames] = useState<Record<string, string>>(initial?.manualNames ?? {});
  const [fen, setFen] = useState(initial?.fen ?? "");
  const [controllers, setControllers] = useState<Record<string, BotChoice>>(initial?.controllers ?? {});
  const profiles = useMemo(() => botProfiles(registry), [registry]);
  const preview = useMemo(() => {
    try {
      return gm ? runtime.createSession(gm, { startingBoard: board || boards[0], seed: "preview" }) : null;
    } catch {
      return null;
    }
  }, [runtime, gm, board, boards]);
  const availability = useMemo(() => new Map(profiles.map((p) => [p.id, botAvailability(registry, p.id, preview, platform)])), [registry, preview, platform, profiles]);
  const notation = registry.get(String(def?.notation ?? "")) as { fen?: unknown } | undefined;
  const players = useMemo(() => {
    const sb = registry.get(board || boards[0] || "") as { players?: string[] } | undefined;
    return (sb?.players ?? (def?.players as string[] | undefined) ?? []).map((pid) => {
      const p = registry.get(pid) as { playerId?: string; name?: string; color?: string; controller?: string; display?: { hidden?: boolean } } | undefined;
      return { id: String(p?.playerId ?? pid), name: String(p?.name ?? pid), color: String(p?.color ?? "#888"), controller: String(p?.controller ?? "any"), hidden: !!p?.display?.hidden };
    });
  }, [registry, board, boards, def]);
  // Seats whose player definition says "bot by default" start with the first available bot
  // (the setup choice overrides the definition's default for this game).
  useEffect(() => {
    const wanted = players.filter((p) => p.controller === "bot" && !controllers[p.id]);
    if (!wanted.length) return;
    const first = profiles.find((x) => availability.get(x.id)?.ok);
    if (!first) return;
    setControllers((c) => ({ ...c, ...Object.fromEntries(wanted.map((p) => [p.id, { profile: first.id }])) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [players]);
  const compat = useMemo(() => {
    if (!gm) return ["No gamemode available."];
    const r = runtime.content.snapshot([gm]);
    const issues = "diagnostics" in r ? r.diagnostics.filter((d) => d.severity === "error").map((d) => d.message) : [];
    const modes = (def?.playModes as string[] | undefined) ?? ["local"];
    if (!modes.includes("local")) issues.push("This gamemode does not support local play.");
    return issues;
  }, [runtime, gm, def]);
  const effClock = clock === undefined ? ((def?.defaultClock as string | null | undefined) ?? clocks[0] ?? null) : clock;
  const pick = (id: string) => {
    setGm(id);
    setBoard("");
    setClock(undefined);
    setValues({});
  };
  const groups = new Map<string, { icon: string; ids: string[] }>();
  for (const c of clocks) {
    const g = clockGroup(registry.get(c) as Record<string, unknown> | undefined);
    if (!groups.has(g.group)) groups.set(g.group, { icon: g.icon, ids: [] });
    groups.get(g.group)!.ids.push(c);
  }
  const [timeGroup, setTimeGroup] = useState<string | null>(null);
  const selectedGroup = [...groups].find(([, g]) => g.ids.includes(effClock ?? ""))?.[0];
  const activeGroup = timeGroup && groups.has(timeGroup) ? timeGroup : (selectedGroup ?? [...groups.keys()][0] ?? "");
  const activeBots = Object.fromEntries(Object.entries(controllers).filter(([pid, c]) => players.some((p) => p.id === pid) && availability.get(c.profile)?.ok));
  const botIssues = Object.entries(controllers).filter(([pid, c]) => players.some((p) => p.id === pid) && !availability.get(c.profile)?.ok);
  const [randomSides, setRandomSides] = useState(false);
  const swapped = (src: Record<string, BotChoice>) => {
    const [a, b] = [players[0]!.id, players[1]!.id];
    const n: Record<string, BotChoice> = {};
    if (src[a]) n[b] = src[a]!;
    if (src[b]) n[a] = src[b]!;
    return n;
  };
  const swap = () => players.length === 2 && setControllers(swapped(controllers));
  const start = () => {
    const coin = new Uint8Array(1);
    globalThis.crypto.getRandomValues(coin);
    const bots = randomSides && players.length === 2 && coin[0]! & 1 ? swapped(activeBots) : activeBots;
    launch(bots);
  };
  const autoName = (pid: string, bots: Record<string, BotChoice>) => (bots[pid] ? botLabel(registry, bots[pid]!) : (players.find((p) => p.id === pid)?.name ?? pid));
  const nameOf = (pid: string) => manualNames[pid] ?? autoName(pid, controllers);
  const launch = (activeBots: Record<string, BotChoice>) => onStart({ gamemode: gm, startingBoard: board || boards[0]!, clock: effClock, params: { ...Object.fromEntries(params.map((p) => [p.key, p.default])), ...values }, seed: seed.trim(), names: Object.fromEntries(players.map((p) => [p.id, manualNames[p.id] ?? autoName(p.id, activeBots)])), manualNames, controllers: activeBots, ...(fen.trim() ? { fen: fen.trim() } : {}) });

  return (
    <div className="setup" data-testid="play-setup">
      <div className="panel">
        <h2>New game</h2>
        <h3>Game mode</h3>
        <div className="mode-find">
          <input type="search" placeholder={`Search ${gamemodes.length} game modes (name, rules, tags)…`} value={modeQuery} onChange={(e) => setModeQuery(e.target.value)} aria-label="Search game modes" data-testid="mode-search" />
        </div>
        <div className="mode-cats" role="tablist" aria-label="Categories">
          {["", ...categories.map(([c]) => c)].map((c) => (
            <button key={c || "all"} role="tab" aria-selected={modeCat === c} className="time-tab" onClick={() => setModeCat(c)} data-testid={`mode-cat-${c || "all"}`}>
              {c || "All"} <span className="muted small">{c ? categories.find(([x]) => x === c)![1] : gamemodes.length}</span>
            </button>
          ))}
        </div>
        {tagList.length > 0 && (
          <div className="chips mode-tags" aria-label="Filter by tag">
            {tagList.map((t) => <button key={t} className="tagchip" aria-pressed={modeTag === t} onClick={() => setModeTag(modeTag === t ? "" : t)}>{t.replace(/_/g, " ")}</button>)}
          </div>
        )}
        <div className="mode-grid" role="radiogroup" aria-label="Game mode">
          {shownModes.length === 0 && <div className="muted small">No game mode matches.</div>}
          {shownModes.map((g) => {
            const d = g.resolved as Record<string, unknown> | undefined;
            return (
              <button key={g.id} className="mode-card" role="radio" aria-pressed={g.id === gm} aria-checked={g.id === gm} data-testid={`mode-${g.id}`} title={String(d?.description ?? "")} onClick={() => pick(g.id)}>
                <span className="ico"><DefIcon icon={d?.icon} lookup={(x) => registry.get(x)} size={26} className="mode-img" fallback={modeIcon(g.id, { ...d, icon: undefined })} /></span>
                <span className="t">{String(d?.name ?? g.id)}</span>
                <span className="d">{String(d?.description ?? "")}</span>
                {!modeCat && <span className="muted tiny">{categoryOf(g)}</span>}
              </button>
            );
          })}
        </div>
        {boards.length > 0 && compat.length === 0 && (
          <div className="board-pick">
            <h3>Starting position {boards.length > 1 && <span className="muted small">— {boards.length} for this game mode</span>}</h3>
            <div className="board-cards" role="radiogroup" aria-label="Starting position">
              {boards.map((b) => {
                const sb = registry.get(b) as { name?: string; description?: string; players?: string[]; board?: string } | undefined;
                const bd = registry.get(String(sb?.board ?? "")) as { name?: string; width?: number; height?: number; dimensions?: { width?: number; height?: number } } | undefined;
                const size = bd?.dimensions?.width ? `${bd.dimensions.width}×${bd.dimensions.height}` : bd?.width ? `${bd.width}×${bd.height}` : "";
                const on = (board || boards[0]) === b && !fen.trim();
                return (
                  <button key={b} className="board-card" role="radio" aria-checked={on} aria-pressed={on} data-testid={`board-${b}`} onClick={() => { setBoard(b); setFen(""); }} title={sb?.description}>
                    <MiniBoard runtime={runtime} gamemode={gm} startingBoard={b} theme={theme} />
                    <span className="t">{String(sb?.name ?? b)}</span>
                    {sb?.description ? <span className="d">{sb.description}</span> : null}
                    <span className="muted tiny">
                      {[bd?.name && size && String(bd.name).includes(size) ? bd.name : [bd?.name, size].filter(Boolean).join(" "), `${(sb?.players ?? []).length || players.length} players`].filter(Boolean).join(" · ")}
                      {(sb?.players ?? []).map((pid) => <i key={pid} className="dot" style={{ background: String((registry.get(pid) as { color?: string } | undefined)?.color ?? "#888") }} />)}
                    </span>
                  </button>
                );
              })}
            </div>
            {fen.trim() && <div className="muted small">A custom position (FEN) is set under Advanced; it replaces the starting position.</div>}
          </div>
        )}
        <div className="mode-preview">
          <div>
            <div className="t">{String(def?.name ?? gm)}</div>
            <p className="muted small desc" data-testid="mode-description">{String(def?.description ?? "")}</p>
            <div className="chips">{((def?.tags as string[] | undefined) ?? []).slice(0, 4).map((t) => <span key={t} className="tagchip">{t}</span>)}</div>
          </div>
        </div>
      </div>

      <div className="setup-side">
      <div className="panel time-panel" aria-label="Time control">
          <h3>⏱ Time control</h3>
          <div className="time-tabs" role="tablist">
            {[...groups].map(([name, g]) => (
              <button key={name} role="tab" className="time-tab" aria-selected={name === activeGroup} onClick={() => setTimeGroup(name)}>
                <span className="ico">{g.icon}</span>{name}
              </button>
            ))}
          </div>
          <div className="chips time-chips">
            {(groups.get(activeGroup)?.ids ?? []).map((c) => (
              <button key={c} className="chip" aria-pressed={c === effClock} data-testid={`clock-${c}`} onClick={() => setClock(c)}>
                {String(registry.get(c)?.name ?? c)}
              </button>
            ))}
          </div>
          <div className="muted small">Selected: <strong>{String(registry.get(effClock ?? "")?.name ?? "No clock")}</strong>{(registry.get(effClock ?? "") as { startOn?: string } | undefined)?.startOn === "firstAction" ? " · starts after the first move" : ""}</div>
      </div>
      <div className="panel">
        <div className="section">
          <h3>Players</h3>
          <div className="players">
            {players.filter((p) => !p.hidden).map((p) => {
              const c = controllers[p.id];
              const prof = profiles.find((x) => x.id === c?.profile);
              const ctlInfo = prof ? strengthControl(prof.def, prof.engine) : null;
              const av = c ? availability.get(c.profile) : undefined;
              const setChoice = (next: BotChoice | null) => {
                const all = { ...controllers };
                if (next) all[p.id] = next;
                else delete all[p.id];
                setControllers(all);
              };
              const elo = c?.elo ?? (ctlInfo?.kind === "elo" ? ctlInfo.default : undefined);
              return (
                <div key={p.id} className={`player-row${c ? " bot" : ""}`}>
                  <span className="swatch" style={{ background: p.color }} />
                  <input aria-label={`${p.name} name`} data-testid={`name-${p.id}`} value={nameOf(p.id)} placeholder={autoName(p.id, controllers)} onChange={(e) => {
                    const v = e.target.value;
                    setManualNames(({ [p.id]: _old, ...rest }) => (v.trim() && v !== autoName(p.id, controllers) ? { ...rest, [p.id]: v } : rest));
                  }} />
                  {p.controller === "automation" ? (
                    <span className="muted small" data-testid={`controller-${p.id}`} title="This seat's player definition says nobody plays it: it acts only through the rules.">⚙ Automatic (rules)</span>
                  ) : (
                  <select aria-label={`${p.name} controller`} data-testid={`controller-${p.id}`} value={c?.profile ?? "human"} onChange={(e) => setChoice(e.target.value === "human" ? null : { profile: e.target.value })} title={p.controller === "human" || p.controller === "remote" ? "This seat is for a person (its player definition allows no bots)." : "Who plays this seat in this game (overrides the player definition's default)."}>
                    <option value="human">👤 Human</option>
                    {(["engine", "challenge", "casual"] as const).map((cat) => {
                      const list = profiles.filter((x) => x.category === cat);
                      if (!list.length) return null;
                      return (
                        <optgroup key={cat} label={cat === "engine" ? "Engines" : cat === "challenge" ? "Challenge bots" : "Casual"}>
                          {list.map((x) => {
                            const a = availability.get(x.id);
                            const humanOnly = p.controller === "human" || p.controller === "remote";
                            return <option key={x.id} value={x.id} disabled={!a?.ok || humanOnly} title={humanOnly ? "This seat is for a person." : a?.ok ? x.description : a?.reasons.join(" ")}>{x.icon} {x.name}{a?.ok ? "" : " (unavailable)"}</option>;
                          })}
                        </optgroup>
                      );
                    })}
                  </select>
                  )}
                  {c && ctlInfo?.kind === "elo" && (
                    <div className="strength" data-testid={`strength-${p.id}`}>
                      <label className="check small" title="Play at the engine's full strength">
                        <input type="checkbox" data-testid={`max-${p.id}`} checked={elo === "max"} onChange={(e) => setChoice({ ...c, elo: e.target.checked ? "max" : 1500 })} /> Max
                      </label>
                      <input type="range" aria-label={`${p.name} target Elo`} data-testid={`elo-${p.id}`} disabled={elo === "max"} min={ctlInfo.min} max={ctlInfo.max} step={50} value={elo === "max" ? ctlInfo.max : Number(elo)} onChange={(e) => setChoice({ ...c, elo: Number(e.target.value) })} />
                      <input type="number" className="elo-input" aria-label={`${p.name} exact target Elo`} data-testid={`elo-exact-${p.id}`} disabled={elo === "max"} min={ctlInfo.min} max={ctlInfo.max} step={1} value={elo === "max" ? "" : Number(elo)} onChange={(e) => e.target.value !== "" && setChoice({ ...c, elo: Math.max(ctlInfo.min, Math.min(ctlInfo.max, Math.round(Number(e.target.value)))) })} />
                      <span className="elo-label" data-testid={`elo-kind-${p.id}`} title={eloKindHelp(eloKindOf(prof, elo), ctlInfo)}>
                        {eloKindOf(prof, elo)}
                      </span>
                    </div>
                  )}
                  {c && prof && (
                    <div className="bot-desc muted small">
                      <DefIcon icon={prof.def.icon ?? prof.engine?.icon} lookup={(x) => registry.get(x)} size={18} fallback="🤖" /> {prof.description}
                      {av?.ok && av.level === "partial" && <span className="warn" data-testid={`partial-${p.id}`} title={av.approximations.join("\n")}> Approximate: this engine does not understand every rule of this gamemode ({av.approximations.length} simplification{av.approximations.length === 1 ? "" : "s"}); its moves are checked by the rules, but its evaluations may be off.</span>}
                    </div>
                  )}
                  {c && av && !av.ok && <div className="warn small">{av.reasons.join(" ")}</div>}
                </div>
              );
            })}
          </div>
          <div className="row small" style={{ marginTop: 4, gap: 8, alignItems: "center" }}>
            {players.length === 2 && <button className="small-btn" onClick={swap} data-testid="swap-sides" title="Swap who controls each side">⇅ Swap sides</button>}
            {players.length === 2 && <label className="small" title="Pick sides at random when the game starts"><input type="checkbox" checked={randomSides} onChange={(e) => setRandomSides(e.target.checked)} data-testid="random-sides" /> 🎲 Random sides</label>}
            <span className="muted">{Object.keys(activeBots).length === 0 ? "Local game — everyone plays on this device." : Object.keys(activeBots).length === players.length ? "Engine versus engine — watch, pause or step in from the game screen." : "Play against the computer. Premoves are available."}</span>
          </div>
          {botIssues.length > 0 && <div className="warn small">Unavailable bots will be replaced by human players.</div>}
        </div>
        {params.length > 0 && (
          <div className="section">
            <h3>Rules</h3>
            {params.map((p) => {
              const v = p.key in values ? values[p.key] : p.default;
              const set = (x: JsonValue) => setValues({ ...values, [p.key]: x });
              return (
                <label key={p.key} title={p.description} className={p.type === "boolean" ? "check" : ""}>
                  {p.type === "boolean" && <input type="checkbox" checked={v === true} onChange={(e) => set(e.target.checked)} />}
                  {p.label}
                  {(p.type === "integer" || p.type === "number") && <input type="number" value={Number(v)} min={p.min} max={p.max} step={p.step ?? (p.type === "integer" ? 1 : "any")} onChange={(e) => set(Number(e.target.value))} />}
                  {p.type === "string" && <input value={String(v ?? "")} onChange={(e) => set(e.target.value)} />}
                  {p.type === "choice" && (
                    <select value={JSON.stringify(v)} onChange={(e) => set(JSON.parse(e.target.value) as JsonValue)}>
                      {(p.options ?? []).map((o) => <option key={JSON.stringify(o.value)} value={JSON.stringify(o.value)}>{o.label}</option>)}
                    </select>
                  )}
                </label>
              );
            })}
          </div>
        )}
        <details className="adv">
          <summary>Advanced: custom position (FEN), seed</summary>
          {notation?.fen ? (
            <label>Start position (FEN)
              <input data-testid="setup-fen" value={fen} onChange={(e) => setFen(e.target.value)} placeholder="standard starting position" />
            </label>
          ) : null}
          <label>Random seed
            <input value={seed} onChange={(e) => setSeed(e.target.value)} placeholder="random" />
          </label>
        </details>
        {compat.length > 0 && <div className="error small" role="alert">{compat.map((c, i) => <div key={i}>{c}</div>)}</div>}
        <div className="start-bar">
          <button className="btn-ghost" onClick={onBack}>← Back</button>
          <button className="btn-primary" data-testid="setup-start" disabled={compat.length > 0} onClick={start}>Start game</button>
        </div>
      </div>
      </div>
    </div>
  );
}

type SettingsTab = "appearance" | "board" | "moves" | "sound" | "access" | "system";
const TABS: { id: SettingsTab; icon: string; label: string }[] = [
  { id: "appearance", icon: "🎨", label: "Appearance" },
  { id: "board", icon: "♟", label: "Board" },
  { id: "moves", icon: "⇄", label: "Moves" },
  { id: "sound", icon: "🔊", label: "Sound" },
  { id: "access", icon: "♿", label: "Accessibility" },
  { id: "system", icon: "⚙", label: "System" },
];

export function SettingsPanel({ registry, settings, onChange, onBack, inGame }: { registry: ContentRegistry; settings: Settings; onChange: (s: Partial<Settings>) => void; onBack: () => void; inGame?: boolean }) {
  const [tab, setTab] = useState<SettingsTab>("appearance");
  const themes = listThemes(registry);
  const set = (p: Partial<Settings>) => onChange(p);
  const range = (k: keyof Settings, label: string, min: number, max: number, step = 1, unit = "") => (
    <label className="ctl">
      <span className="ctl-label">{label}<span className="muted small">{String(settings[k])}{unit}</span></span>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={Number(settings[k])} onChange={(e) => set({ [k]: Number(e.target.value) } as Partial<Settings>)} />
    </label>
  );
  const toggle = (k: keyof Settings, label: string, hint?: string) => (
    <label className="switch" title={hint}>
      <input type="checkbox" checked={settings[k] === true} onChange={(e) => set({ [k]: e.target.checked } as Partial<Settings>)} />
      <span className="track" aria-hidden />
      <span>{label}{hint && <span className="muted small"> — {hint}</span>}</span>
    </label>
  );
  const select = <T extends string | number>(label: string, value: T, options: { value: T; label: string }[], on: (v: T) => void) => (
    <label className="ctl">
      <span className="ctl-label">{label}</span>
      <select aria-label={label} value={String(value)} onChange={(e) => on((typeof value === "number" ? Number(e.target.value) : e.target.value) as T)}>
        {options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
      </select>
    </label>
  );
  return (
    <div className={`settings${inGame ? " in-game" : ""}`} data-testid="settings">
      <div className="settings-head">
        <h2>Settings</h2>
        <button className="btn-primary btn-sm" data-testid="settings-back" onClick={onBack}>{inGame ? "Back to game" : "Done"}</button>
      </div>
      <nav className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className="tab" data-testid={`tab-${t.id}`} onClick={() => setTab(t.id)}>
            <span className="ico">{t.icon}</span>{t.label}
          </button>
        ))}
      </nav>
      <div className="tab-body" role="tabpanel">
        {tab === "appearance" && (
          <>
            <div className="ctl-label">Theme</div>
            <div className="theme-grid">
              {themes.map((t) => (
                <button key={t.id} className="theme-card" aria-pressed={settings.theme === t.id} data-testid={`theme-${t.id}`} onClick={() => set({ theme: t.id })}>
                  <span className="sw"><i style={{ background: t.board.light }} /><i style={{ background: t.board.dark }} /><i style={{ background: t.board.dark }} /><i style={{ background: t.board.light }} /></span>
                  {t.name}
                </button>
              ))}
            </div>
            <div className="grid2">
              {select("Piece set", settings.pieceSet, [{ value: "vector", label: "Classic (Cburnett)" }, { value: "letters", label: "Letters (high legibility)" }], (v) => set({ pieceSet: v }))}
              {range("uiScale", "Interface scale", 0.75, 1.5, 0.05, "×")}
              {range("boardSize", "Maximum board size", 320, 1400, 20, " px")}
            </div>
          </>
        )}
        {tab === "board" && (
          <div className="grid2">
            {toggle("showLegalMoves", "Show legal moves")}
            {toggle("showCoordinates", "Show coordinates")}
            {toggle("showLastMove", "Highlight last move")}
            {toggle("showCheck", "Highlight check")}
            {select("Orientation", settings.boardRotation, [0, 90, 180, 270].map((r) => ({ value: r, label: r === 0 ? "My side at the bottom" : `Rotated ${r}°` })), (v) => set({ boardRotation: v }))}
            {toggle("autoFlip", "Turn to the player to move", "pass-and-play")}
            <label className="ctl wide">
              <span className="ctl-label">Arrow and highlight colours <span className="muted small">plain, Shift, Ctrl, Alt</span></span>
              <input value={settings.arrowColors.join(", ")} placeholder="theme defaults" onChange={(e) => { const c = e.target.value.split(",").map((x) => x.trim()).filter(Boolean); set({ arrowColors: c, highlightColors: c }); }} />
            </label>
          </div>
        )}
        {tab === "moves" && (
          <div className="grid2">
            {toggle("autoQueen", "Auto-queen", "only where a queen is offered")}
            {toggle("keyboardShortcuts", "Keyboard shortcuts", "F flip, ←/→ history")}
            {toggle("premoves", "Premoves", "engine and online games")}
            {toggle("engineAnalysis", "Engine analysis", "background evaluation (live only where the gamemode allows it; always after the game)")}
            {toggle("showEvaluation", "Evaluation bar", "left of the board")}
            {toggle("showMoveQuality", "Move-quality marks", "?!, ?, ?? in the move list and on the moved piece")}
            {range("bestMoveArrows", "Best-move arrows", 0, 3, 1)}
            {range("premoveClockCostMs", "Premove clock cost", 0, 1000, 50, " ms")}
          </div>
        )}
        {tab === "sound" && (
          <div className="grid2">
            {toggle("muted", "Mute everything")}
            {select("Sound set", settings.soundSet, SOUND_SETS.map((s) => ({ value: s.id, label: s.label })), (v) => set({ soundSet: v }))}
            {range("soundVolume", "Effects volume", 0, 1, 0.05)}
            {range("musicVolume", "Music volume", 0, 1, 0.05)}
            {range("lowTimeSeconds", "Low-time warning", 0, 60, 1, " s")}
            {range("noticeSeconds", "Messages disappear after (0 = at the next move)", 0, 30, 1, " s")}
          </div>
        )}
        {tab === "access" && (
          <div className="grid2">
            {toggle("reducedMotion", "Reduced motion")}
            {range("animationMs", "Animation speed", 0, 600, 20, " ms")}
            <button className="btn-secondary" onClick={() => set({ theme: "standard:theme/high_contrast" })}>Use high-contrast theme</button>
            <button className="btn-secondary" onClick={() => set({ pieceSet: "letters" })}>Use letter pieces</button>
          </div>
        )}
        {tab === "system" && (
          <div className="grid2">
            {select("Language", settings.language, [{ value: "en", label: "English" }], (v) => set({ language: v }))}
            {toggle("autosave", "Autosave games", "keeps every game in Saved games; Continue resumes the last one")}
            {toggle("debug", "Debug information")}
            {range("engineThreads", "Engine threads", 1, 8, 1)}
            {range("engineMemoryMb", "Engine memory (hash)", 16, 512, 16, " MB")}
            <button className="btn-ghost" onClick={() => set({ ...DEFAULT_SETTINGS })}>Reset all settings</button>
          </div>
        )}
      </div>
    </div>
  );
}

export function PacksScreen({ registry, onBack, onToggle, onExportArchive, onImportArchive }: { registry: ContentRegistry; onBack: () => void; onToggle?: (packId: string, enabled: boolean) => Promise<void>; onExportArchive?: (packId: string) => Promise<void>; onImportArchive?: (update: boolean) => Promise<string | null> }) {
  const [archiveMsg, setArchiveMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [allowUpdate, setAllowUpdate] = useState(false);
  const [confirm, setConfirm] = useState<{ id: string; dependents: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const packs = [...registry.packs.values()];
  const deps = (id: string) => Object.keys(registry.packs.get(id)?.manifest?.dependencies ?? {});
  /** Packs that need `id`, directly or through other packs. */
  const dependentsOf = (id: string): string[] => {
    const out = new Set<string>();
    const walk = (x: string) => {
      for (const p of packs) if (!out.has(p.id) && deps(p.id).includes(x)) (out.add(p.id), walk(p.id));
    };
    walk(id);
    return [...out];
  };
  const toggle = async (id: string, enabled: boolean) => {
    setBusy(true);
    try {
      await onToggle?.(id, enabled);
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };
  return (
    <div className="settings" data-testid="packs">
      <h2>Content packs</h2>
      <p className="muted small">Switch packs on or off; the choice is remembered. A pack that needs a switched-off pack is switched off with it. Standard Chess is required and always on.</p>
      <table className="packs">
        <thead><tr><th>On</th><th>Pack</th><th>Version</th><th>Status</th><th>Needs</th><th>Definitions</th><th>Problems</th>{onExportArchive ? <th>Share</th> : null}</tr></thead>
        <tbody>
          {packs.map((p) => {
            const defs = registry.list(undefined, { includeInvalid: true }).filter((e) => e.packId === p.id);
            const bad = defs.filter((e) => e.status !== "valid").length;
            const required = p.builtin && !!(p.manifest as { required?: boolean } | null)?.required;
            const userOff = p.status === "disabled" && p.reason === "disabled by the user";
            const on = !userOff;
            return (
              <tr key={p.id} className={p.status === "loaded" ? "" : "pack-off"} data-testid={`pack-row-${p.id}`}>
                <td>
                  {required ? <span className="muted small" title="Required: the rules every other pack builds on" data-testid={`pack-required-${p.id}`}>always on</span> : (
                  <label className="switch" title={on ? "Switch off" : "Switch on"}>
                    <input type="checkbox" checked={on} disabled={busy || !onToggle} aria-label={`Enable ${p.manifest?.name ?? p.id}`} data-testid={`pack-toggle-${p.id}`} onChange={(e) => {
                      if (e.target.checked) return void toggle(p.id, true);
                      const dependents = dependentsOf(p.id).filter((d) => registry.packs.get(d)?.status === "loaded");
                      if (dependents.length) setConfirm({ id: p.id, dependents });
                      else void toggle(p.id, false);
                    }} />
                    <span className="track" />
                  </label>
                  )}
                </td>
                <td>{p.manifest?.name ?? p.id}{required ? " (required)" : p.builtin ? " (built-in)" : ""}</td>
                <td>{p.manifest?.version ?? "—"}</td>
                <td>{p.status === "loaded" ? "on" : p.status === "disabled" ? (userOff ? "off" : `off: ${p.reason}`) : `${p.status}${p.reason ? `: ${p.reason}` : ""}`}</td>
                <td className="small">{deps(p.id).join(", ") || "—"}</td>
                <td>{defs.length}</td>
                <td>{bad}</td>
                {onExportArchive ? <td>{p.builtin ? <span className="muted small">built-in</span> : <button className="btn-ghost btn-sm" title="Download a .mcpack archive with this pack and the custom packs it needs" data-testid={`pack-export-${p.id}`} onClick={() => void onExportArchive(p.id).catch((e) => setArchiveMsg({ text: (e as Error).message, error: true }))}>⤓ Export</button>}</td> : null}
              </tr>
            );
          })}
        </tbody>
      </table>
      {onImportArchive && (
        <div className="archive-row">
          <button className="btn-secondary btn-sm" data-testid="pack-import" onClick={() => void onImportArchive(allowUpdate).then((t) => t && setArchiveMsg({ text: t })).catch((e) => setArchiveMsg({ text: (e as Error).message, error: true }))}>⤒ Import pack archive (.mcpack)…</button>
          <label className="small"><input type="checkbox" checked={allowUpdate} onChange={(e) => setAllowUpdate(e.target.checked)} /> Replace custom packs with the same id (update)</label>
          <p className="muted small">Archives contain content files and assets only (no code). Built-in packs are never overwritten.</p>
        </div>
      )}
      {archiveMsg && <div className={archiveMsg.error ? "error small" : "notice small"} data-testid="pack-archive-message">{archiveMsg.text}</div>}
      {registry.diagnostics.filter((d) => d.severity === "error").slice(0, 20).map((d, i) => <div key={i} className="error small">{d.message}</div>)}
      {confirm && (
        <div className="modal" role="dialog" aria-label="Switch off pack" data-testid="pack-confirm">
          <div className="modal-box">
            <h3>Switch off “{registry.packs.get(confirm.id)?.manifest?.name ?? confirm.id}”?</h3>
            <p>These packs need it and will be switched off too until it is back on: <b>{confirm.dependents.map((d) => registry.packs.get(d)?.manifest?.name ?? d).join(", ")}</b>.</p>
            <div className="choices">
              <button className="btn-danger" disabled={busy} onClick={() => void toggle(confirm.id, false)} data-testid="pack-confirm-off">Switch off</button>
              <button className="btn-ghost" onClick={() => setConfirm(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
      <button onClick={onBack}>Back</button>
    </div>
  );
}

export function DocsScreen({ docs, onBack }: { docs: Record<string, string>; onBack: () => void }) {
  const names = Object.keys(docs).sort();
  const [cur, setCur] = useState(names[0] ?? "");
  return (
    <div className="docs">
      <nav>{names.map((n) => <button key={n} className={n === cur ? "sel" : ""} onClick={() => setCur(n)}>{n}</button>)}<button onClick={onBack}>Back</button></nav>
      <pre>{docs[cur] ?? "No documentation bundled."}</pre>
    </div>
  );
}

/** native / calibrated / estimated / Maximum for the chosen Elo (as the bot will label itself). */
function eloKindOf(prof: { def: JsonObject; engine?: JsonObject } | null | undefined, elo: number | "max" | undefined): string {
  if (elo === "max") return "Maximum";
  if (!prof?.engine || elo === undefined) return "";
  return botSettings(prof.engine, prof.def, { elo: Number(elo) }).eloKind ?? "estimated";
}

function eloKindHelp(kind: string, r: { engineMin: number; engineMax: number }): string {
  if (kind === "Maximum") return "Full strength, no rating limit.";
  if (kind === "native") return `The engine limits itself to this rating (native UCI_Elo, ${r.engineMin}–${r.engineMax}).`;
  if (kind === "calibrated") return "Simulated strength backed by benchmark games against reference engines (approximate; see Engines and bots guide).";
  return "Simulated strength (move selection, deliberate mistakes or limited time); not measured — an estimate.";
}
