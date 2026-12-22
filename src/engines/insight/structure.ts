/**
 * Positional and endgame concepts of a move: pawn structure (isolated, doubled, passed, protected
 * and connected passed pawns), files for rooks, connected rooks, outposts, the bishop pair,
 * development, the centre, king safety (pawn cover, escape squares), piece activity, king
 * activity, the rule of the square, the opposition and rooks behind passed pawns.
 * They need a grid board, two players and pieces tagged pawn/rook/bishop/knight — gamemodes
 * without those simply get none of them.
 */
import { Facts, list } from "./facts.js";
import type { GameFeatures, Insight, InsightAbout } from "./types.js";
import type { Step } from "./tactics.js";

interface Axis {
  file(cell: string): number;
  /** Progress towards the player's promotion side. */
  rank(cell: string): number;
}

function axis(f: Facts, player: string): Axis | null {
  const [fx, fy] = f.forward(player);
  if (fx !== 0 && fy !== 0) return null; // diagonal forward: no files
  return {
    file: (c) => {
      const k = f.coord(c);
      return k ? (fx === 0 ? k[0] : k[1]) : NaN;
    },
    rank: (c) => {
      const k = f.coord(c);
      return k ? k[0] * fx + k[1] * fy : NaN;
    },
  };
}

const pawnsOf = (f: Facts, p: string) => f.pieces(p).filter((x) => f.hasTag(x.id, "pawn"));

interface PawnFacts {
  isolated: Set<string>;
  doubled: Set<string>;
  passed: Set<string>;
}

function pawnFacts(f: Facts, player: string): PawnFacts | null {
  const ax = axis(f, player);
  if (!ax) return null;
  const mine = pawnsOf(f, player);
  const theirs = f.opponents(player).flatMap((o) => pawnsOf(f, o));
  const files = new Map<number, number>();
  for (const p of mine) files.set(ax.file(p.cell!), (files.get(ax.file(p.cell!)) ?? 0) + 1);
  const out: PawnFacts = { isolated: new Set(), doubled: new Set(), passed: new Set() };
  for (const p of mine) {
    const fl = ax.file(p.cell!);
    if (!files.get(fl - 1) && !files.get(fl + 1)) out.isolated.add(p.id);
    if ((files.get(fl) ?? 0) > 1) out.doubled.add(p.id);
    const r = ax.rank(p.cell!);
    if (!theirs.some((t) => Math.abs(ax.file(t.cell!) - fl) <= 1 && ax.rank(t.cell!) > r)) out.passed.add(p.id);
  }
  return out;
}

const fileName = (cell: string) => cell.replace(/\d+$/, "");

/** Non-pawn, non-royal material on the board (both sides): low means an endgame. */
function pieceMaterial(f: Facts): number {
  let v = 0;
  for (const p of Object.values(f.state.pieces)) if (p.location === "board" && !f.royal(p.id) && !f.hasTag(p.id, "pawn")) v += f.value(p.id);
  return v;
}

export function isEndgame(f: Facts): boolean {
  return pieceMaterial(f) <= 26;
}

function centreDistance(f: Facts, cell: string): number {
  const cs = f.s.world.topology.allCellIds.map((c) => f.coord(c)).filter((c): c is [number, number] => !!c);
  const xs = cs.map((c) => c[0]);
  const ys = cs.map((c) => c[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const k = f.coord(cell)!;
  return Math.max(Math.abs(k[0] - cx), Math.abs(k[1] - cy));
}

const cheb = (f: Facts, a: string, b: string) => {
  const p = f.coord(a)!;
  const q = f.coord(b)!;
  return Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]));
};

export function structureInsights(st: Step, features: GameFeatures): Insight[] {
  const { before, after, mover, rec } = st;
  if (!features.grid || !features.twoPlayers) return [];
  const out: Insight[] = [];
  const about: InsightAbout = st.about;
  const opp = after.opponents(mover)[0];
  const moved = rec.piece && after.onBoard(rec.piece) ? after.piece(rec.piece)! : null;
  const say = (now: string, would: string) => (about === "best" ? `${st.san} ${would}` : about === "reply" ? `The reply ${st.san} ${now}` : `It ${now}`);
  const ax = axis(after, mover);
  const endgame = isEndgame(after);

  if (features.pawns && ax && opp) {
    const pb = pawnFacts(before, mover)!;
    const pa = pawnFacts(after, mover)!;
    const ob = pawnFacts(before, opp);
    const oa = pawnFacts(after, opp);
    const fresh = (a: Set<string>, b: Set<string>) => [...a].filter((id) => !b.has(id) && after.onBoard(id));
    const newPassed = fresh(pa.passed, pb.passed);
    if (newPassed.length) {
      const c = newPassed.map((id) => after.piece(id)!.cell!);
      const protectedP = newPassed.filter((id) => pawnsOf(after, mover).some((q) => q.id !== id && (after.threats(mover).get(after.piece(id)!.cell!) ?? []).includes(q.id)));
      out.push({ concept: protectedP.length ? "protected-passed-pawn" : "passed-pawn", category: endgame ? "endgame" : "strategy", about, weight: endgame ? 45 : 30, text: `${say("creates", "would have created")} a ${protectedP.length ? "protected " : ""}passed pawn on ${list(c)}.`, cells: c });
    }
    const pushed = moved && after.hasTag(moved.id, "pawn") && pa.passed.has(moved.id) && pb.passed.has(moved.id) ? moved : null;
    if (pushed && endgame) {
      const linked = [...pa.passed].filter((id) => id !== pushed.id && Math.abs(ax.file(after.piece(id)!.cell!) - ax.file(pushed.cell!)) === 1);
      out.push({ concept: linked.length ? "connected-passed-pawns" : "passed-pawn-push", category: "endgame", about, weight: 35, text: linked.length ? `${say("advances", "would have advanced")} the connected passed pawns, which support each other on the way.` : `${say("pushes", "would have pushed")} the passed pawn towards promotion.`, cells: [pushed.cell!] });
      // The rule of the square: the enemy king cannot catch the pawn.
      const king = after.pieces(opp).find((p) => after.royal(p.id));
      const others = after.pieces(opp).filter((p) => !after.royal(p.id) && !after.hasTag(p.id, "pawn"));
      const target = promotionCell(after, mover, pushed.cell!);
      if (king && !others.length && target) {
        const steps = cheb(after, pushed.cell!, target);
        if (cheb(after, king.cell!, target) > steps) out.push({ concept: "rule-of-the-square", category: "endgame", about, weight: 55, text: `The ${after.name(king.id)} on ${king.cell} is outside the pawn's square: it cannot catch the pawn before it promotes.`, cells: [pushed.cell!, target, king.cell!] });
      }
    }
    const mineIso = fresh(pa.isolated, pb.isolated);
    const mineDbl = fresh(pa.doubled, pb.doubled);
    if (about !== "reply" && mineIso.length) out.push({ concept: "isolated-pawn", category: "strategy", about, weight: 18, text: `${say("leaves", "would have left")} an isolated pawn on ${after.piece(mineIso[0]!)!.cell} (no friendly pawns beside it to protect it).`, cells: mineIso.map((id) => after.piece(id)!.cell!) });
    if (about !== "reply" && mineDbl.length && rec.captures.length) out.push({ concept: "doubled-pawns", category: "strategy", about, weight: 15, text: `${say("doubles", "would have doubled")} pawns on the ${fileName(after.piece(mineDbl[0]!)!.cell!)}-file.`, cells: mineDbl.map((id) => after.piece(id)!.cell!) });
    if (ob && oa) {
      const theirDbl = fresh(oa.doubled, ob.doubled);
      const theirIso = fresh(oa.isolated, ob.isolated);
      if (rec.captures.length && (theirDbl.length || theirIso.length)) out.push({ concept: "pawn-weakness", category: "strategy", about, weight: 20, text: `${say("damages", "would have damaged")} the opponent's pawns: ${theirDbl.length ? "doubled" : "isolated"} pawn${theirDbl.length > 1 ? "s" : ""} on ${list([...theirDbl, ...theirIso].map((id) => after.piece(id)!.cell!))}.`, cells: [...theirDbl, ...theirIso].map((id) => after.piece(id)!.cell!) });
    }
    // Pawn breaks: a pawn move into contact with an enemy pawn, opening lines (middlegames).
    if (moved && !endgame && about !== "reply" && after.hasTag(moved.id, "pawn") && !rec.captures.length) {
      const theirPawns = pawnsOf(after, opp);
      const hit = theirPawns.find((q) => (after.threats(mover).get(q.cell!) ?? []).includes(moved.id)) ?? theirPawns.find((q) => (after.threats(opp).get(moved.cell!) ?? []).includes(q.id));
      if (hit) {
        const heavy = after.pieces(mover).some((p) => (after.hasTag(p.id, "rook") || after.hasTag(p.id, "queen")) && Math.abs(ax.file(p.cell!) - ax.file(moved.cell!)) <= 1);
        out.push({ concept: "pawn-break", category: "strategy", about, weight: 26, text: `${say("strikes", "would have struck")} at the pawn on ${hit.cell} — a pawn break that opens lines${heavy ? " for the rooks" : ""}.`, cells: [moved.cell!, hit.cell!] });
      }
    }
    // Rook behind a passed pawn.
    if (moved && endgame && after.hasTag(moved.id, "rook")) {
      const behind = [...pa.passed].find((id) => ax.file(after.piece(id)!.cell!) === ax.file(moved.cell!) && ax.rank(after.piece(id)!.cell!) > ax.rank(moved.cell!));
      if (behind && !(rec.from && ax.file(rec.from) === ax.file(moved.cell!))) out.push({ concept: "rook-behind-passer", category: "endgame", about, weight: 30, text: `${say("puts", "would have put")} the rook behind the passed pawn, supporting its advance.`, cells: [moved.cell!, after.piece(behind)!.cell!] });
    }
  }

  // Files for rooks.
  if (moved && ax && after.hasTag(moved.id, "rook") && rec.from && ax.file(rec.from) !== ax.file(moved.cell!) && features.pawns) {
    const fl = ax.file(moved.cell!);
    const onFile = Object.values(after.state.pieces).filter((p) => p.location === "board" && p.cell && after.hasTag(p.id, "pawn") && ax.file(p.cell) === fl);
    const own = onFile.filter((p) => p.owner === mover);
    if (!onFile.length) out.push({ concept: "open-file", category: "strategy", about, weight: 22, text: `${say("puts", "would have put")} the rook on the open ${fileName(moved.cell!)}-file.`, cells: [moved.cell!] });
    else if (!own.length) out.push({ concept: "semi-open-file", category: "strategy", about, weight: 18, text: `${say("puts", "would have put")} the rook on the half-open ${fileName(moved.cell!)}-file, aiming at the opponent's pawn.`, cells: [moved.cell!] });
  }

  // Connected rooks.
  if (features.tags.has("rook") && ax) {
    const connected = (f: Facts) => {
      const rooks = f.pieces(mover).filter((p) => f.hasTag(p.id, "rook"));
      if (rooks.length < 2) return false;
      const [a, b] = rooks as [typeof rooks[0], typeof rooks[0]];
      if (ax.rank(a.cell!) !== ax.rank(b.cell!)) return false;
      const ka = f.coord(a.cell!)!;
      const kb = f.coord(b.cell!)!;
      const horizontal = ka[1] === kb[1];
      const lo = horizontal ? Math.min(ka[0], kb[0]) : Math.min(ka[1], kb[1]);
      const hi = horizontal ? Math.max(ka[0], kb[0]) : Math.max(ka[1], kb[1]);
      for (let i = lo + 1; i < hi; i++) {
        const c = horizontal ? f.cellAt(i, ka[1]) : f.cellAt(ka[0], i);
        if (c && f.at(c)) return false;
      }
      return true;
    };
    if (about !== "reply" && !connected(before) && connected(after) && after.state.history.actions.length < 50) out.push({ concept: "connected-rooks", category: "strategy", about, weight: 16, text: `${say("connects", "would have connected")} the rooks: nothing stands between them any more.` });
  }

  // Outposts.
  if (moved && ax && features.pawns && (after.hasTag(moved.id, "knight") || after.hasTag(moved.id, "bishop")) && opp) {
    const oppAx = axis(after, opp);
    const half = halfRank(after, mover);
    const supported = pawnsOf(after, mover).some((q) => (after.threats(mover).get(moved.cell!) ?? []).includes(q.id));
    const chased = oppAx && pawnsOf(after, opp).some((q) => Math.abs(oppAx.file(q.cell!) - oppAx.file(moved.cell!)) === 1 && oppAx.rank(q.cell!) < oppAx.rank(moved.cell!));
    if (half !== null && ax.rank(moved.cell!) > half && supported && !chased && !after.hanging(moved.id)) out.push({ concept: "outpost", category: "strategy", about, weight: 30, text: `${say("plants", "would have planted")} the ${after.name(moved.id)} on an outpost on ${moved.cell}: protected by a pawn, and no enemy pawn can chase it away.`, cells: [moved.cell!] });
  }

  // Development and the centre (opening), king and piece activity.
  const early = after.state.history.actions.length <= 24;
  if (moved && rec.from && rec.to && !rec.captures.length) {
    const home = before.region(mover, "home");
    const minor = after.hasTag(moved.id, "minor_piece") || after.hasTag(moved.id, "knight") || after.hasTag(moved.id, "bishop");
    const closer = centreDistance(after, rec.to) < centreDistance(after, rec.from);
    if (early && minor && home.has(rec.from)) out.push({ concept: "development", category: "strategy", about, weight: 14, text: `${say("develops", "would have developed")} the ${after.name(moved.id)}${closer ? " towards the centre" : ""}.` });
    else if (early && after.hasTag(moved.id, "pawn") && centreDistance(after, rec.to) <= 1 && closer) out.push({ concept: "centre", category: "strategy", about, weight: 12, text: `${say("claims", "would have claimed")} space in the centre.` });
    else if (after.royal(moved.id) && endgame && closer) out.push({ concept: "king-activity", category: "endgame", about, weight: 25, text: `${say("activates", "would have activated")} the king: in the endgame it is a strong piece.` });
    else if (!after.royal(moved.id)) {
      const reach = (f: Facts, id: string) => [...f.threats(mover).entries()].filter(([, ids]) => ids.includes(id)).length;
      const gain = reach(after, moved.id) - reach(before, moved.id);
      if (gain >= 4) out.push({ concept: "activity", category: "strategy", about, weight: 10, text: `${say("activates", "would have activated")} the ${after.name(moved.id)}: it now covers ${gain} more squares.` });
    }
  }

  // King safety: pawn cover and escape squares (pawn moves next to one's own king).
  if (moved && rec.from && after.hasTag(moved.id, "pawn") && ax && about !== "reply") {
    const king = after.pieces(mover).find((p) => after.royal(p.id));
    // Only for a king that has left the centre files (castled or tucked away on a wing).
    const onWing = king ? Math.abs(ax.file(king.cell!) - centreFile(after, ax)) >= 1.5 : false;
    if (king && onWing && cheb(after, king.cell!, rec.from) === 1 && before.region(mover, "home").has(king.cell!) && !endgame) {
      const flightBefore = flights(before, mover, king.cell!);
      const flightAfter = flights(after, mover, king.cell!);
      if (flightBefore === 0 && flightAfter > 0) out.push({ concept: "luft", category: "strategy", about, weight: 22, text: `${say("gives", "would have given")} the king an escape square, guarding against back-rank mates.`, cells: [king.cell!] });
      else if (Math.abs(ax.file(rec.from) - ax.file(king.cell!)) <= 1 && ax.rank(moved.cell!) - ax.rank(rec.from) >= 1) out.push({ concept: "king-cover", category: "strategy", about, weight: 16, text: `${say("weakens", "would have weakened")} the pawn cover in front of the king.`, cells: [king.cell!, moved.cell!] });
    }
  }

  // The opposition (king and pawn endings).
  if (moved && endgame && after.royal(moved.id) && opp && features.pawns) {
    const other = after.pieces(opp).find((p) => after.royal(p.id));
    const onlyPawns = Object.values(after.state.pieces).every((p) => p.location !== "board" || after.royal(p.id) || after.hasTag(p.id, "pawn"));
    if (other && onlyPawns) {
      const a = after.coord(moved.cell!)!;
      const b = after.coord(other.cell!)!;
      const dx = Math.abs(a[0] - b[0]);
      const dy = Math.abs(a[1] - b[1]);
      if ((dx === 0 && dy === 2) || (dy === 0 && dx === 2)) out.push({ concept: "opposition", category: "endgame", about, weight: 40, text: `${say("takes", "would have taken")} the opposition: the other king must give way.`, cells: [moved.cell!, other.cell!] });
    }
  }
  return out;
}

/** The middle file of the board (in the axis' file units). */
function centreFile(f: Facts, ax: Axis): number {
  const files = f.s.world.topology.allCellIds.map((c) => ax.file(c)).filter((x) => !Number.isNaN(x));
  return (Math.min(...files) + Math.max(...files)) / 2;
}

/** Middle of the board along a player's forward direction (in the axis' rank units). */
function halfRank(f: Facts, player: string): number | null {
  const ax = axis(f, player);
  if (!ax) return null;
  const ranks = f.s.world.topology.allCellIds.map((c) => ax.rank(c)).filter((x) => !Number.isNaN(x));
  return (Math.min(...ranks) + Math.max(...ranks)) / 2;
}

/** Cell where a pawn on `cell` promotes (same file, in the player's promotion region). */
function promotionCell(f: Facts, player: string, cell: string): string | null {
  const ax = axis(f, player);
  if (!ax) return null;
  const region = f.region(player, "promotion");
  const fl = ax.file(cell);
  let best: string | null = null;
  for (const c of region) if (ax.file(c) === fl && (!best || ax.rank(c) > ax.rank(best))) best = c;
  return best;
}

/** Empty, unattacked squares next to the king. */
function flights(f: Facts, player: string, kingCell: string): number {
  const k = f.coord(kingCell)!;
  let n = 0;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      if (!dx && !dy) continue;
      const c = f.cellAt(k[0] + dx, k[1] + dy);
      if (c && !f.at(c) && !f.attackers(c, player).length) n++;
    }
  }
  return n;
}
