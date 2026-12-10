/**
 * Concrete consequences of a move for review explanations, derived only from the analysis: the
 * engine's best reply line after the move (what the move allows) and its best line before the move
 * (what was missed) are played out on copies of the game, and material, forks, checks and mates
 * along them are reported. Nothing is claimed that these lines do not show. Works for any rules:
 * material values, threats and royal pieces come from the rule engine.
 */
import type { GameSession } from "../session/session.js";
import { MATE } from "./types.js";

/** Plies of a line that are played out (short: consequences, not the whole variation). */
const PLIES = 4;

interface Line {
  pv: string[];
  score: number;
  mate?: number | null;
}

function material(s: GameSession, player: string): number {
  let v = 0;
  for (const p of Object.values(s.state.pieces)) if (p.location === "board" && p.owner === player && !s.rules.isRoyal(p)) v += s.rules.materialValue(p.id);
  return v;
}
const balance = (s: GameSession, player: string) => material(s, player) - s.state.playerOrder.filter((p) => p !== player).reduce((n, p) => n + material(s, p), 0);
const nameOf = (s: GameSession, pieceId: string) => {
  const p = s.state.pieces[pieceId];
  return p ? s.world.pieceType(p.type).name.toLowerCase() : "piece";
};
const article = (w: string) => (/^[aeiou]/.test(w) ? `an ${w}` : `a ${w}`);

/** Plays up to `plies` SAN moves on a copy; stops at the first one the rules reject. */
function playOut(start: GameSession, pv: string[], plies = PLIES): { s: GameSession; played: string[]; lost: Record<string, string[]>; at: Record<string, number> } {
  const s = start.fork();
  const played: string[] = [];
  const lost: Record<string, string[]> = {};
  const at: Record<string, number> = {};
  for (const san of pv.slice(0, plies)) {
    if (s.result) break;
    const before = new Set(Object.values(s.state.pieces).filter((p) => p.location === "board").map((p) => p.id));
    const p = s.actingPlayers()[0];
    if (!p || !s.submit(san, { player: p }).ok) break;
    played.push(san);
    for (const id of before) {
      const piece = s.state.pieces[id];
      if (!piece || piece.location !== "board") {
        const owner = start.state.pieces[id]?.owner ?? piece?.owner;
        if (owner) (lost[owner] ??= []).push(id);
        at[id] = played.length - 1;
      }
    }
  }
  return { s, played, lost, at };
}

/** Pieces of `victim` (worth ≥ 3, or royal) attacked by the piece that just moved to `cell`. */
function forkTargets(s: GameSession, attacker: string, cell: string, victim: string): string[] {
  const out: string[] = [];
  const map = s.rules.threatMap(attacker);
  for (const p of Object.values(s.state.pieces)) {
    if (p.location !== "board" || p.owner !== victim || !p.cell) continue;
    if (!(map.get(p.cell) ?? []).some((id) => s.state.pieces[id]?.cell === cell)) continue;
    if (s.rules.isRoyal(p) || s.rules.materialValue(p.id) >= 3) out.push(p.id);
  }
  return out;
}

/** What the first move of a line does to `victim`: a fork of two or more valuable pieces? */
function forkBy(s: GameSession, san: string, victim: string): string | null {
  const f = s.fork();
  const p = f.actingPlayers()[0];
  if (!p || !f.submit(san, { player: p }).ok) return null;
  const rec = f.state.history.actions.at(-1)!.data as { to?: string | null; piece?: string | null };
  if (!rec.to || !rec.piece) return null;
  const targets = forkTargets(f, p, rec.to, victim);
  if (targets.length < 2) return null;
  return targets.map((id) => nameOf(f, id)).join(" and ");
}

/**
 * Facts about a played move. `before` is the position before it (with the engine's best line),
 * `after` the position after it (with the opponent's best reply line).
 */
export function moveConsequences(opts: { before: GameSession; after: GameSession; mover: string; playedSan: string; bestLine?: Line | null; replyLine?: Line | null; afterScore: number; played: boolean; bestDiffers: boolean }): string[] {
  const { before, after, mover } = opts;
  const notes: string[] = [];
  const reply = opts.replyLine;
  // What the move allows (the opponent's best reply).
  if (reply?.pv.length && !after.result) {
    const opponent = after.actingPlayers()[0];
    if (opts.afterScore <= -(MATE - 1000) && reply.mate) {
      notes.push(`It allows mate in ${Math.abs(reply.mate)}: ${reply.pv.slice(0, Math.min(reply.pv.length, Math.abs(reply.mate) * 2 - 1)).join(" ")}.`);
    } else if (opponent && opponent !== mover) {
      const fork = forkBy(after, reply.pv[0]!, mover);
      const line = playOut(after, reply.pv);
      const swing = balance(after, mover) - balance(line.s, mover);
      const lostMine = (line.lost[mover] ?? []).filter((id) => after.state.pieces[id] && !after.rules.isRoyal(after.state.pieces[id]!));
      const biggest = lostMine.sort((a, b) => after.rules.materialValue(b) - after.rules.materialValue(a))[0];
      if (fork) notes.push(`It allows the fork ${reply.pv[0]}, attacking the ${fork}.`);
      const moved = (after.state.history.actions.at(-1)?.data as { piece?: string | null } | undefined)?.piece ?? null;
      const more = biggest && swing > after.rules.materialValue(biggest) + 0.5 ? ` (${swing} points of material in all)` : "";
      if (swing >= 2 && biggest && biggest === moved && line.at[biggest] === 0) notes.push(`The ${nameOf(after, biggest)} it moved can simply be taken: ${line.played[0]}${more}.`);
      else if (swing >= 2 && biggest) notes.push(`${line.at[biggest] === 0 ? `The reply ${line.played[0]} wins` : `After ${line.played.slice(0, (line.at[biggest] ?? 0) + 1).join(" ")} it loses`} ${article(nameOf(after, biggest))}${more}.`);
      else if (swing >= 1) notes.push(`It loses material after ${line.played.slice(0, 2).join(" ")}.`);
      if (!notes.length && reply.pv[0]?.endsWith("+") && opts.afterScore < -150) notes.push(`It exposes the king to ${reply.pv[0]}.`);
    }
  }
  // What was missed (the engine's best line, when the move was not it).
  const best = opts.bestLine;
  if (opts.bestDiffers && best?.pv.length && !before.result) {
    const first = best.pv[0]!;
    if (best.score >= MATE - 1000 && best.mate) notes.push(`${first} would have mated in ${best.mate}.`);
    else {
      const line = playOut(before, best.pv);
      const gain = balance(line.s, mover) - balance(before, mover);
      const theirs = before.state.playerOrder.filter((p) => p !== mover).flatMap((p) => line.lost[p] ?? []);
      const biggest = theirs.sort((a, b) => before.rules.materialValue(b) - before.rules.materialValue(a))[0];
      const fork = before.state.playerOrder.filter((p) => p !== mover).map((v) => forkBy(before, first, v)).find(Boolean);
      if (fork) notes.push(`It missed the fork ${first}, attacking the ${fork}.`);
      else if (gain >= 2 && biggest) notes.push(`It missed ${first}, winning ${article(nameOf(before, biggest))}.`);
    }
  }
  return notes;
}

/**
 * What a move itself does, in chess terms (no evaluation numbers): mate, check, captures and
 * trades, promotions, forks, threats against undefended or more valuable pieces, rescuing or
 * defending an attacked piece, castling and simple positional aims (development, centre, king
 * safety). `before` is the position before the move, `after` the position after it.
 */
export function describeMove(before: GameSession, after: GameSession, mover: string, san: string): string[] {
  const out: string[] = [];
  const rec = after.state.history.actions.at(-1)?.data as { piece?: string | null; from?: string | null; to?: string | null; captures?: string[] } | undefined;
  if (!rec) return out;
  const opponents = after.state.playerOrder.filter((p) => p !== mover);
  const moved = rec.piece ? after.state.pieces[rec.piece] : undefined;
  const movedName = rec.piece ? nameOf(after, rec.piece) : "piece";
  const value = (s: GameSession, id: string) => (s.state.pieces[id] && s.rules.isRoyal(s.state.pieces[id]!) ? 100 : s.rules.materialValue(id));
  const attackedBy = (s: GameSession, player: string, cell: string) => (s.rules.threatMap(player).get(cell) ?? []).length > 0;
  if (after.result?.status === "won" && after.result.winners.includes(mover)) return [/#/.test(san) ? "It delivers checkmate." : "It wins the game."];
  // Captures and trades.
  const caps = (rec.captures ?? []).filter((id) => before.state.pieces[id]);
  if (caps.length) {
    const names = caps.map((id) => nameOf(before, id));
    const gained = caps.reduce((n, id) => n + before.rules.materialValue(id), 0);
    const recapture = moved?.cell && opponents.some((o) => attackedBy(after, o, moved.cell!));
    const mine = rec.piece ? before.rules.materialValue(rec.piece) : 0;
    if (recapture && mine > gained) out.push(`It takes ${article(names.join(" and "))} with the ${movedName}, but the ${movedName} can be taken back.`);
    else if (recapture && Math.abs(mine - gained) < 0.5) out.push(`It trades the ${movedName} for ${article(names.join(" and "))}.`);
    else out.push(`It ${recapture ? "takes" : "wins"} ${article(names.join(" and "))}${recapture ? "" : " for free"}.`);
  }
  const promo = /=([A-Z])/.exec(san);
  if (promo && moved) out.push(`It promotes to ${article(nameOf(after, moved.id))}.`);
  if (/^O-O(-O)?/.test(san)) out.push("It castles, tucking the king away and bringing the rook into play.");
  // Check, forks and threats by the moved piece.
  const check = /[+#]$/.test(san) || opponents.some((o) => {
    try {
      return after.rules.inCheck(o);
    } catch {
      return false;
    }
  });
  if (moved?.cell && rec.to) {
    const targets = opponents.flatMap((o) => forkTargets(after, mover, moved.cell!, o));
    if (targets.length >= 2) out.push(`It forks the ${targets.map((id) => nameOf(after, id)).join(" and ")}.`);
    else if (check) out.push("It gives check.");
    else {
      // A single threat: an undefended piece, or one worth more than the attacker.
      const mineValue = value(after, moved.id);
      const threatened = opponents.flatMap((o) =>
        Object.values(after.state.pieces).filter((p) => p.location === "board" && p.owner === o && p.cell && !after.rules.isRoyal(p) && (after.rules.threatMap(mover).get(p.cell) ?? []).some((id) => after.state.pieces[id]?.cell === moved.cell)),
      );
      const juicy = threatened
        .map((p) => ({ p, undefended: !attackedBy(after, p.owner!, p.cell!), worth: after.rules.materialValue(p.id) }))
        .filter((x) => x.worth >= 1 && (x.undefended || x.worth > mineValue))
        .sort((a, b) => b.worth - a.worth)[0];
      if (juicy) out.push(`It attacks the ${juicy.undefended ? "undefended " : ""}${nameOf(after, juicy.p.id)}${!juicy.undefended ? `, worth more than the ${movedName}` : ""}.`);
    }
  } else if (check) out.push("It gives check.");
  // Rescuing an attacked piece, or defending one.
  if (rec.from && moved && !caps.length) {
    const wasAttacked = opponents.some((o) => attackedBy(before, o, rec.from!));
    const nowAttacked = moved.cell ? opponents.some((o) => attackedBy(after, o, moved.cell!)) : false;
    const defendedNow = moved.cell ? attackedBy(after, mover, moved.cell) : false;
    if (wasAttacked && !before.rules.isRoyal(before.state.pieces[moved.id]!) && before.rules.materialValue(moved.id) >= 3 && (!nowAttacked || defendedNow)) out.push(`It moves the attacked ${movedName} to ${nowAttacked ? "a defended square" : "safety"}.`);
  }
  if (!caps.length) {
    for (const p of Object.values(after.state.pieces)) {
      if (p.location !== "board" || p.owner !== mover || !p.cell || p.id === moved?.id || after.rules.isRoyal(p) || after.rules.materialValue(p.id) < 3) continue;
      const hit = opponents.some((o) => attackedBy(before, o, p.cell!));
      if (hit && !attackedBy(before, mover, p.cell) && attackedBy(after, mover, p.cell)) {
        out.push(`It defends the ${nameOf(after, p.id)}.`);
        break;
      }
    }
  }
  // Simple positional aims (only when nothing tactical was said).
  if (!out.length && moved && rec.from && rec.to) {
    const t = after.world.topology;
    const [fx, fy] = t.coordOf(rec.from) ?? [0, 0];
    const [tx, ty] = t.coordOf(rec.to) ?? [0, 0];
    const coords = t.allCellIds.map((id) => t.coordOf(id)!);
    const xs = coords.map((c) => c[0]);
    const ys = coords.map((c) => c[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const d = (x: number, y: number) => Math.abs(x - cx) + Math.abs(y - cy);
    const homeRow = fy === Math.min(...ys) || fy === Math.max(...ys);
    const early = after.state.history.actions.length <= 24;
    const minor = after.rules.materialValue(moved.id) >= 3 && after.rules.materialValue(moved.id) < 5;
    if (early && homeRow && minor) out.push(`It develops the ${movedName}${d(tx, ty) < d(fx, fy) ? " towards the centre" : ""}.`);
    else if (/^[a-h][1-8]/.test(san) && d(tx, ty) <= 2 && d(tx, ty) < d(fx, fy) && early) out.push("It claims space in the centre.");
    else if (d(tx, ty) + 1 < d(fx, fy)) out.push(`It brings the ${movedName} closer to the centre, where it controls more squares.`);
    else if (after.rules.isRoyal(moved)) out.push("It moves the king.");
  }
  return out;
}
