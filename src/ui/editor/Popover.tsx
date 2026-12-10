/**
 * Floating panels (pickers, menus) rendered in a portal with fixed positioning, so they are never
 * clipped by scrolling cards and always scroll internally. Only one is open at a time: opening a
 * popover, a dialog or another screen closes the others (`closeAllPopovers`). They also close on
 * Escape, on a click outside and when the window is resized.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

const CLOSE = "mc:close-popovers";
let seq = 0;

/** Closes every open popover except `except` (an id from usePopover). */
export function closeAllPopovers(except?: number): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(CLOSE, { detail: except }));
}

/** Open state that closes when another popover opens. */
export function usePopover(): [boolean, (open: boolean | ((o: boolean) => boolean)) => void] {
  const [id] = useState(() => ++seq);
  const [open, setOpenRaw] = useState(false);
  useEffect(() => {
    const h = (e: Event) => (e as CustomEvent).detail !== id && setOpenRaw(false);
    window.addEventListener(CLOSE, h);
    return () => window.removeEventListener(CLOSE, h);
  }, [id]);
  const setOpen = (o: boolean | ((o: boolean) => boolean)) =>
    setOpenRaw((cur) => {
      const next = typeof o === "function" ? o(cur) : o;
      if (next && !cur) queueMicrotask(() => closeAllPopovers(id));
      return next;
    });
  return [open, setOpen];
}

/** A floating panel anchored below (or above, when there is no room) an element. */
export function Popover({ anchor, open, onClose, children, width, className = "", role = "dialog", label }: { anchor: RefObject<HTMLElement | null>; open: boolean; onClose(): void; children: ReactNode; width?: number; className?: string; role?: string; label?: string }) {
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number; width: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const w = Math.min(width ?? Math.max(r.width, 280), vw - 16);
      const left = Math.max(8, Math.min(r.left, vw - w - 8));
      const below = vh - r.bottom - 8;
      const above = r.top - 8;
      if (below >= 260 || below >= above) setPos({ left, top: r.bottom + 4, maxHeight: Math.max(160, below - 4), width: w });
      else setPos({ left, bottom: vh - r.top + 4, maxHeight: Math.max(160, above - 4), width: w });
    };
    place();
    window.addEventListener("resize", place);
    // Follow the anchor when an ancestor scrolls (but not when the panel itself scrolls).
    const onScroll = (e: Event) => {
      if (panel.current && e.target instanceof Node && panel.current.contains(e.target)) return;
      place();
    };
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, anchor, width]);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (panel.current?.contains(t) || anchor.current?.contains(t)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [open, onClose, anchor]);
  if (!open || !pos || typeof document === "undefined") return null;
  return createPortal(
    <div ref={panel} className={`ed-float ${className}`} role={role} aria-label={label} style={{ position: "fixed", left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxHeight }}>
      {children}
    </div>,
    // Inside the app root, so theme variables apply.
    (anchor.current?.closest(".app") as HTMLElement | null) ?? document.body,
  );
}
