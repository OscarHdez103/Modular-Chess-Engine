/**
 * What one participant may know of the game (hidden information, spec §28/§34). The host sends
 * each guest its own view: pieces hidden from that player (visibility effects) are removed, moves
 * of hidden pieces are masked in the history, and the random generator is withheld in games that
 * hide anything (it would reveal future random outcomes). Open games are sent whole.
 */
import type { GameSession } from "../session/session.js";
import type { GameState } from "../state/types.js";
import { createRngState } from "../core/rng.js";

/** Pieces hidden from `viewer` (null = a spectator: hidden pieces of everyone are hidden). */
export function hiddenPieces(session: GameSession, viewer: string | null): Set<string> {
  const out = new Set<string>();
  for (const p of Object.values(session.state.pieces)) {
    if (p.location !== "board" && p.location !== "reserve") continue;
    let mods: { type: string; hiddenFrom?: unknown }[] = [];
    try {
      mods = session.effects.pieceModifiers(p) as never;
    } catch {
      continue;
    }
    for (const m of mods) {
      if (m.type !== "visibility") continue;
      const from = (m.hiddenFrom as string | undefined) ?? "opponents";
      if (from === "everyone" || viewer === null || p.owner !== viewer) out.add(p.id);
    }
  }
  return out;
}

/**
 * Whether an effect instance may be shown to `viewer` (the effect definition's `visibility`):
 * "all" (default) — everyone; "owner" — only the owner of what it is on (a piece's owner, the
 * player itself); "none" — nobody (it still works). null viewer = spectator.
 */
export function effectVisibleTo(def: { visibility?: unknown } | undefined, holder: string | null, viewer: string | null): boolean {
  const v = def?.visibility ?? "all";
  if (v === "none") return false;
  if (v === "owner") return viewer !== null && holder === viewer;
  return true;
}

/** Whether the gamemode can hide anything (a visibility effect exists in its rules). */
export function hasHiddenInformation(session: GameSession): boolean {
  return Object.values(session.world.snapshot.definitions).some(
    (d) => JSON.stringify((d as { modifiers?: unknown }).modifiers ?? []).includes('"visibility"') || ((d as { visibility?: unknown }).visibility !== undefined && (d as { visibility?: unknown }).visibility !== "all" && Array.isArray((d as { modifiers?: unknown }).modifiers)),
  );
}

/**
 * The state as `viewers` (the seats of one participant; empty = spectator) may see it. Analysis
 * annotations are dropped (each device analyses for itself).
 */
export function viewFor(session: GameSession, viewers: string[]): GameState {
  const st = structuredClone(session.state);
  for (const r of st.history.actions) delete (r as { analysis?: unknown }).analysis;
  if (!hasHiddenInformation(session)) return st;
  // A participant with several seats sees what any of them sees.
  let hidden = new Set<string>();
  (viewers.length ? viewers : [null]).forEach((v, i) => {
    const h = hiddenPieces(session, v);
    hidden = i === 0 ? h : new Set([...hidden].filter((x) => h.has(x)));
  });
  // Effects whose definition hides them from this participant are left out of their view.
  const defs = session.world.snapshot.definitions as Record<string, { visibility?: unknown } | undefined>;
  const who = viewers.length ? viewers : [null];
  const visible = (effect: string, holder: string | null) => who.some((v) => effectVisibleTo(defs[effect], holder, v));
  for (const p of Object.values(st.pieces)) if (p.effects.length) p.effects = p.effects.filter((e) => visible(e.effect, p.owner));
  for (const pl of Object.values(st.players)) if (pl.effects.length) pl.effects = pl.effects.filter((e) => visible(e.effect, pl.id));
  for (const id of hidden) {
    const p = st.pieces[id];
    if (p?.cell && st.occupancy[p.cell] === id) delete st.occupancy[p.cell];
    delete st.pieces[id];
  }
  if (hidden.size) {
    st.history.actions = st.history.actions.map((r) => {
      const d = r.data as { piece?: string | null; captures?: string[] };
      if (d?.piece && hidden.has(d.piece)) return { ...r, data: { key: "hidden", piece: null, san: "?", tags: [], captures: [], choices: {}, from: null, to: null } as never };
      return r;
    });
  }
  // Future random outcomes stay with the host.
  st.rng = createRngState(`withheld-${st.rng.draws}`);
  return st;
}
