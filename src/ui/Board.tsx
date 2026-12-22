/**
 * SVG board for any 2-D grid topology (holes, blocked cells, arbitrary sizes, rotation).
 * Interaction: click-to-move, drag and drop (mouse, pen, touch via pointer events), keyboard
 * cursor, right-click/drag annotations, premoves. Annotations never touch game state.
 */
import { BoardVisuals, FogOverlay, type VisualMode } from "./Visuals.js";
import type { ActiveVisual } from "./controller.js";
import { interactionOf, type InteractionHint } from "./interactions.js";
import { buildPieceLook } from "./indicators.js";
import { CellLayerShape, cellLayers, customCellColor, useCellLayers, type CellLayer } from "./cell-appearance.js";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type KeyboardEvent as RKeyboardEvent } from "react";
import { jumpKeyframes, pieceAnimations, ruleAnimation, ruleKeyOfAction } from "./piece-animation.js";
import type { GameAction } from "../rules/types.js";
import type { GameState } from "../state/types.js";
import type { GameWorld } from "../state/world.js";
import type { GameController } from "./controller.js";
import { PieceShape, type PieceLook, type PieceSet } from "./pieces.js";

export interface BoardTheme {
  light: string;
  dark: string;
  coordinates?: string;
  lastMove: string;
  selected: string;
  check: string;
  legalDot: string;
  capture: string;
  premove: string;
  arrow: string;
  markers: string[];
  hole?: string;
  blocked: string;
  pieceLight?: string;
  pieceDark?: string;
  outline: string;
  /** Image (data URL) drawn over the squares. */
  texture?: string;
  textureOpacity?: number;
  /** Terrain name → image drawn on cells with that terrain. */
  terrain?: Record<string, string>;
}

export interface BoardProps {
  /** Content visuals playing now (particles, highlights, projectiles …) and how much of them to show. */
  visuals?: ActiveVisual[];
  visualMode?: VisualMode;
  visualAsset?: (id: string | undefined) => string | null;
  /** Fog of war for this viewer: cells they cannot see are covered and other players' pieces there are not drawn. */
  fog?: { cells: Set<string>; color?: string; opacity?: number; texture?: string | null } | null;
  /** Pieces this viewer may not see (hidden information), not drawn. */
  hiddenPieces?: Set<string>;
  /** Whose view (indicators visible to the owner only, hidden pieces); null = everyone. */
  viewer?: string | null;
  /** Test mode: hidden pieces are drawn faded. */
  testMode?: boolean;
  controller: GameController;
  world: GameWorld;
  state: GameState;
  theme: BoardTheme;
  pieceSet: PieceSet;
  rotation: number;
  animationMs: number;
  showLegal: boolean;
  showCoordinates: boolean;
  showLastMove: boolean;
  showCheck: boolean;
  arrowColors: string[];
  annotateTouch: boolean;
  /** Extra clickable targets (drops, ability targets). */
  extraTargets?: { cells: Map<string, () => void>; capture?: Set<string> };
  /** Several actions share the destination: ask the user (spec §29). */
  onAmbiguous: (actions: GameAction[], done: (a: GameAction | null) => void) => void;
  /** A premove needs a choice (promotion piece). */
  onPremoveChoice: (actions: GameAction[], done: (choice: string | null) => void) => void;
  lastMove: { from: string | null; to: string | null } | null;
  /** Cells whose piece is drawn faded (real position of a piece shown at its premove target). */
  ghostCells?: Set<string>;
  /** Any piece clicked (own or not) is offered for inspection; null when clicking an empty cell. */
  onInspect?: (pieceId: string | null) => void;
  /** A selection outside the board (reserve piece, ability) is active: the board drops its own. */
  externalSelection?: boolean;
  /** Cell under a piece being dragged in from outside the board (reserve drag-and-drop). */
  externalHover?: string | null;
  /** Opening book continuations drawn as arrows (opening panel). */
  bookArrows?: { from: string; to: string; label: string }[];
  /** Review explanation highlight: cells and arrows of the finding the user points at. */
  insight?: { cells: string[]; arrows: { from: string; to: string; tone?: string }[] } | null;
  /** Engine suggestions drawn as arrows (best first: thicker and more opaque). */
  suggestions?: { from: string; to: string; label: string; kind?: "best" | "candidate" }[];
  /** Move-quality icon on the moved piece (analysis), drawn at the cell's upper-right corner. */
  badge?: { cell: string; symbol: string; color: string; title: string; quality: string } | null;
  /** Lets the host map screen points to cells (drag-and-drop from outside the board). */
  apiRef?: { current: { cellAt(pt: { clientX: number; clientY: number }): string | null; armSecondary?(on: boolean): void } | null };
  /** Special interactions of the selected piece (right-click / long-press targets, its own actions), for hints. */
  onHints?: (hints: InteractionHint[]) => void;
}

const S = 100;

interface Annotation {
  arrows: { from: string; to: string; color: string }[];
  marks: Map<string, string>;
}

export function Board(p: BoardProps) {
  const { world, state, controller: ctl } = p;
  const topo = world.topology;
  const svgRef = useRef<SVGSVGElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ cell: string; x: number; y: number; moved: boolean } | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hoverCell, setHoverCell] = useState<string | null>(null);
  const [notes, setNotes] = useState<Annotation>({ arrows: [], marks: new Map() });
  const rightStart = useRef<{ cell: string; color: string; interact?: boolean } | null>(null);
  /** A pointer gesture (drag or annotation) is in progress: cancelling it is meaningful. */
  const gesture = useRef(false);
  const [rightPreview, setRightPreview] = useState<{ from: string; to: string; color: string } | null>(null);

  // Geometry ---------------------------------------------------------------------------------
  const geo = useMemo(() => {
    const ids = Object.keys(state.board.cells);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const id of ids) {
      const c = topo.coordOf(id);
      if (!c) continue;
      minX = Math.min(minX, c[0]); maxX = Math.max(maxX, c[0]);
      minY = Math.min(minY, c[1]); maxY = Math.max(maxY, c[1]);
    }
    const W = maxX - minX + 1;
    const H = maxY - minY + 1;
    const full = ((p.rotation % 360) + 360) % 360;
    // Orientation changes are shown as a visual rotation of the whole board (pieces turn with
    // it). Only quarter turns of non-square boards change the layout itself.
    const r = full % 180 !== 0 && W !== H ? full : 0;
    const visual = full - r;
    const cols = r % 180 === 0 ? W : H;
    const rows = r % 180 === 0 ? H : W;
    const pos = (id: string): [number, number] => {
      const c = topo.coordOf(id)!;
      const x = c[0] - minX;
      const y = c[1] - minY;
      switch (r) {
        case 90: return [y, x];
        case 180: return [W - 1 - x, y];
        case 270: return [H - 1 - y, W - 1 - x];
        default: return [x, H - 1 - y];
      }
    };
    const byPos = new Map<string, string>();
    for (const id of ids) if (topo.coordOf(id)) byPos.set(pos(id).join(","), id);
    /** Position as seen on screen after the visual rotation (for labels and keyboard navigation). */
    const seen = (id: string): [number, number] => {
      const [c, rr] = pos(id);
      switch (visual) {
        case 90: return [rows - 1 - rr, c];
        case 180: return [cols - 1 - c, rows - 1 - rr];
        case 270: return [rr, cols - 1 - c];
        default: return [c, rr];
      }
    };
    const bySeen = new Map<string, string>();
    for (const id of ids) if (topo.coordOf(id)) bySeen.set(seen(id).join(","), id);
    return { ids, cols, rows, pos, byPos, minX, minY, visual, seen, bySeen };
  }, [state.board.cells, topo, p.rotation]);

  // Accumulated angle so each orientation change animates the short way round.
  const angleRef = useRef<number | null>(null);
  if (angleRef.current === null) angleRef.current = geo.visual;
  else {
    const cur = angleRef.current;
    let d = (((geo.visual - cur) % 360) + 360) % 360;
    if (d > 180) d -= 360;
    angleRef.current = cur + d;
  }
  const angle = angleRef.current;

  const center = (id: string): [number, number] => {
    const [c, r] = geo.pos(id);
    return [c * S + S / 2, r * S + S / 2];
  };

  // Targets ----------------------------------------------------------------------------------
  const sel = selected ?? drag?.cell ?? null;
  const targets = useMemo(() => (sel ? ctl.targetsFrom(sel) : { actions: [] as GameAction[], premove: false }), [sel, ctl, ctl.version]);
  // Custom interactions (content: movement rules' and abilities' `interaction`): secondary-click
  // targets and actions on the piece itself. Ordinary clicks keep their usual targets; a target
  // reachable only through a secondary interaction also takes an ordinary click.
  const pieceAbilities = useMemo(() => (sel && !targets.premove ? ctl.pieceAbilitiesAt(sel) : []), [sel, ctl, ctl.version, targets.premove]);
  const { targetCells, secondaryCells } = useMemo(() => {
    const prim = new Map<string, GameAction[]>();
    const sec = new Map<string, GameAction[]>();
    for (const a of [...targets.actions, ...pieceAbilities]) {
      const input = interactionOf(world, a)?.input;
      if (input === "self") continue;
      const cells = [a.to!, ...(a.candidate?.partners.map((x) => x.from) ?? [])].filter(Boolean) as string[];
      const into = input === "secondary" ? sec : prim;
      if (a.kind === "ability" && !input) continue;
      for (const c of cells) into.set(c, [...(into.get(c) ?? []), a]);
    }
    for (const [c, acts] of sec) if (!prim.has(c)) prim.set(c, acts);
    return { targetCells: prim, secondaryCells: sec };
  }, [targets, pieceAbilities, world]);
  /** Actions started by right-clicking / long-pressing the piece on `cell` itself. */
  const selfActions = (cell: string): GameAction[] => (targets.premove ? [] : ctl.pieceAbilitiesAt(cell).filter((a) => interactionOf(world, a)?.input === "self"));
  const [secondaryArmed, setSecondaryArmed] = useState(false);
  // The selected piece's special interactions, for hints beside the board.
  const hintKey = sel ? `${sel}|${[...secondaryCells.keys()].join(",")}|${selfActions(sel).map((a) => a.key).join(",")}` : "";
  useEffect(() => {
    if (!p.onHints) return;
    if (!sel) return p.onHints([]);
    const seen = new Map<string, InteractionHint>();
    for (const acts of secondaryCells.values()) for (const a of acts) {
      const i = interactionOf(world, a)!;
      const k = `s|${i.label ?? ""}`;
      if (!seen.has(k)) seen.set(k, { input: "secondary", label: i.label ?? "Special move", icon: i.icon, hint: i.hint });
    }
    for (const a of selfActions(sel)) {
      const i = interactionOf(world, a)!;
      seen.set(`self|${a.key}`, { input: "self", label: i.label ?? String(world.snapshot.definitions[a.ability ?? ""]?.name ?? "Use"), icon: i.icon, hint: i.hint, action: a });
    }
    p.onHints([...seen.values()]);
  }, [hintKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setSecondaryArmed(false), [sel]);
  /** Plays one of several actions (asking which when they differ). */
  const playOne = (acts: GameAction[]) => {
    setSelected(null);
    setSecondaryArmed(false);
    if (!acts.length) return false;
    if (acts.length > 1) p.onAmbiguous(acts, (a) => a && ctl.play(a.choices ? { from: a.from!, to: a.to! } : a.key, { player: a.player }));
    else ctl.play(acts[0]!.key, { player: acts[0]!.player });
    return true;
  };
  const longPress = useRef<{ cell: string; timer: ReturnType<typeof setTimeout>; fired: boolean } | null>(null);
  /** Secondary input (right-click or long-press) on a cell: a secondary target of the selection, or the piece's own action. */
  const secondaryAt = (cell: string): boolean => {
    if (selected && secondaryCells.has(cell)) return playOne(secondaryCells.get(cell)!);
    const own = selfActions(cell);
    if (own.length) return playOne(own);
    return false;
  };

  useEffect(() => {
    if (p.externalSelection) setSelected(null);
  }, [p.externalSelection]);

  useEffect(() => {
    // Selection is stale after the position changes (e.g. the opponent moved).
    if (selected && !ctl.targetsFrom(selected).actions.length) setSelected(null);
  }, [ctl.version]); // eslint-disable-line react-hooks/exhaustive-deps

  // Acting -----------------------------------------------------------------------------------
  const perform = (from: string, to: string) => {
    const all = targetCells.get(to) ?? [];
    // An ordinary click plays the ordinary moves; secondary ones only when nothing else goes there.
    const ordinary = all.filter((a) => interactionOf(world, a)?.input !== "secondary");
    const acts = ordinary.length ? ordinary : all;
    if (!ordinary.length && acts.length) return playOne(acts);
    setSelected(null);
    if (!acts.length) return false;
    const owner = state.pieces[state.occupancy[from] ?? ""]?.owner ?? undefined;
    if (targets.premove) {
      const withChoices = acts.filter((a) => a.choices && Object.keys(a.choices).length);
      const a0 = acts[0]!;
      const partners = (a0.candidate?.partners ?? []).map((x) => ({ pieceId: x.pieceId, from: x.from, to: x.to }));
      const queue = (choice?: string) => ctl.queuePremove({ player: owner!, pieceId: a0.piece!, partners, from, to: a0.to!, ...(choice ? { choice } : {}) });
      if (withChoices.length > 1 && !ctl.options.autoQueen) p.onPremoveChoice(withChoices, (c) => c && queue(c));
      else queue();
      return true;
    }
    const groups = new Map<string, GameAction[]>();
    for (const a of acts) {
      const g = a.key.split("=")[0]!;
      groups.set(g, [...(groups.get(g) ?? []), a]);
    }
    if (groups.size > 1) {
      p.onAmbiguous(acts, (a) => a && ctl.play(a.choices ? { from: a.from!, to: a.to! } : a.key, { player: a.player }));
      return true;
    }
    const first = acts[0]!;
    ctl.play(acts.length > 1 ? { from: first.from!, to: first.to! } : first.key, { player: first.player });
    return true;
  };

  /** Pointer → board coordinates (viewBox units), undoing the visual rotation. */
  const svgPoint = (e: { clientX: number; clientY: number }): [number, number] => {
    const rect = svgRef.current!.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * geo.cols * S;
    const y = ((e.clientY - rect.top) / rect.height) * geo.rows * S;
    const cx = (geo.cols * S) / 2;
    const cy = (geo.rows * S) / 2;
    const a = (-geo.visual * Math.PI) / 180;
    return [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)];
  };
  const cellAt = (e: { clientX: number; clientY: number }): string | null => {
    if (!svgRef.current) return null;
    const [x, y] = svgPoint(e);
    if (x < 0 || y < 0 || x >= geo.cols * S || y >= geo.rows * S) return null;
    return geo.byPos.get(`${Math.floor(x / S)},${Math.floor(y / S)}`) ?? null;
  };
  if (p.apiRef) p.apiRef.current = { cellAt, armSecondary: (on) => setSecondaryArmed(on) };
  const markerColor = (e: { shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }) => {
    const colors = p.arrowColors.length ? p.arrowColors : p.theme.markers;
    const i = e.shiftKey ? 1 : e.ctrlKey || e.metaKey ? 2 : e.altKey ? 3 : 0;
    return colors[i] ?? colors[0] ?? p.theme.arrow;
  };

  const click = (cell: string) => {
    const extra = p.extraTargets?.cells.get(cell);
    if (extra) {
      extra();
      setSelected(null);
      return;
    }
    if (secondaryArmed && selected && secondaryCells.has(cell)) return void playOne(secondaryCells.get(cell)!);
    if (selected && targetCells.has(cell) && perform(selected, cell)) return;
    if (selected === cell) return setSelected(null);
    if (ctl.targetsFrom(cell).actions.length) setSelected(cell);
    else setSelected(null);
  };

  const onPointerDown = (e: RPointerEvent<SVGSVGElement>) => {
    gesture.current = true;
    const cell = cellAt(e);
    if (e.button === 2 || (p.annotateTouch && e.pointerType !== "mouse")) {
      // A plain right-click on a secondary target or a piece with its own action uses it
      // (released on the same cell); with a modifier key, or when dragged, it draws as usual.
      const plain = !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && e.button === 2;
      if (cell) {
        rightStart.current = { cell, color: markerColor(e), interact: plain && ((!!selected && secondaryCells.has(cell)) || selfActions(cell).length > 0) };
        // Captured, so a release outside the board still ends the drawing.
        try {
          svgRef.current?.setPointerCapture(e.pointerId);
        } catch {
          /* pointer already gone */
        }
      }
      return;
    }
    if (cell && e.pointerType !== "mouse" && e.button === 0) {
      // Long-press = secondary input on touch screens.
      if (longPress.current) clearTimeout(longPress.current.timer);
      const lp = { cell, fired: false, timer: setTimeout(() => {
        if (longPress.current !== lp) return;
        if ((selected && secondaryCells.has(cell)) || selfActions(cell).length) {
          lp.fired = true;
          setDrag(null);
          secondaryAt(cell);
        }
      }, 550) };
      longPress.current = lp;
    }
    if (e.button !== 0) return;
    setNotes({ arrows: [], marks: new Map() });
    if (!cell) return setSelected(null);
    p.onInspect?.(state.occupancy[cell] ?? null);
    svgRef.current?.setPointerCapture(e.pointerId);
    const extra = p.extraTargets?.cells.get(cell);
    if (extra) return click(cell);
    if (selected && targetCells.has(cell)) return click(cell);
    if (ctl.targetsFrom(cell).actions.length) {
      const [x, y] = svgPoint(e);
      setDrag({ cell, x, y, moved: false });
      if (selected !== cell) setSelected(cell);
      else setSelected(null); // second press on the selected piece toggles it off unless dragged
      return;
    }
    setSelected(null);
  };
  const onPointerMove = (e: RPointerEvent<SVGSVGElement>) => {
    if (longPress.current && cellAt(e) !== longPress.current.cell) {
      clearTimeout(longPress.current.timer);
      longPress.current = null;
    }
    if (rightStart.current) {
      // The button was released where the board did not hear it (another window, a lost capture).
      if (e.pointerType === "mouse" && (e.buttons & 2) === 0) return cancelPointer();
      const cell = cellAt(e);
      if (cell && cell !== rightStart.current.cell) setRightPreview({ from: rightStart.current.cell, to: cell, color: rightStart.current.color });
      else if (!cell) setRightPreview(null);
      return;
    }
    if (!drag) return;
    const [x, y] = svgPoint(e);
    setHoverCell(cellAt(e));
    setDrag({ ...drag, x, y, moved: drag.moved || Math.hypot(x - center(drag.cell)[0], y - center(drag.cell)[1]) > S * 0.2 });
  };
  const onPointerUp = (e: RPointerEvent<SVGSVGElement>) => {
    gesture.current = false;
    if (longPress.current) {
      const lp = longPress.current;
      clearTimeout(lp.timer);
      longPress.current = null;
      if (lp.fired) return setDrag(null);
    }
    if (rightStart.current) {
      const start = rightStart.current;
      rightStart.current = null;
      setRightPreview(null);
      const cell = cellAt(e);
      if (!cell) return;
      if (start.interact && cell === start.cell && secondaryAt(cell)) return;
      setNotes((n) => {
        if (cell === start.cell) {
          const marks = new Map(n.marks);
          if (marks.get(cell) === start.color) marks.delete(cell);
          else marks.set(cell, start.color);
          return { ...n, marks };
        }
        const exists = n.arrows.findIndex((a) => a.from === start.cell && a.to === cell && a.color === start.color);
        const arrows = exists >= 0 ? n.arrows.filter((_, i) => i !== exists) : [...n.arrows.filter((a) => !(a.from === start.cell && a.to === cell)), { from: start.cell, to: cell, color: start.color }];
        return { ...n, arrows };
      });
      return;
    }
    if (!drag) return;
    const d = drag;
    setDrag(null);
    if (!d.moved) {
      if (selected === null && ctl.targetsFrom(d.cell).actions.length) setSelected(d.cell);
      return;
    }
    const cell = cellAt(e);
    if (cell && cell !== d.cell && targetCells.has(cell)) {
      perform(d.cell, cell);
    } else setSelected(d.cell); // invalid drop: piece slides back, stays selected
  };

  /** Ends any pointer gesture without acting (released outside, cancelled, window lost focus). */
  const cancelPointer = () => {
    gesture.current = false;
    if (longPress.current) {
      clearTimeout(longPress.current.timer);
      longPress.current = null;
    }
    if (rightStart.current) {
      rightStart.current = null;
      setRightPreview(null);
    }
    if (drag) {
      const d = drag;
      setDrag(null);
      if (d.moved) setSelected(d.cell);
    }
  };
  useEffect(() => {
    const end = () => gesture.current && cancelPointer();
    const onVisibility = () => document.visibilityState === "hidden" && end();
    window.addEventListener("blur", end);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", end);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  });

  // Cell appearances (terrain, crumbled cells…) from the state this viewer sees; fading in and out.
  const cellLooks = useMemo(() => cellLayers(world, state, p.viewer ?? null), [world, state, state.control.ply, state.history.actions.length, p.viewer]); // eslint-disable-line react-hooks/exhaustive-deps
  const layered = useCellLayers(cellLooks, p.animationMs > 0);
  const layersOf = useMemo(() => {
    const m = new Map<string, { layer: CellLayer; leaving: boolean }[]>();
    for (const l of layered) {
      const list = m.get(l.cell) ?? [];
      list.push(l);
      m.set(l.cell, list);
    }
    return m;
  }, [layered]);

  const onKey = (e: RKeyboardEvent<SVGSVGElement>) => {
    const vRows = geo.visual % 180 === 0 ? geo.rows : geo.cols;
    const cur = cursor ?? selected ?? geo.bySeen.get(`0,${vRows - 1}`) ?? geo.ids[0]!;
    const [c, r] = geo.seen(cur);
    void c;
    void r;
    // Arrow keys are not used on the board: they always step through the moves (game screen).
    if (e.key === "Enter" || e.key === " ") {
      click(cur);
      setCursor(cur);
      e.preventDefault();
    }
    if (e.key === "Escape") {
      setSelected(null);
      setNotes({ arrows: [], marks: new Map() });
    }
  };

  // Rendering --------------------------------------------------------------------------------
  const t = p.theme;
  const currentPlayer = state.control.currentPlayer;
  const checkCells = new Set<string>();
  if (p.showCheck && ctl.live && currentPlayer && !state.result) {
    try {
      if (ctl.session.inCheck(currentPlayer)) for (const k of ctl.session.rules.royalsOf(currentPlayer)) if (k.cell) checkCells.add(k.cell);
    } catch {
      /* no royal concept in this gamemode */
    }
  }
  const premoveCells = new Set(ctl.premoves.flatMap((pm) => [pm.from, pm.to]));
  // The same look as every other piece drawing (indicators, effects, player style), once per render.
  const looks = new Map<string, PieceLook>();
  const lookOf = (pieceId: string): PieceLook => {
    let l = looks.get(pieceId);
    if (!l) looks.set(pieceId, (l = buildPieceLook(ctl.session, state, t, pieceId, p.viewer ?? null, !!p.testMode)));
    return l;
  };
  const coordLabel = (id: string, which: "file" | "rank") => {
    const m = /^([a-z]+)(\d+)$/.exec(id);
    return m ? (which === "file" ? m[1]! : m[2]!) : "";
  };

  // Pieces covered by a premoved piece are drawn first, so the premoved piece is on top.
  const pieces = Object.values(state.pieces)
    .filter((pc) => pc.location === "board" && pc.cell && state.board.cells[pc.cell])
    .sort((a, b) => Number(state.occupancy[a.cell!] === a.id) - Number(state.occupancy[b.cell!] === b.id));
  const animOf = (type: string) => pieceAnimations(world, type, p.animationMs);

  // Per-piece animations (appearance.animations): jumps, fades, appearing and disappearing pieces.
  const pieceEls = useRef(new Map<string, SVGGElement>());
  const lastSeen = useRef<Map<string, { cell: string; type: string; look: PieceLook; at: [number, number] }> | null>(null);
  const [ghosts, setGhosts] = useState<{ id: string; type: string; look: PieceLook; at: [number, number]; style: "fade" | "shrink"; ms: number }[]>([]);
  useLayoutEffect(() => {
    const prev = lastSeen.current;
    const now = new Map(pieces.map((pc) => [pc.id, { cell: pc.cell!, type: pc.type, look: lookOf(pc.id), at: center(pc.cell!) }]));
    lastSeen.current = now;
    if (!prev || p.animationMs <= 0) return;
    const gone: typeof ghosts = [];
    for (const [id, was] of prev) {
      if (now.has(id)) continue;
      const a = animOf(was.type).disappear;
      if (a.style !== "none" && a.durationMs > 0) gone.push({ id, type: was.type, look: was.look, at: was.at, style: a.style, ms: a.durationMs });
    }
    if (gone.length) {
      setGhosts((g) => [...g.filter((x) => !gone.some((y) => y.id === x.id)), ...gone]);
      const ms = Math.max(...gone.map((g) => g.ms));
      setTimeout(() => setGhosts((g) => g.filter((x) => !gone.some((y) => y.id === x.id))), ms + 30);
    }
    for (const [id, cur] of now) {
      const el = pieceEls.current.get(id);
      if (!el || typeof el.animate !== "function") continue;
      const before = prev.get(id);
      const an = animOf(cur.type);
      if (!before) {
        if (an.appear.style === "fade") el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: an.appear.durationMs, easing: "ease-out" });
        else if (an.appear.style === "grow") {
          const [x, y] = [cur.at[0] - S / 2, cur.at[1] - S / 2];
          const at = (k: number) => `translate(${x + (S / 2) * (1 - k)}px, ${y + (S / 2) * (1 - k)}px) scale(${k})`;
          el.animate([{ transform: at(0.2), opacity: 0 }, { transform: at(1), opacity: 1 }], { duration: an.appear.durationMs, easing: "ease-out" });
        }
        continue;
      }
      if (before.cell === cur.cell) continue;
      // The movement rule that made this move may set its own animation.
      const last = state.history.actions.at(-1)?.data as { key?: string; piece?: string | null } | undefined;
      const rk = last?.piece === id ? ruleKeyOfAction(last.key) : undefined;
      const mv = rk ? pieceAnimations(world, cur.type, p.animationMs, ruleAnimation(world, rk)).move : an.move;
      const half = S / 2;
      if (mv.style === "jump") el.animate(jumpKeyframes([before.at[0] - half, before.at[1] - half], [cur.at[0] - half, cur.at[1] - half], S), { duration: mv.durationMs, easing: mv.easing });
      else if (mv.style === "fade") el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: mv.durationMs, easing: "ease-in" });
    }
  });
  return (
    <svg
      ref={svgRef}
      className="board"
      viewBox={`0 0 ${geo.cols * S} ${geo.rows * S}`}
      style={{ maxWidth: "100%", aspectRatio: `${geo.cols} / ${geo.rows}`, touchAction: "none" }}
      tabIndex={0}
      role="grid"
      aria-label="Chess board"
      data-testid="board"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={cancelPointer}
      onLostPointerCapture={() => gesture.current && cancelPointer()}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={onKey}
    >
      <g
        className="board-rot"
        style={{ transform: `rotate(${angle}deg)`, transformOrigin: `${(geo.cols * S) / 2}px ${(geo.rows * S) / 2}px`, transition: p.animationMs > 0 ? "transform 450ms ease-in-out" : "none" }}
      >
      {geo.ids.map((id) => {
        const [c, r] = geo.pos(id);
        const cs = state.board.cells[id]!;
        const co = topo.coordOf(id)!;
        const light = (co[0] - geo.minX + co[1] - geo.minY) % 2 === 1;
        if (!cs.exists) return t.hole ? <rect key={id} x={c * S} y={r * S} width={S} height={S} fill={t.hole} /> : null;
        const fills: string[] = [];
        if (p.showLastMove && p.lastMove && (p.lastMove.from === id || p.lastMove.to === id)) fills.push(t.lastMove);
        if (sel === id) fills.push(t.selected);
        if (premoveCells.has(id)) fills.push(t.premove);
        const mark = notes.marks.get(id);
        const hover = (drag?.moved && hoverCell === id && targetCells.has(id)) || (p.externalHover === id && !!p.extraTargets?.cells.has(id));
        const looks = layersOf.get(id) ?? [];
        const label = looks.filter((l) => !l.leaving && l.layer.label).map((l) => l.layer.label).join(" · ");
        return (
          <g key={id} data-cell={id} role="gridcell" aria-label={`${id}${label ? ` ${label}` : ""}${p.fog?.cells.has(id) ? " fog" : ""}${state.occupancy[id] && !lookOf(state.occupancy[id]!).hidden && !p.hiddenPieces?.has(state.occupancy[id]!) ? ` ${lookOf(state.occupancy[id]!).name ?? lookOf(state.occupancy[id]!).label}` : ""}`}>
            {label && <title>{label}</title>}
            <rect x={c * S} y={r * S} width={S} height={S} fill={customCellColor(cs.color) ?? (light ? t.light : t.dark)} />
            {looks.filter((l) => l.layer.layer === "base").map((l) => <CellLayerShape key={l.layer.key} layer={l.layer} leaving={l.leaving} x={c * S} y={r * S} cell={id} {...(p.visualAsset ? { asset: p.visualAsset } : {})} animationsOn={p.animationMs > 0} />)}
            {cs.terrain && t.terrain?.[cs.terrain] && <image href={t.terrain[cs.terrain]} x={c * S} y={r * S} width={S} height={S} preserveAspectRatio="xMidYMid slice" />}
            {looks.filter((l) => l.layer.layer !== "base").map((l) => <CellLayerShape key={l.layer.key} layer={l.layer} leaving={l.leaving} x={c * S} y={r * S} cell={id} {...(p.visualAsset ? { asset: p.visualAsset } : {})} animationsOn={p.animationMs > 0} />)}
            {cs.blocked && <path d={`M${c * S + 15} ${r * S + 15}l70 70M${c * S + 85} ${r * S + 15}l-70 70`} stroke={t.blocked} strokeWidth={10} />}
            {fills.map((f, i) => <rect key={i} x={c * S} y={r * S} width={S} height={S} fill={f} />)}
            {checkCells.has(id) && <circle cx={c * S + S / 2} cy={r * S + S / 2} r={S * 0.5} fill={`url(#check)`} />}
            {hover && <rect x={c * S + 3} y={r * S + 3} width={S - 6} height={S - 6} fill="none" stroke="rgba(255,255,255,0.75)" strokeWidth={6} />}
            {mark && <rect x={c * S + 4} y={r * S + 4} width={S - 8} height={S - 8} fill="none" stroke={mark} strokeWidth={8} rx={6} />}
            {cursor === id && <rect x={c * S + 3} y={r * S + 3} width={S - 6} height={S - 6} fill="none" stroke="#4aa3ff" strokeWidth={6} strokeDasharray="12 6" />}
          </g>
        );
      })}
      <defs>
        <radialGradient id="check">
          <stop offset="0%" stopColor={t.check} />
          <stop offset="70%" stopColor={t.check} stopOpacity={0.4} />
          <stop offset="100%" stopColor={t.check} stopOpacity={0} />
        </radialGradient>
        <marker id="arrowhead" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3" markerHeight="3" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10z" fill="context-stroke" />
        </marker>
        <marker id="arrowhead-suggest" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3" markerHeight="3" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10z" fill="#2f7fd1" />
        </marker>
      </defs>
      {t.texture && <image href={t.texture} x={0} y={0} width={geo.cols * S} height={geo.rows * S} preserveAspectRatio="xMidYMid slice" opacity={t.textureOpacity ?? 0.35} style={{ pointerEvents: "none", mixBlendMode: "multiply" }} />}
      {p.fog && <FogOverlay cells={geo.ids.filter((id) => p.fog!.cells.has(id) && state.board.cells[id]!.exists)} rect={(id) => { const [c, r] = geo.pos(id); return [c * S, r * S]; }} color={p.fog.color} opacity={p.fog.opacity} texture={p.fog.texture} />}
      {pieces.map((pc) => {
        const lk = lookOf(pc.id);
        if (lk.hidden || p.hiddenPieces?.has(pc.id)) return null; // hidden from this viewer (visibility modifier, fog)
        const dragging = drag?.moved && drag.cell === pc.cell;
        const [cx, cy] = dragging ? [drag!.x, drag!.y] : center(pc.cell!);
        return (
          <g
            key={pc.id}
            data-piece={pc.id}
            data-piece-cell={pc.cell!}
            ref={(el) => {
              if (el) pieceEls.current.set(pc.id, el);
              else pieceEls.current.delete(pc.id);
            }}
            style={{
              transform: `translate(${cx - S / 2}px, ${cy - S / 2}px)`,
              transition: (() => {
                const last = state.history.actions.at(-1)?.data as { key?: string; piece?: string | null } | undefined;
                const rk = last?.piece === pc.id ? ruleKeyOfAction(last.key) : undefined;
                const m = rk ? pieceAnimations(world, pc.type, p.animationMs, ruleAnimation(world, rk)).move : animOf(pc.type).move;
                return dragging || m.style !== "slide" || m.durationMs <= 0 ? "none" : `transform ${m.durationMs}ms ${m.easing}`;
              })(),
              pointerEvents: "none",
            }}
          >
            <g style={{ transform: `rotate(${-angle}deg)`, transformOrigin: `${S / 2}px ${S / 2}px`, transition: p.animationMs > 0 ? "transform 450ms ease-in-out" : "none", opacity: p.ghostCells?.has(pc.cell!) ? 0.35 : 1 }}>
              <PieceShape world={world} look={lk} set={p.pieceSet} />
            </g>
          </g>
        );
      })}
      {ghosts.map((g) => (
        <g key={`ghost-${g.id}`} data-ghost={g.id} style={{ transform: `translate(${g.at[0] - S / 2}px, ${g.at[1] - S / 2}px)`, pointerEvents: "none" }}>
          <g style={{ transformOrigin: `${S / 2}px ${S / 2}px`, animation: `${g.style === "shrink" ? "piece-shrink" : "piece-fade"} ${g.ms}ms ease-in forwards` }}>
            <PieceShape world={world} look={g.look} set={p.pieceSet} />
          </g>
        </g>
      ))}
      {p.showLegal &&
        [...targetCells.keys()].map((id) => {
          const [x, y] = center(id);
          const occupied = state.occupancy[id] !== undefined && targetCells.get(id)!.some((a) => a.captures.length > 0 || a.to !== id);
          const color = targets.premove ? t.premove : occupied ? t.capture : t.legalDot;
          return occupied ? (
            <circle key={`t${id}`} data-target={id} cx={x} cy={y} r={S * 0.44} fill="none" stroke={color} strokeWidth={S * 0.09} />
          ) : (
            <circle key={`t${id}`} data-target={id} cx={x} cy={y} r={S * 0.16} fill={color} />
          );
        })}
      {p.showLegal &&
        [...secondaryCells.keys()].map((id) => {
          const [x, y] = center(id);
          const i = interactionOf(world, secondaryCells.get(id)![0]!);
          return (
            <g key={`s${id}`} data-secondary-target={id} pointerEvents="none" opacity={secondaryArmed ? 1 : 0.85}>
              <circle cx={x + S * 0.3} cy={y - S * 0.3} r={S * 0.17} fill={secondaryArmed ? t.capture : "#fff"} stroke={t.capture} strokeWidth={S * 0.04} />
              <text x={x + S * 0.3} y={y - S * 0.3} dy="0.35em" textAnchor="middle" fontSize={S * 0.2}>{i?.icon ?? "◎"}</text>
            </g>
          );
        })}
      {p.extraTargets &&
        [...p.extraTargets.cells.keys()].map((id) => {
          const [x, y] = center(id);
          return p.extraTargets!.capture?.has(id) ? <circle key={`x${id}`} data-target={id} cx={x} cy={y} r={S * 0.44} fill="none" stroke={t.capture} strokeWidth={S * 0.09} /> : <rect key={`x${id}`} data-target={id} x={x - S * 0.15} y={y - S * 0.15} width={S * 0.3} height={S * 0.3} rx={4} fill={t.legalDot} />;
        })}
      {(p.bookArrows ?? []).filter((a) => state.board.cells[a.from] && state.board.cells[a.to] && a.from !== a.to).map((a, i) => {
        const [x1, y1] = center(a.from);
        const [x2, y2] = center(a.to);
        const len = Math.hypot(x2 - x1, y2 - y1);
        const ex = x2 - ((x2 - x1) / len) * S * 0.3;
        const ey = y2 - ((y2 - y1) / len) * S * 0.3;
        return (
          <line key={`b${i}`} data-book-arrow={`${a.from}-${a.to}`} x1={x1} y1={y1} x2={ex} y2={ey} stroke="#a88865" strokeWidth={S * (i === 0 ? 0.14 : 0.1)} strokeLinecap="round" markerEnd="url(#arrowhead-suggest)" opacity={i === 0 ? 0.8 : 0.5} pointerEvents="none">
            <title>{a.label}</title>
          </line>
        );
      })}
      {p.insight && (
        <g data-testid="insight-overlay" pointerEvents="none">
          {p.insight.cells.filter((c) => state.board.cells[c]).map((c) => {
            const [x, y] = center(c);
            return <rect key={`ic${c}`} data-insight-cell={c} x={x - S * 0.46} y={y - S * 0.46} width={S * 0.92} height={S * 0.92} rx={S * 0.1} fill="rgba(255, 196, 0, 0.18)" stroke="#f0b400" strokeWidth={S * 0.05} />;
          })}
          {p.insight.arrows.filter((a) => state.board.cells[a.from] && state.board.cells[a.to] && a.from !== a.to).map((a, i) => {
            const [x1, y1] = center(a.from);
            const [x2, y2] = center(a.to);
            const len = Math.hypot(x2 - x1, y2 - y1);
            const ex = x2 - ((x2 - x1) / len) * S * 0.3;
            const ey = y2 - ((y2 - y1) / len) * S * 0.3;
            const color = a.tone === "bad" ? "#d63b3b" : a.tone === "info" ? "#2f7fd1" : "#4f9a2f";
            return <line key={`ia${i}`} data-insight-arrow={`${a.from}-${a.to}`} x1={x1} y1={y1} x2={ex} y2={ey} stroke={color} strokeWidth={S * 0.14} strokeLinecap="round" markerEnd="url(#arrowhead-suggest)" opacity={0.8} />;
          })}
        </g>
      )}
      {(p.suggestions ?? []).map((a, i) => {
        if (!state.board.cells[a.from] || !state.board.cells[a.to] || a.from === a.to) return null;
        const [x1, y1] = center(a.from);
        const [x2, y2] = center(a.to);
        const len = Math.hypot(x2 - x1, y2 - y1);
        const ex = x2 - ((x2 - x1) / len) * S * 0.3;
        const ey = y2 - ((y2 - y1) / len) * S * 0.3;
        return (
          <line key={`s${i}`} data-suggestion={`${a.from}-${a.to}`} data-rank={i + 1} data-kind={a.kind ?? "best"} x1={x1} y1={y1} x2={ex} y2={ey} stroke="#2f7fd1" strokeWidth={S * (a.kind === "candidate" ? 0.1 : i === 0 ? 0.2 : 0.13)} strokeDasharray={a.kind === "candidate" ? `${S * 0.18} ${S * 0.12}` : undefined} strokeLinecap="round" markerEnd="url(#arrowhead-suggest)" opacity={a.kind === "candidate" ? 0.55 - i * 0.12 : i === 0 ? 0.85 : 0.45} pointerEvents="none">
            <title>{a.label}</title>
          </line>
        );
      })}
      {[...notes.arrows, ...(rightPreview ? [rightPreview] : [])].map((a, i) => {
        const [x1, y1] = center(a.from);
        const [x2, y2] = center(a.to);
        const len = Math.hypot(x2 - x1, y2 - y1);
        const ex = x2 - ((x2 - x1) / len) * S * 0.3;
        const ey = y2 - ((y2 - y1) / len) * S * 0.3;
        return <line key={`a${i}`} data-arrow={`${a.from}-${a.to}`} x1={x1} y1={y1} x2={ex} y2={ey} stroke={a.color} strokeWidth={S * 0.18} strokeLinecap="round" markerEnd="url(#arrowhead)" opacity={0.85} />;
      })}
      {p.visuals && p.visuals.length > 0 && <BoardVisuals visuals={p.visuals} center={center} asset={p.visualAsset ?? (() => null)} mode={p.visualMode ?? "full"} />}
      </g>
      {p.badge && state.board.cells[p.badge.cell] && (() => {
        const [vc, vr] = geo.seen(p.badge.cell);
        const r = S * 0.2;
        return (
          <g data-quality-badge={p.badge.quality} data-badge-cell={p.badge.cell} pointerEvents="none">
            <title>{p.badge.title}</title>
            <circle cx={vc * S + S - r * 0.9} cy={vr * S + r * 0.9} r={r} fill={p.badge.color} stroke="#fff" strokeWidth={S * 0.03} />
            <text x={vc * S + S - r * 0.9} y={vr * S + r * 0.9} dy="0.35em" textAnchor="middle" fontSize={r * (p.badge.symbol.length > 1 ? 1.05 : 1.35)} fontWeight={800} fill="#fff">{p.badge.symbol}</text>
          </g>
        );
      })()}
      {p.showCoordinates &&
        (() => {
          // Labels go on the first existing square of each row (from the left) and the last existing
          // square of each column (from the bottom), so boards with holes still show every label.
          const rowStart = new Map<number, number>();
          const colEnd = new Map<number, number>();
          for (const id of geo.ids) {
            if (!state.board.cells[id]!.exists) continue;
            const [vc, vr] = geo.seen(id);
            if (!(rowStart.get(vr)! <= vc)) rowStart.set(vr, vc);
            if (!(colEnd.get(vc)! >= vr)) colEnd.set(vc, vr);
          }
          return geo.ids.flatMap((id) => {
          if (!state.board.cells[id]!.exists) return [];
          const [vc, vr] = geo.seen(id);
          const co = topo.coordOf(id)!;
          const light = (co[0] - geo.minX + co[1] - geo.minY) % 2 === 1;
          const fill = t.coordinates ?? (light ? t.dark : t.light);
          const out = [];
          if (rowStart.get(vr) === vc) out.push(<text key={`r${id}`} className="coord" x={vc * S + 6} y={vr * S + 22} fontSize={20} fontWeight={700} fill={fill}>{coordLabel(id, "rank")}</text>);
          if (colEnd.get(vc) === vr) out.push(<text key={`f${id}`} className="coord" x={vc * S + S - 18} y={vr * S + S - 8} fontSize={20} fontWeight={700} fill={fill}>{coordLabel(id, "file")}</text>);
          return out;
          });
        })()}
    </svg>
  );
}

function isLightish(color: string): boolean {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(color.trim());
  if (!m) return /white|ivory|#fff/i.test(color);
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h!, 16));
  return 0.299 * r! + 0.587 * g! + 0.114 * b! > 150;
}
