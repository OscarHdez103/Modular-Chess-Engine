/** Main menu, play setup, settings, content packs and documentation screens (spec §30, §39). */
import { BackButton, ScreenHeader } from "./BackButton.js";
import { DefIcon } from "./DefIcon.js";
import { effectiveGamemode, extensionsFor, resolveExtensions, type ExtensionInfo } from "../content/gamemode-extensions.js";
import { BoardPicker, GamemodePicker, GameOptionsEditor, RulesEditor, TimeControlPicker, type Param } from "./setup.js";
import { DEFAULT_GAME_OPTIONS, normalizeGameOptions, type GameOptions } from "../session/options.js";
import { randomSeed, seatRulesFromContent } from "../session/seats.js";
export { MiniBoard } from "./setup.js";
import { availableBooks, botAvailability, botLabel, botProfiles, strengthControl, type BotChoice, type EnginePlatform } from "./bots.js";
import { botSettings } from "../engines/bots.js";
import { useEffect, useMemo, useState } from "react";
import type { ContentRegistry } from "../content/registry.js";
import { pieceSets } from "./pieces.js";
import type { Runtime } from "../runtime/bootstrap.js";
import type { JsonObject, JsonValue } from "../core/json.js";
import { DEFAULT_SETTINGS, type Settings } from "./settings.js";
import { SOUND_SETS } from "./sound.js";
import { listThemes } from "./theme.js";
import { glyphMarkup, PieceShape, roleMarkup, type Glyph } from "./pieces.js";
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
        const m = roleMarkup(g, white);
        return <svg key={cell} x={x} y={y} width={100} height={100} viewBox={m.viewBox} dangerouslySetInnerHTML={{ __html: m.markup }} />;
      })}
    </svg>
  );
}

export function MainMenu({ onPlay, onSettings, onPacks, onDocs, onMatches, onEditor, onExit, onLibrary, onFriends, onProfile, onAnalysis, resume, board, hero }: { onAnalysis?: () => void; onFriends?: () => void; onProfile?: () => void; onPlay: () => void; onSettings: () => void; onPacks: () => void; onDocs: () => void; onMatches?: () => void; onEditor?: () => void; onExit?: () => void; onLibrary?: () => void; resume?: { label: string; detail: string; onResume: () => void } | null; board: { light: string; dark: string }; /** The animated board (falls back to the static picture given to it). */ hero?: (fallback: React.ReactNode) => React.ReactNode }) {
  const still = <MenuHero light={board.light} dark={board.dark} />;
  return (
    <div className="menu" data-testid="main-menu">
      <div className="hero">
        {hero ? hero(still) : still}
      </div>
      <div className="menu-main">
        <h1>Modular Chess</h1>
        <p className="tag">Classic chess and every variant you can describe.</p>
        {resume && (
          <button className="menu-resume" data-testid="menu-continue" onClick={resume.onResume}>
            <span className="mr-ico" aria-hidden>⏵</span>
            <span className="mr-text"><span className="mr-k">Continue your game</span><span className="mr-t">{resume.label}</span><span className="mr-d">{resume.detail}</span></span>
            <span className="mr-go" aria-hidden>Resume</span>
          </button>
        )}
        <div className="menu-tiles">
          <button className="menu-tile tile-play" data-testid="menu-play" onClick={onPlay}>
            <span className="ico" aria-hidden>♟</span><span className="t">Play</span><span className="d">Against the engine or on one device</span>
          </button>
          {onAnalysis && (
            <button className="menu-tile tile-analysis" data-testid="menu-analysis" onClick={onAnalysis}>
              <span className="ico" aria-hidden>🔬</span><span className="t">Analysis board</span><span className="d">Any position, both sides, openings</span>
            </button>
          )}
          {onFriends && (
            <button className="menu-tile tile-friends" data-testid="menu-friends" onClick={onFriends}>
              <span className="ico" aria-hidden>👥</span><span className="t">Play with friends</span><span className="d">Private lobby, no accounts</span>
            </button>
          )}
          <button className="menu-tile tile-editor" data-testid="menu-editor" onClick={onEditor} disabled={!onEditor}>
            <span className="ico" aria-hidden>✎</span><span className="t">Editor</span><span className="d">Make pieces, boards, gamemodes</span>
          </button>
        </div>
        <nav className="menu-links" aria-label="More">
          <button className="menu-link" onClick={onLibrary} disabled={!onLibrary} data-testid="menu-library"><span aria-hidden>🗂</span> Saved games</button>
          {onMatches && <button className="menu-link" onClick={onMatches} data-testid="menu-matches"><span aria-hidden>⚔</span> Engine matches</button>}
          {onProfile && <button className="menu-link" onClick={onProfile} data-testid="menu-profile"><span aria-hidden>👤</span> Profile</button>}
          <button className="menu-link" onClick={onPacks} data-testid="menu-packs"><span aria-hidden>▦</span> Content packs</button>
          <button className="menu-link" onClick={onSettings} data-testid="menu-settings"><span aria-hidden>⚙</span> Settings</button>
          <button className="menu-link" onClick={onDocs} data-testid="menu-docs"><span aria-hidden>?</span> Docs</button>
          {onExit && <button className="menu-link" onClick={onExit} data-testid="menu-exit"><span aria-hidden>⏻</span> Exit</button>}
        </nav>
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
  /** Opening book for bots and review (id, or "none"); absent = the gamemode's default. */
  openingBook?: string;
  /** Game options (premoves, takebacks, training aids); absent = the last used. */
  options?: GameOptions;
  /** Gamemode extensions switched on (options / rule changes; additions always apply). Absent = their defaults. */
  extensions?: string[];
  /**
   * "Random sides": who controls which side is drawn again for every game (rematches too). `base`
   * holds the controllers as set up, `seats` the sides that take part, `sideNames` their own names.
   */
  randomSides?: { seats: string[]; base: Record<string, BotChoice>; sideNames: Record<string, string> };
}

/** The same game again; with random sides, controllers (and their names) are drawn again. */
export function rematchConfig(c: PlayConfig, registry: ContentRegistry, roll = randomSeed()): PlayConfig {
  const r = c.randomSides;
  if (!r || r.seats.length < 2) return c;
  const by = roll % r.seats.length;
  const controllers: Record<string, BotChoice> = { ...r.base };
  for (const id of r.seats) delete controllers[id];
  r.seats.forEach((id, i) => {
    const from = r.seats[(i - by + r.seats.length * 4) % r.seats.length]!;
    if (r.base[from]) controllers[id] = r.base[from]!;
  });
  const names = { ...c.names };
  for (const id of r.seats) names[id] = c.manualNames?.[id] ?? (controllers[id] ? String(registry.get(controllers[id]!.profile)?.name ?? controllers[id]!.profile) : r.sideNames[id] ?? id);
  return { ...c, controllers, names };
}

/** Gamemode extensions offered at setup: additions (informative) and switchable options / rule changes. */
export function ExtensionsPanel({ list, applied, problems, onChange }: { list: ExtensionInfo[]; applied: string[]; problems: string[]; onChange(ids: string[]): void }) {
  const switchable = list.filter((x) => x.mode !== "addition");
  const additions = list.filter((x) => x.mode === "addition");
  const on = new Set(applied);
  const toggle = (id: string, v: boolean) => onChange(switchable.filter((x) => (x.id === id ? v : on.has(x.id))).map((x) => x.id));
  return (
    <div className="panel" data-testid="extensions-panel">
      <h3>🧩 Extensions</h3>
      {additions.map((x) => (
        <div key={x.id} className="muted small" data-testid={`extension-${x.id}`} title={x.description}>+ {x.name}{x.summary ? ` (${x.summary})` : ""} <span className="badge">{x.packId}</span></div>
      ))}
      {switchable.map((x) => (
        <label key={x.id} className="row small" title={x.description} data-testid={`extension-${x.id}`}>
          <input type="checkbox" checked={on.has(x.id)} onChange={(e) => toggle(x.id, e.target.checked)} data-testid={`extension-toggle-${x.id}`} />
          <span>{x.name}{x.mode === "override" ? <span className="badge warn" title="Changes the gamemode's own rules"> rule change</span> : null}{x.summary ? <span className="muted"> — {x.summary}</span> : null} <span className="badge">{x.packId}</span></span>
        </label>
      ))}
      {problems.map((p, i) => <div key={i} className="error small">{p}</div>)}
    </div>
  );
}

export function PlaySetup({ runtime, registry, initial, onStart, onBack, theme, platform, defaultOptions }: { runtime: Runtime; registry: ContentRegistry; initial?: PlayConfig; onStart: (c: PlayConfig) => void; onBack: () => void; theme: BoardTheme; platform: EnginePlatform; defaultOptions?: GameOptions }) {
  const firstMode = registry.list("gamemode").find((g) => g.id === "standard:gamemode/classic")?.id ?? registry.list("gamemode")[0]?.id ?? "";
  const [gm, setGm] = useState(initial?.gamemode ?? firstMode);
  // Gamemode extensions from other packs: additions (e.g. extra clocks) always, options as chosen.
  const [exts, setExts] = useState<string[] | null>(initial?.extensions ?? null);
  const extensionList = useMemo(() => extensionsFor(registry, gm), [registry, gm]);
  const extState = useMemo(() => resolveExtensions(registry, gm, exts), [registry, gm, exts]);
  const def = (useMemo(() => effectiveGamemode(registry, gm, exts), [registry, gm, exts]) ?? registry.get(gm)) as Record<string, unknown> | undefined;
  const boards = (def?.startingBoards ?? []) as string[];
  const clocks = (def?.clocks ?? []) as string[];
  const params = (def?.parameters ?? []) as Param[];
  const [board, setBoard] = useState(initial?.startingBoard ?? "");
  const [clock, setClock] = useState<string | null | undefined>(initial?.clock);
  const [values, setValues] = useState<Record<string, JsonValue>>(initial?.params ?? {});
  const [seed, setSeed] = useState(initial?.seed ?? "");
  const [options, setOptions] = useState<GameOptions>(normalizeGameOptions(initial?.options ?? defaultOptions ?? DEFAULT_GAME_OPTIONS));
  /** Names the user typed; every other name is generated (player colour or bot description) and follows changes. */
  const [manualNames, setManualNames] = useState<Record<string, string>>(initial?.manualNames ?? {});
  const [fen, setFen] = useState(initial?.fen ?? "");
  const [book, setBook] = useState<string>(initial?.openingBook ?? "");
  const [controllers, setControllers] = useState<Record<string, BotChoice>>(initial?.randomSides?.base ?? initial?.controllers ?? {});
  const profiles = useMemo(() => botProfiles(registry), [registry]);
  const preview = useMemo(() => {
    try {
      return gm ? runtime.createSession(gm, { startingBoard: board || boards[0], seed: "preview", extensions: exts }) : null;
    } catch {
      return null;
    }
  }, [runtime, gm, board, boards, exts]);
  const availability = useMemo(() => new Map(profiles.map((p) => [p.id, botAvailability(registry, p.id, preview, platform)])), [registry, preview, platform, profiles]);
  const notation = registry.get(String(def?.notation ?? "")) as { fen?: unknown } | undefined;
  // Who may play each player: one rule for local games and lobbies (nobody-controlled and hidden players never get a person or bot).
  const players = useMemo(() => seatRulesFromContent((id) => registry.get(id) as JsonObject | undefined, gm, board || boards[0]), [registry, gm, board, boards]);
  const playable = players.filter((p) => p.required);
  // Seats whose player definition says "bot by default" start with the first available bot
  // (the setup choice overrides the definition's default for this game).
  useEffect(() => {
    const wanted = players.filter((p) => p.bot && p.controller === "bot" && !controllers[p.player]);
    if (!wanted.length) return;
    const first = profiles.find((x) => availability.get(x.id)?.ok);
    if (!first) return;
    setControllers((c) => ({ ...c, ...Object.fromEntries(wanted.map((p) => [p.player, { profile: first.id }])) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [players]);
  const compat = useMemo(() => {
    if (!gm) return ["No gamemode available."];
    const r = runtime.content.snapshot([gm], { extensions: exts });
    const issues = "diagnostics" in r ? r.diagnostics.filter((d) => d.severity === "error").map((d) => d.message) : [];
    const modes = (def?.playModes as string[] | undefined) ?? ["local"];
    if (!modes.includes("local")) issues.push("This gamemode does not support local play.");
    return issues;
  }, [runtime, gm, def, exts]);
  const effClock = clock === undefined ? ((def?.defaultClock as string | null | undefined) ?? clocks[0] ?? null) : clock;
  const pick = (id: string) => {
    setGm(id);
    setExts(null);
    setBoard("");
    setClock(undefined);
    setValues({});
  };
  const activeBots = Object.fromEntries(Object.entries(controllers).filter(([pid, c]) => playable.some((p) => p.player === pid && p.bot) && availability.get(c.profile)?.ok));
  const botIssues = Object.entries(controllers).filter(([pid, c]) => playable.some((p) => p.player === pid) && !availability.get(c.profile)?.ok);
  const [randomSides, setRandomSides] = useState(!!initial?.randomSides);
  /** Rotates who controls the playable seats (two seats: a swap); other players are never touched. */
  const rotated = (src: Record<string, BotChoice>, by = 1) => {
    const ids = playable.map((p) => p.player);
    const n: Record<string, BotChoice> = { ...src };
    for (const id of ids) delete n[id];
    ids.forEach((id, i) => {
      const from = ids[(i - by + ids.length * 4) % ids.length]!;
      if (src[from] && playable.find((p) => p.player === id)?.bot) n[id] = src[from]!;
    });
    return n;
  };
  const swap = () => playable.length >= 2 && setControllers(rotated(controllers));
  const start = () => {
    const c = config(activeBots);
    onStart(randomSides && playable.length >= 2 ? rematchConfig({ ...c, randomSides: { seats: playable.map((p) => p.player), base: activeBots, sideNames: Object.fromEntries(players.map((p) => [p.player, p.name])) } }, registry) : c);
  };
  // Bots are named after their profile; their Elo is shown next to the name in the game.
  const autoName = (pid: string, bots: Record<string, BotChoice>) => (bots[pid] ? String(registry.get(bots[pid]!.profile)?.name ?? bots[pid]!.profile) : (players.find((p) => p.player === pid)?.name ?? pid));
  const nameOf = (pid: string) => manualNames[pid] ?? autoName(pid, controllers);
  const config = (activeBots: Record<string, BotChoice>): PlayConfig => ({ gamemode: gm, startingBoard: board || boards[0]!, clock: effClock, params: { ...Object.fromEntries(params.map((p) => [p.key, p.default])), ...values }, seed: seed.trim(), names: Object.fromEntries(players.map((p) => [p.player, manualNames[p.player] ?? autoName(p.player, activeBots)])), manualNames, controllers: activeBots, options, ...(fen.trim() ? { fen: fen.trim() } : {}), ...(book ? { openingBook: book } : {}), ...(extensionList.some((x) => x.mode !== "addition") ? { extensions: extState.applied.filter((id) => extensionList.find((x) => x.id === id)?.mode !== "addition") } : {}) });

  return (
    <div className="setup" data-testid="play-setup">
      <ScreenHeader back={<BackButton onClick={onBack} testId="setup-back" />} title="New game" />
      <div className="panel">
        <h3>Game mode</h3>
        <GamemodePicker registry={registry} value={gm} onPick={pick} />
        {compat.length === 0 && <BoardPicker runtime={runtime} registry={registry} gamemode={gm} value={board} onPick={(b) => { setBoard(b); setFen(""); }} theme={theme} overridden={!!fen.trim()} />}
        {fen.trim() && <div className="muted small">A custom position (FEN) is set under Advanced; it replaces the starting position.</div>}
        <div className="mode-preview">
          <div>
            <div className="t">{String(def?.name ?? gm)}</div>
            <p className="muted small desc" data-testid="mode-description">{String(def?.description ?? "")}</p>
            <div className="chips">{((def?.tags as string[] | undefined) ?? []).slice(0, 4).map((t) => <span key={t} className="tagchip">{t}</span>)}</div>
          </div>
        </div>
      </div>

      <div className="setup-side">
      {extensionList.length > 0 && <ExtensionsPanel list={extensionList} applied={extState.applied} problems={extState.problems} onChange={setExts} />}
      <div className="panel time-panel">
        <h3>⏱ Time control</h3>
        <TimeControlPicker registry={registry} clocks={clocks} value={effClock} onPick={setClock} />
      </div>
      <div className="panel">
        <div className="section">
          <h3>Players</h3>
          <div className="players">
            {players.filter((p) => !p.hidden).map((sr) => {
              const p = { ...sr, id: sr.player };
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
                  <select aria-label={`${p.name} controller`} data-testid={`controller-${p.id}`} value={c?.profile ?? "human"} onChange={(e) => setChoice(e.target.value === "human" ? null : { profile: e.target.value })} title={!p.bot ? "This seat is for a person (its player definition allows no bots)." : "Who plays this seat in this game (overrides the player definition's default)."}>
                    <option value="human">👤 Human</option>
                    {(["engine", "challenge", "casual"] as const).map((cat) => {
                      const list = profiles.filter((x) => x.category === cat);
                      if (!list.length) return null;
                      return (
                        <optgroup key={cat} label={cat === "engine" ? "Engines" : cat === "challenge" ? "Challenge bots" : "Casual"}>
                          {list.map((x) => {
                            const a = availability.get(x.id);
                            const humanOnly = !p.bot;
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
                      <input type="range" aria-label={`${p.name} target Elo`} data-testid={`elo-${p.id}`} disabled={elo === "max"} min={ctlInfo.min} max={ctlInfo.max} step={10} value={elo === "max" ? ctlInfo.max : Number(elo)} onChange={(e) => setChoice({ ...c, elo: Number(e.target.value) })} />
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
            {playable.length >= 2 && <button className="small-btn" onClick={swap} data-testid="swap-sides" title="Swap who controls each side">⇅ {playable.length === 2 ? "Swap sides" : "Rotate seats"}</button>}
            {playable.length >= 2 && <label className="small" title="Pick sides at random when the game starts"><input type="checkbox" checked={randomSides} onChange={(e) => setRandomSides(e.target.checked)} data-testid="random-sides" /> 🎲 Random sides</label>}
            <span className="muted">{Object.keys(activeBots).length === 0 ? "Local game — everyone plays on this device." : Object.keys(activeBots).length === playable.length ? "Engine versus engine — watch, pause or step in from the game screen." : "Play against the computer."}</span>
          </div>
          {botIssues.length > 0 && <div className="warn small">Unavailable bots will be replaced by human players.</div>}
        </div>
        {params.length > 0 && (
          <div className="section">
            <h3>Rules</h3>
            <RulesEditor params={params} values={values} onChange={setValues} pieceTypes={registry.list("piece").filter((e) => e.status === "valid").map((e) => ({ id: e.id, name: String(e.resolved?.name ?? e.id) }))} />
          </div>
        )}
        <div className="section">
          <h3>Game options</h3>
          <GameOptionsEditor value={options} onChange={setOptions} gamemode={def} />
        </div>
        <details className="adv">
          <summary>Advanced: custom position (FEN), opening book, seed</summary>
          {(() => {
            const books = availableBooks(registry, def as never);
            return books.length ? (
              <label>Opening book (bots and review)
                <select value={book} onChange={(e) => setBook(e.target.value)} data-testid="setup-book">
                  <option value="">{String(books[0]!.name)} (default)</option>
                  {books.slice(1).map((b) => <option key={String(b.id)} value={String(b.id)}>{String(b.name)}</option>)}
                  <option value="none">No opening book</option>
                </select>
              </label>
            ) : null;
          })()}
          {notation?.fen ? (
            <label>Start position (FEN)
              <input data-testid="setup-fen" value={fen} onChange={(e) => setFen(e.target.value)} placeholder="standard starting position" />
            </label>
          ) : null}
          <label>Random seed
            <input value={seed} onChange={(e) => setSeed(e.target.value)} placeholder="empty = a new random seed every game" data-testid="setup-seed" />
          </label>
        </details>
        {compat.length > 0 && <div className="error small" role="alert">{compat.map((c, i) => <div key={i}>{c}</div>)}</div>}
        <div className="start-bar">
          <button className="btn-primary" data-testid="setup-start" disabled={compat.length > 0} onClick={start}>Start game</button>
        </div>
      </div>
      </div>
    </div>
  );
}

type SettingsTab = "appearance" | "board" | "moves" | "sound" | "access" | "network" | "system";
const TABS: { id: SettingsTab; icon: string; label: string }[] = [
  { id: "appearance", icon: "🎨", label: "Appearance" },
  { id: "board", icon: "♟", label: "Board" },
  { id: "moves", icon: "⇄", label: "Moves" },
  { id: "sound", icon: "🔊", label: "Sound" },
  { id: "access", icon: "♿", label: "Accessibility" },
  { id: "network", icon: "🌐", label: "Friends" },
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
      <ScreenHeader back={<BackButton label={inGame ? "Game" : "Menu"} onClick={onBack} testId="settings-back" />} title="Settings" sub="Changes are saved as you make them" />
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
              {select("Piece set", settings.pieceSet, pieceSets(Object.fromEntries(registry.list("glyph").map((e) => [e.id, e.raw]))), (v) => set({ pieceSet: v, pieceSetChosen: true }))}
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
            {toggle("premoves", "Use premoves", "when the game allows them (each game sets premoves and their clock cost in its setup)")}
            {toggle("engineAnalysis", "Engine analysis", "background evaluation (live only where the gamemode allows it; always after the game)")}
            {toggle("showEvaluation", "Evaluation bar", "left of the board")}
            {toggle("showMoveQuality", "Move-quality marks", "?!, ?, ?? in the move list and on the moved piece")}
            {range("bestMoveArrows", "Best-move arrows", 0, 3, 1)}
          </div>
        )}
        {tab === "sound" && (
          <div className="grid2">
            {toggle("muted", "Mute everything")}
            {select("Sound set", settings.soundSet, SOUND_SETS.map((s) => ({ value: s.id, label: s.label })), (v) => set({ soundSet: v }))}
            {range("soundVolume", "Effects volume", 0, 1, 0.05)}
            {range("musicVolume", "Music volume", 0, 1, 0.05)}
            {range("lowTimeSeconds", "Low-time warning", 0, 60, 1, " s")}
            {range("noticeSeconds", "Messages stay at least", 2, 30, 1, " s")}
          </div>
        )}
        {tab === "access" && (
          <div className="grid2">
            {toggle("reducedMotion", "Reduced motion")}
            {toggle("menuAnimation", "Animated main-screen board", "slow engine games from middlegame positions")}
            {range("noticeScale", "Messages and pop-ups stay longer", 1, 4, 0.5, "×")}
            {toggle("noticeKeep", "Keep messages until I close them", "pop-ups and the messages in the game panel")}
            {range("animationMs", "Animation speed", 0, 600, 20, " ms")}
            {select("Game visuals (particles, pop-ups, coin flips…)", settings.visualEffects, [{ value: "full", label: "All" }, { value: "calm", label: "Calm (no particles or motion)" }, { value: "off", label: "Off (messages only)" }], (v) => set({ visualEffects: v as Settings["visualEffects"] }))}
            <button className="btn-secondary" onClick={() => set({ theme: "standard:theme/high_contrast" })}>Use high-contrast theme</button>
            <button className="btn-secondary" onClick={() => set({ pieceSet: "letters", pieceSetChosen: true })}>Use letter pieces</button>
          </div>
        )}
        {tab === "network" && (
          <div className="grid2">
            <label className="span2 check"><input type="checkbox" checked={settings.onlineService} onChange={(e) => set({ onlineService: e.target.checked })} data-testid="online-service" /> Use the online service to join by code over the internet</label>
            <p className="muted small span2">The project's own free service (on Cloudflare) introduces your device to your friends' and, when your networks need it, relays the connection. It sees your IP address and connection offers, never your games or chat (they are encrypted between the devices). Turn it off to play only on your network or with code pairs.</p>
            <label className="span2">Signalling relay — optional (ws:// or wss://)
              <input value={settings.relayUrl} placeholder="wss://relay.example.org" onChange={(e) => set({ relayUrl: e.target.value.trim() })} data-testid="relay-url" />
            </label>
            <p className="muted small span2">With a relay, friends anywhere can join your lobby with the code alone: the relay only introduces your devices (it sees a hash of the code, your IP addresses and connection offers), then the game runs directly between you. None is built in. Run your own with <code>npm run relay</code> (see the multiplayer guide) or use one you trust. Without a relay: the code works on the same network (desktop app), and “code@address” works over VPNs or a forwarded port.</p>
            <label className="span2">Connection helpers (STUN/TURN servers), one per line — optional
              <textarea rows={4} value={settings.iceServers} placeholder={"stun:stun.example.org:3478\nturn:turn.example.org:3478 user password"} onChange={(e) => set({ iceServers: e.target.value })} data-testid="ice-servers" />
            </label>
            <p className="muted small span2">Games with friends connect directly between your devices; no server of this project is involved and none is used unless you add one here. Without helpers, connections work on the same network, through most home routers and over VPNs you already use (Tailscale, ZeroTier…); some mobile and company networks block direct connections. A STUN server helps devices find their public address; a TURN server (yours or a service you trust) relays the game when nothing else works.</p>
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

export function PacksScreen({ registry, onBack, onToggle, onExportArchive, onImportArchive, onAi }: { registry: ContentRegistry; onBack: () => void; onToggle?: (packId: string, enabled: boolean) => Promise<void>; onExportArchive?: (packId: string) => Promise<void>; onImportArchive?: (update: boolean) => Promise<string | null>; /** Opens AI pack creation (local AI, files for other AIs). */ onAi?: () => void }) {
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
      <ScreenHeader back={<BackButton onClick={onBack} testId="packs-back" />} title="Content packs">
        {onAi && <button className="btn-primary btn-sm" onClick={onAi} data-testid="packs-ai">✨ AI pack creation</button>}
      </ScreenHeader>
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
          <button className="btn-secondary btn-sm" data-testid="pack-import" onClick={() => void onImportArchive(allowUpdate).then((t) => t && setArchiveMsg({ text: t })).catch((e) => setArchiveMsg({ text: (e as Error).message, error: true }))}>⤒ Import pack (.mcpack, .zip or JSON bundle)…</button>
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
    </div>
  );
}

export function DocsScreen({ docs, onBack }: { docs: Record<string, string>; onBack: () => void }) {
  const names = Object.keys(docs).sort();
  const [cur, setCur] = useState(names[0] ?? "");
  return (
    <div className="docs-screen" data-testid="docs">
      <ScreenHeader back={<BackButton onClick={onBack} testId="docs-back" />} title="Docs" />
      <div className="docs">
        <nav>{names.map((n) => <button key={n} className={n === cur ? "sel" : ""} onClick={() => setCur(n)}>{n}</button>)}</nav>
        <pre>{docs[cur] ?? "No documentation bundled."}</pre>
      </div>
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
