/**
 * Desktop layout of the game screen (2026-12-22, round 2): how wide the side panel is, how big the
 * board, and where the group sits. Wide screens give the analysis panel the free space (two
 * columns when there is room) instead of leaving it empty at both sides. The group is centred for
 * the default width; when the user resizes the panel (dragging its left edge), its right edge stays
 * where it is and the panel grows to the left — never in both directions at once.
 * Phones and narrow windows (≤ 900 px) use the stacked CSS layout instead (null).
 */
import { useEffect, useState } from "react";

export interface LayoutInput {
  vw: number;
  vh: number;
  /** Board width / height. */
  aspect: number;
  /** Largest board the user allows (settings, px). */
  boardMax: number;
  analysis: boolean;
  /** Width chosen by the user (dragging), or null for the default. */
  userSide: number | null;
  /** Test-mode panel on the right (px, 0 if closed). */
  devW: number;
  /** Evaluation bar beside the board (px, 0 if none). */
  evalW: number;
}

export interface GameLayout {
  side: number;
  board: number;
  /** Space kept on the right of the side panel. */
  rightPad: number;
  /** Analysis panel in two columns. */
  twoCol: boolean;
}

export const NARROW = 900;
const APP_PAD = 28;
const NAV = 110;
const GAP = 14;
const BAR = 40;
export const TWO_COLUMNS = 640;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function computeLayout(i: LayoutInput): GameLayout | null {
  if (i.vw <= NARROW) return null;
  const usable = i.vw - APP_PAD - i.devW;
  const byHeight = Math.max(160, Math.min(i.boardMax, (i.vh - APP_PAD - 2 * BAR - 12) * i.aspect));
  // Free space next to a full-size board, keeping a small margin on both sides.
  const room = usable - NAV - byHeight - i.evalW - GAP - 48;
  const def = i.analysis ? (room >= TWO_COLUMNS + 40 ? Math.min(room, 860) : clamp(room, 320, 480)) : clamp(room, 300, 420);
  const maxSide = Math.max(300, usable - NAV - GAP - i.evalW - 240);
  const side = Math.round(clamp(i.userSide ?? def, 300, maxSide));
  const fit = (s: number, pad = 0) => Math.max(160, Math.min(byHeight, usable - pad - NAV - GAP - s - i.evalW));
  // Centred for the default width; the right edge stays put when the user resizes (the board and
  // the left margin give way instead).
  const defTotal = NAV + fit(def) + i.evalW + GAP + def;
  const rightPad = Math.floor(Math.max(0, (usable - defTotal) / 2));
  const board = Math.floor(fit(side, rightPad));
  return { side, board, rightPad, twoCol: i.analysis && side >= TWO_COLUMNS };
}

export function useWindowSize(): { vw: number; vh: number } {
  const get = () => ({ vw: typeof window === "undefined" ? 1280 : window.innerWidth, vh: typeof window === "undefined" ? 800 : window.innerHeight });
  const [size, setSize] = useState(get);
  useEffect(() => {
    const on = () => setSize(get());
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return size;
}
