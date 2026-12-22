/** The play screen: board, player bars, clocks, move history, actions and dialogs (spec §29). */
import { BackButton } from "./BackButton.js";
import { buildPieceLook } from "./indicators.js";
import { DefIcon } from "./DefIcon.js";
import { eloBadge, strengthLabel } from "../engines/bots.js";
import { explainQuality, qualityInfo } from "../engines/quality.js";
import { ReviewExplain, type Highlight } from "./ReviewExplain.js";
import { OpeningCard, SideWidthHandle, usePanelLayout } from "./panels.js";
import { computeLayout, useWindowSize } from "./game-layout.js";
import { OpeningPanel, bookArrows, sansOf, useBookArrows } from "./OpeningPanel.js";
import { OpeningTree } from "../engines/opening-tree.js";
import type { JsonObject } from "../core/json.js";
import type { PositionLines } from "../engines/analysis.js";
import { EvalChart } from "./EvalChart.js";
import type { MoveAnalysis } from "../state/types.js";
import { clearLog, logRecords, logVersion, onLog, type LogLevel } from "../core/log.js";
import { DevPanel, type DevHooks } from "./DevPanel.js";
import { currentSettings } from "../engines/runner.js";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { GameAction } from "../rules/types.js";
import type { GameController } from "./controller.js";
import { Board } from "./Board.js";
import { assetUrlById } from "./assets.js";
import { PieceIcon, type PieceLook } from "./pieces.js";
import type { Settings } from "./settings.js";
import type { BoardTheme } from "./Board.js";
import { effectVisibleTo, visualVisibleTo } from "../networking/view.js";
import { VisualCards } from "./Visuals.js";
import { noticeQueue, type Notice, type NoticeTiming } from "./notices.js";
import { turnActions } from "../state/host.js";
import { hintText, type InteractionHint } from "./interactions.js";

interface DisplayVar {
  scope: "game" | "player" | "piece" | "engine";
  key: string;
  label: string;
  format?: string;
  location?: "playerBar" | "sidebar" | "piece" | "header";
}

export interface GameScreenProps {
  ctl: GameController;
  settings: Settings;
  theme: BoardTheme;
  onSettings: (s: Partial<Settings>) => void;
  onOpenSettings: () => void;
  /** Looks up content definitions not in the game snapshot (assets referenced by icons/avatars). */
  asset: (id: string) => unknown;
  onExit: () => void;
  /** Where the back button goes (default "Menu"; "Editor" for test games, "Lobby" online). */
  exitLabel?: string;
  /** The person on a seat (profile name and avatar), if known; bots are described by their profile. */
  personOf?: (pid: string) => Person | null;
  /** Engines that can analyse this game; "" = automatic. */
  analysisEngines?: AnalysisEngines;
  /** Absent: no "New game" button (network guests). */
  onRematch?: (() => void) | null;
  /** Back to the game setup (keeps its choices). */
  onNewGame?: (() => void) | null;
  /** Offer the rematch during the game too (online hosts restart the game). */
  rematchAnytime?: boolean;
  /** Rematch button label (e.g. "Rematch" in a lobby). */
  rematchLabel?: string;
  /** The random seed this game uses (recorded in saves; shown for reproducibility). */
  seed?: string;
  /** Extra panel in the side bar (lobby chat in network games). */
  sidePanel?: React.ReactNode;
  /** Analysis board: the study tree shown instead of the plain move list. */
  studyView?: React.ReactNode;
  /** Analysis board: its tools card (position, settings, study). */
  analysisTools?: React.ReactNode;
  /** Opening books for the opening panel (default: the analysis service's). */
  books?: JsonObject[];
  notices: Notice[];
  /** Classifies every move of the game with the analysis engine (null when unavailable). */
  onAnalyseGame?: (() => void) | null;
  /** Saves the game under a name (manual save slot). */
  onSave?: ((name: string) => Promise<void>) | null;
  /** Downloads the game: extended format (JSON) or PGN where the gamemode has one. */
  onExport?: ((kind: "game" | "pgn") => void) | null;
  /** Development / test mode hooks (spec §32); the panel starts open for editor test games. */
  dev?: DevHooks | null;
  devOpen?: boolean;
}

type Modal =
  | { kind: "ambiguous"; actions: GameAction[]; done: (a: GameAction | null) => void }
  | { kind: "premoveChoice"; actions: GameAction[]; done: (c: string | null) => void }
  | { kind: "ability"; actions: GameAction[] }
  | { kind: "confirmResign"; player: string }
  | null;

export type { Notice } from "./notices.js";

/** The notice queue on screen: each stays for its reading time from when it appears; nothing is dropped by moves. */
function useNoticeQueue(notices: Notice[], timing: NoticeTiming) {
  const shownAt = useRef(new Map<number, number>());
  const dismissed = useRef(new Set<number>());
  const [, tick] = useState(0);
  const q = noticeQueue(notices, shownAt.current, Date.now(), timing, dismissed.current);
  useEffect(() => {
    if (q.nextChange === null) return;
    const t = setTimeout(() => tick((x) => x + 1), Math.max(50, q.nextChange - Date.now() + 20));
    return () => clearTimeout(t);
  });
  const dismiss = (ids: number[]) => {
    for (const id of ids) dismissed.current.add(id);
    tick((x) => x + 1);
  };
  return { ...q, dismiss };
}

export function GameScreen({ ctl, settings, theme, onSettings, onOpenSettings, asset, onExit, exitLabel, personOf, analysisEngines, onRematch, onNewGame, rematchAnytime, rematchLabel, seed, sidePanel, studyView, analysisTools, books, notices, onAnalyseGame, dev, devOpen, onSave, onExport }: GameScreenProps) {
  const [saving, setSaving] = useState<string | null>(null);
  const noticeQ = useNoticeQueue(notices, settings);
  const [allNotices, setAllNotices] = useState(false);
  const [commenting, setCommenting] = useState(false);
  /** Squares and arrows of the review finding pointed at (cleared when the position changes). */
  const [insightHi, setInsightHi] = useState<Highlight | null>(null);
  useEffect(() => setInsightHi(null), [ctl.activeIndex]);
  const [devShown, setDevShown] = useState(!!devOpen);
  useSyncExternalStore(useCallback((f) => ctl.subscribe(f), [ctl]), () => ctl.version);
  const s = ctl.session;
  const world = s.world;
  const st = ctl.displayState;
  const [modal, setModal] = useState<Modal>(null);
  const [flipped, setFlipped] = useState(false);
  const [drop, setDrop] = useState<{ player: string; type: string } | null>(null);
  /** Reserve piece being dragged onto the board. */
  const [rdrag, setRdrag] = useState<{ player: string; type: string; x: number; y: number; sx: number; sy: number; moved: boolean; wasSelected: boolean; hover: string | null } | null>(null);
  const boardApi = useRef<{ cellAt(pt: { clientX: number; clientY: number }): string | null; armSecondary?(on: boolean): void } | null>(null);
  const [annotate, setAnnotate] = useState(false);
  // A game opened already finished shows no result dialog.
  const [resultSeen, setResultSeen] = useState(() => !!ctl.session.state.result);
  const [inspect, setInspect] = useState<string | null>(null);
  const [turns, setTurns] = useState(0);
  const [moveText, setMoveText] = useState("");
  const [moveError, setMoveError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  /** Board targeting for an ability whose options each point at one cell or piece. */
  const [targeting, setTargeting] = useState<{ name: string; byCell: Map<string, GameAction> } | null>(null);
  const gm = world.gamemode as { display?: { variables?: DisplayVar[]; showPhase?: boolean; showReserves?: boolean; turnActions?: { show?: "auto" | "always" | "never"; label?: string } }; name?: string } | null;

  // Move list follows the live move, or the move being reviewed, without manual scrolling.
  const movesRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const cur = movesRef.current?.querySelector("li.cur button") as HTMLElement | null;
    if (cur && movesRef.current) {
      const list = movesRef.current;
      const top = cur.offsetTop;
      if (top < list.scrollTop || top + cur.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top - list.clientHeight / 2 + cur.offsetHeight / 2;
    } else if (movesRef.current && ctl.viewIndex === null) movesRef.current.scrollTop = movesRef.current.scrollHeight;
  }, [ctl.version, ctl.viewIndex]);

  // Clocks ------------------------------------------------------------------------------------
  useEffect(() => {
    if (!s.clocks.enabled()) return;
    const id = setInterval(() => {
      ctl.tick();
      setTick((x) => x + 1);
    }, 100);
    return () => clearInterval(id);
  }, [ctl, s]);
  void tick;

  // Viewer orientation -------------------------------------------------------------------------
  const order = st.playerOrder;
  const humans = ctl.options.humanPlayers;
  const visible = (p: string) => !ctl.playerDisplay(p).hidden;
  const viewer = settings.autoFlip && st.control.currentPlayer && humans.includes(st.control.currentPlayer) && visible(st.control.currentPlayer) ? st.control.currentPlayer : humans.find(visible) ?? order.find(visible) ?? order[0]!;
  const fwd = st.players[viewer]?.forward ?? [0, 1];
  const base = fwd[1] === -1 ? 180 : fwd[0] === 1 ? 270 : fwd[0] === -1 ? 90 : 0;
  const rotation = (base + settings.boardRotation + (flipped ? 180 : 0) + turns * 90) % 360;
  const aspect = useMemo(() => {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const id of Object.keys(st.board.cells)) {
      const c = world.topology.coordOf(id);
      if (c) (xs.push(c[0]), ys.push(c[1]));
    }
    const w = Math.max(...xs) - Math.min(...xs) + 1;
    const h = Math.max(...ys) - Math.min(...ys) + 1;
    return rotation % 180 !== 0 && w !== h ? h / w : w / h;
  }, [st.board.cells, Object.keys(st.board.cells).length, world, rotation]); // eslint-disable-line react-hooks/exhaustive-deps
  // Hidden players (display.hidden) get no player bar.
  const shown = ctl.shownPlayers;
  const top = shown.filter((p) => p !== viewer);
  const bottom = shown.includes(viewer) ? [viewer] : [];

  // Keyboard shortcuts --------------------------------------------------------------------------
  useEffect(() => {
    if (!settings.keyboardShortcuts) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "f") setFlipped((v) => !v);
      // Holding an arrow repeats: every step shows its position at once (analysis catches up).
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        ctl.step(-1);
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        ctl.step(1);
      }
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const first = e.key === "ArrowUp";
        if (ctl.branch) ctl.viewBranch(first ? 0 : null);
        else ctl.view(first ? 0 : null);
      }
      if (e.key === "Home") ctl.branch ? ctl.viewBranch(0) : ctl.view(0);
      if (e.key === "End") ctl.branch ? ctl.viewBranch(null) : ctl.view(null);
      if (e.key === "Escape" && ctl.branch) ctl.exitBranch();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ctl, settings.keyboardShortcuts]);

  // Escape: closes an open popup first; otherwise opens the settings (always, shortcuts or not).
  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (modal) {
        // Dismiss the open popup (a choice dialog counts as cancelled).
        e.preventDefault();
        if ("done" in modal) (modal.done as (v: null) => void)(null);
        return setModal(null);
      }
      if (st.result && ctl.live && !resultSeen && !devShown) {
        e.preventDefault();
        return setResultSeen(true); // the game-over dialog
      }
      if (document.querySelector(".modal, .ed-float, [role=menu]")) return; // that popup handles Escape
      if (ctl.branch) return;
      e.preventDefault();
      onOpenSettings();
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [ctl, modal, onOpenSettings, st.result, resultSeen, devShown]);

  // One look per piece per render (indicators evaluate expressions).
  const lookCache = new Map<string, PieceLook>();
  const look = (pieceId: string): PieceLook => {
    const hit = lookCache.get(pieceId);
    if (hit) return hit;
    const made = makeLook(pieceId);
    lookCache.set(pieceId, made);
    return made;
  };
  const [hints, setHints] = useState<InteractionHint[]>([]);
  const [armed, setArmed] = useState(false);
  useEffect(() => setArmed(false), [hints]);
  const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  const lookViewer = humans.length === 1 ? humans[0]! : null;
  // Fog of war (visibility rules): drawn for the human at this screen (in hotseat games, for the
  // player to act), from what that player may know; the test mode and finished games show all.
  const fogFor = devShown || st.result ? null : (lookViewer ?? (humans.length > 1 ? (st.control.currentPlayer ?? null) : null));
  const fogRule = ctl.session.rules.fog();
  const fog = useMemo(() => {
    if (!fogFor || !fogRule) return null;
    const vis = ctl.session.rules.visibleCells(fogFor, st);
    if (!vis) return null;
    const cells = new Set(Object.keys(st.board.cells).filter((c) => !vis.has(c)));
    const hidden = new Set(Object.values(st.pieces).filter((p) => p.location === "board" && p.cell && p.owner !== fogFor && cells.has(p.cell)).map((p) => p.id));
    return { cells, hidden, overlay: fogRule.overlay, color: fogRule.color, opacity: fogRule.opacity, texture: fogRule.texture ? assetUrlById((x) => world.snapshot.definitions[x] ?? asset(x), fogRule.texture) : null };
    // The live state is one object changed in place: the ply and the number of actions mark each
    // new position (keyed on the object alone, the fog stayed as it was at the start — the bug).
  }, [st, st.control.ply, st.history.actions.length, st.control.actionsThisTurn, fogFor, fogRule?.sight, fogRule?.distance, fogRule?.overlay]); // eslint-disable-line react-hooks/exhaustive-deps
  // Moves another player made with a piece this viewer cannot see now are not spelled out.
  const maskedMove = (i: number) => {
    if (!fog) return false;
    const rec = ctl.session.state.history.actions[i];
    const d = rec?.data as { piece?: string | null } | undefined;
    return !!rec && rec.player !== fogFor && !!d?.piece && fog.hidden.has(d.piece);
  };
  // Visuals from content: only those this screen's viewer may see.
  useEffect(() => {
    ctl.options.visualFilter = (d) => {
      if (devShown) return true;
      const viewer = lookViewer ?? fogFor;
      if (d.players && viewer && !d.players.includes(viewer)) return false;
      if (!viewer) return true;
      return visualVisibleTo(ctl.session, d, viewer);
    };
  }, [ctl, devShown, lookViewer, fogFor]);
  const visualAsset = (id: string | undefined) => (id ? assetUrlById((x) => world.snapshot.definitions[x] ?? asset(x), id) : null);
  const makeLook = (pieceId: string): PieceLook => buildPieceLook(ctl.session, st, theme, pieceId, lookViewer, devShown);

  // Display variables ---------------------------------------------------------------------------
  const vars = gm?.display?.variables ?? [];
  const fmt = (v: DisplayVar, value: unknown) => (v.format ?? "{value}").replace("{value}", typeof value === "object" ? JSON.stringify(value) : String(value));
  const readVar = (v: DisplayVar, target: string | null) => {
    try {
      return s.readVariable(v.scope as never, v.key, target);
    } catch {
      return "—";
    }
  };

  // Extra targets: drops and ability targets ----------------------------------------------------
  // Exploring a review position: its legal actions are only needed to drop a reserve piece (moves
  // are generated when a piece is picked up) — not computed on every step through the game.
  const legal = ctl.exploring && !drop ? NO_ACTIONS : ctl.legal();
  /** Legal drop squares for a reserve piece type (same validated actions as any other move). */
  const dropTargets = (player: string, type: string) => {
    const cells = new Map<string, () => void>();
    for (const a of legal) {
      if (a.kind !== "drop" || a.player !== player || st.pieces[a.piece!]?.type !== type || cells.has(a.to!)) continue;
      cells.set(a.to!, () => {
        ctl.play(a.key, { player: a.player });
        setDrop(null);
      });
    }
    return cells;
  };
  const extraTargets = useMemo(() => {
    if (targeting) {
      const cells = new Map<string, () => void>();
      for (const [cell, a] of targeting.byCell) cells.set(cell, () => { ctl.play(a.key, { player: a.player }); setTargeting(null); });
      return { cells, capture: new Set(targeting.byCell.keys()) };
    }
    if (!drop) return undefined;
    return { cells: dropTargets(drop.player, drop.type) };
  }, [drop, legal, ctl, st.pieces, targeting]); // eslint-disable-line react-hooks/exhaustive-deps

  const abilities = useMemo(() => {
    const m = new Map<string, GameAction[]>();
    for (const a of legal) if (a.kind === "ability") m.set(a.ability!, [...(m.get(a.ability!) ?? []), a]);
    return m;
  }, [legal]);
  const passAction = legal.find((a) => a.kind === "pass");
  const abilityActor = st.control.currentPlayer && humans.includes(st.control.currentPlayer) && ctl.live && !st.result ? st.control.currentPlayer : null;
  const abilityStatus = abilityActor ? s.abilities.status(abilityActor) : [];

  const moves = ctl.moves;
  const last = ctl.shownMove;
  // Engine assistance: live only where the gamemode permits it; always in analysis mode. User display settings apply.
  const analysisOn = !!ctl.analysis && settings.engineAnalysis;
  const showEval = settings.showEvaluation && !!ctl.analysis && (ctl.analysisMode ? true : ctl.assistance.evaluation && settings.engineAnalysis);
  const showQuality = settings.showMoveQuality && (ctl.analysisMode || (ctl.assistance.moveQuality && analysisOn));
  const showArrows = settings.bestMoveArrows > 0 && !!ctl.analysis && (ctl.analysisMode || (ctl.assistance.suggestions && analysisOn));
  const an = ctl.activeAnalysis;
  const shownLines = an ? an.linesAt(ctl.activeIndex) : null;
  // A definitive (solid) best-move arrow only when the engine clearly prefers one move at a reliable
  // depth; otherwise the top moves are shown as dashed candidates.
  const suggestionArrows = showArrows && shownLines
    ? shownLines.lines.slice(0, shownLines.confident ? 1 : settings.bestMoveArrows).filter((x) => x.from && x.to).map((x, i) => ({ from: x.from!, to: x.to!, kind: shownLines.confident ? ("best" as const) : ("candidate" as const), label: `${i + 1}. ${x.san} (${fmtEval(x.score)}) · depth ${x.depth}` }))
    : [];
  const shownSession = ctl.branch ? ctl.branch.session : s;
  /** Shows absolute position `t` (main line or the open variation). */
  const gotoIndex = (t: number) => {
    const b = ctl.branch;
    if (b && t >= b.from) ctl.viewBranch(t - b.from);
    else ctl.view(t >= ctl.snapshots.length - 1 ? null : t);
  };
  // Opening book panel and arrows (analysis mode).
  const shownBooks = books ?? ctl.analysis?.books ?? EMPTY_BOOKS;
  const openingTree = useMemo(() => OpeningTree.fromBooks(shownBooks), [shownBooks]);
  const [bookArrowsOn, setBookArrowsOn] = useBookArrows();
  const panels = usePanelLayout(ctl.playground ? "modular-chess.layout-playground" : "modular-chess.layout-review");
  const shownPos = ctl.analysisMode && !openingTree.empty && bookArrowsOn ? ctl.shownPosition : null;
  const bookArrowList = shownPos && !panels.layout.collapsed.opening ? bookArrows(shownPos, openingTree.continuations(sansOf(shownPos))) : [];
  const playBook = (line: string[], from: "here" | "previous" | "start") => {
    if (from === "previous") gotoIndex(ctl.activeIndex - 1);
    if (from === "start") gotoIndex(0);
    for (const m of line) if (!ctl.play(m).ok) break;
  };
  /** Explores a line of the review explanation, from the position before or after the shown move. */
  const exploreLine = (from: "before" | "after", line: string[], upto: number) => {
    setInsightHi(null);
    gotoIndex(from === "before" ? ctl.activeIndex - 1 : ctl.activeIndex);
    for (const m of line.slice(0, upto + 1)) if (!ctl.play(m).ok) break;
  };
  const shownRec = shownSession.state.history.actions[ctl.activeIndex - 1];
  const shownQ = showQuality && shownRec?.analysis ? qInfo(shownRec.analysis.quality) : null;
  const badgeCell = typeof (shownRec?.data as { to?: unknown } | undefined)?.to === "string" ? String((shownRec!.data as { to: string }).to) : null;
  const current = st.control.currentPlayer;
  const drawOffer = s.state.control.machine.drawOffer as { by: string } | null | undefined;
  const liveCurrent = s.state.control.currentPlayer;
  const actor = liveCurrent && humans.includes(liveCurrent) && ctl.live ? liveCurrent : null;
  const claim = actor ? s.claimableDraw(actor) : null;
  const pending = s.pendingChoice as { player: string; prompt: string; options: { value: unknown; label: string }[]; kind: string } | null;

  const effectIcon = (effectId: string) => {
    const icon = (world.snapshot.definitions[effectId] as { icon?: string } | undefined)?.icon;
    const url = assetUrlById((x) => world.snapshot.definitions[x] ?? asset(x), icon);
    return url ? <img src={url} alt="" width={14} height={14} /> : icon && !icon.includes(":") && icon.length <= 3 ? icon : "✦";
  };
  const avatarOf = (pid: string) => {
    const defId = st.players[pid]?.definition;
    const d = defId ? (world.snapshot.definitions[defId] as { avatar?: string } | undefined) : undefined;
    return assetUrlById((x) => world.snapshot.definitions[x] ?? asset(x), d?.avatar);
  };
  const playerBar = (pid: string) => {
    const pl = st.players[pid]!;
    const rem = s.clocks.enabled() ? s.clocks.remaining(pid) : null;
    const disp = ctl.playerDisplay(pid);
    const counted = order.filter((o) => o !== pid && ctl.playerDisplay(o).piecesCountAsCaptured !== false);
    const mat = disp.showCapturedPieces === false ? 0 : ctl.material(pid) - Math.max(...counted.map((o) => ctl.material(o)), 0);
    const reserve = Object.values(st.pieces).filter((p) => p.location === "reserve" && (p.heldBy ?? p.owner) === pid);
    const reserveTypes = [...new Set(reserve.map((p) => p.type))];
    const active = current === pid && !st.result;
    return (
      <div className={`player-bar${active ? " active" : ""}`} data-testid={`player-${pid}`} key={pid}>
        {/* Side (colour), then who plays it: icon, name and, for bots, (Elo). */}
        {(() => {
          const sideName = String((world.snapshot.definitions[pl.definition ?? ""] as { name?: string } | undefined)?.name ?? pl.name);
          const given = pl.name !== sideName ? pl.name : null; // a name chosen for this seat
          const bot = ctl.isBot(pid) ? ctl.bots!.seats.get(pid)! : null;
          const who = bot ? null : personOf?.(pid);
          const cur = bot ? currentSettings(s, bot) : null;
          const label = cur ? strengthLabel(cur) : "";
          const elo = !cur ? (who?.elo ?? "") : eloBadge(bot!.engine, cur);
          const name = given ?? (bot ? String(bot.profile.name ?? bot.engine.name ?? "Computer") : who?.name ?? null);
          return (
            <>
              <span className="pside" title={sideName} data-testid={`side-${pid}`}>
                {avatarOf(pid) ? <img className="avatar" src={avatarOf(pid)!} alt="" /> : <span className="swatch" style={{ background: pl.color }} aria-hidden />}
                {disp.showName !== false && <span className="pname">{sideName}</span>}
              </span>
              {disp.showName !== false && name !== null && (bot || who || given) && (
                <span className={`who${bot ? " bot-tag" : ""}${bot && ctl.thinking === pid ? " thinking" : ""}`} data-testid={bot ? `bot-${pid}` : `person-${pid}`} title={bot ? `${String(bot.profile.name ?? "Computer player")}${label ? ` — ${label}` : ""}. ${String(bot.profile.description ?? "")}` : name}>
                  {bot ? (
                    <span className="who-icon"><DefIcon icon={bot.profile.icon ?? bot.engine.icon} lookup={asset} size={28} fallback="🤖" /></span>
                  ) : who?.icon !== undefined ? (
                    <span className="who-icon"><DefIcon icon={who.icon as never} lookup={asset} size={28} fallback="🤖" /></span>
                  ) : who?.avatar ? (
                    <span className="who-icon">{who.avatar.startsWith("data:") ? <img src={who.avatar} alt="" /> : who.avatar}</span>
                  ) : null}
                  <span className="who-name">{name}</span>
                  {elo && <span className="strength-tag" data-testid={`bot-strength-${pid}`}>({elo})</span>}
                  {bot && ctl.thinking === pid ? <span className="dots"> thinking</span> : null}
                </span>
              )}
            </>
          );
        })()}
        {pl.status !== "active" && <span className="status">({pl.status})</span>}
        <span className="captured" aria-label="Captured pieces">
          {ctl.capturedBy(pid).map((p) => <PieceIcon key={p.id} world={world} look={look(p.id)} set={settings.pieceSet} size={20} />)}
          {mat > 0 && <span className="material">+{mat}</span>}
        </span>
        {reserveTypes.length > 0 && (
          <span className="reserve" aria-label="Reserve">
            {reserveTypes.map((t) => {
              const n = reserve.filter((p) => p.type === t).length;
              const sel = drop?.player === pid && drop.type === t;
              const canDrop = ctl.live && dropTargets(pid, t).size > 0;
              return (
                <button
                  key={t}
                  className={`reserve-piece${sel ? " sel" : ""}${canDrop ? " can" : ""}`}
                  data-testid={`reserve-${pid}-${t}`}
                  aria-pressed={sel}
                  aria-label={`${String(world.snapshot.definitions[t]?.name ?? t)} in reserve${n > 1 ? ` (${n})` : ""}`}
                  title={canDrop ? "Drag onto the board, or click then click a square" : "In reserve"}
                  onClick={(e) => {
                    if (e.detail === 0) setDrop(sel ? null : canDrop ? { player: pid, type: t } : null); // keyboard activation
                  }}
                  onPointerDown={(e) => {
                    if (e.button !== 0 || !canDrop) return;
                    e.preventDefault();
                    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                    setInspect(null);
                    setTargeting(null);
                    setDrop({ player: pid, type: t });
                    setRdrag({ player: pid, type: t, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, wasSelected: sel, hover: null });
                  }}
                  onPointerMove={(e) => {
                    if (!rdrag) return;
                    const moved = rdrag.moved || Math.hypot(e.clientX - rdrag.sx, e.clientY - rdrag.sy) > 6;
                    setRdrag({ ...rdrag, x: e.clientX, y: e.clientY, moved, hover: moved ? boardApi.current?.cellAt(e) ?? null : null });
                  }}
                  onPointerUp={(e) => {
                    const d = rdrag;
                    setRdrag(null);
                    if (!d) return;
                    if (!d.moved) {
                      if (d.wasSelected) setDrop(null); // second click toggles the selection off
                      return;
                    }
                    const cell = boardApi.current?.cellAt(e);
                    const go = cell ? dropTargets(d.player, d.type).get(cell) : undefined;
                    if (go) go();
                    // Invalid drop: the piece returns to the reserve and stays selected.
                  }}
                  onPointerCancel={() => setRdrag(null)}
                >
                  <PieceIcon world={world} look={look(reserve.find((p) => p.type === t)!.id)} set={settings.pieceSet} size={30} />
                  {n > 1 && <sub>{n}</sub>}
                </button>
              );
            })}
          </span>
        )}
        {vars.filter((v) => v.scope === "player" && (v.location ?? "playerBar") === "playerBar").map((v) => (
          <span key={v.key} className="pvar" title={v.label}>{v.label}: {fmt(v, readVar(v, pid))}</span>
        ))}
        {pl.effects.length > 0 && <span className="pvar" title="Active effects">✦ {pl.effects.map((e) => String(world.snapshot.definitions[e.effect]?.name ?? e.effect)).join(", ")}</span>}
        {rem !== null && <span className={`clock${active ? " running" : ""}${rem < settings.lowTimeSeconds * 1000 ? " low" : ""}`} data-testid={`clock-${pid}`}>{formatClock(rem, s.clocks)}</span>}
      </div>
    );
  };

  const submitText = () => {
    const txt = moveText.trim();
    if (!txt) return;
    const m = /^([a-z]+\d+)\s*-?\s*([a-z]+\d+)$/.exec(txt);
    const r = ctl.play(m ? { from: m[1]!, to: m[2]! } : txt);
    setMoveError(r.ok ? null : r.error ?? "Illegal move");
    if (r.ok) setMoveText("");
  };

  const preview = ctl.live ? ctl.previewState() : null;
  const inspected = inspect && (preview ?? st).pieces[inspect];
  const iconBtn = (label: string, glyph: string, onClick: () => void, extra: Record<string, unknown> = {}) => (
    <button className="btn-icon" aria-label={label} title={label} onClick={onClick} {...extra}>{glyph}</button>
  );
  // Desktop layout: panel and board sizes from the window (wide screens use the free space).
  const win = useWindowSize();
  const devW = dev && devShown ? Math.min(440, Math.max(300, win.vw * 0.34)) + 14 : 0;
  const layout = computeLayout({ vw: win.vw, vh: win.vh, aspect, boardMax: settings.boardSize, analysis: ctl.analysisMode, userSide: ctl.analysisMode ? panels.layout.width : null, devW, evalW: showEval ? 26 : 0 });
  // Navigation and tools: under the move list in live games; above the panels in analysis (it
  // stays in place while engine lines and explanations change size).
  const toolbarEl = (
        <div className="toolbar">
          <div className="group">
            {iconBtn("First position", "⏮", () => (ctl.branch ? ctl.viewBranch(0) : ctl.view(0)))}
            {iconBtn("Previous move", "◀", () => ctl.step(-1))}
            {iconBtn("Next move", "▶", () => ctl.step(1))}
            {iconBtn(ctl.branch ? "Last move of the variation" : "Live position", "⏭", () => (ctl.branch ? ctl.viewBranch(null) : ctl.view(null)))}
          </div>
          <div className="group">
            {iconBtn("Flip board", "⇅", () => setFlipped((v) => !v), { "data-testid": "flip" })}
            {order.length > 2 && iconBtn("Rotate board 90°", "↻", () => setTurns((v) => (v + 1) % 4), { "data-testid": "rotate" })}
            {iconBtn("Touch annotation mode", "✎", () => setAnnotate((v) => !v), { "aria-pressed": annotate })}
            {dev && iconBtn("Test mode: inspector, event log, why, tools", "🛠", () => setDevShown((v) => !v), { "aria-pressed": devShown, "data-testid": "dev-toggle" })}
            {iconBtn(settings.muted ? "Unmute" : "Mute", settings.muted ? "🔇" : "🔊", () => onSettings({ muted: !settings.muted }), { "aria-pressed": settings.muted })}
            {ctl.bots && !s.state.result && iconBtn(ctl.bots.paused ? "Resume engines" : "Pause engines", ctl.bots.paused ? "▶︎" : "⏸", () => ctl.setBotsPaused(!ctl.bots!.paused), { "data-testid": "pause-bots", "aria-pressed": ctl.bots.paused })}
            {ctl.bots?.paused && !s.state.result && iconBtn("Step: let the engine play one move", "⏯", () => ctl.stepBots(), { "data-testid": "step-bots" })}
            {ctl.bots && humans.length === 0 && !s.state.result && (
              <select className="speed" aria-label="Playback speed" data-testid="bot-speed" value={ctl.bots.minIntervalMs} onChange={(e) => ctl.setBotInterval(Number(e.target.value))}>
                <option value={0}>Fast</option>
                <option value={800}>Normal</option>
                <option value={2000}>Slow</option>
              </select>
            )}
            {s.state.result && onAnalyseGame && iconBtn("Analyse game: evaluate every position and mark every move's quality", "🔍", onAnalyseGame, { "data-testid": "analyse-game" })}
            {ctl.analysisMode && (panels.layout.width !== null || Object.keys(panels.layout.collapsed).length > 0) && iconBtn("Reset panel layout (width and folded cards)", "⟲", panels.reset, { "data-testid": "reset-layout" })}
            {iconBtn("Settings", "⚙", onOpenSettings, { "data-testid": "game-settings" })}
            {iconBtn("Fullscreen", "⛶", () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()))}
          </div>
        </div>
  );
  return (
    <div className={`game${dev && devShown ? " dev-open" : ""}${layout ? " js-layout" : ""}${ctl.analysisMode ? " analysis" : ""}`} data-testid="game-screen" style={{ ["--board-max" as string]: `${settings.boardSize}px`, ["--aspect" as string]: String(aspect), ...(layout ? { ["--side-w" as string]: `${layout.side}px`, ["--board-w" as string]: `${layout.board}px`, paddingRight: layout.rightPad + devW } : {}) }}>
      <div className="game-nav"><BackButton label={exitLabel ?? "Menu"} onClick={onExit} testId="game-exit" /></div>
      <div className="board-col">
        {top.map(playerBar)}
        <div className={`board-wrap${showEval ? " with-eval" : ""}`}>
          {showEval && <EvalBar ctl={ctl} rotation={rotation} />}
          <Board
            suggestions={suggestionArrows}
            insight={insightHi}
            bookArrows={bookArrowList}
            badge={shownQ && badgeCell && shownQ.badge ? { cell: badgeCell, symbol: shownQ.badge, color: shownQ.color, quality: shownQ.name, title: `${shownQ.label}${shownRec!.analysis!.loss ? ` (−${(shownRec!.analysis!.loss / 100).toFixed(2)})` : ""}` } : null}
            controller={ctl}
            viewer={lookViewer}
            testMode={devShown}
            fog={fog && fog.overlay ? { cells: fog.cells, color: fog.color, opacity: fog.opacity, texture: fog.texture } : null}
            hiddenPieces={fog?.hidden}
            visuals={ctl.activeVisuals}
            visualMode={settings.visualEffects === "off" ? "off" : settings.reducedMotion || settings.visualEffects === "calm" ? "calm" : "full"}
            visualAsset={visualAsset}
            world={world}
            state={preview ?? st}
            theme={theme}
            pieceSet={settings.pieceSet}
            rotation={rotation}
            animationMs={settings.reducedMotion ? 0 : settings.animationMs}
            showLegal={settings.showLegalMoves}
            showCoordinates={settings.showCoordinates}
            showLastMove={settings.showLastMove}
            showCheck={settings.showCheck}
            arrowColors={settings.arrowColors}
            annotateTouch={annotate}
            extraTargets={extraTargets}
            lastMove={last && fog && ((last.from && fog.cells.has(last.from)) || (last.to && fog.cells.has(last.to))) ? null : last}
            onAmbiguous={(actions, done) => setModal({ kind: "ambiguous", actions, done })}
            onPremoveChoice={(actions, done) => setModal({ kind: "premoveChoice", actions, done })}
            onInspect={(id) => {
              setInspect(id);
              // Pressing on the board replaces a reserve selection (a drop target press is handled first).
              if (!rdrag) setDrop(null);
            }}
            externalSelection={!!drop || !!targeting}
            externalHover={rdrag?.moved ? rdrag.hover : null}
            apiRef={boardApi}
            onHints={setHints}
          />
          {hints.length > 0 && (
            <div className="interaction-hints" data-testid="interaction-hints">
              {hints.map((h, i) => (
                <button
                  key={i}
                  className={`chip interaction-hint${h.input === "secondary" && armed ? " on" : ""}`}
                  title={hintText(h, coarse)}
                  data-testid={`interaction-${h.input}-${i}`}
                  onClick={() => {
                    if (h.action) return void ctl.play(h.action.key, { player: h.action.player });
                    const on = !armed;
                    setArmed(on);
                    boardApi.current?.armSecondary?.(on);
                  }}
                >
                  {h.icon ? <span aria-hidden>{h.icon} </span> : null}
                  {h.label}
                  <span className="muted small"> — {hintText(h, coarse)}</span>
                </button>
              ))}
            </div>
          )}
          <VisualCards visuals={ctl.activeVisuals} asset={visualAsset} mode={settings.visualEffects === "off" ? "off" : settings.reducedMotion || settings.visualEffects === "calm" ? "calm" : "full"} playerName={(id) => String(st.players[id]?.name ?? id)} onDismiss={(id) => ctl.dismissVisual(id)} />
          {rdrag?.moved && (
            <div className="drag-ghost" style={{ left: rdrag.x, top: rdrag.y }} aria-hidden>
              <PieceIcon world={world} look={look(Object.values(st.pieces).find((p) => p.location === "reserve" && (p.heldBy ?? p.owner) === rdrag.player && p.type === rdrag.type)!.id)} set={settings.pieceSet} size={64} />
            </div>
          )}
        </div>
        {bottom.map(playerBar)}
      </div>

      <aside className={`side${ctl.analysisMode ? " adjustable" : ""}`} aria-label="Game panel">
        {ctl.analysisMode && <SideWidthHandle panels={panels} />}
        <header className="side-head">
          <div className="title">{gm?.name ?? "Game"}</div>
          <div className={`status-chip${s.state.result ? " over" : ""}`} data-testid="status">
            {s.state.result ? describeResult(ctl) : s.state.control.currentPlayer ? (ctl.playerDisplay(s.state.control.currentPlayer).hidden ? "…" : `${ctl.playerName(s.state.control.currentPlayer)} to move`) : ""}
            {gm?.display?.showPhase !== false && !s.state.result && <span className="muted"> · {s.state.control.phase}</span>}
            {ctl.modifications.length > 0 && <span className="badge warn" title={`Changed in test mode (not a regular game):\n${ctl.modifications.join("\n")}`}> modified</span>}
          </div>
          {(() => {
            // Actions of the current turn (control bookkeeping; display.turnActions): Progressive chess and any turn with several actions.
            const cfg = gm?.display?.turnActions;
            const t = turnActions(st);
            const show = cfg?.show ?? "auto";
            if (st.result || !st.control.currentPlayer || show === "never" || (show === "auto" && t.allowed < 2)) return null;
            return (
              <div className="turn-actions" data-testid="turn-actions" data-allowed={t.allowed} data-left={t.left} aria-live="polite" title={`${t.used} used, ${t.left} left`}>
                <span className="muted">{cfg?.label ?? "Moves this turn"}</span>
                <span className="pips" aria-hidden>{Array.from({ length: Math.min(t.allowed, 24) }, (_, i) => <i key={i} className={i < t.used ? "used" : ""} />)}</span>
                <b>{t.left}</b><span className="muted"> of {t.allowed} left</span>
              </div>
            );
          })()}
        </header>
        {noticeQ.shown.length > 0 && (
          <div className="notices" role="status" aria-live="polite" data-testid="notices">
            {[...noticeQ.shown, ...(allNotices ? noticeQ.waiting : [])].map((n) => (
              <div key={n.id} className={`notice ${n.kind ?? "info"}`} data-testid="notice" data-kind={n.kind ?? "info"}>
                <span>{n.title ? <b>{n.title}: </b> : null}{n.text}</span>
                <button className="notice-x" aria-label="Dismiss" title="Dismiss" onClick={() => noticeQ.dismiss([n.id])} data-testid="notice-dismiss">✕</button>
              </div>
            ))}
            {noticeQ.waiting.length > 0 && (
              <div className="notice-more">
                <button className="link small" onClick={() => setAllNotices(!allNotices)} data-testid="notice-more">{allNotices ? "Show fewer" : `+${noticeQ.waiting.length} more`}</button>
                <button className="link small" onClick={() => noticeQ.dismiss([...noticeQ.shown, ...noticeQ.waiting].map((n) => n.id))}>Dismiss all</button>
              </div>
            )}
          </div>
        )}

        {(() => {
          const listEl = (
            <>
        <ol ref={movesRef} className={`moves ${order.length === 2 ? "two" : "multi"}`} data-testid="move-list">
          {moves.length === 0 && !ctl.branch && <li className="muted small empty">No moves yet</li>}
          {ctl.branch && ctl.branch.from === 0 && <BranchLine ctl={ctl} showQuality={showQuality} two={order.length === 2} />}
          {moves.map((m, i) => {
            const an = showQuality ? s.state.history.actions[i]?.analysis : undefined;
            const q = an ? qInfo(an.quality) : null;
            return (
              <Fragment key={i}>
                <li className={!ctl.branch && (ctl.viewIndex === i + 1 || (ctl.viewIndex === null && i === moves.length - 1)) ? "cur" : ""}>
                  {order.length === 2 && i % 2 === 0 ? <span className="num">{Math.floor(i / 2) + 1}.</span> : null}
                  <button onClick={() => ctl.view(i + 1 === moves.length ? null : i + 1)} title={an ? explainQuality(an, m.san) : undefined}>
                    {maskedMove(i) ? "?" : m.san}
                    {q ? <QualityMark q={q} /> : null}
                    {ctl.annotations.has(i + 1) ? <span className="ann-mark" title={ctl.annotations.get(i + 1)}>💬</span> : null}
                  </button>
                </li>
                {ctl.branch && ctl.branch.from === i + 1 && <BranchLine ctl={ctl} showQuality={showQuality} two={order.length === 2} />}
              </Fragment>
            );
          })}
        </ol>
            </>
          );
          const branchEl = (
            <>
        {ctl.branch ? (
          <div className="viewing branch-status" role="status" data-testid="branch-status">
            Exploring a variation — the game is unchanged. <button className="btn-link" data-testid="exit-branch" onClick={() => ctl.exitBranch()}>Back to game</button>
          </div>
        ) : (
          !ctl.live && settings.debug && <div className="viewing" role="status">Viewing an earlier position — the game is unchanged.{ctl.exploring ? " Move a piece to explore a variation." : ""} <button className="btn-link" onClick={() => ctl.view(null)}>Back to {s.state.result || ctl.analysisMode ? "the end" : "live"}</button></div>
        )}
            </>
          );
          const movesEl = <>{listEl}{branchEl}</>;
          const chartEl = (
            <>
        {ctl.analysisMode && ctl.analysis && settings.showEvaluation && moves.length > 0 && (
          <EvalChart
            ctl={ctl}
            firstAtBottom={((rotation % 360) + 360) % 360 < 90 || ((rotation % 360) + 360) % 360 >= 270}
            showQuality={showQuality}
            moveLabel={(i) => {
              const m = moves[i - 1];
              if (!m) return null;
              const san = maskedMove(i - 1) ? "?" : m.san;
              if (order.length === 2) return `${Math.floor((i - 1) / 2) + 1}${(i - 1) % 2 === 0 ? "." : "…"} ${san}`;
              const who = s.state.history.actions[i - 1]?.player;
              return `${i}. ${who ? `${ctl.playerName(who)}: ` : ""}${san}`;
            }}
          />
        )}
            </>
          );
          const engineEl = (
            <>
        {(ctl.analysisMode || (ctl.assistance.suggestions && analysisOn)) && an && settings.showEvaluation && <EngineLines ctl={ctl} lines={shownLines} shownRec={showQuality ? shownRec : undefined} engines={analysisEngines} onHighlight={setInsightHi} onLine={exploreLine} />}
            </>
          );
          if (!ctl.analysisMode) return <>{movesEl}{chartEl}{engineEl}</>;
          // Analysis (review / playground): a few cards — moves with the chart, the engine with the
          // shown move's explanation, the opening, playground tools; two columns on wide screens.
          const movesCard = (
            <section className="an-card an-moves" data-testid="panel-moves">
              {studyView ?? listEl}
              {branchEl}
              {chartEl}
            </section>
          );
          const engineCard = an && settings.showEvaluation ? <section className="an-card an-engine" data-testid="panel-engine">{engineEl}</section> : null;
          const openingCard = !openingTree.empty ? (
            <OpeningCard collapsed={!!panels.layout.collapsed.opening} onToggle={() => panels.toggle("opening", false)} title={ctl.playground ? "Opening explorer" : "Opening"}>
              <OpeningPanel ctl={ctl} tree={openingTree} lines={shownLines} explorer={ctl.playground} arrowsOn={bookArrowsOn} onArrows={setBookArrowsOn} onPlay={playBook} />
            </OpeningCard>
          ) : null;
          return (
            <>
              {toolbarEl}
              <div className={`an-body${layout?.twoCol ? " two" : ""}`} data-testid="analysis-body">
                {layout?.twoCol ? (
                  <>
                    <div className="an-col">{movesCard}{openingCard}{analysisTools}</div>
                    <div className="an-col">{engineCard}</div>
                  </>
                ) : (
                  <>{movesCard}{engineCard}{openingCard}{analysisTools}</>
                )}
              </div>
            </>
          );
        })()}
        {!ctl.analysisMode && toolbarEl}
        <form className="move-input" onSubmit={(e) => { e.preventDefault(); submitText(); }}>
          <input id="move-text" aria-label="Type a move" data-testid="move-input" value={moveText} onChange={(e) => setMoveText(e.target.value)} placeholder="Type a move: e4, Nf3, O-O…" autoComplete="off" />
          <button className="btn-icon" type="submit" aria-label="Play typed move">↵</button>
        </form>
        {moveError && <div className="error small" role="alert">{moveError}</div>}

        {targeting && (
          <div className="notices" role="status" data-testid="targeting">
            {targeting.name}: choose a highlighted target on the board.{" "}
            <button className="btn-link" onClick={() => setTargeting(null)}>Cancel</button>{" "}
            <button className="btn-link" onClick={() => { setModal({ kind: "ability", actions: [...targeting.byCell.values()] }); setTargeting(null); }}>List</button>
          </div>
        )}
        {abilityStatus.length > 0 && (
          <div className="abilities" aria-label="Abilities">
            {abilityStatus.map((a) => {
              const id = a.ability;
              const acts = abilities.get(id) ?? [];
              const def = world.snapshot.definitions[id] as { name?: string; description?: string; icon?: string } | undefined;
              const iconUrl = assetUrlById(asset, def?.icon);
              const why = acts.length ? null : a.cooldownLeft > 0 ? `cooldown: ${a.cooldownLeft} turn${a.cooldownLeft === 1 ? "" : "s"}` : a.usesLeft === 0 ? "no uses left" : !a.affordable ? "cannot pay the cost" : "no valid target now";
              return (
                <button key={`${id}|${a.source}`} className="btn-ability" disabled={!acts.length} title={`${def?.description ?? ""}${why ? ` (${why})` : ""}`} data-testid={`ability-${id}`} onClick={() => {
                  if (acts.length === 1) return void ctl.play(acts[0]!.key, { player: acts[0]!.player });
                  const byCell = boardTargets(acts, st);
                  if (byCell) setTargeting({ name: def?.name ?? id, byCell });
                  else setModal({ kind: "ability", actions: acts });
                }}>
                  {iconUrl ? <img src={iconUrl} alt="" width={18} height={18} /> : <span>{def?.icon && !def.icon.includes(":") ? def.icon : "✦"}</span>} {def?.name ?? id}
                  {a.usesLeft !== null && <span className="badge" title="Uses left">{a.usesLeft}</span>}
                  {a.cooldownLeft > 0 && <span className="badge cd" title="Cooldown (own turns)">⏳{a.cooldownLeft}</span>}
                </button>
              );
            })}
          </div>
        )}

        {drawOffer && !s.state.result && humans.some((h) => h !== drawOffer.by) && (
          <div className="offer" role="status">
            <span>½ {ctl.playerName(drawOffer.by)} offers a draw</span>
            <button className="btn-primary btn-sm" data-testid="accept-draw" onClick={() => ctl.respondToDraw(humans.find((h) => h !== drawOffer.by)!, true)}>Accept</button>
            <button className="btn-secondary btn-sm" onClick={() => ctl.respondToDraw(humans.find((h) => h !== drawOffer.by)!, false)}>Decline</button>
          </div>
        )}
        <div className="game-actions">
          {claim && <button className="btn-primary btn-sm" data-testid="claim-draw" onClick={() => ctl.claimDraw(actor!)}>Claim draw ({claim})</button>}
          {passAction && <button className="btn-secondary btn-sm" onClick={() => ctl.play(passAction.key, { player: passAction.player })}>Pass</button>}
          {actor && !ctl.playground && !s.state.result && !drawOffer && world.gamemode?.drawOffers !== false && <button className="btn-secondary btn-sm" data-testid="offer-draw" onClick={() => ctl.offerDraw(actor)}>½ Offer draw</button>}
          {actor && !ctl.playground && !s.state.result && <button className="btn-danger btn-sm" data-testid="resign" onClick={() => setModal({ kind: "confirmResign", player: actor })}>⚑ Resign</button>}
          {ctl.premoves.length > 0 && <button className="btn-secondary btn-sm" data-testid="cancel-premoves" onClick={() => ctl.cancelPremoves()}>✕ Premoves ({ctl.premoves.length})</button>}
        </div>

        {vars.some((v) => v.scope === "game") && (
          <dl className="vars">
            {vars.filter((v) => v.scope === "game").map((v) => (
              <div key={v.key}><dt>{v.label}</dt><dd>{fmt(v, readVar(v, null))}</dd></div>
            ))}
          </dl>
        )}

        {inspected && inspected.location === "board" && (
          <div className="inspect" data-testid="inspector">
            <PieceIcon world={world} look={look(inspected.id)} set={settings.pieceSet} size={40} />
            <div>
              <div className="title-sm">{world.pieceType(inspected.type).name} <span className="muted">on {inspected.cell}</span></div>
              <div className="muted small">{ctl.playerName(inspected.owner ?? "")} · moved {inspected.moveCount}× · {inspected.captureCount} capture{inspected.captureCount === 1 ? "" : "s"}</div>
              {Object.entries(inspected.vars).map(([k, v]) => <div key={k} className="small">{k}: {JSON.stringify(v)}</div>)}
              {inspected.effects.filter((e) => devShown || effectVisibleTo(world.snapshot.definitions[e.effect] as never, inspected.owner, lookViewer)).map((e) => <div key={e.id} className="small">{effectIcon(e.effect)} {String(world.snapshot.definitions[e.effect]?.name ?? e.effect)}{e.remaining !== null ? ` (${e.remaining})` : ""}</div>)}
            </div>
            <button className="btn-icon close" aria-label="Close inspector" onClick={() => setInspect(null)}>✕</button>
          </div>
        )}

        {/* Comment on the shown position (saved with the game and exported to PGN). */}
        {(() => {
          const idx = ctl.viewIndex ?? s.state.history.actions.length;
          const note = ctl.annotations.get(idx);
          if (ctl.branch) return null;
          return commenting ? (
            <form className="annotate-box" onSubmit={(e) => { e.preventDefault(); ctl.annotate(idx, String(new FormData(e.currentTarget).get("c") ?? "")); setCommenting(false); }}>
              <textarea name="c" defaultValue={note ?? ""} rows={2} placeholder="Comment on this position…" aria-label="Comment" data-testid="annotation-input" autoFocus />
              <div className="row"><button className="btn-primary btn-sm" type="submit" data-testid="annotation-save">Save comment</button><button type="button" className="btn-ghost btn-sm" onClick={() => setCommenting(false)}>Cancel</button></div>
            </form>
          ) : note ? (
            <div className="annotation" data-testid="annotation">💬 {note} <button className="btn-link" onClick={() => setCommenting(true)}>edit</button></div>
          ) : null;
        })()}
        <div className="game-tools" data-testid="game-tools">
          {ctl.undoEnabled && <button className="btn-secondary btn-sm" disabled={!ctl.canUndo} onClick={() => ctl.undo()} data-testid="undo" title="Take back the last move (bots' replies too)">↶ Undo</button>}
          {ctl.undoEnabled && <button className="btn-secondary btn-sm" disabled={!ctl.canRedo} onClick={() => ctl.redo()} data-testid="redo" title="Play the taken-back move again">↷ Redo</button>}
          {!ctl.branch && <button className="btn-secondary btn-sm" onClick={() => setCommenting(true)} data-testid="annotate" title="Comment on the shown position">💬 Comment</button>}
          {onSave && saving === null && <button className="btn-secondary btn-sm" onClick={() => setSaving(`${gm?.name ?? "Game"} ${new Date().toLocaleDateString()}`)} data-testid="save-game">💾 Save</button>}
          {onExport && <button className="btn-secondary btn-sm" onClick={() => onExport("game")} data-testid="export-game" title="Download the game (replay file, works without the packs)">⤓ Export</button>}
          {onExport && s.currentFen() !== null && <button className="btn-secondary btn-sm" onClick={() => onExport("pgn")} data-testid="export-pgn">⤓ PGN</button>}
        </div>
        {seed && !ctl.analysisMode ? <div className="muted small game-seed" data-testid="game-seed" title="Random events of this game come from this seed. Enter it under New game → Advanced to replay them.">Seed: <span className="mono">{seed}</span></div> : null}
        {saving !== null && onSave && (
          <form className="save-box" onSubmit={(e) => { e.preventDefault(); void onSave(saving).then(() => setSaving(null)); }}>
            <input value={saving} onChange={(e) => setSaving(e.target.value)} aria-label="Save name" data-testid="save-name" autoFocus maxLength={120} />
            <button className="btn-primary btn-sm" type="submit" data-testid="save-confirm">Save</button>
            <button className="btn-ghost btn-sm" type="button" onClick={() => setSaving(null)}>Cancel</button>
          </form>
        )}
        {sidePanel}
        <footer className="side-foot">
          {onRematch && (st.result || ctl.analysisMode || rematchAnytime) && <button className="btn-primary btn-sm" onClick={onRematch} data-testid="rematch">{rematchLabel ?? "Rematch"}</button>}
          {onNewGame && <button className="btn-secondary btn-sm" onClick={onNewGame} data-testid="new-game">New game…</button>}
        </footer>
        {settings.debug && <DebugPanel ctl={ctl} />}
      </aside>

      {pending && !st.result && !ctl.isBot(pending.player) && (
        <div className="modal" role="dialog" aria-label={pending.prompt}>
          <div className="modal-box">
            <div>{pending.kind === "transformation" ? "Promote to" : pending.prompt}</div>
            <div className="choices" data-testid="choice-dialog">
              {pending.options.map((o) => (
                <button key={String(o.value)} className="choice" data-testid={`choice-${String(o.value)}`} onClick={() => ctl.resolveChoice(o.value)} title={o.label}>
                  {typeof o.value === "string" && world.snapshot.definitions[o.value]?.kind === "piece" ? <PieceIcon world={world} look={{ type: o.value, color: look(Object.keys(st.pieces)[0]!).color, outline: theme.outline, label: o.label.slice(0, 1), owner: pending.player }} set={settings.pieceSet} size={56} /> : null}
                  <span>{o.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      {dev && devShown && <DevPanel ctl={ctl} hooks={dev} inspected={inspect} onClose={() => setDevShown(false)} />}
      {modal?.kind === "ambiguous" && (
        <Chooser title="Choose the move" options={modal.actions.map((a) => ({ label: s.sanOf(a), value: a }))} onPick={(a) => { modal.done(a); setModal(null); }} />
      )}
      {modal?.kind === "premoveChoice" && (
        <Chooser title="Premove: promote to" options={modal.actions.map((a) => ({ label: Object.values(a.choices ?? {}).map((c) => String(world.snapshot.definitions[c]?.name ?? c)).join(" "), value: Object.values(a.choices ?? {})[0]! }))} onPick={(c) => { modal.done(c); setModal(null); }} />
      )}
      {modal?.kind === "ability" && (
        <Chooser title="Choose targets" options={modal.actions.map((a) => ({ label: describeTargets(a), value: a }))} onPick={(a) => { if (a) ctl.play(a.key, { player: a.player }); setModal(null); }} />
      )}
      {modal?.kind === "confirmResign" && (
        <Chooser title="Resign this game?" options={[{ label: "Resign", value: true }]} onPick={(v) => { if (v) ctl.resign(modal.player); setModal(null); }} />
      )}
      {st.result && ctl.live && !resultSeen && !devShown && !ctl.playground && (
        <div className="modal" role="dialog" aria-label="Game over" data-testid="result-dialog">
          <div className="modal-box">
            <h2>{st.result.status === "drawn" ? "Draw" : st.result.status === "won" ? winnersText(ctl, st.result.winners) : "Game aborted"}</h2>
            <p>by {st.result.reason}</p>
            <div className="choices">
              {onRematch && <button className="btn-primary" onClick={onRematch} data-testid="result-rematch">{rematchLabel ?? "Rematch"}</button>}
              {onNewGame && <button className="btn-secondary" onClick={onNewGame} data-testid="result-new-game">New game…</button>}
              <button className="btn-secondary" onClick={() => setResultSeen(true)}>Review game</button>
              <button className="btn-ghost" onClick={onExit}>{exitLabel ? `Back to ${exitLabel.toLowerCase()}` : "Main menu"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Chooser<T>({ title, options, onPick }: { title: string; options: { label: string; value: T }[]; onPick: (v: T | null) => void }) {
  return (
    <div className="modal" role="dialog" aria-label={title}>
      <div className="modal-box">
        <div>{title}</div>
        <div className="choices">
          {options.map((o, i) => <button key={i} className={/resign/i.test(o.label) ? "btn-danger" : "btn-secondary"} onClick={() => onPick(o.value)}>{o.label}</button>)}
          <button className="btn-ghost" onClick={() => onPick(null)}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

/** Cell → action when every option has exactly one target that is a cell or an on-board piece. */
function boardTargets(acts: GameAction[], st: { pieces: Record<string, { cell: string | null; location: string }> }): Map<string, GameAction> | null {
  const m = new Map<string, GameAction>();
  for (const a of acts) {
    const vals = Object.values(a.targets ?? {});
    if (vals.length !== 1) return null;
    const v = vals[0] as { ref?: string; id?: string } | undefined;
    const cell = v?.ref === "cell" ? v.id : v?.ref === "piece" && st.pieces[v.id!]?.location === "board" ? st.pieces[v.id!]!.cell : null;
    if (!cell || m.has(cell)) return null;
    m.set(cell, a);
  }
  return m.size ? m : null;
}

function describeTargets(a: GameAction): string {
  const t = a.targets ?? {};
  return Object.entries(t).map(([k, v]) => `${k}: ${typeof v === "object" && v && "id" in (v as object) ? (v as { id: string }).id : String(v)}`).join(", ") || a.key;
}

function describeResult(ctl: GameController): string {
  const r = ctl.session.state.result!;
  if (r.status === "drawn") return `draw (${r.reason})`;
  return `${winnersText(ctl, r.winners)} (${r.reason})`;
}

function formatClock(ms: number, clocks: { precision?: () => string }): string {
  const precision = clocks.precision?.() ?? "auto";
  const t = Math.max(0, ms);
  const fraction = precision === "hundredths" || precision === "tenths" || (precision === "auto" && t < 20_000);
  // Whole-second displays round up (a fresh 1-minute clock shows 1:00 until a second has passed).
  const total = fraction ? t : Math.ceil(t / 1000) * 1000;
  const m = Math.floor(total / 60000);
  const sec = Math.floor((total % 60000) / 1000);
  const base = `${m}:${String(sec).padStart(2, "0")}`;
  if (!fraction) return base;
  if (precision === "hundredths") return `${base}.${String(Math.floor((t % 1000) / 10)).padStart(2, "0")}`;
  return `${base}.${Math.floor((t % 1000) / 100)}`;
}

/**
 * Vertical evaluation bar beside the board, for the displayed position, from the first player's
 * view; the first player's share grows from that player's side of the board.
 */
function EvalBar({ ctl, rotation }: { ctl: GameController; rotation: number }) {
  const s = ctl.session;
  const first = s.state.playerOrder[0]!;
  // Same numbers as the engine lines and arrows (deeper search when available).
  const a = ctl.activeAnalysis;
  const L = a?.linesAt(ctl.activeIndex);
  const v = L?.lines[0] && L.toMove ? (L.toMove === first ? L.lines[0].score : -L.lines[0].score) : (a?.evaluationAt(ctl.activeIndex, first) ?? null);
  const firstAtBottom = ((rotation % 360) + 360) % 360 < 90 || ((rotation % 360) + 360) % 360 >= 270;
  const info = ctl.analysisInfo;
  const approx = info?.level === "partial" ? ` Approximate: ${info.engine} does not account for: ${info.approximations.join("; ")}.` : "";
  if (v === null) return <div className={`evalbar pending${firstAtBottom ? "" : " flip"}`} data-testid="evaluation" title={`The analysis engine is evaluating…${approx}`}><span>…</span></div>;
  const mate = Math.abs(v) >= 99_000;
  const pct = mate ? (v > 0 ? 100 : 0) : 50 + 50 * Math.tanh(v / 600);
  const mateIn = Math.max(1, Math.ceil((100_000 - Math.abs(v)) / 2));
  // Short labels that fit the bar: "M3", "+1.2", "12" (large values drop the decimal and sign).
  const text = mate ? `M${mateIn}` : Math.abs(v) >= 1000 ? `${Math.round(Math.abs(v) / 100)}` : `${v >= 0 ? "+" : "−"}${(Math.abs(v) / 100).toFixed(1)}`;
  const full = mate ? `${v > 0 ? "" : "−"}mate in ${mateIn}` : `${v >= 0 ? "+" : "−"}${(Math.abs(v) / 100).toFixed(2)}`;
  return (
    <div className={`evalbar${firstAtBottom ? "" : " flip"}${approx ? " approx" : ""}`} data-testid="evaluation" data-eval={v} title={`${info?.engine ?? "Engine"} evaluation for ${ctl.playerName(first)}: ${approx ? "≈ " : ""}${full}.${approx || " An engine estimate, not a guarantee."}`}>
      <div className="fill" style={{ height: `${pct}%` }} />
      <span className={`${v >= 0 ? "first" : "second"}${text.length >= 4 ? " long" : ""}`}>
        {approx ? <small className="approx-mark">≈</small> : null}
        {text}
      </span>
    </div>
  );
}

const fmtEval = (cp: number) => (Math.abs(cp) >= 99_000 ? `${cp > 0 ? "" : "-"}M${Math.max(1, Math.ceil((100_000 - Math.abs(cp)) / 2))}` : `${cp >= 0 ? "+" : "−"}${(Math.abs(cp) / 100).toFixed(2)}`);

function QualityMark({ q }: { q: NonNullable<ReturnType<typeof qInfo>> }) {
  if (q.symbol) return <span className={`q q-${q.name}`} data-quality={q.name} style={{ color: q.color }}>{q.symbol}</span>;
  if (q.name === "book") return <span className="q q-book" data-quality="book" title="Book move">{q.badge}</span>;
  return null;
}

/** The explored variation, shown under the move it branches from. */
function BranchLine({ ctl, showQuality, two }: { ctl: GameController; showQuality: boolean; two: boolean }) {
  const b = ctl.branch!;
  const cur = b.view ?? b.keys.length;
  return (
    <li className="variation" data-testid="variation">
      <span className="paren">(</span>
      {ctl.branchMoves.map((m) => {
        const ply = b.from + m.index - 1;
        const q = showQuality && m.analysis ? qInfo(m.analysis.quality) : null;
        return (
          <button key={m.index} className={m.index === cur ? "cur" : ""} onClick={() => ctl.viewBranch(m.index)} title={m.analysis ? explainQuality(m.analysis, m.san) : undefined}>
            {two && (ply % 2 === 0 || m.index === 1) ? <span className="num">{Math.floor(ply / 2) + 1}{ply % 2 === 0 ? "." : "…"}</span> : null}
            {m.san}
            {q ? <QualityMark q={q} /> : null}
          </button>
        );
      })}
      <span className="paren">)</span>
      <button className="btn-link close" title="Back to the game" aria-label="Close variation" onClick={() => ctl.exitBranch()}>✕</button>
    </li>
  );
}

/** Top engine lines for the displayed position, progressively deepening, and the reason for the shown move's mark. */
/** Who plays a seat, when known: a profile (name, avatar) or a bot shown by someone else's runner. */
export interface Person {
  name: string;
  avatar?: string;
  /** Definition icon (bots). */
  icon?: unknown;
  /** Shown as "(elo)". */
  elo?: string;
}

export interface AnalysisEngines {
  choices: { id: string; name: string; partial: boolean }[];
  /** Name of the engine chosen automatically. */
  auto: string;
  /** The chosen engine id, "" = automatic. */
  current: string;
  onPick(id: string): void;
}

function EngineLines({ ctl, lines, shownRec, engines, onHighlight, onLine }: { ctl: GameController; lines: PositionLines | null; shownRec?: { player: string | null; data: unknown; analysis?: MoveAnalysis }; engines?: AnalysisEngines; onHighlight?(h: Highlight | null): void; onLine?(from: "before" | "after", moves: string[], upto: number): void }) {
  const a = ctl.activeAnalysis!;
  const info = ctl.analysisInfo;
  const deepening = a.deepening(ctl.activeIndex);
  const st = ctl.displayState;
  const two = st.playerOrder.length === 2;
  const ply = ctl.activeIndex;
  const playLine = (pv: string[], upto: number) => {
    for (const san of pv.slice(0, upto + 1)) if (!ctl.play(san).ok) break;
  };
  const san = String((shownRec?.data as { san?: string } | undefined)?.san ?? "");
  return (
    <section className="engine-lines" data-testid="engine-lines" aria-label="Engine lines">
      <header>
        {engines && engines.choices.length > 1 ? (
          <select className="engine-pick" value={engines.current} onChange={(e) => engines.onPick(e.target.value)} aria-label="Analysis engine" title="Engine used for the evaluation, lines and move marks. Automatic = the strongest engine that understands this game." data-testid="analysis-engine">
            <option value="">Auto ({engines.auto || "none"})</option>
            {engines.choices.map((c) => <option key={c.id} value={c.id}>{c.name}{c.partial ? " (approximate)" : ""}</option>)}
          </select>
        ) : (
          <span className="engine-name">{info?.engine ?? "Engine"}</span>
        )}
        <span className="muted small" data-testid="engine-depth">
          {lines?.terminal ? "game over" : lines?.unavailable ? "no evaluation" : lines ? `depth ${lines.depth}` : "evaluating…"}
          {deepening || (lines && !lines.final) ? <span className="spinner" aria-label="searching deeper" /> : null}
        </span>
      </header>
      {shownRec?.analysis && <ReviewExplain analysis={shownRec.analysis} san={san} explained={explainQuality(shownRec.analysis, san)} onHighlight={onHighlight ?? (() => {})} onLine={onLine ?? (() => {})} />}
      {ctl.analysisError && <div className="muted small warn" title={ctl.analysisError}>Analysis problem — details in the debug log.</div>}
      {lines?.lines.length ? (
        <ol>
          {lines.lines.map((l, i) => {
            const view = l.score;
            return (
              <li key={l.key} data-testid={`engine-line-${i + 1}`} className={i === 0 && lines.confident ? "confident" : ""}>
                <span className={`eval-chip ${view >= 0 ? "pos" : "neg"}`}>{fmtEval(view)}</span>
                <span className="pv">
                  {l.pv.slice(0, 10).map((m, k) => {
                    const p = ply + k;
                    return (
                      <button key={k} className="pv-move" onClick={() => playLine(l.pv, k)} title="Explore this line up to here">
                        {two && (p % 2 === 0 || k === 0) ? <span className="num">{Math.floor(p / 2) + 1}{p % 2 === 0 ? "." : "…"}</span> : null}
                        {m}
                      </button>
                    );
                  })}
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="muted small" data-testid="engine-lines-empty">{lines?.terminal ? `The game is over in this position (${lines.terminal}).` : lines?.unavailable ? `No evaluation: ${lines.unavailable}.` : lines ? "No moves to analyse." : "Waiting for the engine…"}</div>
      )}
      {lines && lines.toMove && lines.lines.length > 0 && <div className="muted tiny">Scores from {ctl.playerName(lines.toMove)}'s view{lines.approximate ? " · approximate" : ""}{lines.confident ? "" : " · no clearly best move yet"}</div>}
    </section>
  );
}

const EMPTY_BOOKS: JsonObject[] = [];
const NO_ACTIONS: GameAction[] = [];

function qInfo(name: string) {
  const q = qualityInfo(name);
  return q ? { ...q, name } : null;
}

/** Debug information (Settings → Debug information): state summary and the structured log. */
function DebugPanel({ ctl }: { ctl: GameController }) {
  useSyncExternalStore(onLog, logVersion);
  const [level, setLevel] = useState<LogLevel>("info");
  const [channel, setChannel] = useState("");
  const s = ctl.session;
  const recs = logRecords(level, channel || undefined).slice(-60).reverse();
  const L = ctl.activeAnalysis?.linesAt(ctl.activeIndex);
  return (
    <details className="debug-panel" data-testid="debug-panel" open>
      <summary>Debug</summary>
      <div className="debug-state">
        ply {s.state.control.ply} · v{s.writer.version} · showing {ctl.branch ? `variation from ${ctl.branch.from}, position ${ctl.activeIndex}` : `position ${ctl.displayedIndex}`}
        {L ? ` · lines depth ${L.depth}${L.final ? "" : " (running)"}${L.confident ? " · confident" : ""}` : ""}
        <div className="mono">{(ctl.branch ? ctl.branch.session : s).currentFen() ?? s.positionKey().slice(0, 100)}</div>
      </div>
      <div className="debug-filters">
        <select aria-label="Log level" value={level} onChange={(e) => setLevel(e.target.value as LogLevel)}>
          <option value="debug">All</option>
          <option value="info">Info</option>
          <option value="warn">Warnings</option>
        </select>
        <select aria-label="Log channel" value={channel} onChange={(e) => setChannel(e.target.value)}>
          <option value="">All channels</option>
          {["analysis", "engine", "bot"].map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <button className="btn-ghost btn-sm" onClick={() => clearLog()}>Clear</button>
      </div>
      <ol className="debug-log mono">
        {recs.length === 0 && <li className="muted">No entries.</li>}
        {recs.map((r, i) => (
          <li key={i} className={`lvl-${r.level}`}>
            <span className="muted">{new Date(r.t).toLocaleTimeString()}</span> <b>{r.channel}</b> {r.message}
          </li>
        ))}
      </ol>
    </details>
  );
}

/** "White won" — hidden players (display.hidden) are not named. */
function winnersText(ctl: GameController, winners: string[]): string {
  const shown = winners.filter((w) => !ctl.playerDisplay(w).hidden);
  return shown.length ? `${shown.map((w) => ctl.playerName(w)).join(", ")} won` : "Game over";
}
