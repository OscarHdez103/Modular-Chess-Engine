/**
 * Dynamic piece appearance: `appearance.indicators` of the piece type and the
 * `appearance` / `visibility` modifiers of active effects, evaluated against a game state.
 */
import type { GameSession } from "../session/session.js";
import type { GameState, PieceInstance } from "../state/types.js";
import type { JsonObject } from "../core/json.js";
import { makeRef } from "../expressions/values.js";
import { log } from "../core/log.js";

export type IndicatorPosition = "center" | "top" | "bottom" | "topLeft" | "topRight" | "bottomLeft" | "bottomRight";

/** One thing drawn on a piece. */
export interface ShownIndicator {
  text?: string;
  asset?: string;
  position: IndicatorPosition;
  size: number;
  shape: "circle" | "square" | "none";
  background: string;
  color: string;
}

/** What effects and indicators change about a piece's look. */
export interface LookExtras {
  indicators: ShownIndicator[];
  tint?: string;
  opacity?: number;
  /** Hidden from this viewer (visibility modifier). */
  hidden?: boolean;
}

interface IndicatorDef {
  text?: unknown;
  asset?: string;
  when?: unknown;
  position?: IndicatorPosition;
  size?: number;
  shape?: ShownIndicator["shape"];
  background?: string;
  color?: string;
  visibleTo?: "all" | "owner";
  preview?: string;
}

const reported = new Set<string>();
/** Logs a content problem once (indicators are evaluated on every render). */
function reportOnce(key: string, message: string): void {
  if (reported.has(key)) return;
  reported.add(key);
  log("content", "warn", message);
}

const shown = (d: IndicatorDef, text: string | undefined, asset: string | undefined): ShownIndicator => ({
  ...(text !== undefined ? { text } : {}),
  ...(asset ? { asset } : {}),
  position: d.position ?? "topRight",
  size: d.size ?? 0.38,
  shape: d.shape ?? (asset && text === undefined ? "none" : "circle"),
  background: d.background ?? "#d63b3b",
  color: d.color ?? "#ffffff",
});

const display = (v: unknown): string | undefined => {
  if (v === null || v === undefined || v === false) return undefined;
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(1);
  if (typeof v === "string" || typeof v === "boolean") return String(v);
  if (typeof v === "object" && v && "id" in v) return String((v as { id: unknown }).id).split("/").pop();
  return JSON.stringify(v);
};

/** Indicator definitions of a piece type (old "badges" are converted to indicators on load). */
export function indicatorDefs(def: JsonObject | undefined): IndicatorDef[] {
  const app = (def?.appearance ?? {}) as { indicators?: IndicatorDef[] };
  return app.indicators ?? [];
}

/** Editor previews (no game): each indicator's preview text, images without a condition. */
export function previewIndicators(def: JsonObject | undefined): ShownIndicator[] {
  return indicatorDefs(def).flatMap((d) => {
    const text = d.preview ?? (typeof d.text === "string" && !d.text.startsWith("$") ? d.text : undefined);
    if (text === undefined && !(d.asset && d.when === undefined)) return [];
    return [shown(d, text, d.asset)];
  });
}

/**
 * The look extras of a piece in `state` seen by `viewer` (null = everyone / spectator).
 * `testMode` shows hidden pieces (faded) instead of hiding them.
 */
export function lookExtras(session: GameSession, state: GameState, piece: PieceInstance, viewer: string | null, testMode = false): LookExtras {
  const world = session.world;
  const out: LookExtras = { indicators: [] };
  const defs = indicatorDefs(world.snapshot.definitions[piece.type] as JsonObject | undefined);
  if (defs.length) {
    const ev = world.evaluator(state, { purity: "pure" });
    const owner = piece.owner ? makeRef("player", piece.owner) : null;
    const bindings = { state: makeRef("state", "state"), params: state.params, piece: makeRef("piece", piece.id), owner, player: owner };
    defs.forEach((d, i) => {
      if (d.visibleTo === "owner" && viewer && piece.owner !== viewer) return;
      try {
        if (d.when !== undefined && ev.evaluate(world.expandCondition(d.when as never), bindings as never) !== true) return;
        const text = d.text === undefined ? undefined : display(ev.evaluate(d.text as never, bindings as never));
        if (text === undefined && !d.asset) return;
        out.indicators.push(shown(d, text, d.asset));
      } catch (e) {
        reportOnce(`${piece.type}#${i}`, `${piece.type}: appearance indicator ${i + 1} failed: ${(e as Error).message}`);
      }
    });
  }
  try {
    for (const m of session.effects.pieceModifiers(piece)) {
      if (m.type === "appearance") {
        if (typeof m.tint === "string") out.tint = m.tint;
        if (typeof m.opacity === "number") out.opacity = m.opacity;
        if (typeof m.overlay === "string") {
          const isAsset = /^[a-z0-9_-]+:asset\//.test(m.overlay);
          out.indicators.push(shown({ position: "center", size: 0.55, shape: "none" }, isAsset ? undefined : m.overlay, isAsset ? m.overlay : undefined));
        }
        if (typeof m.badge === "string") out.indicators.push(shown({ position: "bottomRight", size: 0.34 }, m.badge, undefined));
      }
      if (m.type === "visibility") {
        const from = (m.hiddenFrom as string | undefined) ?? "opponents";
        const hide = from === "everyone" || (viewer !== null && piece.owner !== viewer);
        if (hide) {
          if (testMode) out.opacity = 0.35;
          else out.hidden = true;
        }
      }
    }
  } catch (e) {
    reportOnce(`${piece.type}#effects`, `${piece.type}: effect appearance failed: ${(e as Error).message}`);
  }
  return out;
}

/** Theme colours a look needs (subset of the board theme). */
export interface LookTheme {
  outline: string;
  pieceLight?: string;
  pieceDark?: string;
}

function isLightish(color: string): boolean {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(color.trim());
  if (!m) return /white|ivory|#fff/i.test(color);
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h!, 16));
  return 0.299 * r! + 0.587 * g! + 0.114 * b! > 150;
}

/**
 * The complete look of a piece in `state` — base colours, the owner's player definition (piece
 * style), indicators and effect looks — shared by the board and every piece icon, so they always
 * agree (they used to be built separately, and the board had no indicators).
 */
export function buildPieceLook(session: GameSession, state: GameState, theme: LookTheme, pieceId: string, viewer: string | null, testMode = false): import("./pieces.js").PieceLook {
  const pc = state.pieces[pieceId]!;
  const owner = pc.owner ? state.players[pc.owner] : undefined;
  const order = state.playerOrder.indexOf(pc.owner ?? "");
  const base = pc.color ?? owner?.pieceColor ?? "#888888";
  const color = order === 0 && theme.pieceLight && isLightish(base) ? theme.pieceLight : order === 1 && theme.pieceDark && !isLightish(base) ? theme.pieceDark : base;
  const type = session.world.pieceType(pc.type);
  const x = lookExtras(session, state, pc, viewer, testMode);
  return { type: pc.type, color, outline: theme.outline, label: type.symbol || type.name.slice(0, 1), name: `${owner?.name ?? ""} ${String(type.name ?? pc.type)}`.trim(), owner: pc.owner, player: owner?.definition ?? null, indicators: x.indicators, tint: x.tint, opacity: x.opacity, hidden: x.hidden };
}
