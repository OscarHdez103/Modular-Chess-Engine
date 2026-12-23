/** Application root: loads content and settings through the platform, routes between screens. */
import { BackButton, ScreenHeader } from "./BackButton.js";
import { closeAllPopovers } from "./editor/Popover.js";
import { ErrorBoundary } from "./ErrorBoundary.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ContentRegistry } from "../content/registry.js";
import { Runtime } from "../runtime/bootstrap.js";
import { GameController } from "./controller.js";
import { GameScreen } from "./GameScreen.js";
import { MatchScreen } from "./MatchScreen.js";
import { DocsScreen, MainMenu, PacksScreen, PlaySetup, rematchConfig, SettingsPanel, type PlayConfig } from "./screens.js";
import { effectiveAssistance, gameOptionsOf, normalizeGameOptions } from "../session/options.js";
import { DEFAULT_SETTINGS, normaliseSettings, type PlatformServices, type Settings } from "./settings.js";
import { setAppGlyphs, setAppPieceSet } from "./pieces.js";
import { splashDone, splashFailed, splashStage, takeSafeStart, type StartupStage } from "./splash.js";
import { StartupError } from "./StartupError.js";
import { SoundPlayer } from "./sound.js";
import { boardTheme, cssVariables, resolveTheme, themeSounds } from "./theme.js";
import { assetUrlById } from "./assets.js";
import { analysisEngineChoices, analysisEngineFor, applicableBooks, botProfiles, createSeats, providerFor } from "./bots.js";
import type { GameSession } from "../session/session.js";
import { EditorScreen } from "./editor/EditorScreen.js";
import { EditorWorkspace } from "./editor/workspace.js";
import { LibraryScreen } from "./LibraryScreen.js";
import type { Notice, NoticeInput } from "./notices.js";
import type { GameStatsDetail } from "../persistence/store.js";
import { MenuBoard } from "./MenuBoard.js";
import { AiScreen, aiSettingsOf } from "./AiScreen.js";
import { AiActivity } from "./AiChat.js";
import { aiStore } from "./ai-store.js";
import { downloadBlob, downloadText, fileStem, pickFile } from "./download.js";
import { exportPgn } from "../persistence/pgn.js";
import type { SaveMeta } from "../persistence/save.js";
import { newSaveId, restoreGame, serializeGame, type SaveKind, type SavedGame, type StudyRecord } from "../persistence/save.js";
import { PlaygroundSetup, PlaygroundTools, StudyBinder, StudyView, type PlaygroundConfig } from "./Playground.js";
import { StudyTree } from "./study.js";
import { applyPlacement, type Placement } from "../persistence/placement.js";
import { GameLibrary, MemoryStore, ProfileStore } from "../persistence/store.js";
import type { GameState } from "../state/types.js";
import type { JsonObject, JsonValue } from "../core/json.js";
import type { BotChoice } from "./bots.js";
import { JoinPanel, LobbyScreen, useChatLines } from "./LobbyScreen.js";
import { ProfileScreen } from "./ProfileScreen.js";
import { LobbyPeer, type PeerOptions } from "../networking/lobby.js";
import type { BotOffer } from "../networking/host.js";
import type { ProfileCard } from "../networking/protocol.js";
import { CompositeRendezvous, type Rendezvous } from "../networking/rendezvous.js";
import { LanRendezvous, onlineRendezvous, RelayRendezvous } from "../networking/routes.js";
import { onlineServiceUrl } from "./online.js";
import { DirectRendezvous } from "../networking/websocket.js";
import { parseIceServers } from "../networking/webrtc.js";
import type { JoinTarget } from "../networking/codes.js";
import { hasHiddenInformation } from "../networking/view.js";
import { botAvailability, strengthControl } from "./bots.js";

/** Gamemodes whose rules ask engines for evaluations or moves need the analysis engine. */
function hasEngineRules(session: GameSession): boolean {
  return /"type":"(requestEvaluation|requestRankedMoves|requestBotMove)"|"op":"engine|evaluation_updated|move_quality|lastMoveQuality|\.evaluation"/.test(JSON.stringify(session.world.snapshot.definitions));
}

type Screen = "menu" | "setup" | "game" | "settings" | "packs" | "docs" | "matches" | "editor" | "library" | "friends" | "lobby" | "profile" | "ai" | "playground";

function randomSeed(): string {
  const a = new Uint32Array(2);
  globalThis.crypto.getRandomValues(a);
  return `${a[0]!.toString(36)}${a[1]!.toString(36)}`;
}

/** What each game's analysis was attached with, so the engine can be switched later. */
const analysisArgs = new WeakMap<GameController, { reg: ContentRegistry; session: GameSession; books: JsonObject[]; replay?: () => GameSession; wanted: boolean; engineRules?: boolean }>();

export function App({ platform }: { platform: PlatformServices }) {
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [registry, setRegistry] = useState<ContentRegistry | null>(null);
  const registryRef = useRef<ContentRegistry | null>(null);
  registryRef.current = registry;
  const rt0 = runtime;
  const reg0 = registry;
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [screen, setScreen] = useState<Screen>("menu");
  useEffect(() => closeAllPopovers(), [screen]);
  const [ctl, setCtl] = useState<GameController | null>(null);
  const [config, setConfig] = useState<PlayConfig | undefined>();
  const [docs, setDocs] = useState<Record<string, string>>({});
  const [noticeList, setNoticeList] = useState<Notice[]>([]);
  /** Adds notices (each stays for its reading time once shown; see notices.ts, spec §30). */
  const setNotices = useCallback((f: string[] | ((n: string[]) => string[])) => {
    setNoticeList((cur) => {
      const texts = typeof f === "function" ? f(cur.map((x) => x.text)) : f;
      // Appends keep the existing entries (same text in the same place); anything else replaces.
      const keep = texts.length >= cur.length && cur.every((c, i) => texts[i] === c.text) ? cur : [];
      return [...keep, ...texts.slice(keep.length).map((text) => ({ id: ++noticeSeq.current, text, at: Date.now() }))].slice(-40);
    });
  }, []);
  /** Adds one notice with its kind and timing (game messages, notifications, errors). */
  const pushNotice = useCallback((n: NoticeInput) => setNoticeList((cur) => [...cur, { ...n, id: ++noticeSeq.current, at: Date.now() }].slice(-40)), []);
  const settingsRef = useRef<Settings>(DEFAULT_SETTINGS);
  const glyphsOf = useRef<unknown>(null);
  settingsRef.current = settings;
  // Drawings without their own set (editor previews, icons) follow the chosen piece set.
  setAppPieceSet(settings.pieceSet);
  if (registry && glyphsOf.current !== registry) {
    glyphsOf.current = registry;
    setAppGlyphs(Object.fromEntries(registry.list("glyph").map((e) => [e.id, e.raw])));
  }
  const noticeSeq = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [gameId, setGameId] = useState(0);
  const sound = useRef(new SoundPlayer());
  /** Recreates the current game from its start (game analysis). */
  const replayRef = useRef<(() => GameSession) | null>(null);
  const seedRef = useRef("");
  /** Editor workspace (kept while the app runs, so open documents survive a test game). */
  const [workspace, setWorkspace] = useState<EditorWorkspace | null>(null);
  const workspaceRef = useRef<EditorWorkspace | null>(null);
  const [aiTab, setAiTab] = useState<"create" | "model" | "kit">("create");
  /** Where the AI screen's Back returns to (the screen it was opened from). */
  const aiReturn = useRef<Screen>("packs");
  workspaceRef.current = workspace ?? workspaceRef.current;
  /** A test game started from the editor returns there; its sandbox content is used for the game. */
  const [testing, setTesting] = useState<{ runtime: Runtime; registry: ContentRegistry } | null>(null);

  // Startup: each stage is reported on the startup screen (splash.ts) as it really happens.
  const [startupError, setStartupError] = useState<{ message: string; stage: StartupStage; detail: string } | null>(null);
  const [safeStart, setSafeStart] = useState(false);
  useEffect(() => {
    let stage: StartupStage = "Loading settings";
    const at = (st: StartupStage, done?: number, total?: number) => {
      stage = st;
      splashStage(st, done, total);
    };
    void (async () => {
      try {
        at("Loading settings");
        const loaded = normaliseSettings(await platform.loadSettings());
        setSettings(loaded);
        at("Reading content packs");
        const safe = takeSafeStart();
        const rt = new Runtime({ sources: await platform.contentSources(), disabledPacks: loaded.disabledPacks });
        if (safe) rt.content.setSafeMode(true);
        setSafeStart(safe);
        setRegistry(await rt.content.reload((st, done, total) => at(st === "reading" ? "Reading content packs" : "Validating content", done, total)));
        setRuntime(rt);
        at("Restoring your profile");
        const p = await profiles.active();
        setMe({ name: p.name, avatar: p.avatar, color: p.color });
        at("Preparing the main menu");
        setDocs(await platform.documentation());
      } catch (e) {
        splashFailed();
        setStartupError({ message: (e as Error).message, stage, detail: String((e as Error).stack ?? e) });
      }
    })();
  }, [platform]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const sp = sound.current;
    sp.volume = settings.soundVolume;
    sp.muted = settings.muted;
    sp.set = settings.soundSet;
    if (ctl) Object.assign(ctl.options, { premovesEnabled: settings.premoves, autoQueen: settings.autoQueen, lowTimeMs: settings.lowTimeSeconds * 1000 });
  }, [settings, ctl]);

  const updateSettings = useCallback((p: Partial<Settings>) => {
    setSettings((s) => {
      const next = normaliseSettings({ ...s, ...p });
      void platform.saveSettings(next);
      return next;
    });
  }, [platform]);

  /** The game being played: where it autosaves and how it was set up (saving, statistics). */
  const gameRef = useRef<{ id: string; createdAt: number; kind: SaveKind; initial: GameState; controllers: Record<string, JsonValue>; seed: string; clock: string | null; fen: string | null; autosave: boolean; counted: boolean; tags?: string[]; opponent?: string; profile?: string | null; playMs?: number; lastActive?: number; playground?: boolean; name?: string } | null>(null);
  // Analysis playground: its setup, the study tree of the open board, panel states.
  const [pgConfig, setPgConfig] = useState<PlaygroundConfig | null>(null);
  const [pgSaves, setPgSaves] = useState<SaveMeta[]>([]);
  const [pgEditing, setPgEditing] = useState(false);
  const [pgAnalysis, setPgAnalysis] = useState<{ depth: "fast" | "normal" | "deep"; lines: number }>({ depth: "normal", lines: 3 });
  const studyRef = useRef<StudyTree | null>(null);
  const library = useMemo(() => new GameLibrary(platform.storage ?? new MemoryStore()), [platform]);
  const profiles = useMemo(() => new ProfileStore(platform.storage ?? new MemoryStore()), [platform]);

  // Private multiplayer ------------------------------------------------------------------------
  const [peer, setPeer] = useState<LobbyPeer | null>(null);
  const [, bumpNet] = useState(0);
  const netCtl = useRef<GameController | null>(null);
  const [netGame, setNetGame] = useState(0);
  const [profileBack, setProfileBack] = useState<Screen>("menu");
  /** The local profile, shown on the seats this device's people play. */
  const [me, setMe] = useState<{ name: string; avatar: string; color?: string } | null>(null);
  useEffect(() => {
    void profiles.active().then((p) => setMe({ name: p.name, avatar: p.avatar, color: p.color }));
  }, [screen]); // eslint-disable-line react-hooks/exhaustive-deps
  const myCard = async (): Promise<ProfileCard> => {
    const p = await profiles.active();
    return { id: p.identity, name: p.name, avatar: p.avatar, color: p.color, ...(p.motto ? { motto: p.motto } : {}), stats: { games: p.stats.games, wins: p.stats.wins, losses: p.stats.losses, draws: p.stats.draws } };
  };
  /** How this device finds lobbies: LAN (desktop), direct addresses, and the relay if one is set. */
  const rendezvous = (target?: JoinTarget): Rendezvous => {
    const ice = parseIceServers(settings.iceServers);
    const parts: Rendezvous[] = [new DirectRendezvous()];
    if (platform.lan) parts.push(new LanRendezvous(platform.lan));
    const relay = target?.relay ?? settings.relayUrl.trim();
    if (relay) parts.push(new RelayRendezvous(relay, ice));
    const online = onlineServiceUrl();
    if (online && settings.onlineService) parts.push(onlineRendezvous(online));
    return new CompositeRendezvous(parts);
  };
  const peerOptions = async (reg: ContentRegistry | null, target?: JoinTarget): Promise<PeerOptions> => ({
    runtime: runtime!,
    registry: reg,
    profile: await myCard(),
    rendezvous: rendezvous(target),
    // Bots run on the host's device: its game controller attaches them (openNetGame), also after taking over.
    hostOptions: {
      botOffers: (probe: GameSession): BotOffer[] => {
        const reg2 = registry;
        if (!reg2) return [];
        return botProfiles(reg2)
          .filter((b) => botAvailability(reg2, b.id, probe, platform).ok)
          .map((b) => {
            const sc = strengthControl(b.def, b.engine);
            return { profile: b.id, label: b.name, ...(sc?.kind === "elo" ? { eloMin: sc.min, eloMax: sc.max } : {}) };
          });
      },
    },
  });
  /** Opens (or re-opens after a host change) the game screen for a network game. */
  /**
   * Analysis uses the strongest compatible engine at full strength (independent of any bot's level),
   * or the engine the player chose for analysis when it can analyse this game.
   */
  const attachAnalysisTo = (controller: GameController, choice: string) => {
    const a = analysisArgs.get(controller);
    if (!a) return;
    // Games whose rules ask the engine for moves keep the automatic engine (it plays for the rules).
    const an = analysisEngineFor(a.reg, a.session, platform, a.engineRules ? undefined : choice || undefined);
    if (!an) return;
    controller.attachAnalysis(providerFor(a.reg, a.session, an.id, an.engine, platform, { threads: settings.engineThreads, hashMb: settings.engineMemoryMb }), {
      // Classification: the same depth for every position (comparable evaluations); the displayed
      // position in review is searched deeper, progressively.
      limits: an.engine.provider === "uci" ? { depth: 14, timeMs: 3000 } : { depth: 4, timeMs: 2000 },
      deepLimits: an.engine.provider === "uci" ? { depth: 24, timeMs: 8000 } : { depth: 7, timeMs: 4000 },
      books: a.books,
      ...(a.replay ? { replay: a.replay } : {}),
      wanted: a.wanted,
      info: { engine: String(an.engine.name ?? an.id), id: an.id, level: an.level, approximations: an.approximations },
    });
  };

  const openNetGame = (session: GameSession, mine: string[], bots: Record<string, BotChoice>, reg: ContentRegistry | null, lobbyId: string, gameId: string, view: boolean) => {
    // The same game again (a host change, a reconnection): refresh it without pulling the player
    // away from the lobby screen if they went there.
    const sameGame = gameRef.current?.id === `net-${lobbyId}-${gameId}`;
    netCtl.current?.dispose();
    const controller = new GameController(session, {
      humanPlayers: mine,
      premovesEnabled: settings.premoves,
      autoQueen: settings.autoQueen,
      lowTimeMs: settings.lowTimeSeconds * 1000,
      onSound: (cue) => sound.current.play(cue),
      onNotice: (t, o) => pushNotice({ text: t, ...o }),
      noticeTiming: () => settingsRef.current,
    });
    controller.undoEnabled = false;
    controller.assistance = effectiveAssistance(session.state, session.world.gamemode);
    // Spectators may follow with the engine (a lobby option); everyone reviews with it after the game.
    // Spectators get their own aids (never shown to the players); off = the same as the players.
    if (!mine.length) controller.assistance = gameOptionsOf(session.state).spectatorAids ?? controller.assistance;
    // Analysis runs on this device only. Not on views with hidden information (the engine would
    // search a partial position) until the game is over, nor where engine rules play moves (the host does).
    if (registry && !hasEngineRules(session) && (!view || session.state.result)) {
      analysisArgs.set(controller, { reg: registry, session, books: applicableBooks(registry, session), wanted: settings.engineAnalysis });
      attachAnalysisTo(controller, settings.analysisEngine);
    }
    if (reg && Object.keys(bots).length) controller.attachBots(createSeats(reg, session, bots, platform, { threads: settings.engineThreads, hashMb: settings.engineMemoryMb }));
    // Saved like any game (one save per lobby game, kept through reconnections and host changes).
    const id = `net-${lobbyId}-${gameId}`;
    const prev = gameRef.current?.id === id ? gameRef.current : null;
    const others = session.state.playerOrder.filter((p) => !mine.includes(p) && session.state.players[p]?.controller !== "automation");
    const opponent = others.length === 1 ? (bots[others[0]!] ? `bot:${bots[others[0]!]!.profile}` : `human:${session.state.players[others[0]!]!.name}`) : "human:online";
    gameRef.current = { id, createdAt: prev?.createdAt ?? Date.now(), kind: "autosave", initial: prev?.initial ?? structuredClone(session.state), controllers: bots as unknown as Record<string, JsonValue>, seed: "", clock: null, fen: null, autosave: settings.autosave, counted: prev?.counted ?? !!session.state.result, tags: view ? ["online", "view"] : ["online"], opponent, profile: prev?.profile ?? profiles.activeId, playMs: prev?.playMs ?? 0 };
    replayRef.current = null;
    netCtl.current = controller;
    setCtl(controller);
    setNotices([]);
    setNetGame((g) => g + 1);
    setGameId((g) => g + 1);
    if (!sameGame) setScreen("game");
    return controller;
  };
  /** Follows the peer: opens games as they start, re-attaches after role changes. */
  const watchPeer = (p: LobbyPeer) => {
    let hostSession: GameSession | null = null;
    let guestBound: unknown = null;
    const sync = () => {
      bumpNet((x) => x + 1);
      const h = p.host;
      if (h && h.session && h.phase === "game" && h.session !== hostSession) {
        hostSession = h.session;
        const bots: Record<string, BotChoice> = {};
        for (const s of h.seats) if (s.occupant?.kind === "bot") bots[s.player] = { profile: s.occupant.profile, ...(s.occupant.elo !== undefined ? { elo: s.occupant.elo } : {}) };
        const c = openNetGame(h.session, h.localSeats(), bots, registry, h.lobbyId, h.gameId!, false);
        h.remoteApplied = () => c.syncRemote();
      }
      const g = p.guest;
      if (g && g !== guestBound) {
        guestBound = g;
        g.on("game", (game, _state, fresh) => {
          if (!fresh && netCtl.current?.session === game.session) return;
          const c = openNetGame(game.session, g.mySeats, {}, null, g.lobby?.lobbyId ?? "lobby", game.gameId, hasHiddenInformation(game.session));
          g.sync = (st) => c.syncRemote(st);
        });
        g.on("notice", (t) => setNotices((n) => [...n.slice(-9), t]));
      }
    };
    p.subscribe(sync);
    sync();
  };
  const hostLobby = async () => {
    if (!runtime || !registry) return;
    try {
      const p = await LobbyPeer.host(await peerOptions(registry));
      p.host!.configure({ options: { ...settings.lastGameOptions, takebacks: false } });
      watchPeer(p);
      setPeer(p);
      setScreen("lobby");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const joinLobby = async (target: JoinTarget) => {
    if (!runtime) return;
    const p = await LobbyPeer.join(await peerOptions(registry, target), target);
    watchPeer(p);
    setPeer(p);
    setScreen("lobby");
  };
  const joinManual = (j: { transport: Promise<import("../networking/transport.js").Transport>; code: string }) => {
    // Stay on the join screen (the reply code is shown there) until the host connects.
    j.transport
      .then(async (t) => {
        const p = LobbyPeer.joinWith(await peerOptions(registry), j.code, t);
        watchPeer(p);
        setPeer(p);
        setScreen("lobby");
      })
      .catch((e) => setError((e as Error).message));
  };
  const leaveLobby = () => {
    peer?.leave();
    netCtl.current?.dispose();
    netCtl.current = null;
    setCtl(null);
    setPeer(null);
    setScreen("menu");
  };
  /** Profile changes reach the lobby at once. */
  const shareProfile = () => void myCard().then((c) => (peer?.host ? peer.host.setProfile(c) : peer?.guest?.setProfile(c)));
  const netRunning = !!peer && (peer.host ? peer.host.phase === "game" && !peer.host.awaitingKey : peer.guest?.lobby?.phase === "game");
  const isNetGame = !!peer && !!ctl && ctl === netCtl.current;

  const [lastGame, setLastGame] = useState<SaveMeta | null>(null);
  useEffect(() => {
    // Continue belongs to the active profile (older saves are adopted by it once).
    if (screen === "menu") void profiles.active().then(async (p) => { await library.adoptUnowned(p.id); setLastGame(await library.lastUnfinished(p.id)); }).catch(() => setLastGame(null));
  }, [screen, library, profiles]);

  /** Shared by new, loaded and test games: controller, bots, analysis, autosave. */
  const openGame = useCallback((session: GameSession, o: { registry: ContentRegistry; controllers: Record<string, BotChoice>; replay: () => GameSession; initial: GameState; config?: PlayConfig; save: { id: string; createdAt: number; kind: SaveKind; profile?: string; playMs?: number }; autosave: boolean; history?: GameState[]; annotations?: Record<string, string>; notice?: string; reviewOnly?: boolean; tags?: string[]; seed?: string; playground?: boolean; name?: string }): GameController => {
    const reg = o.registry;
    const resources = { threads: settings.engineThreads, hashMb: settings.engineMemoryMb };
    const seats = createSeats(reg, session, o.controllers, platform, resources, o.config?.openingBook);
    ctl?.dispose();
    const controller = new GameController(session, {
      humanPlayers: o.reviewOnly ? [] : session.state.playerOrder.filter((p) => !seats.has(p) && session.state.players[p]?.controller !== "automation"),
      premovesEnabled: settings.premoves,
      autoQueen: settings.autoQueen,
      lowTimeMs: settings.lowTimeSeconds * 1000,
      onSound: (cue) => sound.current.play(cue),
      onNotice: (t, o) => pushNotice({ text: t, ...o }),
      noticeTiming: () => settingsRef.current,
    });
    if (o.history) controller.seedHistory(o.history);
    for (const [k, v] of Object.entries(o.annotations ?? {})) controller.annotations.set(Number(k), String(v));
    if (seats.size) controller.attachBots(seats);
    controller.playground = !!o.playground;
    // Analysis uses the strongest compatible engine at full strength, independent of any bot's level.
    controller.assistance = effectiveAssistance(session.state, session.world.gamemode);
    controller.undoEnabled = o.playground ? true : gameOptionsOf(session.state).takebacks;
    analysisArgs.set(controller, { reg, session, books: applicableBooks(reg, session, o.config?.openingBook), ...(o.replay ? { replay: o.replay } : {}), wanted: settings.engineAnalysis || hasEngineRules(session), engineRules: hasEngineRules(session) });
    attachAnalysisTo(controller, settings.analysisEngine);
    replayRef.current = o.replay;
    gameRef.current = { id: o.save.id, createdAt: o.save.createdAt, kind: o.save.kind, initial: o.initial, controllers: o.controllers as unknown as Record<string, JsonValue>, seed: o.seed ?? o.config?.seed ?? "", clock: o.config?.clock ?? null, fen: o.config?.fen ?? null, autosave: o.autosave && settings.autosave && !o.reviewOnly && !o.playground, counted: !!session.state.result || !!o.playground, ...(o.tags ? { tags: o.tags } : {}), profile: o.save.profile ?? profiles.activeId, playMs: o.save.playMs ?? 0, ...(o.playground ? { playground: true } : {}), ...(o.name ? { name: o.name } : {}) };
    seedRef.current = gameRef.current.seed;
    setNotices(o.notice ? [o.notice] : []);
    if (o.config) setConfig(o.config);
    setCtl(controller);
    setGameId((g) => g + 1);
    setScreen("game");
    return controller;
  }, [settings, ctl, platform]);

  /** Serializes the current game (autosave slot, a named save, or an export). */
  const serializeCurrent = useCallback((c: GameController, extra: { id?: string; name?: string; kind?: SaveKind } = {}) => {
    const g = gameRef.current!;
    return serializeGame(c.session, g.initial, { ...(g.profile ? { profile: g.profile } : {}), ...(g.playMs ? { playMs: g.playMs } : {}), id: extra.id ?? g.id, name: extra.name, kind: extra.kind ?? (g.kind === "imported" ? "imported" : c.session.state.result ? "finished" : g.kind), createdAt: g.createdAt, controllers: g.controllers, seed: g.seed, clock: g.clock, fen: g.fen, annotations: c.annotations, ...(g.tags ? { tags: g.tags } : {}), ...(g.tags?.includes("view") ? { views: c.snapshots.slice(-300) } : {}) });
  }, []);

  // Autosave after every move (and the result); finished games stay in the history; statistics.
  useEffect(() => {
    if (!ctl || !gameRef.current) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last = -1;
    const run = () => {
      const g = gameRef.current;
      if (!g) return;
      // Playing time: gaps between moves count up to 5 minutes (longer pauses are idle time).
      const now = Date.now();
      if (!ctl.session.state.result || !g.counted) {
        if (g.lastActive) g.playMs = (g.playMs ?? 0) + Math.min(5 * 60_000, now - g.lastActive);
        g.lastActive = ctl.session.state.result ? undefined : now;
      }
      if (!g.autosave) return;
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
            const opp = g.opponent ?? Object.entries(g.controllers).map(([, v]) => `bot:${String((v as { profile?: string }).profile ?? "")}`)[0] ?? "human";
            const mine = ctl.session.state.history.actions.filter((a) => a.player === me);
            const botChoice = Object.values(g.controllers)[0] as { profile?: string; elo?: number } | undefined;
            const detail: GameStatsDetail = {
              kind: g.tags?.includes("online") ? "online" : opp.startsWith("bot:") ? "bot" : "local",
              playMs: g.playMs ?? 0,
              moves: mine.length,
              captures: mine.reduce((n, a) => n + (Array.isArray(a.data.captures) ? a.data.captures.length : 0), 0),
              promotions: mine.filter((a) => (Array.isArray(a.data.tags) && (a.data.tags as string[]).includes("promotion")) || Object.values((a.data.choices ?? {}) as Record<string, unknown>).some((v) => typeof v === "string" && v.includes(":piece/"))).length,
              bot: opp.startsWith("bot:") && botChoice?.profile ? { name: String(reg0?.get(botChoice.profile)?.name ?? botChoice.profile), ...(typeof botChoice.elo === "number" ? { elo: botChoice.elo } : {}) } : null,
            };
            const owner = g.profile;
            void profiles.active().then((p) => profiles.record(owner ?? p.id, g.id, { id: String(ctl.session.world.gamemode?.id ?? ""), name: String(ctl.session.world.gamemode?.name ?? "") }, outcome, opp, detail));
          }
        }
      }, 600);
    };
    const un = ctl.subscribe(run);
    return () => {
      un();
      if (timer) clearTimeout(timer);
    };
  }, [ctl, library, profiles, serializeCurrent, reg0]);

  /** Opens a saved game or replay with its own rule snapshot (works without its packs). */
  /** Opens the analysis playground for a new position (start, FEN or an edited position). */
  const startPlayground = useCallback((c: PlaygroundConfig, study?: StudyRecord) => {
    if (!rt0 || !reg0) return;
    try {
      const seed = randomSeed();
      const placement = c.placement;
      const opts = { startingBoard: c.startingBoard, seed, params: c.params ?? {}, clock: null, start: false, options: normalizeGameOptions({ ...settings.lastGameOptions, takebacks: true }), extensions: c.extensions ?? null, ...(placement ? { setup: (x: GameSession) => applyPlacement(x.world, x.state, x.writer, placement) } : {}) };
      const make = (snapshot?: GameSession["world"]["snapshot"]) => (c.fen ? rt0.createSessionFromFen(c.gamemode, c.fen, { ...opts, ...(snapshot ? { snapshot } : {}) }) : rt0.createSession(c.gamemode, { ...opts, ...(snapshot ? { snapshot } : {}) }));
      const session = make();
      const snapshot = session.world.snapshot;
      session.start();
      const initial = structuredClone(session.state);
      studyRef.current = new StudyTree(study);
      setPgEditing(false);
      setPgConfig(c);
      openGame(session, { registry: reg0, controllers: c.controllers, replay: () => { const r = make(snapshot); r.start(); return r; }, initial, save: { id: newSaveId(), createdAt: Date.now(), kind: "study" }, autosave: false, playground: true, notice: "Analysis board: move any side; moves at an earlier position start a new line." });
    } catch (e) {
      setError(`Could not open the analysis board: ${(e as Error).message}`);
    }
  }, [rt0, reg0, openGame, settings.lastGameOptions]);

  /** Opens a saved study (its tree), or a saved game as a new study of its moves. */
  const openPlaygroundSave = useCallback((g: SavedGame) => {
    if (!rt0 || !reg0) return;
    try {
      const r = restoreGame(rt0, g);
      const study = g.meta.kind === "study" ? g.study : undefined;
      studyRef.current = new StudyTree(study);
      setPgEditing(false);
      setPgConfig({ gamemode: g.content.gamemode, startingBoard: g.content.startingBoard, controllers: {}, ...(g.setup.fen ? { fen: g.setup.fen } : {}) });
      const controllers = (study?.engines ?? {}) as unknown as Record<string, BotChoice>;
      const c = openGame(r.session, { registry: reg0, controllers, replay: r.replay, initial: g.initial, save: { id: study ? g.meta.id : newSaveId(), createdAt: study ? g.meta.createdAt : Date.now(), kind: "study" }, autosave: false, history: r.history, annotations: g.annotations, playground: true, name: study ? g.meta.name : `${g.meta.name} (study)`, notice: `Opened “${g.meta.name}” on the analysis board.` });
      // A study reopens on the line it was saved with.
      if (study?.current.length) c.followLine(studyRef.current.keysOf(study.current.at(-1)!));
    } catch (e) {
      setError(`Could not open it on the analysis board: ${(e as Error).message}`);
    }
  }, [rt0, reg0, openGame]);

  const openSaved = useCallback((g: SavedGame, asCopy = false) => {
    if (!rt0 || !reg0) return;
    if (g.meta.kind === "study") return openPlaygroundSave(g);
    try {
      const r = restoreGame(rt0, g);
      // Opening a saved game keeps writing to the same entry (no duplicates). Named saves stay as they
      // were: playing on from one (or "as a copy") continues in a new autosave.
      const fresh = asCopy || g.meta.kind === "manual";
      const id = fresh ? newSaveId() : g.meta.id;
      const controllers = (g.setup.controllers ?? {}) as unknown as Record<string, BotChoice>;
      const problems = r.problems.length ? `Loaded with problems: ${r.problems.join(" ")}` : undefined;
      const view = !!g.meta.tags?.includes("view");
      const online = !!g.meta.tags?.includes("online");
      const note = view ? "Your view of an online game with hidden information: review only." : online && !r.session.state.result ? "This online game continues here as a local game." : undefined;
      openGame(r.session, { seed: g.setup.seed, registry: reg0, controllers, replay: r.replay, initial: g.initial, save: { id, createdAt: g.meta.createdAt, kind: fresh ? "autosave" : (g.meta.kind ?? "autosave"), ...(!fresh && g.meta.profile ? { profile: g.meta.profile } : {}), ...(!fresh && g.meta.playMs ? { playMs: g.meta.playMs } : {}) }, autosave: true, history: r.history, annotations: g.annotations, reviewOnly: view, ...(online ? { tags: g.meta.tags } : {}), notice: problems ?? note ?? `Loaded “${g.meta.name}”${r.session.state.result ? " (finished: review mode)" : ""}` });
    } catch (e) {
      setError(`Could not open the saved game: ${(e as Error).message}`);
    }
  }, [rt0, reg0, openGame, openPlaygroundSave]);

  const start = useCallback((c: PlayConfig, sandbox?: { runtime: Runtime; registry: ContentRegistry }, prefix: string[] = []) => {
    const runtime = sandbox?.runtime ?? rt0;
    const registry = sandbox?.registry ?? reg0;
    if (!runtime) return;
    try {
      const seed = c.seed || randomSeed();
      seedRef.current = seed;
      const opts = { startingBoard: c.startingBoard, seed, params: c.params, clock: c.clock, start: false, options: normalizeGameOptions(c.options ?? settings.lastGameOptions), extensions: c.extensions ?? null };
      const session = c.fen ? runtime.createSessionFromFen(c.gamemode, c.fen, opts) : runtime.createSession(c.gamemode, opts);
      // Replays use the game's own rule snapshot (extensions included), not the current content.
      const snapshot = session.world.snapshot;
      replayRef.current = () => {
        const r = c.fen ? runtime.createSessionFromFen(c.gamemode, c.fen, { ...opts, clock: null, snapshot }) : runtime.createSession(c.gamemode, { ...opts, clock: null, snapshot });
        r.start();
        return r;
      };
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
        // The configured seed stays as configured (empty = a new random seed for every game,
        // rematches included); the seed this game actually uses is recorded separately.
        config: c,
        seed,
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


  // Ready: the startup screen fades into the main menu.
  const ready = !!(runtime && registry && theme && bTheme);
  useEffect(() => {
    if (ready) splashDone();
  }, [ready]);

  if (startupError) return <StartupError {...startupError} />;
  if (error) return <div className="app" style={style}><div className="error" role="alert">Error: {error}<button onClick={() => setError(null)}>Dismiss</button></div></div>;
  // Still starting: the startup screen (index.html) covers this.
  if (!runtime || !registry || !theme || !bTheme) return <div className="app" style={style} aria-busy="true" />;
  const ensureWorkspace = () => {
    const w = workspaceRef.current ?? new EditorWorkspace(runtime, registry, platform.customContent?.() ?? null);
    if (!workspaceRef.current) {
      workspaceRef.current = w;
      setWorkspace(w);
    }
    return w;
  };
  // The AI store works for every screen (requests continue and stay visible when screens change).
  aiStore.deps = { runtime, registry: () => registryRef.current ?? registry, workspace: ensureWorkspace, bridge: platform.localAi ?? null, settings: () => aiSettingsOf(settingsRef.current, !!platform.localAi), onRegistry: (r) => setRegistry(r) };
  const exportArchive = async (packId: string) => {
    const data = await ensureWorkspace().exportArchive(packId);
    downloadBlob(`${packId}.mcpack`, data as BlobPart, "application/zip");
  };
  const importArchive = async (update: boolean): Promise<string | null> => {
    const f = await pickFile(".mcpack,.zip,.json");
    if (!f) return null;
    const w = ensureWorkspace();
    const r = await w.importArchive(f.data, { update, name: f.name });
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

  /** Analysis board parts: the study tree (as the move list) and the tools card. */
  const playgroundPartsFor = (c: GameController, current: string | null) => {
    const tree = studyRef.current!;
    const reg = reg0!;
    const presets = (uci: boolean) => ({
      fast: uci ? { limits: { depth: 10, timeMs: 1500 }, deep: { depth: 16, timeMs: 4000 } } : { limits: { depth: 3, timeMs: 1000 }, deep: { depth: 5, timeMs: 2500 } },
      normal: uci ? { limits: { depth: 14, timeMs: 3000 }, deep: { depth: 24, timeMs: 8000 } } : { limits: { depth: 4, timeMs: 2000 }, deep: { depth: 7, timeMs: 4000 } },
      deep: uci ? { limits: { depth: 18, timeMs: 6000 }, deep: { depth: 30, timeMs: 20000 } } : { limits: { depth: 5, timeMs: 4000 }, deep: { depth: 9, timeMs: 8000 } },
    });
    const uci = !!c.analysis && !String(c.analysis.engineId).includes("generic");
    const seats = new Set(c.session.state.playerOrder.filter((p) => c.isBot(p)));
    const tools: React.ComponentProps<typeof PlaygroundTools> = {
      ctl: c,
      editing: pgEditing,
      setEditing: setPgEditing,
      onEdit: (p: Placement) => pgConfig && startPlayground({ ...pgConfig, placement: p, controllers: {} } as PlaygroundConfig & { fen?: string }),
      onSave: (name) => void (async () => {
        const g = gameRef.current!;
        const engines = Object.fromEntries(c.session.state.playerOrder.filter((p) => c.isBot(p)).map((p) => [p, { profile: c.bots?.seats.get(p)?.profileId ?? "", elo: "max" }])) as unknown as Record<string, JsonValue>;
        const save = serializeGame(c.session, g.initial, { id: g.id, name, kind: "study", createdAt: g.createdAt, controllers: {}, seed: g.seed, clock: null, fen: pgConfig?.fen ?? null, annotations: c.annotations, ...(g.profile ? { profile: g.profile } : {}), study: { ...tree.toJSON(current), engines } });
        await library.put(save);
        g.name = name;
        pushNotice({ text: `Study saved as “${name}”.` });
      })().catch((e) => setError((e as Error).message)),
      onNewStudy: () => openPlaygroundSetup(),
      depth: pgAnalysis.depth,
      lines: pgAnalysis.lines,
      onAnalysisSettings: (depth, lines) => {
        setPgAnalysis({ depth, lines });
        const p = presets(uci)[depth];
        c.analysis?.configure({ limits: p.limits, deepLimits: p.deep, lines });
      },
      engineSeats: seats,
      onToggleEngine: (player) => {
        try {
          if (c.isBot(player)) return c.setController(player, null);
          const prof = botProfiles(reg).find((b) => b.engine && botAvailability(reg, b.id, c.session, platform).ok);
          if (!prof) return pushNotice({ text: "No engine can play this game.", kind: "error" });
          const seat = createSeats(reg, c.session, { [player]: { profile: prof.id, elo: "max" } as never }, platform, { threads: settings.engineThreads, hashMb: settings.engineMemoryMb }).get(player)!;
          c.setController(player, seat);
        } catch (e) {
          pushNotice({ text: (e as Error).message, kind: "error" });
        }
      },
    };
    return { studyView: <StudyView ctl={c} tree={tree} current={current} />, analysisTools: <PlaygroundTools {...tools} /> };
  };
  const openPlaygroundSetup = () => {
    void library.list(profiles.activeId).then(setPgSaves).catch(() => setPgSaves([]));
    setScreen("playground");
  };
  const renderGame = (pg: { studyView: React.ReactNode; analysisTools: React.ReactNode } | null) => ctl ? (
        <GameScreen
          key={gameId}
          ctl={ctl}
          settings={settings}
          theme={bTheme}
          onSettings={updateSettings}
          onOpenSettings={() => setSettingsOverlay(true)}
          asset={(id) => (testing?.registry ?? registry).get(id)}
          onExit={isNetGame ? () => setScreen("lobby") : () => { ctl.dispose(); setCtl(null); setScreen(testing ? "editor" : "menu"); setTesting(null); }}
          exitLabel={isNetGame ? "Lobby" : testing ? "Editor" : undefined}
          analysisEngines={(() => {
            const a = analysisArgs.get(ctl);
            if (!a || a.engineRules) return undefined;
            const choices = analysisEngineChoices(a.reg, a.session, platform);
            const auto = analysisEngineFor(a.reg, a.session, platform);
            return {
              choices: choices.map((c) => ({ id: c.id, name: c.name, partial: c.level === "partial" })),
              auto: auto ? String(auto.engine.name ?? auto.id) : "",
              current: settings.analysisEngine && choices.some((c) => c.id === settings.analysisEngine) ? settings.analysisEngine : "",
              onPick: (id: string) => {
                updateSettings({ analysisEngine: id });
                attachAnalysisTo(ctl, id);
              },
            };
          })()}
          personOf={(pid) => {
            if (isNetGame) {
              const lobby = peer?.host ? peer.host.view() : peer?.guest?.lobby;
              const p = lobby?.participants.find((x) => x.seats.includes(pid));
              return p ? { name: p.profile.name, avatar: p.profile.avatar } : null;
            }
            // Local games: the profile plays the human seat (with several human seats it is pass-and-play).
            const humans = ctl.session.state.playerOrder.filter((x) => !ctl.isBot(x));
            return me && humans.length === 1 && humans[0] === pid ? { name: me.name, avatar: me.avatar } : null;
          }}
          onRematch={
            gameRef.current?.playground
              ? null
              : isNetGame
              ? peer!.host
                ? () => {
                    // Random seats every game: rematches draw seats again (the host shuffles on start).
                    try { peer!.host!.rematch(peer!.host!.view().settings.shuffleEachGame ? "same" : "swap"); } catch (e) { setError((e as Error).message); }
                  }
                : null
              : config
                ? () => { ctl.setBotsPaused(true); start(testing ? config : rematchConfig(config, registry), testing ?? undefined); }
                : null
          }
          seed={isNetGame ? undefined : seedRef.current}
          rematchLabel={isNetGame ? (peer?.host?.view().settings.shuffleEachGame ? "Rematch (random seats)" : "Rematch (swap seats)") : config?.randomSides ? "Rematch (random sides)" : "Rematch"}
          rematchAnytime={isNetGame && !!peer?.host}
          onNewGame={isNetGame || testing || gameRef.current?.playground ? null : () => { ctl.setBotsPaused(true); setScreen("setup"); }}
          sidePanel={isNetGame ? <NetChat peer={peer!} key={netGame} /> : undefined}
          studyView={pg?.studyView}
          analysisTools={pg?.analysisTools}
          notices={noticeList}
          onSave={testing || isNetGame || gameRef.current?.playground ? null : async (name) => {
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
  ) : null;

  return (
    <div className={`app${settings.reducedMotion ? " reduced-motion" : ""}${screen === "game" ? " in-game" : ""}`} style={style}>
      {safeStart && (
        <div className="safe-start" role="status" data-testid="safe-start">
          Started without your custom content packs (safe mode), after a failed start.
          <button className="btn-link" onClick={() => globalThis.location.reload()}>Restart normally</button>
          <button className="btn-link" aria-label="Dismiss" onClick={() => setSafeStart(false)}>✕</button>
        </div>
      )}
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
          settings={settings}
          onAiSetup={() => { setAiTab("model"); aiReturn.current = "editor"; setScreen("ai"); }}
          onTest={(rt, reg, t) => {
            setTesting({ runtime: rt, registry: reg });
            const g = reg.get(t.gamemode)!;
            const boards = g.startingBoards as string[];
            const sb = t.startingBoard && boards.includes(t.startingBoard) ? t.startingBoard : boards[0]!;
            start({ gamemode: t.gamemode, startingBoard: sb, clock: null, params: {}, seed: t.seed ?? "", names: {}, controllers: t.opponent ? { [t.opponent.player]: { profile: t.opponent.profile } } : {} }, { runtime: rt, registry: reg });
          }}
        />
      )}
      {screen === "friends" && (
        <div className="friends" data-testid="friends">
          <ScreenHeader back={<BackButton onClick={() => setScreen("menu")} testId="friends-back" />} title="Play with friends" />
          <p className="muted">Private games between your devices. One of you hosts — only the host needs the content packs — and everyone else joins with the lobby code. No accounts, no matchmaking, no project servers.</p>
          <div className="friends-grid">
            <section className="lb-card">
              <h3>Host a lobby</h3>
              <p className="muted small">You get one short code (and a link) for all your friends. {onlineServiceUrl() && settings.onlineService ? "Friends anywhere join with it through the online service." : platform.lan ? "Friends on your network find the lobby with the code alone." : settings.relayUrl ? "Friends find it through your signalling relay." : "Friends join with invitation code pairs (no online service is set up in this build)."}</p>
              <button className="btn-primary" onClick={() => void hostLobby()} data-testid="friends-host">Create lobby</button>
            </section>
            <section className="lb-card">
              <h3>Join a lobby</h3>
              <JoinPanel settings={settings} online={!!onlineServiceUrl() && settings.onlineService} onJoin={(t) => joinLobby(t)} onJoinManual={joinManual} />
            </section>
          </div>
        </div>
      )}
      {screen === "lobby" && peer && (
        <LobbyScreen peer={peer} runtime={runtime} registry={registry} settings={settings} theme={bTheme} onLeave={leaveLobby} onOpenGame={() => netCtl.current && setScreen("game")} gameRunning={netRunning && !!netCtl.current} onEditProfile={() => { setProfileBack("lobby"); setScreen("profile"); }} onOptionsUsed={(o) => updateSettings({ lastGameOptions: { ...o, takebacks: settings.lastGameOptions.takebacks } })} />
      )}
      {screen === "profile" && <ProfileScreen profiles={profiles} library={library} backLabel={profileBack === "lobby" ? "Lobby" : "Menu"} onBack={() => { shareProfile(); setScreen(profileBack); }} onChanged={() => shareProfile()} onOpenGame={(id) => void library.load(id).then((g) => openSaved(g)).catch((e) => setError((e as Error).message))} />}
      {screen === "library" && <LibraryScreen runtime={runtime} library={library} profiles={profiles} onOpen={(g, copy) => openSaved(g, copy)} onBack={() => setScreen("menu")} />}
      {screen === "menu" && <MainMenu onAnalysis={openPlaygroundSetup} onFriends={() => (peer ? setScreen("lobby") : setScreen("friends"))} onProfile={() => { setProfileBack("menu"); setScreen("profile"); }} onLibrary={() => setScreen("library")} resume={lastGame ? { label: lastGame.name, detail: `${lastGame.gamemodeName} · ${lastGame.plies} moves · ${new Date(lastGame.updatedAt).toLocaleString()}`, onResume: () => void library.load(lastGame.id).then((g) => openSaved(g)).catch((e) => setError((e as Error).message)) } : null} onEditor={() => { setWorkspace((w) => w ?? new EditorWorkspace(runtime, registry, platform.customContent?.() ?? null)); setScreen("editor"); }} onPlay={() => setScreen("setup")} onSettings={() => setScreen("settings")} onPacks={() => setScreen("packs")} onDocs={() => setScreen("docs")} onMatches={() => setScreen("matches")} onExit={platform.exit} board={theme.board} hero={(still) => <MenuBoard runtime={runtime} registry={registry} platform={platform} light={theme.board.light} dark={theme.board.dark} animate={settings.menuAnimation} reducedMotion={settings.reducedMotion} fallback={still} />} />}
      {screen === "matches" && (
        <MatchScreen
          runtime={runtime}
          registry={registry}
          platform={platform}
          resources={{ threads: settings.engineThreads, hashMb: settings.engineMemoryMb }}
          onBack={() => setScreen("menu")}
          prepareReview={(c, replay) => {
            if (c.analysis) return;
            analysisArgs.set(c, { reg: registry, session: c.session, books: applicableBooks(registry, c.session), replay, wanted: settings.engineAnalysis });
            attachAnalysisTo(c, settings.analysisEngine);
            // Games the match stopped (move limit, adjudication) have no rules result: review them anyway.
            if (!c.session.state.result) c.startAnalysis();
          }}
          renderGame={(c, o) => (
            <GameScreen
              key={o.key}
              ctl={c}
              settings={settings}
              theme={bTheme}
              onSettings={updateSettings}
              onOpenSettings={() => setSettingsOverlay(true)}
              asset={(id) => registry.get(id)}
              onExit={o.onExit}
              exitLabel={o.exitLabel}
              personOf={o.personOf}
              sidePanel={o.sidePanel}
              notices={[]}
              onRematch={null}
              onSave={null}
              onExport={(kind) => {
                const g = serializeGame(c.session, c.snapshots[0]!, { id: newSaveId(), kind: "finished", createdAt: Date.now(), controllers: {}, seed: "", clock: null, fen: null, annotations: c.annotations });
                const stem = fileStem(`${g.meta.gamemodeName}-match-${new Date().toISOString().slice(0, 10)}`);
                if (kind === "game") downloadText(`${stem}.mcgame.json`, JSON.stringify(g));
                else downloadText(`${stem}.pgn`, exportPgn(c.session, {}, c.annotations), "application/x-chess-pgn");
              }}
              onAnalyseGame={c.analysis ? () => c.startAnalysis() : null}
              dev={null}
              devOpen={false}
              analysisEngines={(() => {
                const a = analysisArgs.get(c);
                if (!a) return undefined;
                const choices = analysisEngineChoices(a.reg, a.session, platform);
                const auto = analysisEngineFor(a.reg, a.session, platform);
                return {
                  choices: choices.map((x) => ({ id: x.id, name: x.name, partial: x.level === "partial" })),
                  auto: auto ? String(auto.engine.name ?? auto.id) : "",
                  current: settings.analysisEngine && choices.some((x) => x.id === settings.analysisEngine) ? settings.analysisEngine : "",
                  onPick: (id: string) => {
                    updateSettings({ analysisEngine: id });
                    attachAnalysisTo(c, id);
                  },
                };
              })()}
            />
          )}
        />
      )}
      {screen === "setup" && <PlaySetup runtime={runtime} registry={registry} initial={config} defaultOptions={settings.lastGameOptions} onStart={(c) => { if (c.options) updateSettings({ lastGameOptions: c.options }); start(c); }} onBack={() => setScreen("menu")} theme={bTheme} platform={platform} />}
      {screen === "playground" && runtime && registry && <PlaygroundSetup runtime={runtime} registry={registry} theme={bTheme} platform={platform} initial={pgConfig} saves={pgSaves} onStart={(c) => startPlayground(c)} onOpenSave={(id) => void library.load(id).then((g) => openPlaygroundSave(g)).catch((e) => setError((e as Error).message))} onBack={() => setScreen("menu")} />}
      {screen === "settings" && <SettingsPanel registry={registry} settings={settings} onChange={updateSettings} onBack={() => setScreen("menu")} />}
      {screen === "packs" && (
        <PacksScreen
          registry={registry}
          onBack={() => setScreen("menu")}
          onToggle={togglePack}
          onExportArchive={platform.customContent ? exportArchive : undefined}
          onImportArchive={platform.customContent ? importArchive : undefined}
          {...(platform.customContent ? { onAi: () => { ensureWorkspace(); aiReturn.current = "packs"; setScreen("ai"); } } : {})}
        />
      )}
      {screen === "ai" && (
        <AiScreen
          runtime={runtime}
          registry={registry}
          workspace={ensureWorkspace()}
          platform={platform}
          settings={settings}
          onSettings={updateSettings}
          initialTab={aiTab}
          onBack={() => { setAiTab("create"); setScreen(aiReturn.current); aiReturn.current = "packs"; }}
          onOpenEditor={(packId, file) => void (async () => { const w = ensureWorkspace(); await w.reload(); await w.open(packId, file); w.view.active = `${packId}/${file}`; setScreen("editor"); })().catch((e) => setError((e as Error).message))}
          onPlay={(gamemode) => {
            const gm = registry.get(gamemode) as { startingBoards?: string[] } | undefined;
            setConfig({ gamemode, startingBoard: gm?.startingBoards?.[0] ?? "", clock: null, params: {}, seed: "", names: {} });
            setScreen("setup");
          }}
        />
      )}
      {screen === "docs" && <DocsScreen docs={docs} onBack={() => setScreen("menu")} />}
      {screen === "game" && ctl && (gameRef.current?.playground && studyRef.current ? (
        <StudyBinder ctl={ctl} tree={studyRef.current}>{(current) => renderGame(playgroundPartsFor(ctl, current))}</StudyBinder>
      ) : renderGame(null))}
      </ErrorBoundary>
      <AiActivity
        hiddenFor={(c) => (c.origin === "ai" ? screen === "ai" : screen === "editor" && !!workspaceRef.current?.view.aiOpen)}
        onOpen={(c) => {
          if (c.origin === "editor") {
            const w = ensureWorkspace();
            w.view.aiOpen = true;
            setScreen("editor");
          } else {
            aiStore.focus = c.packId;
            if (screen !== "ai") aiReturn.current = screen;
            setScreen("ai");
          }
        }}
      />
      {(screen === "game" || screen === "matches") && settingsOverlay && (
        <div className="modal" role="dialog" aria-label="Settings" onPointerDown={(e) => e.target === e.currentTarget && setSettingsOverlay(false)}>
          <SettingsPanel registry={registry} settings={settings} onChange={updateSettings} onBack={() => setSettingsOverlay(false)} inGame />
        </div>
      )}
    </div>
  );
}

/** The lobby chat inside a network game (last messages, connection state and a box to answer). */
function NetChat({ peer }: { peer: LobbyPeer }) {
  const [, force] = useState(0);
  const [text, setText] = useState("");
  useEffect(() => peer.subscribe(() => force((x) => x + 1)), [peer]);
  const lobby = peer.host ? peer.host.view() : peer.guest?.lobby;
  const chat = useChatLines(peer, lobby?.chat ?? []);
  const lines = chat.lines.slice(-4);
  const disconnected = (lobby?.participants ?? []).filter((p) => !p.connected).map((p) => p.profile.name);
  return (
    <div className="net-chat" data-testid="net-chat">
      {disconnected.length > 0 && <div className="notice error small">Disconnected: {disconnected.join(", ")} (reconnecting automatically)</div>}
      {peer.status === "reconnecting" && <div className="notice error small">Connection lost — reconnecting…</div>}
      {peer.status === "taking-over" && <div className="notice warn small">The host left — you are taking over…</div>}
      {peer.status === "ended" && <div className="notice error small">{peer.endReason}</div>}
      {lines.map((l, i) => <div key={i} className={l.system ? "sys small" : "small"}>{l.system ? l.text : <><b>{l.name}</b> {l.text}</>}</div>)}
      <form onSubmit={(e) => { e.preventDefault(); if (!text.trim()) return; if (peer.host) peer.host.say(text); else peer.guest?.chat(text); setText(""); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Chat…" aria-label="Chat" maxLength={500} data-testid="net-chat-input" />
        <button type="button" className="btn-ghost btn-sm" onClick={chat.clear} disabled={!chat.lines.length} title={chat.title} aria-label={chat.title} data-testid="net-chat-clear">🧹</button>
      </form>
    </div>
  );
}
