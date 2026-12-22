/**
 * Adjustable analysis panel (review and playground): the side panel's width (drag its left edge;
 * double-click or Reset layout for the automatic width) and collapsed cards are remembered per
 * screen kind (localStorage). Few cards on purpose: moves with the evaluation chart, the engine
 * with the explanation, the opening, and the analysis board's tools.
 */
import { useCallback, useEffect, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";

interface Layout {
  collapsed: Record<string, boolean>;
  heights: Record<string, number>;
  width: number | null;
}

const EMPTY: Layout = { collapsed: {}, heights: {}, width: null };

function read(key: string): Layout {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<Layout> | null;
    return v ? { collapsed: v.collapsed ?? {}, heights: v.heights ?? {}, width: typeof v.width === "number" ? v.width : null } : EMPTY;
  } catch {
    return EMPTY;
  }
}

export function usePanelLayout(storageKey: string) {
  const [layout, setLayout] = useState<Layout>(() => read(storageKey));
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(layout));
    } catch {
      /* storage unavailable: the layout lasts for this visit */
    }
  }, [storageKey, layout]);
  const toggle = useCallback((id: string, def: boolean) => setLayout((l) => ({ ...l, collapsed: { ...l.collapsed, [id]: !(l.collapsed[id] ?? def) } })), []);
  const setHeight = useCallback((id: string, h: number | null) => setLayout((l) => {
    const heights = { ...l.heights };
    if (h === null) delete heights[id];
    else heights[id] = Math.round(Math.max(60, Math.min(h, Math.max(200, window.innerHeight * 0.85))));
    return { ...l, heights };
  }), []);
  const setWidth = useCallback((w: number | null) => setLayout((l) => ({ ...l, width: w === null ? null : Math.round(Math.max(240, Math.min(w, Math.max(320, window.innerWidth * 0.55)))) })), []);
  const reset = useCallback(() => setLayout(EMPTY), []);
  return { layout, toggle, setHeight, setWidth, reset };
}

export type PanelLayout = ReturnType<typeof usePanelLayout>;

/** A drag handle on one edge that reports the new size of its parent box. */
function Handle({ axis, onSize, onReset, label, testid }: { axis: "x" | "y"; onSize(px: number): void; onReset(): void; label: string; testid: string }) {
  const [drag, setDrag] = useState<{ start: number; size: number } | null>(null);
  const measure = (el: HTMLElement) => {
    const box = el.parentElement!.getBoundingClientRect();
    return axis === "y" ? box.height : box.width;
  };
  const down = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ start: axis === "y" ? e.clientY : e.clientX, size: measure(e.currentTarget) });
  };
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    // Bottom edge (y): down grows; left edge (x): left grows.
    onSize(axis === "y" ? drag.size + (e.clientY - drag.start) : drag.size + (drag.start - e.clientX));
  };
  return (
    <div
      className={`panel-handle panel-handle-${axis}${drag ? " dragging" : ""}`}
      role="separator"
      aria-orientation={axis === "y" ? "horizontal" : "vertical"}
      aria-label={`Resize ${label}`}
      title={`Drag to resize ${label} · double-click: automatic size`}
      tabIndex={0}
      data-testid={testid}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => setDrag(null)}
      onPointerCancel={() => setDrag(null)}
      onLostPointerCapture={() => setDrag(null)}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 10;
        const grow = axis === "y" ? "ArrowDown" : "ArrowLeft";
        const shrink = axis === "y" ? "ArrowUp" : "ArrowRight";
        if (e.key !== grow && e.key !== shrink) return;
        e.preventDefault();
        onSize(measure(e.currentTarget) + (e.key === grow ? step : -step));
      }}
    />
  );
}

/** Resize handle for the side panel's width (placed inside it, on its left edge). */
export function SideWidthHandle({ panels }: { panels: PanelLayout }) {
  return <Handle axis="x" label="the side panel" testid="side-width-handle" onSize={(w) => panels.setWidth(w)} onReset={() => panels.setWidth(null)} />;
}

/** A collapsible card of the analysis panel (its state is part of the remembered layout). */
export function OpeningCard({ title, collapsed, onToggle, children }: { title: string; collapsed: boolean; onToggle(): void; children: ReactNode }) {
  return (
    <section className={`an-card an-collapsible${collapsed ? " collapsed" : ""}`} data-testid="panel-opening" data-collapsed={collapsed}>
      <button className="an-card-head" onClick={onToggle} aria-expanded={!collapsed} data-testid="panel-toggle-opening">
        <span className="ap-caret" aria-hidden>{collapsed ? "▸" : "▾"}</span> {title}
      </button>
      {!collapsed && children}
    </section>
  );
}
