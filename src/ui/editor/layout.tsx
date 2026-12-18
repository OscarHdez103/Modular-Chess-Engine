/**
 * Resizable editor panels (Phase 7B fixes): the content tree, the properties column, the bottom
 * tools and the AI panel have draggable dividers (double-click: back to automatic), sizes are kept
 * between sessions, and "Reset layout" returns to the automatic defaults. Sizes are clamped so the
 * document area always keeps room, also when the window shrinks.
 */
import { useCallback, useEffect, useState, type CSSProperties, type PointerEvent as RPointerEvent } from "react";

export interface EditorLayout {
  tree?: number;
  side?: number;
  ai?: number;
  bottom?: number;
  /** Panels hidden by the user (they stay mounted: their state and work go on). */
  hidden?: Partial<Record<HideablePanel, boolean>>;
  /** The AI panel is open. */
  aiOpen?: boolean;
}

export type HideablePanel = "tree" | "side" | "bottom";

const KEY = "modular-chess.editor-layout";
export const LAYOUT_LIMITS = { tree: [160, 560], side: [180, 600], ai: [260, 760], bottom: [80, 900] } as const;

function load(): EditorLayout {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "{}") as EditorLayout;
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

export function useEditorLayout() {
  const [layout, setLayout] = useState<EditorLayout>(load);
  const update = useCallback((f: (n: EditorLayout) => void) => {
    setLayout((cur) => {
      const n: EditorLayout = { ...cur, hidden: { ...cur.hidden } };
      f(n);
      if (n.hidden && !Object.values(n.hidden).some(Boolean)) delete n.hidden;
      if (!n.aiOpen) delete n.aiOpen;
      try {
        globalThis.localStorage?.setItem(KEY, JSON.stringify(n));
      } catch {
        /* storage unavailable: the layout lasts for this session */
      }
      return n;
    });
  }, []);
  const set = useCallback(
    (k: "tree" | "side" | "ai" | "bottom", v: number | undefined) =>
      update((n) => {
        if (v === undefined) delete n[k];
        else n[k] = Math.round(Math.min(LAYOUT_LIMITS[k][1], Math.max(LAYOUT_LIMITS[k][0], v)));
      }),
    [update],
  );
  /** Hides or shows a panel; its size is kept for when it comes back. */
  const setHidden = useCallback((p: HideablePanel, hide: boolean) => update((n) => void (n.hidden = { ...n.hidden, [p]: hide })), [update]);
  const setAiOpen = useCallback((open: boolean) => update((n) => void (n.aiOpen = open)), [update]);
  const reset = useCallback(() => {
    setLayout({});
    try {
      globalThis.localStorage?.removeItem(KEY);
    } catch {
      /* ignore */
    }
  }, []);
  // CSS variables: only the panels the user sized; the others keep the automatic sizes.
  const style: CSSProperties = {};
  const v = style as Record<string, string>;
  if (layout.tree) v["--ed-tree-w"] = `${layout.tree}px`;
  if (layout.side) v["--ed-side-w"] = `${layout.side}px`;
  if (layout.ai) v["--ed-ai-w"] = `${layout.ai}px`;
  if (layout.bottom) v["--ed-bottom-h"] = `${layout.bottom}px`;
  const hidden = layout.hidden ?? {};
  const ai = !!layout.aiOpen;
  // Columns: hidden panels take no room; the automatic sizes are a little smaller beside the AI panel.
  v.gridTemplateColumns = [
    hidden.tree ? "0px" : `clamp(160px, var(--ed-tree-w, ${ai ? 240 : 270}px), ${ai ? 28 : 32}vw)`,
    "minmax(300px, 1fr)",
    hidden.side ? "0px" : `clamp(180px, var(--ed-side-w, ${ai ? 260 : 290}px), ${ai ? 26 : 34}vw)`,
    ...(ai ? ["clamp(260px, var(--ed-ai-w, 360px), 40vw)"] : []),
  ].join(" ");
  return { layout, set, setHidden, setAiOpen, hidden, aiOpen: ai, reset, style, custom: Object.keys(layout).length > 0 };
}

/**
 * A divider on one edge of a panel. Dragging sizes the panel (measured from its current size);
 * double-click returns that panel to its automatic size; arrow keys nudge it.
 */
export function Splitter({ edge, panel, label, onSize, onReset }: { edge: "left" | "right" | "top"; panel: string; label: string; onSize: (px: number) => void; onReset: () => void }) {
  const [drag, setDrag] = useState<{ start: number; size: number } | null>(null);
  const measure = (el: HTMLElement) => {
    const box = el.parentElement!.getBoundingClientRect();
    return edge === "top" ? box.height : box.width;
  };
  const down = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ start: edge === "top" ? e.clientY : e.clientX, size: measure(e.currentTarget) });
  };
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const pos = edge === "top" ? e.clientY : e.clientX;
    const delta = edge === "right" ? pos - drag.start : drag.start - pos;
    onSize(drag.size + delta);
  };
  useEffect(() => {
    if (!drag) return;
    document.body.classList.add("resizing");
    return () => document.body.classList.remove("resizing");
  }, [drag]);
  return (
    <div
      className={`ed-split ed-split-${edge}${drag ? " dragging" : ""}`}
      role="separator"
      aria-orientation={edge === "top" ? "horizontal" : "vertical"}
      aria-label={`Resize ${label}`}
      title={`Drag to resize ${label} · double-click: automatic size`}
      tabIndex={0}
      data-testid={`ed-split-${panel}`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => setDrag(null)}
      onPointerCancel={() => setDrag(null)}
      onLostPointerCapture={() => setDrag(null)}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 10;
        const grow = edge === "right" ? "ArrowRight" : edge === "left" ? "ArrowLeft" : "ArrowUp";
        const shrink = edge === "right" ? "ArrowLeft" : edge === "left" ? "ArrowRight" : "ArrowDown";
        if (e.key !== grow && e.key !== shrink) return;
        e.preventDefault();
        onSize(measure(e.currentTarget) + (e.key === grow ? step : -step));
      }}
    />
  );
}
