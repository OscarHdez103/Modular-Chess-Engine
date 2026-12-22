/**
 * Layout checks for screens (2026-12-22): visible controls and texts must not overlap each other
 * and must not stick out of the window. Board drawings (SVG), modal overlays and tooltips are
 * designed to cover things and are left out. Only the part of an element that is actually visible
 * (inside its scrolling containers and the window) counts.
 */
import { expect, type Page } from "@playwright/test";

export interface Overlap {
  a: string;
  b: string;
  area: number;
}

export async function findLayoutProblems(page: Page): Promise<{ overlaps: Overlap[]; outside: string[] }> {
  return page.evaluate(() => {
    const SEL = "button, a[href], input, select, textarea, label, h1, h2, h3, h4, p, summary, .badge, .q-pill, .chip, .status-chip, .eval-chip, .notice, .menu-tile, .an-card-head, .ap-toggle, li";
    type R = { l: number; t: number; r: number; b: number };
    const inter = (x: R, y: R): R => ({ l: Math.max(x.l, y.l), t: Math.max(x.t, y.t), r: Math.min(x.r, y.r), b: Math.min(x.b, y.b) });
    const area = (x: R) => Math.max(0, x.r - x.l) * Math.max(0, x.b - x.t);
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const describe = (e: Element) => {
      const id = (e as HTMLElement).dataset?.testid;
      const text = (e.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
      return `${e.tagName.toLowerCase()}${id ? `[data-testid=${id}]` : ""}${e.className && typeof e.className === "string" ? `.${e.className.split(" ").filter(Boolean).slice(0, 2).join(".")}` : ""} "${text}"`;
    };
    const visibleRect = (e: Element): R | null => {
      // Closed <details>, content-visibility, hidden ancestors.
      const cv = (e as Element & { checkVisibility?: (o: object) => boolean }).checkVisibility;
      if (cv && !cv.call(e, { checkOpacity: true, checkVisibilityCSS: true })) return null;
      const st = getComputedStyle(e);
      if (st.visibility === "hidden" || st.display === "none" || Number(st.opacity) === 0) return null;
      const b = e.getBoundingClientRect();
      let r: R = { l: b.left, t: b.top, r: b.right, b: b.bottom };
      if (area(r) < 4) return null;
      for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
        const ps = getComputedStyle(p);
        if (ps.display === "none" || ps.visibility === "hidden" || Number(ps.opacity) === 0) return null;
        if (ps.overflowX !== "visible" || ps.overflowY !== "visible" || ps.contain.includes("paint")) {
          const pb = p.getBoundingClientRect();
          r = inter(r, { l: pb.left, t: pb.top, r: pb.right, b: pb.bottom });
          if (area(r) < 4) return null;
        }
      }
      return r;
    };
    // Overlays, drawings and decorations that may cover other things on purpose.
    const skip = (e: Element) => !!e.closest("svg, .modal, [role=dialog], [role=tooltip], .tooltip, .drag-ghost, #splash, .eval-tooltip, .eval-chart, .startup-error, .safe-start, .toast, .notices");
    const els = [...document.querySelectorAll(SEL)].filter((e) => !skip(e));
    const items: { e: Element; r: R }[] = [];
    for (const e of els) {
      const r = visibleRect(e);
      if (r) items.push({ e, r });
    }
    const overlaps: { a: string; b: string; area: number }[] = [];
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const A = items[i]!;
        const B = items[j]!;
        if (A.e.contains(B.e) || B.e.contains(A.e)) continue;
        // A label and its own control are one thing.
        if ((A.e as HTMLLabelElement).htmlFor && (A.e as HTMLLabelElement).htmlFor === (B.e as HTMLElement).id) continue;
        const x = inter(A.r, B.r);
        const w = x.r - x.l;
        const h = x.b - x.t;
        if (w > 2 && h > 2 && w * h > 12) overlaps.push({ a: describe(A.e), b: describe(B.e), area: Math.round(w * h) });
      }
    }
    // Controls cut off by the window (horizontally) — scrolling vertically is fine.
    const outside: string[] = [];
    for (const { e } of items) {
      const b = e.getBoundingClientRect();
      if (b.right > vw + 1 || b.left < -1) outside.push(describe(e));
    }
    void vh;
    return { overlaps: overlaps.slice(0, 20), outside: outside.slice(0, 20) };
  });
}

/** Fails with the overlapping elements listed. */
export async function expectCleanLayout(page: Page, screen: string): Promise<void> {
  const p = await findLayoutProblems(page);
  const lines = [...p.overlaps.map((o) => `overlap (${o.area}px²): ${o.a}  ×  ${o.b}`), ...p.outside.map((o) => `outside the window: ${o}`)];
  expect(lines, `${screen}:\n${lines.join("\n")}`).toEqual([]);
}
