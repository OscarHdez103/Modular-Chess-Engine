/**
 * Tactical facts of a single move (the played move, the engine's better move, or the opponent's
 * reply): checks, forks and double attacks, discovered attacks, pins and skewers, trapped and
 * overloaded pieces, interference, captures, promotions, castling, rescues and defence. Each is
 * read from the rules' threat maps before and after the move, so it works for any pieces.
 */
import { Facts, article, list, type StepRecord } from "./facts.js";
import type { Insight, InsightAbout } from "./types.js";

export interface Step {
  before: Facts;
  after: Facts;
  mover: string;
  san: string;
  rec: StepRecord;
  about: InsightAbout;
}

/** Verb phrases per perspective: "It forks…", "Nf5 would have forked…", "The reply Nf5 forks…". */
function subject(st: Step, verb: { now: string; would: string }): string {
  if (st.about === "best") return `${st.san} ${verb.would}`;
  if (st.about === "reply") return `The reply ${st.san} ${verb.now}`;
  return `It ${verb.now}`;
}

/** Targets that matter: royal pieces, pieces worth more than the attacker, or undefended ones. */
function juicy(f: Facts, attacker: string, targetId: string): boolean {
  const t = f.piece(targetId);
  if (!t?.cell || !t.owner) return false;
  if (f.royal(targetId)) return true;
  const v = f.value(targetId);
  if (v < 1) return false;
  const defenders = f.defenders(t.cell, t.owner).length;
  return v > f.value(attacker) || !defenders || f.attackers(t.cell, t.owner).length > defenders;
}

/** Enemy pieces attacked by `attacker` in position `f`. */
function targetsOf(f: Facts, attacker: string, mover: string): string[] {
  const a = f.piece(attacker);
  if (!a?.cell) return [];
  const map = f.threats(mover);
  const out: string[] = [];
  for (const o of f.opponents(mover)) {
    for (const p of f.pieces(o)) if ((map.get(p.cell!) ?? []).includes(attacker)) out.push(p.id);
  }
  return out;
}

export function stepTactics(st: Step): Insight[] {
  const { before, after, mover, rec } = st;
  const out: Insight[] = [];
  const moved = rec.piece && after.onBoard(rec.piece) ? rec.piece : null;
  const movedName = rec.piece ? (after.piece(rec.piece) ? after.name(rec.piece) : before.name(rec.piece)) : "piece";
  const opponents = after.opponents(mover);
  const tone = st.about === "reply" ? "bad" : "good";
  const arrowsOf = (from: string | null | undefined, cells: string[]) => (from ? cells.map((c) => ({ from, to: c, tone: tone as "good" | "bad" })) : []);

  // Captures and trades.
  const caps = rec.captures.filter((id) => before.piece(id) && before.piece(id)!.owner !== mover);
  const prev = before.s.state.history.actions.at(-1);
  const prevData = prev?.data as { to?: string | null; captures?: string[] } | undefined;
  const recapturing = !!prev && prev.player !== mover && !!prevData?.captures?.length && prevData.to === rec.to;
  if (caps.length && recapturing) {
    out.push({ concept: "recapture", category: "material", about: st.about, weight: 18, text: `${subject(st, { now: "takes back", would: "would have taken back" })} on ${rec.to}, restoring the material balance.` });
  } else if (caps.length) {
    const gained = caps.reduce((n, id) => n + before.value(id), 0);
    const names = caps.map((id) => before.name(id));
    const recapture = moved ? after.attackers(after.piece(moved)!.cell!, mover).length > 0 : false;
    const mine = moved ? after.value(moved) : 0;
    if (!recapture) out.push({ concept: "free-material", category: "material", about: st.about, weight: 55 + Math.min(30, gained * 4), text: `${subject(st, { now: "wins", would: "would have won" })} ${article(list(names))} for free.`, cells: caps.map((id) => before.piece(id)!.cell!).filter(Boolean) });
    else if (Math.abs(mine - gained) < 0.5) out.push({ concept: "trade", category: "material", about: st.about, weight: 20, text: `${subject(st, { now: "trades", would: "would have traded" })} the ${movedName} for ${article(list(names))}.` });
    else if (mine > gained) out.push({ concept: "capture", category: "material", about: st.about, weight: 25, text: `${subject(st, { now: "takes", would: "would have taken" })} ${article(list(names))}, but the ${movedName} can be taken back.` });
    else out.push({ concept: "capture", category: "material", about: st.about, weight: 35, text: `${subject(st, { now: "takes", would: "would have taken" })} ${article(list(names))}, worth more than the ${movedName}.` });
  }

  // Promotion and underpromotion.
  if (rec.tags.includes("promotion") && moved) {
    const to = after.name(moved);
    const offered = rec.choices?.promotion ? candidatesOf(before, rec) : [];
    const max = offered.length ? Math.max(...offered.map((t) => typeValue(before, t))) : 0;
    const under = offered.length > 1 && typeValue(before, after.piece(moved)!.type) < max;
    out.push({ concept: under ? "underpromotion" : "promotion", category: "tactic", about: st.about, weight: under ? 60 : 45, text: `${subject(st, { now: under ? "underpromotes" : "promotes", would: under ? "would have underpromoted" : "would have promoted" })} to ${article(to)}${under ? " instead of the strongest piece" : ""}.`, cells: [after.piece(moved)!.cell!] });
  }

  if (rec.tags.includes("castling") || /^O-O(-O)?/.test(st.san)) out.push({ concept: "castling", category: "strategy", about: st.about, weight: 25, text: `${subject(st, { now: "castles", would: "would have castled" })}, tucking the king away and bringing the rook into play.` });

  // Checks: plain, discovered, double.
  const checked = opponents.filter((o) => after.inCheck(o));
  let checkers: string[] = [];
  for (const o of checked) {
    for (const k of after.pieces(o).filter((p) => after.royal(p.id))) checkers.push(...(after.threats(mover).get(k.cell!) ?? []));
  }
  checkers = [...new Set(checkers)];
  const kingCells = checked.flatMap((o) => after.pieces(o).filter((p) => after.royal(p.id)).map((p) => p.cell!));
  if (checked.length) {
    const discovered = checkers.filter((c) => c !== moved);
    if (checkers.length >= 2) out.push({ concept: "double-check", category: "tactic", about: st.about, weight: 60, text: `${subject(st, { now: "gives double check", would: "would have given double check" })}: only a king move can answer it.`, cells: kingCells, arrows: checkers.map((c) => ({ from: after.piece(c)!.cell!, to: kingCells[0]!, tone })) });
    else if (discovered.length) out.push({ concept: "discovered-check", category: "tactic", about: st.about, weight: 55, text: `${subject(st, { now: "uncovers a check", would: "would have uncovered a check" })} from the ${after.name(discovered[0]!)} (discovered check).`, cells: kingCells, arrows: [{ from: after.piece(discovered[0]!)!.cell!, to: kingCells[0]!, tone }] });
    else out.push({ concept: "check", category: "tactic", about: st.about, weight: 12, text: `${subject(st, { now: "gives check", would: "would have given check" })}.`, cells: kingCells, ...(moved ? { arrows: arrowsOf(after.piece(moved)!.cell, kingCells) } : {}) });
  }

  // Forks and double attacks.
  if (moved) {
    const cell = after.piece(moved)!.cell!;
    const targets = targetsOf(after, moved, mover).filter((t) => juicy(after, moved, t)).sort((x, y) => after.value(y) - after.value(x));
    // A forking piece that can simply be taken forks nothing — unless it checks and also hits
    // something worth at least as much as itself.
    const safe = !after.hanging(moved) || (targets.some((t) => after.royal(t)) && targets.some((t) => !after.royal(t) && after.value(t) >= after.value(moved)));
    if (targets.length >= 2 && safe) {
      out.push({ concept: "fork", category: "tactic", about: st.about, weight: 70, text: `${subject(st, { now: "forks", would: "would have forked" })} the ${list(targets.map((t) => `${after.name(t)} on ${after.piece(t)!.cell}`))}.`, cells: [cell, ...targets.map((t) => after.piece(t)!.cell!)], arrows: arrowsOf(cell, targets.map((t) => after.piece(t)!.cell!)) });
    } else {
      // Discovered attacks: other pieces that now hit valuable targets.
      const newly: { by: string; t: string }[] = [];
      for (const p of after.pieces(mover)) {
        if (p.id === moved) continue;
        const now = targetsOf(after, p.id, mover).filter((t) => juicy(after, p.id, t) && !after.royal(t));
        const was = new Set(targetsOf(before, p.id, mover));
        for (const t of now) if (!was.has(t)) newly.push({ by: p.id, t });
      }
      const direct = targets.filter((t) => !after.royal(t));
      if (newly.length && !checked.length) {
        const d = newly[0]!;
        out.push({ concept: "discovered-attack", category: "tactic", about: st.about, weight: direct.length ? 60 : 45, text: `${subject(st, { now: "uncovers an attack", would: "would have uncovered an attack" })} by the ${after.name(d.by)} on the ${after.name(d.t)}${direct.length ? `, while the ${movedName} attacks the ${after.name(direct[0]!)} — two threats at once` : ""}.`, cells: [after.piece(d.t)!.cell!, ...direct.map((t) => after.piece(t)!.cell!)], arrows: [{ from: after.piece(d.by)!.cell!, to: after.piece(d.t)!.cell!, tone }, ...arrowsOf(cell, direct.map((t) => after.piece(t)!.cell!))] });
      } else if (checked.length && direct.length && safe) {
        out.push({ concept: "double-attack", category: "tactic", about: st.about, weight: 62, text: `${subject(st, { now: "gives check and attacks", would: "would have given check and attacked" })} the ${after.name(direct[0]!)} at the same time.`, cells: [kingCells[0]!, after.piece(direct[0]!)!.cell!], arrows: arrowsOf(cell, [after.piece(direct[0]!)!.cell!]) });
      } else if (direct.length === 1 && !caps.length && safe) {
        const t = direct[0]!;
        const tc = after.piece(t)!.cell!;
        const und = !after.defenders(tc, after.piece(t)!.owner!).length;
        const why = und ? "" : after.value(t) > after.value(moved) ? `, worth more than the ${movedName}` : ", attacked more times than it is defended";
        out.push({ concept: "threat", category: "tactic", about: st.about, weight: 22, text: `${subject(st, { now: "attacks", would: "would have attacked" })} the ${und ? "undefended " : ""}${after.name(t)} on ${tc}${why}.`, cells: [tc], arrows: arrowsOf(cell, [tc]) });
      }
    }
    // Pins and skewers by the moved piece: a piece in its line shields a more (or less) valuable one.
    out.push(...pinsBy(st, moved));
    if (st.about !== "reply") out.push(...xrays(st, moved));
  }

  // Trapped pieces and overloaded defenders (two-player turn order: the opponent moves next).
  if (st.about !== "reply") {
    for (const o of opponents) {
      for (const p of after.pieces(o)) {
        if (after.royal(p.id) || after.value(p.id) < 3 || !after.hanging(p.id) || before.hanging(p.id)) continue;
        if (trapped(after, p.id)) out.push({ concept: "trapped-piece", category: "tactic", about: st.about, weight: 58, text: `${subject(st, { now: "traps", would: "would have trapped" })} the ${after.name(p.id)} on ${p.cell}: every square it can go to is covered.`, cells: [p.cell!] });
      }
    }
    const over = overloaded(after, mover);
    if (over && !overloaded(before, mover)) out.push({ concept: "overloaded-defender", category: "tactic", about: st.about, weight: 45, text: `${subject(st, { now: "overloads", would: "would have overloaded" })} the ${after.name(over.defender)}: it alone guards the ${list(over.guarded.map((g) => `${after.name(g)} on ${after.piece(g)!.cell}`))}.`, cells: [after.piece(over.defender)!.cell!, ...over.guarded.map((g) => after.piece(g)!.cell!)] });
    // Interference: the moved piece cuts a defence, leaving an enemy piece hanging.
    if (moved) {
      for (const o of opponents) {
        for (const p of after.pieces(o)) {
          if (after.royal(p.id) || !after.hanging(p.id) || before.hanging(p.id) || caps.length) continue;
          // Same defender, same square, no longer defending: the moved piece stands in the way.
          const lost = before.defenders(p.cell!, o).filter((d) => after.onBoard(d) && after.piece(d)!.cell === before.piece(d)?.cell && !after.defenders(p.cell!, o).includes(d));
          const newAttackers = after.attackers(p.cell!, o).some((x) => !before.attackers(p.cell!, o).includes(x));
          if (newAttackers) continue;
          if (lost.length) {
            out.push({ concept: "interference", category: "tactic", about: st.about, weight: 48, text: `${subject(st, { now: "cuts off", would: "would have cut off" })} the ${after.name(lost[0]!)}'s defence of the ${after.name(p.id)} (interference).`, cells: [after.piece(moved)!.cell!, p.cell!] });
            break;
          }
        }
      }
    }
  }

  // Rescue and defence (the mover's own pieces).
  if (rec.from && moved && !caps.length && st.about !== "reply") {
    const wasHanging = before.hanging(rec.piece!);
    if (wasHanging && !after.hanging(moved) && after.value(moved) >= 3) out.push({ concept: "rescue", category: "tactic", about: st.about, weight: 30, text: `${subject(st, { now: "saves", would: "would have saved" })} the attacked ${movedName}.` });
    const defended = after.pieces(mover).find((p) => p.id !== moved && before.hanging(p.id) && !after.hanging(p.id) && after.value(p.id) >= 2);
    if (defended) out.push({ concept: "defence", category: "tactic", about: st.about, weight: 28, text: `${subject(st, { now: "protects", would: "would have protected" })} the ${after.name(defended.id)} on ${defended.cell}.`, cells: [defended.cell!] });
  }

  // Abilities (custom mechanics): named with their description.
  if (rec.kind === "ability" && rec.ability) {
    const def = after.s.world.snapshot.definitions[rec.ability] as { name?: string; description?: string } | undefined;
    if (def) out.push({ concept: "ability", category: "rules", about: st.about, weight: 30, text: `${subject(st, { now: "uses", would: "would have used" })} ${def.name ?? "an ability"}${def.description ? ` — ${def.description.replace(/\.$/, "")}` : ""}.` });
  }
  return out;
}

function candidatesOf(f: Facts, rec: StepRecord): string[] {
  try {
    const p = f.s.actingPlayers()[0];
    const legal = p ? f.s.legalActions(p) : [];
    return [...new Set(legal.filter((a) => a.from === rec.from && a.to === rec.to && a.choices?.promotion).map((a) => String(a.choices!.promotion)))];
  } catch {
    return [];
  }
}

function typeValue(f: Facts, type: string): number {
  try {
    return Number(f.s.world.pieceType(type).materialValue ?? 0);
  } catch {
    return 0;
  }
}

/** Pins (the shielded piece is worth more, or royal) and skewers (the front piece is). */
function pinsBy(st: Step, attacker: string): Insight[] {
  const { after, mover } = st;
  const out: Insight[] = [];
  const a = after.piece(attacker)!;
  for (const t of targetsOf(after, attacker, mover)) {
    const front = after.piece(t)!;
    const gone = after.without(t);
    if (!gone) continue;
    const behind = targetsOf(gone, attacker, mover).filter((x) => x !== t && !targetsOf(after, attacker, mover).includes(x));
    for (const b of behind) {
      const back = after.piece(b)!;
      const vf = after.value(t);
      const vb = after.value(b);
      const tone = st.about === "reply" ? ("bad" as const) : ("good" as const);
      if (vb > vf && after.value(attacker) <= vb && (after.royal(b) || vb >= 5)) {
        const absolute = after.royal(b);
        out.push({ concept: "pin", category: "tactic", about: st.about, weight: absolute ? 48 : 38, text: `${subject(st, { now: "pins", would: "would have pinned" })} the ${after.name(t)} on ${front.cell} to the ${after.name(b)}${absolute ? ": it cannot move" : ""}.`, cells: [front.cell!, back.cell!], arrows: [{ from: a.cell!, to: back.cell!, tone }] });
      } else if (vf > vb && (after.royal(t) || after.hanging(t) || vf > after.value(attacker)) && !after.hanging(attacker)) {
        out.push({ concept: "skewer", category: "tactic", about: st.about, weight: 55, text: `${subject(st, { now: "skewers", would: "would have skewered" })} the ${after.name(t)} and the ${after.name(b)} behind it: when the ${after.name(t)} moves, the ${after.name(b)} falls.`, cells: [front.cell!, back.cell!], arrows: [{ from: a.cell!, to: back.cell!, tone }] });
      }
      break;
    }
  }
  return out;
}

/** Every move of the piece lands on a square where it can be won. */
function trapped(f: Facts, id: string): boolean {
  const p = f.piece(id)!;
  let moves: { to?: string | null }[];
  try {
    moves = f.s.rules.pseudoLegal(p.owner!).filter((a) => a.piece === id && a.to);
  } catch {
    return false;
  }
  if (!moves.length) return true;
  const v = f.value(id);
  for (const m of moves) {
    const to = m.to!;
    const occupant = f.at(to);
    if (occupant && occupant.owner !== p.owner && f.value(occupant.id) >= v - 0.5) return false; // trades itself off
    const att = f.attackers(to, p.owner!);
    if (!att.length) return false;
    if (Math.min(...att.map((x) => f.value(x))) >= v && f.defenders(to, p.owner!).length) return false;
  }
  return true;
}

/** An enemy piece that is the only defender of two attacked pieces. */
function overloaded(f: Facts, mover: string): { defender: string; guarded: string[] } | null {
  for (const o of f.opponents(mover)) {
    const by = new Map<string, string[]>();
    for (const p of f.pieces(o)) {
      if (f.royal(p.id) || f.value(p.id) < 1) continue;
      const att = f.attackers(p.cell!, o);
      if (!att.length) continue;
      const def = f.defenders(p.cell!, o);
      if (def.length !== 1) continue;
      if (Math.min(...att.map((x) => f.value(x))) < f.value(p.id) && f.value(p.id) >= 3) continue; // already lost anyway
      by.set(def[0]!, [...(by.get(def[0]!) ?? []), p.id]);
    }
    for (const [d, g] of by) if (g.length >= 2 && !f.royal(d)) return { defender: d, guarded: g };
  }
  return null;
}

/**
 * X-rays of the moved piece: a battery (it lines up behind its own piece towards an enemy target —
 * if the front piece moves or captures, the back one continues) and x-ray defence (it guards an own
 * piece through an enemy piece).
 */
function xrays(st: Step, mover0: string): Insight[] {
  const { after, mover } = st;
  const a = after.piece(mover0)!;
  if (!a.cell || after.royal(mover0)) return [];
  const map = after.threats(mover);
  const hits = (f: Facts, id: string) => [...f.threats(mover).entries()].filter(([, ids]) => ids.includes(id)).map(([c]) => c);
  const now = new Set(hits(after, mover0));
  const out: Insight[] = [];
  const say = (n: string, w: string) => (st.about === "best" ? `${st.san} ${w}` : `It ${n}`);
  for (const cell of now) {
    const front = after.at(cell);
    if (!front || front.id === mover0) continue;
    const gone = after.without(front.id);
    if (!gone) continue;
    const extra = hits(gone, mover0).filter((c) => !now.has(c) && c !== cell);
    if (front.owner === mover) {
      // Battery: through an own piece onto an enemy piece or the enemy king's square.
      const target = extra.map((c) => after.at(c)).find((p) => p && p.owner !== mover && (after.royal(p.id) || after.value(p.id) >= 3));
      if (target && (map.get(target.cell!) ?? []).includes(front.id)) {
        out.push({ concept: "x-ray", category: "tactic", about: st.about, weight: 34, text: `${say("lines up behind the", "would have lined up behind the")} ${after.name(front.id)}: a battery aimed at the ${after.name(target.id)} on ${target.cell}.`, cells: [a.cell, front.cell!, target.cell!], arrows: [{ from: a.cell, to: target.cell!, tone: "good" }] });
        break;
      }
    } else {
      // X-ray defence: guarding an own piece through an enemy one.
      const guarded = extra.map((c) => after.at(c)).find((p) => p && p.owner === mover && !after.royal(p.id) && after.value(p.id) >= 3 && after.attackers(p.cell!, mover).length > 0);
      if (guarded) {
        out.push({ concept: "x-ray", category: "tactic", about: st.about, weight: 30, text: `${say("guards the", "would have guarded the")} ${after.name(guarded.id)} on ${guarded.cell} through the ${after.name(front.id)} (x-ray).`, cells: [a.cell, front.cell!, guarded.cell!], arrows: [{ from: a.cell, to: guarded.cell!, tone: "info" }] });
        break;
      }
    }
  }
  return out;
}
