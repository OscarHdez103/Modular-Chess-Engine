/**
 * Icon of a definition (`icon` property): an emoji, or the id of an image asset (SVG, PNG, …).
 * Missing or unresolvable icons show the given fallback (generated icon).
 */
import type { ReactNode } from "react";
import { assetUrlById } from "./assets.js";
import { PieceIcon } from "./pieces.js";
import type { GameWorld } from "../state/world.js";

/** A minimal world for drawing pieces outside a game (icons, editor previews). */
export function lookupWorld(lookup: (id: string) => unknown): GameWorld {
  const definitions = new Proxy({} as Record<string, unknown>, { get: (_t, k) => (typeof k === "string" ? lookup(k) : undefined), ownKeys: () => [], getOwnPropertyDescriptor: () => undefined });
  return {
    snapshot: { definitions },
    pieceType: (t: string) => {
      const def = (lookup(t) ?? {}) as Record<string, unknown>;
      return { def, tags: (def.tags as string[] | undefined) ?? [] };
    },
  } as unknown as GameWorld;
}

export function DefIcon({ icon, lookup, size = 20, fallback = null, className }: { icon: unknown; lookup: (id: string) => unknown; size?: number; fallback?: ReactNode; className?: string }) {
  if (typeof icon !== "string" || !icon) return <>{fallback}</>;
  if (icon.includes(":piece/")) {
    // A piece as icon: drawn with that piece's own appearance (light colours).
    const def = lookup(icon) as { appearance?: { colors?: Record<string, unknown>; assetsByColor?: Record<string, unknown> } } | undefined;
    if (!def) return <>{fallback}</>;
    // The piece as its first player sees it: per-colour art and colour overrides apply.
    const app = def.appearance ?? {};
    const owner = Object.keys(app.assetsByColor ?? {})[0] ?? Object.keys(app.colors ?? {}).find((k) => k !== "default") ?? "white";
    return (
      <span className={className ?? "def-icon"} style={{ display: "inline-flex", width: size, height: size }}>
        <PieceIcon world={lookupWorld(lookup)} look={{ type: icon, color: "#f5f5f5", outline: "#262421", label: String((def as { symbol?: string }).symbol ?? ""), owner } as never} set="vector" size={size} />
      </span>
    );
  }
  if (icon.includes(":")) {
    // Icons sit on dark panels: recolourable art is drawn light with dark outlines.
    const url = assetUrlById(lookup, icon, { fill: "#ece9e4", outline: "#262421", detail: "#262421" });
    return url ? <img src={url} alt="" width={size} height={size} className={className ?? "def-icon"} /> : <>{fallback}</>;
  }
  return <span className={className ?? "def-icon"}>{icon}</span>;
}
