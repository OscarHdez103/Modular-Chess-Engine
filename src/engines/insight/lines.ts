/**
 * Concepts read from whole engine lines (principal variations played out on copies): mates and
 * mating patterns, material won or lost (at once or later in the line), forcing sequences,
 * removing the defender, deflection, decoy, clearance, in-between moves, desperado pieces,
 * repetition / perpetual check and stalemate.
 */
import { MATE } from "../types.js";
import { Facts, article, lostBetween, type Playout } from "./facts.js";
import type { Insight, InsightAbout } from "./types.js";

export interface LineInfo {
  pv: string[];
  score: number;
  mate?: number | null;
}

/** Moves to mate for the side to act (positive: it mates; negative: it is mated), or null. */
export function mateIn(l: LineInfo | null): number | null {
  if (!l) return null;
  if (typeof l.mate === "number" && l.mate !== 0) return l.mate;
  if (Math.abs(l.score) >= MATE - 1000) return Math.sign(l.score) * Math.max(1, Math.round((MATE - Math.abs(l.score)) / 2));
  return null;
}

/** Mating patterns of a checkmated position (the mated player's royal piece). */
export function matePattern(f: Facts, mover: string): { concept: string; text: string; cells: string[] } | null {
  const loser = f.opponents(mover).find((o) => f.inCheck(o));
  if (!loser) return null;
  const king = f.pieces(loser).find((p) => f.royal(p.id));
  if (!king?.cell) return null;
  const k = f.coord(king.cell);
  if (!k) return null;
  const neighbours: string[] = [];
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (dx || dy) { const c = f.cellAt(k[0] + dx, k[1] + dy); if (c) neighbours.push(c); }
  const checkers = f.threats(mover).get(king.cell) ?? [];
  const own = neighbours.filter((c) => f.at(c)?.owner === loser);
  if (neighbours.length && own.length === neighbours.length && checkers.every((c) => { const p = f.piece(c)!; return !neighbours.includes(p.cell!); })) {
    return { concept: "smothered-mate", text: `A smothered mate: the king is hemmed in by its own pieces.`, cells: [king.cell, ...checkers.map((c) => f.piece(c)!.cell!)] };
  }
  const home = f.region(loser, "home");
  const [fx, fy] = f.forward(loser);
  if (home.has(king.cell)) {
    const ahead = [-1, 0, 1].map((d) => (fx === 0 ? f.cellAt(k[0] + d, k[1] + fy) : f.cellAt(k[0] + fx, k[1] + d))).filter((c): c is string => !!c);
    const blocked = ahead.every((c) => f.at(c)?.owner === loser || f.attackers(c, loser).length > 0) && ahead.some((c) => f.at(c)?.owner === loser);
    const alongRank = checkers.some((c) => home.has(f.piece(c)!.cell!));
    if (blocked && alongRank) return { concept: "back-rank-mate", text: `A back-rank mate: the king is trapped behind its own pawns on the back rank.`, cells: [king.cell, ...ahead] };
  }
  return null;
}

/** First ply index of the line where `player` moves. */
const pliesOf = (p: Playout, player: string) => p.plies.map((x, i) => ({ ...x, i })).filter((x) => x.player === player);

export function lineInsights(p: Playout, mover: string, about: InsightAbout, from: "before" | "after", opts: { previousCapture?: { cell: string } | null } = {}): Insight[] {
  const out: Insight[] = [];
  const moves = p.plies.map((x) => x.san);
  const upTo = (i: number) => ({ from, moves: moves.slice(0, i + 1) });
  const who = about === "best" ? "The better move" : about === "reply" ? "The opponent's answer" : "The move";
  const mine = pliesOf(p, mover);

  // Removing the defender / deflection / decoy.
  for (const a of mine) {
    const fb = new Facts(a.before);
    const next = p.plies[a.i + 1];
    const then = p.plies[a.i + 2];
    if (!then || then.player !== mover) continue;
    const thenCaps = then.rec.captures.filter((id) => fb.piece(id)?.owner !== mover);
    // The first capture removed a piece that defended what the second one takes.
    for (const d of a.rec.captures) {
      const target = thenCaps.find((t) => { const tp = fb.piece(t); return tp?.cell && fb.defenders(tp.cell, tp.owner!).includes(d); });
      if (target) {
        out.push({ concept: "removing-the-defender", category: "tactic", about, weight: 55, text: `${who} removes the defender: the ${fb.name(d)} guarding the ${fb.name(target)} on ${fb.piece(target)!.cell} is taken, then the ${fb.name(target)} falls.`, cells: [fb.piece(d)!.cell!, fb.piece(target)!.cell!], line: upTo(a.i + 2) });
        break;
      }
    }
    if (!next || next.player === mover) continue;
    const moverOnTo = a.rec.to;
    const lured = next.rec.piece;
    const fbn = new Facts(next.before);
    if (lured && moverOnTo && next.rec.to === moverOnTo && next.rec.captures.length) {
      // Decoy: the piece was sacrificed to draw an enemy piece onto that square.
      const after2 = new Facts(then.after);
      // The third move must punish the lured piece itself (take it, mate, or check its king),
      // and the sequence must gain: a plain exchange is not a decoy.
      const punished = then.rec.captures.includes(lured) || then.after.result?.status === "won" || (fbn.royal(lured) && after2.inCheck(next.player));
      const sacrificed = (a.rec.piece ? fb.value(a.rec.piece) : 0) - a.rec.captures.reduce((n, id) => n + fb.value(id), 0);
      const gain = after2.balance(mover) - fb.balance(mover);
      if (punished && sacrificed >= 2 && (gain >= 1 || then.after.result?.status === "won")) out.push({ concept: "decoy", category: "tactic", about, weight: 50, text: `${who} is a decoy: the ${fb.name(a.rec.piece!)} is offered to lure the ${fbn.name(lured)} to ${moverOnTo}, where it is punished.`, cells: [moverOnTo], line: upTo(a.i + 2) });
    } else if (lured && thenCaps.length) {
      // Deflection: the reply moved a piece that defended what is now taken.
      const t = thenCaps[0]!;
      const tp = fbn.piece(t);
      // Deflection needs a forcing first move: a check, a capture, or a threat to the deflected piece.
      const forcing = /[+#]/.test(a.san) || a.rec.captures.length > 0 || fbn.hanging(lured);
      if (forcing && tp?.cell && fbn.defenders(tp.cell, tp.owner!).includes(lured) && !new Facts(then.before).defenders(tp.cell, tp.owner!).includes(lured)) {
        out.push({ concept: "deflection", category: "tactic", about, weight: 50, text: `${who} deflects the ${fbn.name(lured)}: it is pulled away from guarding the ${fbn.name(t)} on ${tp.cell}, which then falls.`, cells: [tp.cell], line: upTo(a.i + 2) });
      }
    }
    // Clearance: a piece leaves a square so that another one can use it.
    if (a.rec.from && !a.rec.captures.length && then.rec.to === a.rec.from && then.rec.piece !== a.rec.piece && (then.rec.captures.length || /[+#]/.test(then.san))) {
      out.push({ concept: "clearance", category: "tactic", about, weight: 40, text: `${who} clears ${a.rec.from}: one piece steps away so that another can use the square.`, cells: [a.rec.from], line: upTo(a.i + 2) });
    }
    // Desperado: a piece that was lost anyway takes something first.
    if (a.rec.piece && a.rec.captures.length && fb.hanging(a.rec.piece) && next.rec.captures.includes(a.rec.piece)) {
      out.push({ concept: "desperado", category: "tactic", about, weight: 35, text: `${who} uses the ${fb.name(a.rec.piece)} as a desperado: it was lost anyway, so it takes something first.`, line: upTo(a.i + 1) });
    }
  }

  // In-between move: a recapture was available, a check or bigger threat came first.
  const first = p.plies[0];
  if (first?.player === mover && opts.previousCapture && first.rec.to !== opts.previousCapture.cell) {
    const recaptureLater = mine.find((x) => x.i > 0 && x.rec.to === opts.previousCapture!.cell && x.rec.captures.length);
    const couldRecapture = (() => {
      try {
        return first.before.legalActions(mover).some((x) => x.to === opts.previousCapture!.cell && (x.captures?.length ?? 0) > 0);
      } catch {
        return false;
      }
    })();
    if (couldRecapture && recaptureLater && (/[+#]/.test(first.san) || first.rec.captures.length)) {
      out.push({ concept: "zwischenzug", category: "tactic", about, weight: 50, text: `${who} starts with an in-between move before taking back on ${opts.previousCapture.cell}.`, cells: [opts.previousCapture.cell], line: upTo(recaptureLater.i) });
    }
  }

  // Forcing sequences: every move checks or captures, and it ends in mate or a gain.
  if (mine.length >= 2 && mine.every((x) => /[+#]/.test(x.san) || x.rec.captures.length)) {
    const gain = new Facts(p.end).balance(mover) - new Facts(p.start).balance(mover);
    const mated = p.end.result?.status === "won" && p.end.result.winners.includes(mover);
    if (mated || gain >= 2) out.push({ concept: "forcing-sequence", category: "tactic", about, weight: 30, text: `${who} is forcing: every move is a check or a capture, leaving the opponent no time.`, line: { from, moves } });
  }

  // Repetition and perpetual check.
  const keys = new Map<string, number>();
  let repeated = false;
  for (const x of p.plies) {
    const k = x.after.positionKey();
    keys.set(k, (keys.get(k) ?? 0) + 1);
    if (keys.get(k)! >= 2) repeated = true;
  }
  const drawnBy = p.end.result?.status === "drawn" ? String(p.end.result.reason ?? "") : "";
  if (repeated || /repetition/.test(drawnBy)) {
    const checker = [mover, ...new Facts(p.start).opponents(mover)].find((pl) => { const xs = pliesOf(p, pl); return xs.length >= 2 && xs.every((x) => /[+]/.test(x.san)); });
    out.push(checker ? { concept: "perpetual-check", category: "endgame", about, weight: 50, text: `${who} ends in perpetual check: the checks cannot be escaped, so the game is drawn.`, line: { from, moves } } : { concept: "repetition", category: "endgame", about, weight: 40, text: `${who} repeats the position: a draw by repetition.`, line: { from, moves } });
  }
  if (/stalemate/.test(drawnBy)) out.push({ concept: "stalemate", category: "endgame", about, weight: 60, text: `${who} ends in stalemate — a draw.`, line: { from, moves } });
  return out;
}

/** Material swing for `player` along a line: when it happens and which piece is the biggest loss. */
export function materialSwing(p: Playout, player: string): { swing: number; atPly: number; biggest: string | null; startFacts: Facts } | null {
  const start = new Facts(p.start);
  const base = start.balance(player);
  const end = new Facts(p.end);
  const swing = base - end.balance(player);
  const lost = (lostBetween(p.start, p.end).get(player) ?? []).filter((id) => !start.royal(id));
  if (!lost.length) return { swing, atPly: -1, biggest: null, startFacts: start };
  const biggest = lost.sort((a, b) => start.value(b) - start.value(a))[0]!;
  const atPly = p.plies.findIndex((x) => x.rec.captures.includes(biggest));
  return { swing, atPly, biggest, startFacts: start };
}

/** Among pieces lost, the most valuable one worth no more than the net amount (what was really won or lost). */
function netPiece(f: Facts, lost: string[], net: number): string | null {
  return lost.filter((id) => !f.royal(id) && f.value(id) <= net + 0.5).sort((a, b) => f.value(b) - f.value(a))[0] ?? null;
}

export function describeLoss(p: Playout, mover: string, movedPiece: string | null): Insight | null {
  const m = materialSwing(p, mover);
  if (!m || m.swing < 1) return null;
  const f = m.startFacts;
  const lost = lostBetween(p.start, p.end).get(mover) ?? [];
  const piece = netPiece(f, lost, m.swing);
  if (!piece) return null;
  m.biggest = piece;
  m.atPly = p.plies.findIndex((x) => x.rec.captures.includes(piece));
  const name = f.name(piece);
  const cell = f.piece(piece)?.cell ?? "";
  const moves = p.plies.slice(0, Math.max(1, m.atPly + 1)).map((x) => x.san);
  const more = m.swing > f.value(piece) + 1.5 ? `, and more material with it` : "";
  if (m.atPly === 0 && m.biggest === movedPiece) return { concept: "hanging-piece", category: "material", about: "played", weight: m.swing >= 2 ? 80 : 55, text: `The ${name} can simply be taken${more}.`, cells: [cell], line: { from: "after", moves } };
  if (m.atPly === 0) return { concept: "hanging-piece", category: "material", about: "played", weight: m.swing >= 2 ? 78 : 52, text: `It leaves the ${name} on ${cell} to be taken${more}.`, cells: [cell], line: { from: "after", moves } };
  return { concept: "delayed-material-loss", category: "material", about: "played", weight: m.swing >= 2 ? 72 : 50, text: `It loses ${article(name)} (${cell}) a few moves later${more}.`, cells: [cell], line: { from: "after", moves } };
}

export function describeGain(p: Playout, mover: string): Insight | null {
  const opp = new Facts(p.start).opponents(mover);
  const start = new Facts(p.start);
  const gain = new Facts(p.end).balance(mover) - start.balance(mover);
  if (gain < 2) return null;
  const theirs = opp.flatMap((o) => lostBetween(p.start, p.end).get(o) ?? []);
  const biggest = netPiece(start, theirs, gain);
  if (!biggest) return null;
  const at = p.plies.findIndex((x) => x.rec.captures.includes(biggest));
  const moves = p.plies.slice(0, Math.max(1, at + 1)).map((x) => x.san);
  return { concept: "missed-win", category: "material", about: "best", weight: 70, text: `${moves[0]} would have won ${article(start.name(biggest))}.`, cells: [start.piece(biggest)?.cell ?? ""].filter(Boolean), line: { from: "before", moves } };
}
