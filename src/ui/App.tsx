/** Application root: loads content and settings through the platform, routes between screens. */
import { closeAllPopovers } from "./editor/Popover.js";
import { ErrorBoundary } from "./ErrorBoundary.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ContentRegistry } from "../content/registry.js";
import { Runtime } from "../runtime/bootstrap.js";
import { GameController } from "./controller.js";
import { GameScreen } from "./GameScreen.js";
import { MatchScreen } from "./MatchScreen.js";
import { DocsScreen, MainMenu, PacksScreen, PlaySetup, SettingsPanel, type PlayConfig } from "./screens.js";
import { DEFAULT_SETTINGS, normaliseSettings, type PlatformServices, type Settings } from "./settings.js";
import { SoundPlayer } from "./sound.js";
import { boardTheme, cssVariables, resolveTheme, themeSounds } from "./theme.js";
import { assetUrlById } from "./assets.js";
import { analysisEngineFor, applicableBooks, botProfiles, createSeats, providerFor } from "./bots.js";
import type { GameSession } from "../session/session.js";
import { EditorScreen } from "./editor/EditorScreen.js";
import { EditorWorkspace } from "./editor/workspace.js";
import { LibraryScreen } from "./LibraryScreen.js";
import type { Notice } from "./GameScreen.js";
import { downloadBlob, downloadText, fileStem, pickFile } from "./download.js";
import { exportPgn } from "../persistence/pgn.js";
import type { SaveMeta } from "../persistence/save.js";
import { newSaveId, restoreGame, serializeGame, type SaveKind, type SavedGame } from "../persistence/save.js";
import { GameLibrary, MemoryStore, ProfileStore } from "../persistence/store.js";
import type { GameState } from "../state/types.js";
import type { JsonValue } from "../core/json.js";
import type { BotChoice } from "./bots.js";

/** Gamemodes whose rules ask engines for evaluations or moves need the analysis engine. */
function hasEngineRules(session: GameSession): boolean {
  return /"type":"(requestEvaluation|requestRankedMoves|requestBotMove)"|"op":"engine|evaluation_updated|move_quality|lastMoveQuality|\.evaluation"/.test(JSON.stringify(session.world.snapshot.definitions));
}

type Screen = "menu" | "setup" | "game" | "settings" | "packs" | "docs" | "matches" | "editor" | "library";

function randomSeed(): string {
  const a = new Uint32Array(2);
  globalThis.crypto.getRandomValues(a);
  return `${a[0]!.toString(36)}${a[1]!.toString(36)}`;
}

export function App({ platform }: { platform: PlatformServices }) {
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [registry, setRegistry] = useState<ContentRegistry | null>(null);
  const rt0 = runtime;
  const reg0 = registry;
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [screen, setScreen] = useState<Screen>("menu");
  useEffect(() => closeAllPopovers(), [screen]);
  const [ctl, setCtl] = useState<GameController | null>(null);
  const [config, setConfig] = useState<PlayConfig | undefined>();
  const [docs, setDocs] = useState<Record<string, string>>({});
  const [noticeList, setNoticeList] = useState<Notice[]>([]);
  /** Adds notices (each disappears after a move or a few seconds, spec §30). */
  const setNotices = useCallback((f: string[] | ((n: string[]) => string[])) => {
    setNoticeList((cur) => {
      const texts = typeof f === "function" ? f(cur.map((x) => x.text)) : f;
      // Appends keep the existing entries (same text in the same place); anything else replaces.
      const keep = texts.length >= cur.length && cur.every((c, i) => texts[i] === c.text) ? cur : [];
      return [...keep, ...texts.slice(keep.length).map((text) => ({ id: ++noticeSeq.current, text, at: Date.now() }))].slice(-10);
    });
  }, []);
  const noticeSeq = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [gameId, setGameId] = useState(0);
  const sound = useRef(new SoundPlayer());
  /** Recreates the current game from its start (game analysis). */
  const replayRef = useRef<(() => GameSession) | null>(null);
  const seedRef = useRef("");
  /** Editor workspace (kept while the app runs, so open documents survive a test game). */
  const [workspace, setWorkspace] = useState<EditorWorkspace | null>(null);
  /** A test game started from the editor returns there; its sandbox content is used for the game. */
  const [testing, setTesting] = useState<{ runtime: Runtime; registry: ContentRegistry } | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const loaded = normaliseSettings(await platform.loadSettings());
        setSettings(loaded);
        const rt = new Runtime({ sources: await platform.contentSources(), disabledPacks: loaded.disabledPacks });
        setRegistry(await rt.content.reload());
        setRuntime(rt);
        setDocs(await platform.documentation());
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, [platform]);

  useEffect(() => {
    const sp = sound.current;
    sp.volume = settings.soundVolume;
    sp.muted = settings.muted;
    sp.set = settings.soundSet;
    if (ctl) Object.assign(ctl.options, { premovesEnabled: settings.premoves, autoQueen: settings.autoQueen, premoveClockCostMs: settings.premoveClockCostMs, lowTimeMs: settings.lowTimeSeconds * 1000 });
  }, [settings, ctl]);

  const updateSettings = useCallback((p: Partial<Settings>) => {
    setSettings((s) => {
      const next = normaliseSettings({ ...s, ...p });
      void platform.saveSettings(next);
      return next;
    });
  }, [platform]);

  /** The game being played: where it autosaves and how it was set up (saving, statistics). */
  const gameRef = useRef<{ id: string; createdAt: number; kind: SaveKind; initial: GameState; controllers: Record<string, JsonValue>; seed: string; clock: string | null; fen: string | null; autosave: boolean; counted: boolean } | null>(null);
  const library = useMemo(() => new GameLibrary(platform.storage ?? new MemoryStore()), [platform]);
  const profiles = useMemo(() => new ProfileStore(platform.storage ?? new MemoryStore()), [platform]);

  const [lastGame, setLastGame] = useState<SaveMeta | null>(null);
  useEffect(() => {
    if (screen === "menu") void library.lastUnfinished().then(setLastGame).catch(() => setLastGame(null));
  }, [screen, library]);

  /** Shared by new, loaded and test games: controller, bots, analysis, autosave. */
  const openGame = useCallback((session: GameSession, o: { registry: ContentRegistry; controllers: Record<string, BotChoice>; replay: () => GameSession; initial: GameState; config?: PlayConfig; save: { id: string; createdAt: number; kind: SaveKind }; autosave: boolean; history?: GameState[]; annotations?: Record<string, string>; notice?: string }) => {
    const reg = o.registry;
    const resources = { threads: settings.engineThreads, hashMb: settings.engineMemoryMb };
    const seats = createSeats(reg, session, o.controllers, platform, resources);
    ctl?.dispose();
    const controller = new GameController(session, {
      humanPlayers: session.state.playerOrder.filter((p) => !seats.has(p) && session.state.players[p]?.controller !== "automation"),
      premovesEnabled: settings.premoves,
      premoveClockCostMs: settings.premoveClockCostMs,
      autoQueen: settings.autoQueen,
      lowTimeMs: settings.lowTimeSeconds * 1000,
      onSound: (cue) => sound.current.play(cue),
      onNotice: (t) => setNotices((n) => [...n.slice(-9), t]),
    });
    if (o.history) controller.seedHistory(o.history);
    for (const [k, v] of Object.entries(o.annotations ?? {})) controller.annotations.set(Number(k), String(v));
    if (seats.size) controller.attachBots(seats);
    // Analysis uses the strongest compatible engine at full strength, independent of any bot's level.
    const assist = (session.world.gamemode?.assistance ?? {}) as { evaluation?: boolean; moveQuality?: boolean; suggestions?: boolean };
    controller.assistance = { evaluation: assist.evaluation === true, moveQuality: assist.moveQuality === true, suggestions: assist.suggestions === true };
    const an = analysisEngineFor(reg, session, platform);
    if (an) {
      controller.attachAnalysis(providerFor(reg, session, an.id, an.engine, platform, resources), {
        // Classification: the same depth for every position (comparable evaluations); the displayed
        // position in review is searched deeper, progressively.
        limits: an.engine.provider === "uci" ? { depth: 14, timeMs: 3000 } : { depth: 4, timeMs: 2000 },
        deepLimits: an.engine.provider === "uci" ? { depth: 24, timeMs: 8000 } : { depth: 7, timeMs: 4000 },
        books: applicableBooks(reg, session),
        replay: o.replay,
        wanted: settings.engineAnalysis || hasEngineRules(session),
        info: { engine: String(an.engine.name ?? an.id), level: an.level, approximations: an.approximations },
      });
    }
    replayRef.current = o.replay;
    gameRef.current = { id: o.save.id, createdAt: o.save.createdAt, kind: o.save.kind, initial: o.initial, controllers: o.controllers as unknown as Record<string, JsonValue>, seed: o.config?.seed ?? "", clock: o.config?.clock ?? null, fen: o.config?.fen ?? null, autosave: o.autosave && settings.autosave, counted: !!session.state.result };
    setNotices(o.notice ? [o.notice] : []);
    if (o.config) setConfig(o.config);
    setCtl(controller);
    setGameId((g) => g + 1);
    setScreen("game");
  }, [settings, ctl, platform]);

  /** Serializes the current game (autosave slot, a named save, or an export). */
  const serializeCurrent = useCallback((c: GameController, extra: { id?: string; name?: string; kind?: SaveKind } = {}) => {
    const g = gameRef.current!;
    return serializeGame(c.session, g.initial, { id: extra.id ?? g.id, name: extra.name, kind: extra.kind ?? (c.session.state.result ? "finished" : g.kind), createdAt: g.createdAt, controllers: g.controllers, seed: g.seed, clock: g.clock, fen: g.fen, annotations: c.annotations });
  }, []);

  // Autosave after every move (and the result); finished games stay in the history; statistics.
  useEffect(() => {
    if (!ctl || !gameRef.current) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last = -1;
    const run = () => {
      const g = gameRef.current;
      if (!g || !g.autosave) return;
      const n = ctl.session.state.history.actions.length + (ctl.session.state.result ? 0.5 : 0) + ctl.annotations.size * 1e-3;
      if (n === last || (ctl.session.state.history.actions.length === 0 && !ctl.session.state.result)) return;
      last = n;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void library.put(serializeCurrent(ctl)).catch((e) => setNotices((x) => [...x, `Autosave failed: ${(e as Error).message}`]));
        const res = ctl.session.state.result;
        if (res && !g.counted) {
          g.counted = true;
          const humans = ctl.options.humanPlayers;
          if (humans.length === 1) {
            const me = humans[0]!;
            const outcome = res.status === "won" ? (res.winners.includes(me) ? "win" : "loss") : "draw";
            const opp = Object.entries(g.controllers).map(([, v]) => `bot:${String((v as { profile?: string }).profile ?? "")}`)[0] ?? "human";
            void profiles.active().then((p) => profiles.record(p.id, g.id, { id: String(ctl.session.world.gamemode?.id ?? ""), name: String(ctl.session.world.gamemode?.name ?? "") }, outcome, opp));
          }
        }
      }, 600);
    };
    const un = ctl.subscribe(run);
    return () => {
      un();
      if (timer) clearTimeout(timer);
    };
  }, [ctl, library, profiles, serializeCurrent]);

  /** Opens a saved game or replay with its own rule snapshot (works without its packs). */
  const openSaved = useCallback((g: SavedGame, asCopy = false) => {
    if (!rt0 || !reg0) return;
    try {
      const r = restoreGame(rt0, g);
      const id = g.meta.kind === "autosave" && !asCopy ? g.meta.id : newSaveId();
      const controllers = (g.setup.controllers ?? {}) as unknown as Record<string, BotChoice>;
      const problems = r.problems.length ? `Loaded with problems: ${r.problems.join(" ")}` : undefined;
      openGame(r.session, { registry: reg0, controllers, replay: r.replay, initial: g.initial, save: { id, createdAt: g.meta.createdAt, kind: "autosave" }, autosave: true, history: r.history, annotations: g.annotations, notice: problems ?? `Loaded “${g.meta.name}”${r.session.state.result ? " (finished: review mode)" : ""}` });
    } catch (e) {
      setError(`Could not open the saved game: ${(e as Error).message}`);
    }
  }, [rt0, reg0, openGame]);

  const start = useCallback((c: PlayConfig, sandbox?: { runtime: Runtime; registry: ContentRegistry }, prefix: string[] = []) => {
    const runtime = sandbox?.runtime ?? rt0;
    const registry = sandbox?.registry ?? reg0;
    if (!runtime) return;
    try {
      const seed = c.seed || randomSeed();
      seedRef.current = seed;
      const opts = { startingBoard: c.startingBoard, seed, params: c.params, clock: c.clock, start: false };
      replayRef.current = () => {
        const r = c.fen ? runtime.createSessionFromFen(c.gamemode, c.fen, { ...opts, clock: null }) : runtime.createSession(c.gamemode, { ...opts, clock: null });
        r.start();
        return r;
      };
      const session = c.fen ? runtime.createSessionFromFen(c.gamemode, c.fen, opts) : runtime.createSession(c.gamemode, opts);
      session.writer.transaction(() => {
        for (const [id, name] of Object.entries(c.names)) if (session.state.players[id] && name.trim()) session.writer.set(session.state.players[id]!, "name", name.trim());
      });
      session.writer.commit();
      session.start();
      const initialState = structuredClone(session.state);
      // Test mode "rewind": the game continues after replaying its first actions.
      for (const k of prefix) {
        const p = session.actingPlayers()[0];
        if (!session.submit(k, p ? { player: p } : {}).ok) break;
      }
      openGame(session, {
        registry: registry!,
        controllers: c.controllers ?? {},
        replay: replayRef.current!,
        initial: initialState,
        config: { ...c, seed },
        save: { id: newSaveId(), createdAt: Date.now(), kind: "autosave" },
        autosave: !sandbox,
      });
      sound.current.play("start");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [rt0, reg0, settings, ctl, platform]);

  const theme = useMemo(() => (registry ? resolveTheme(registry, settings.theme) : null), [registry, settings.theme]);
  const style = useMemo(() => ({ ...(theme ? cssVariables(theme, settings.uiScale, registry ?? undefined) : {}), fontSize: `${16 * settings.uiScale}px` }) as React.CSSProperties, [theme, settings.uiScale, registry]);
  const bTheme = useMemo(() => (theme && registry ? boardTheme(theme, settings, registry) : null), [theme, settings, registry]);
  const [settingsOverlay, setSettingsOverlay] = useState(false);
  // Local pass-and-play games pause their clocks while the settings are open.
  useEffect(() => {
    ctl?.setMenuOpen(settingsOverlay);
  }, [settingsOverlay, ctl]);
  useEffect(() => {
    if (!settingsOverlay) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (!document.querySelector(".modal .modal")) setSettingsOverlay(false);
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [settingsOverlay]);

  // Theme sound assets override synthesised cues; theme music loops at the music volume.
  useEffect(() => {
    if (theme && registry) sound.current.overrides = themeSounds(theme, registry);
  }, [theme, registry]);
  const music = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const url = theme && registry ? assetUrlById((x) => registry.get(x), theme.music) : null;
    music.current?.pause();
    music.current = null;
    if (!url || settings.muted || settings.musicVolume <= 0) return;
    const a = new Audio(url);
    a.loop = true;
    a.volume = settings.musicVolume;
    music.current = a;
    const startMusic = () => void a.play().catch(() => undefined);
    startMusic();
    window.addEventListener("pointerdown", startMusic, { once: true });
    return () => {
      window.removeEventListener("pointerdown", startMusic);
      a.pause();
    };
  }, [theme, registry, settings.muted, settings.musicVolume]);

  if (error) return <div className="app" style={style}><div className="error" role="alert">Error: {error}<button onClick={() => setError(null)}>Dismiss</button></div></div>;
  if (!runtime || !registry || !theme || !bTheme) return <div className="app" style={style}><div className="menu">Loading content…</div></div>;
  const ensureWorkspace = () => {
    const w = workspace ?? new EditorWorkspace(runtime, registry, platform.customContent?.() ?? null);
    if (!workspace) setWorkspace(w);
    return w;
  };
  const exportArchive = async (packId: string) => {
    const data = await ensureWorkspace().exportArchive(packId);
    downloadBlob(`${packId}.mcpack`, data as BlobPart, "application/zip");
  };
  const importArchive = async (update: boolean): Promise<string | null> => {
    const f = await pickFile(".mcpack,.zip");
    if (!f) return null;
    const w = ensureWorkspace();
    const r = await w.importArchive(f.data, { update });
    setRegistry(w.registry);
    const parts = [r.install.length ? `Installed: ${r.install.join(", ")}.` : "", r.update.length ? `Updated: ${r.update.join(", ")}.` : "", r.refused.length ? `Not installed: ${r.refused.map((x) => `${x.id} (${x.reason})`).join("; ")}.` : "", r.problems.length ? `Problems: ${r.problems.join("; ")}` : ""];
    return parts.filter(Boolean).join(" ") || "Nothing to install.";
  };

  const togglePack = async (packId: string, enabled: boolean) => {
    const next = enabled ? settings.disabledPacks.filter((p) => p !== packId) : [...new Set([...settings.disabledPacks, packId])];
    updateSettings({ disabledPacks: next });
    runtime.content.setPackEnabled(packId, enabled);
    setRegistry(await runtime.content.reload());
    if (workspace) await workspace.reload();
  };

  return (
    <div className={`app${settings.reducedMotion ? " reduced-motion" : ""}${screen === "game" ? " in-game" : ""}`} style={style}>
      <ErrorBoundary label="This screen" resetKey={screen} actions={<button className="btn-secondary btn-sm" onClick={() => setScreen("menu")}>Main menu</button>}>
      {screen === "editor" && workspace && (
        <EditorScreen
          runtime={runtime}
          registry={registry}
          workspace={workspace}
          platform={platform}
          theme={bTheme}
          onBack={() => setScreen("menu")}
          onSaved={(r) => setRegistry(r)}
          onEnablePack={(packId) => togglePack(packId, true)}
          onTest={(rt, reg, t) => {
            setTesting({ runtime: rt, registry: reg });
            const g = reg.get(t.gamemode)!;
            const boards = g.startingBoards as string[];
            const sb = t.startingBoard && boards.includes(t.startingBoard) ? t.startingBoard : boards[0]!;
            start({ gamemode: t.gamemode, startingBoard: sb, clock: null, params: {}, seed: t.seed ?? "", names: {}, controllers: t.opponent ? { [t.opponent.player]: { profile: t.opponent.profile } } : {} }, { runtime: rt, registry: reg });
          }}
        />
      )}
      {screen === "library" && <LibraryScreen runtime={runtime} library={library} profiles={profiles} onOpen={(g, copy) => openSaved(g, copy)} onBack={() => setScreen("menu")} />}
      {screen === "menu" && <MainMenu onLibrary={() => setScreen("library")} resume={lastGame ? { label: lastGame.name, detail: `${lastGame.gamemodeName} · ${lastGame.plies} moves · ${new Date(lastGame.updatedAt).toLocaleString()}`, onResume: () => void library.load(lastGame.id).then((g) => openSaved(g)).catch((e) => setError((e as Error).message)) } : null} onEditor={() => { setWorkspace((w) => w ?? new EditorWorkspace(runtime, registry, platform.customContent?.() ?? null)); setScreen("editor"); }} onPlay={() => setScreen("setup")} onSettings={() => setScreen("settings")} onPacks={() => setScreen("packs")} onDocs={() => setScreen("docs")} onMatches={() => setScreen("matches")} onExit={platform.exit} board={theme.board} />}
      {screen === "matches" && <MatchScreen runtime={runtime} registry={registry} platform={platform} resources={{ threads: settings.engineThreads, hashMb: settings.engineMemoryMb }} onBack={() => setScreen("menu")} />}
      {screen === "setup" && <PlaySetup runtime={runtime} registry={registry} initial={config} onStart={start} onBack={() => setScreen("menu")} theme={bTheme} platform={platform} />}
      {screen === "settings" && <SettingsPanel registry={registry} settings={settings} onChange={updateSettings} onBack={() => setScreen("menu")} />}
      {screen === "packs" && (
        <PacksScreen
          registry={registry}
          onBack={() => setScreen("menu")}
          onToggle={togglePack}
          onExportArchive={platform.customContent ? exportArchive : undefined}
          onImportArchive={platform.customContent ? importArchive : undefined}
        />
      )}
      {screen === "docs" && <DocsScreen docs={docs} onBack={() => setScreen("menu")} />}
      {screen === "game" && ctl && (
        <GameScreen
          key={gameId}
          ctl={ctl}
          settings={settings}
          theme={bTheme}
          onSettings={updateSettings}
          onOpenSettings={() => setSettingsOverlay(true)}
          asset={(id) => (testing?.registry ?? registry).get(id)}
          onExit={() => { ctl.dispose(); setCtl(null); setScreen(testing ? "editor" : "menu"); setTesting(null); }}
          exitLabel={testing ? "Back to editor" : undefined}
          onRematch={() => { ctl.setBotsPaused(true); if (testing && config) start(config, testing); else setScreen("setup"); }}
          notices={noticeList}
          onSave={testing ? null : async (name) => {
            const g = serializeCurrent(ctl, { id: newSaveId(), name, kind: "manual" });
            await library.put(g);
            setNotices((n) => [...n.slice(-9), `Saved as “${name}”.`]);
          }}
          onExport={(kind) => {
            const g = serializeCurrent(ctl);
            const stem = fileStem(`${g.meta.gamemodeName}-${new Date().toISOString().slice(0, 10)}`);
            if (kind === "game") downloadText(`${stem}.mcgame.json`, JSON.stringify(g));
            else downloadText(`${stem}.pgn`, exportPgn(ctl.session, {}, ctl.annotations), "application/x-chess-pgn");
          }}
          onAnalyseGame={ctl.analysis ? () => ctl.startAnalysis() : null}
          devOpen={!!testing}
          dev={testing || settings.debug ? {
            seed: seedRef.current,
            profiles: botProfiles(testing?.registry ?? registry).filter((b) => b.engine).map((b) => ({ id: b.id, name: b.name })),
            setController: (player, profileId) => {
              try {
                if (!profileId) return ctl.setController(player, null);
                const seat = createSeats(testing?.registry ?? registry, ctl.session, { [player]: { profile: profileId } as never }, platform, { threads: settings.engineThreads, hashMb: settings.engineMemoryMb }).get(player)!;
                ctl.setController(player, seat);
              } catch (e) {
                setNotices((n) => [...n, (e as Error).message]);
              }
            },
            restart: ({ seed, actions }) => {
              if (!config) return;
              const keys = ctl.session.state.history.actions.slice(0, actions ?? 0).map((r) => String((r.data as { key?: string }).key ?? ""));
              const humans = new Set(ctl.options.humanPlayers);
              const controllers = Object.fromEntries(Object.entries(config.controllers ?? {}).filter(([p]) => !humans.has(p)));
              start({ ...config, seed: seed ?? config.seed, controllers }, testing ?? undefined, keys);
            },
          } : null}
        />
      )}
      </ErrorBoundary>
      {screen === "game" && settingsOverlay && (
        <div className="modal" role="dialog" aria-label="Settings" onPointerDown={(e) => e.target === e.currentTarget && setSettingsOverlay(false)}>
          <SettingsPanel registry={registry} settings={settings} onChange={updateSettings} onBack={() => setSettingsOverlay(false)} inGame />
        </div>
      )}
    </div>
  );
}
