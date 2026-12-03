/**
 * Perft: counts leaf nodes of the legal-action tree (spec §40). Uses the session's real rules
 * (legal() + applyForSearch inside rolled-back simulations), so it validates the whole generic
 * pipeline: movement primitives, ruleset additions (castling, en passant, promotion), royal
 * safety and turn control.
 */
import type { GameSession } from "./session.js";

export function perft(session: GameSession, depth: number): number {
  if (depth === 0) return 1;
  const player = session.state.control.currentPlayer;
  if (!player || session.state.result) return 0;
  const legal = session.rules.legal(player);
  if (depth === 1) return legal.length;
  let nodes = 0;
  for (const a of legal) {
    session.writer.simulate(() => {
      session.applyForSearch(a);
      nodes += perft(session, depth - 1);
    });
  }
  return nodes;
}

/** Per-move node counts at the root (for debugging against reference engines). */
export function divide(session: GameSession, depth: number): Record<string, number> {
  const out: Record<string, number> = {};
  const player = session.state.control.currentPlayer!;
  for (const a of session.rules.legal(player)) {
    session.writer.simulate(() => {
      session.applyForSearch(a);
      const promo = Object.values(a.choices ?? {})[0];
      out[`${a.from}${a.to}${promo ? promo.split("/").pop()![0] : ""}`] = perft(session, depth - 1);
    });
  }
  return out;
}
