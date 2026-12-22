/**
 * Threats found by the rules, without the engine's lines: "what could this player do if it were
 * its turn?" (a null move: the turn passes on a copy). Used for mate threats, prophylaxis (a move
 * that takes away the opponent's threat) and zugzwang (every move makes things worse, while
 * passing would not). Only for two-player games with one action per turn — elsewhere passing the
 * turn is not meaningful and these concepts are skipped.
 */
import type { GameSession } from "../../session/session.js";
import { Facts, recordOf } from "./facts.js";

/** Most moves tried when looking for a mate in one (keeps explanations cheap). */
const MAX_TRIES = 60;

export interface Threats {
  /** A move that mates at once. */
  mate: { san: string; from: string | null; to: string | null } | null;
  /** A capture winning material (an enemy piece that is hanging, worth ≥ 2). */
  win: { san: string; piece: string; name: string; value: number; from: string | null; to: string | null } | null;
}

/** Whether passing the turn is meaningful in this game (two players, one action per turn). */
export function canPass(s: GameSession): boolean {
  if (s.state.playerOrder.length !== 2 || s.result || s.pendingChoice) return false;
  const gm = s.world.gamemode as { control?: string } | null;
  const ctl = (gm?.control ? s.world.snapshot.definitions[gm.control] : undefined) as { actionsPerTurn?: unknown; phases?: { actionsPerTurn?: unknown; simultaneous?: boolean }[] } | undefined;
  const one = (x: unknown) => x === undefined || x === 1;
  return one(ctl?.actionsPerTurn) && (ctl?.phases ?? []).every((p) => one(p.actionsPerTurn) && !p.simultaneous);
}

/** A copy of the position with `player` to act (the turn passed to it). */
export function withTurn(s: GameSession, player: string): GameSession | null {
  if (s.state.control.currentPlayer === player) return s.fork();
  if (!canPass(s)) return null;
  try {
    const f = s.fork();
    f.writer.transaction(() => {
      f.writer.set(f.state.control as never, "currentPlayer" as never, player as never);
      f.writer.set(f.state.control as never, "actionsThisTurn" as never, 0 as never);
    });
    f.writer.commit();
    f.writer.replaced();
    return f;
  } catch {
    return null;
  }
}

/** What `player` threatens in `s` (it acts first on a copy; the position itself is unchanged). */
export function threatsOf(s: GameSession, player: string): Threats {
  const out: Threats = { mate: null, win: null };
  const t = withTurn(s, player);
  if (!t) return out;
  let legal;
  try {
    legal = t.legalActions(player);
  } catch {
    return out;
  }
  const f = new Facts(t);
  // Material: the most valuable enemy piece that can be taken with profit.
  for (const o of f.opponents(player)) {
    for (const p of f.pieces(o)) {
      if (!f.hanging(p.id) || f.value(p.id) < 2) continue;
      const cap = legal.find((a) => a.to === p.cell && (a.captures?.length ?? 0) > 0);
      if (cap && (!out.win || f.value(p.id) > out.win.value)) out.win = { san: "",  piece: p.id, name: f.name(p.id), value: f.value(p.id), from: cap.from ?? null, to: cap.to ?? null };
    }
  }
  // Mate in one: each move tried on a copy (notation only for the one found).
  for (const a of legal.slice(0, MAX_TRIES)) {
    const g = t.fork();
    if (!g.submit(a.key, { player }).ok) continue;
    if (g.result?.status === "won" && g.result.winners.includes(player)) {
      out.mate = { san: String(recordOf(g)?.san || t.sanOf(a)), from: a.from ?? null, to: a.to ?? null };
      break;
    }
  }
  if (out.win) {
    const a = legal.find((x) => x.from === out.win!.from && x.to === out.win!.to);
    if (a) out.win.san = t.sanOf(a);
  }
  return out;
}

/**
 * Zugzwang (endings): the opponent, to move after `after`, has only moves that let the mover win
 * material or mate, while passing would let it hold.
 */
export function zugzwang(after: GameSession, mover: string): boolean {
  const opp = after.state.control.currentPlayer;
  if (!opp || opp === mover || !canPass(after)) return false;
  let moves;
  try {
    moves = after.legalActions(opp);
  } catch {
    return false;
  }
  if (!moves.length || moves.length > 16) return false;
  if (Object.values(after.state.pieces).filter((p) => p.location === "board").length > 10) return false;
  const pass = threatsOf(after, mover);
  if (pass.mate || pass.win) return false; // the threat exists anyway: no zugzwang needed
  for (const m of moves) {
    const g = after.fork();
    if (!g.submit(m.key, { player: opp }).ok) return false;
    if (g.result) return false;
    const t = threatsOf(g, mover);
    if (!t.mate && !t.win) return false; // this move holds
  }
  return true;
}
