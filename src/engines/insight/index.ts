/**
 * Review explanations (spec §26, 2026-12-22): combines the detectors into a structured
 * explanation of one move — what it does, what it allows (the opponent's best reply line), what
 * the better move would have done and why — plus a short summary for the review panel.
 *
 * Inputs are the positions before and after the move and the engine's lines from the same
 * analysis that classified it, so explanations and move-quality marks never disagree. Detectors
 * that need features a gamemode lacks (royal pieces, pawns, a grid) are skipped; gamemodes can
 * disable concepts and content packs can add their own (review_concept definitions).
 */
import type { GameSession } from "../../session/session.js";
import { expectedPoints, qualityInfo } from "../quality.js";
import { MATE } from "../types.js";
import { Facts, featuresOf, playOut, recordOf } from "./facts.js";
import { describeGain, describeLoss, lineInsights, matePattern, mateIn, type LineInfo } from "./lines.js";
import { isEndgame, structureInsights } from "./structure.js";
import { stepTactics, type Step } from "./tactics.js";
import { canPass, threatsOf, zugzwang } from "./threats.js";
import type { GameFeatures, Insight, MoveExplanation, PackConcept, ReviewConfig } from "./types.js";

export type { Insight, MoveExplanation, ReviewConfig, PackConcept, GameFeatures } from "./types.js";

/** Every built-in concept (id → label, category); gamemodes disable them by id. */
export const CONCEPTS: Record<string, { label: string; category: Insight["category"]; needs?: (keyof Omit<GameFeatures, "tags">)[] }> = {
  checkmate: { label: "Checkmate", category: "result" },
  "back-rank-mate": { label: "Back-rank mate", category: "tactic", needs: ["royal", "grid"] },
  "smothered-mate": { label: "Smothered mate", category: "tactic", needs: ["royal", "grid"] },
  "forced-mate": { label: "Forced mate", category: "tactic", needs: ["royal"] },
  "allows-mate": { label: "Allows mate", category: "tactic", needs: ["royal"] },
  "missed-mate": { label: "Missed mate", category: "tactic", needs: ["royal"] },
  "faster-mate": { label: "Faster mate", category: "tactic", needs: ["royal"] },
  "wins-game": { label: "Wins the game", category: "result" },
  stalemate: { label: "Stalemate", category: "endgame" },
  "stalemate-trick": { label: "Stalemate trick", category: "endgame" },
  repetition: { label: "Repetition", category: "endgame" },
  "perpetual-check": { label: "Perpetual check", category: "endgame", needs: ["royal"] },
  "free-material": { label: "Wins material", category: "material" },
  capture: { label: "Capture", category: "material" },
  trade: { label: "Exchange", category: "material" },
  recapture: { label: "Recapture", category: "material" },
  "hanging-piece": { label: "Hanging piece", category: "material" },
  "delayed-material-loss": { label: "Delayed material loss", category: "material" },
  "missed-win": { label: "Missed win of material", category: "material" },
  check: { label: "Check", category: "tactic", needs: ["royal"] },
  "double-check": { label: "Double check", category: "tactic", needs: ["royal"] },
  "discovered-check": { label: "Discovered check", category: "tactic", needs: ["royal"] },
  "discovered-attack": { label: "Discovered attack", category: "tactic" },
  "double-attack": { label: "Double attack", category: "tactic" },
  fork: { label: "Fork", category: "tactic" },
  pin: { label: "Pin", category: "tactic" },
  skewer: { label: "Skewer", category: "tactic" },
  threat: { label: "Threat", category: "tactic" },
  "trapped-piece": { label: "Trapped piece", category: "tactic" },
  "overloaded-defender": { label: "Overloaded defender", category: "tactic" },
  interference: { label: "Interference", category: "tactic" },
  "removing-the-defender": { label: "Removing the defender", category: "tactic" },
  deflection: { label: "Deflection", category: "tactic" },
  decoy: { label: "Decoy", category: "tactic" },
  clearance: { label: "Clearance", category: "tactic" },
  zwischenzug: { label: "In-between move", category: "tactic" },
  desperado: { label: "Desperado", category: "tactic" },
  "forcing-sequence": { label: "Forcing sequence", category: "tactic" },
  sacrifice: { label: "Sacrifice", category: "tactic" },
  promotion: { label: "Promotion", category: "tactic" },
  underpromotion: { label: "Underpromotion", category: "tactic" },
  rescue: { label: "Saves a piece", category: "tactic" },
  defence: { label: "Defence", category: "tactic" },
  "only-move": { label: "Only move", category: "tactic" },
  "x-ray": { label: "X-ray", category: "tactic" },
  "mate-threat": { label: "Mate threat", category: "tactic", needs: ["royal", "twoPlayers"] },
  prophylaxis: { label: "Prophylaxis", category: "strategy", needs: ["twoPlayers"] },
  zugzwang: { label: "Zugzwang", category: "endgame", needs: ["twoPlayers"] },
  "pawn-break": { label: "Pawn break", category: "strategy", needs: ["grid", "pawns"] },
  castling: { label: "Castling", category: "strategy" },
  development: { label: "Development", category: "strategy", needs: ["grid"] },
  centre: { label: "Centre", category: "strategy", needs: ["grid", "pawns"] },
  activity: { label: "Piece activity", category: "strategy", needs: ["grid"] },
  "king-cover": { label: "King safety", category: "strategy", needs: ["grid", "pawns", "royal"] },
  luft: { label: "Escape square", category: "strategy", needs: ["grid", "pawns", "royal"] },
  "isolated-pawn": { label: "Isolated pawn", category: "strategy", needs: ["grid", "pawns"] },
  "doubled-pawns": { label: "Doubled pawns", category: "strategy", needs: ["grid", "pawns"] },
  "pawn-weakness": { label: "Pawn weaknesses", category: "strategy", needs: ["grid", "pawns"] },
  "passed-pawn": { label: "Passed pawn", category: "strategy", needs: ["grid", "pawns"] },
  "protected-passed-pawn": { label: "Protected passed pawn", category: "strategy", needs: ["grid", "pawns"] },
  "connected-passed-pawns": { label: "Connected passed pawns", category: "endgame", needs: ["grid", "pawns"] },
  "passed-pawn-push": { label: "Passed pawn", category: "endgame", needs: ["grid", "pawns"] },
  "open-file": { label: "Open file", category: "strategy", needs: ["grid", "pawns"] },
  "semi-open-file": { label: "Half-open file", category: "strategy", needs: ["grid", "pawns"] },
  "connected-rooks": { label: "Connected rooks", category: "strategy", needs: ["grid"] },
  outpost: { label: "Outpost", category: "strategy", needs: ["grid", "pawns"] },
  "bishop-pair": { label: "Bishop pair", category: "strategy" },
  simplification: { label: "Simplification", category: "strategy" },
  "king-activity": { label: "King activity", category: "endgame", needs: ["grid", "royal"] },
  "rule-of-the-square": { label: "Rule of the square", category: "endgame", needs: ["grid", "pawns", "royal"] },
  opposition: { label: "Opposition", category: "endgame", needs: ["grid", "pawns", "royal"] },
  "rook-behind-passer": { label: "Rook behind the passed pawn", category: "endgame", needs: ["grid", "pawns"] },
  "throws-away-win": { label: "Throws away the win", category: "result" },
  "saves-game": { label: "Saves the game", category: "result" },
  "missed-draw": { label: "Missed draw", category: "result" },
  "keeps-advantage": { label: "Keeps the advantage", category: "result" },
  ability: { label: "Ability", category: "rules" },
};

export interface ExplainInput {
  before: GameSession;
  after: GameSession;
  mover: string;
  quality: string;
  /** Mover's view, centipawns: the best line's score and the played move's. */
  scores: { best: number; played: number };
  /** Best line of the position before the move (the mover acts first). */
  bestLine: (LineInfo & { san: string }) | null;
  bestDiffers: boolean;
  /** Second-best line before the move (for "only move"). */
  secondLine?: LineInfo | null;
  /** The opponent's best line after the move (score from the opponent's view). */
  replyLine: LineInfo | null;
  sacrifice?: boolean;
  config?: ReviewConfig | null;
}

const BAD = new Set(["inaccuracy", "mistake", "blunder"]);
/** Findings that explain why a move was bad (the summary of an error uses only these). */
const BAD_CONCEPTS = new Set(["allows-mate", "hanging-piece", "delayed-material-loss", "stalemate-trick", "fork", "skewer", "pin", "double-check", "discovered-check", "discovered-attack", "double-attack", "trapped-piece", "removing-the-defender", "deflection", "decoy", "clearance", "zwischenzug", "forcing-sequence", "perpetual-check", "repetition", "stalemate", "isolated-pawn", "doubled-pawns", "king-cover", "back-rank-mate", "smothered-mate"]);
const GOOD = new Set(["brilliant", "great", "best", "excellent"]);

function packConcepts(st: Step, concepts: PackConcept[]): Insight[] {
  const out: Insight[] = [];
  const f = st.after;
  const moved = st.rec.piece ? (f.piece(st.rec.piece) ?? st.before.piece(st.rec.piece)) : undefined;
  const typeOf = moved?.type ?? st.rec.pieceType ?? "";
  const tags = typeOf ? f.s.world.pieceType(typeOf).tags : [];
  for (const c of concepts) {
    const w = c.when ?? {};
    if (w.actionTags?.length && !w.actionTags.every((t) => st.rec.tags.includes(t))) continue;
    if (w.abilities?.length && !(st.rec.ability && w.abilities.includes(st.rec.ability))) continue;
    if (w.pieceTypes?.length && !w.pieceTypes.includes(typeOf)) continue;
    if (w.pieceTags?.length && !w.pieceTags.every((t) => tags.includes(t))) continue;
    if (w.captures !== undefined && w.captures !== st.rec.captures.length > 0) continue;
    if (w.check !== undefined && w.check !== /[+#]/.test(st.san)) continue;
    if (!w.actionTags && !w.abilities && !w.pieceTypes && !w.pieceTags && w.captures === undefined && w.check === undefined) continue;
    const abilityName = st.rec.ability ? String((f.s.world.snapshot.definitions[st.rec.ability] as { name?: string } | undefined)?.name ?? st.rec.ability) : "";
    const text = c.text.replace(/\{piece\}/g, typeOf ? f.s.world.pieceType(typeOf).name.toLowerCase() : "piece").replace(/\{san\}/g, st.san).replace(/\{from\}/g, st.rec.from ?? "").replace(/\{to\}/g, st.rec.to ?? "").replace(/\{ability\}/g, abilityName);
    out.push({ concept: c.id, label: c.name, category: c.category, about: st.about, weight: c.weight ?? 40, text });
  }
  return out;
}

function applies(concept: string, features: GameFeatures, disabled: Set<string>): boolean {
  if (disabled.has(concept)) return false;
  const c = CONCEPTS[concept];
  return !c?.needs || c.needs.every((n) => features[n]);
}

/** Facts of one move from `before` (in `s` after it was played). */
function stepOf(before: GameSession, after: GameSession, mover: string, san: string, about: Step["about"]): Step | null {
  const rec = recordOf(after);
  if (!rec) return null;
  return { before: new Facts(before), after: new Facts(after), mover, san, rec, about };
}

const REPLY_CONCEPTS = new Set(["fork", "skewer", "pin", "double-check", "discovered-check", "discovered-attack", "double-attack", "trapped-piece"]);

/** Explains a move; never throws (an unexplainable move gets an honest summary). */
export function explainMove(i: ExplainInput): MoveExplanation {
  let insights: Insight[] = [];
  try {
    insights = collect(i);
  } catch {
    insights = [];
  }
  const features = featuresOf(i.after);
  const disabled = new Set(i.config?.disable ?? []);
  const seen = new Set<string>();
  insights = insights
    .filter((x) => applies(x.concept, features, disabled))
    // The better move is explained only when it was a miss or a big threat.
    .filter((x) => x.about !== "best" || BEST_WORTHY.has(x.concept))
    .filter((x) => {
      const k = `${x.about}|${x.concept}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => b.weight - a.weight);
  return { summary: summarise(i, insights), insights };
}

function collect(i: ExplainInput): Insight[] {
  const { before, after, mover } = i;
  const features = featuresOf(after);
  const out: Insight[] = [];
  const played = stepOf(before, after, mover, String((after.state.history.actions.at(-1)?.data as { san?: string } | undefined)?.san ?? ""), "played");
  if (!played) return out;
  const fa = played.after;
  const bad = BAD.has(i.quality);
  const prev = before.state.history.actions.at(-1);
  const prevCap = prev && prev.player !== mover && ((prev.data as { captures?: string[] }).captures?.length ?? 0) > 0 ? { cell: String((prev.data as { to?: string }).to ?? "") } : null;

  // The result of the move itself.
  if (after.result?.status === "won" && after.result.winners.includes(mover)) {
    const pat = fa.inCheck(fa.opponents(mover)[0] ?? "") ? matePattern(fa, mover) : null;
    out.push({ concept: /#/.test(played.san) || pat ? "checkmate" : "wins-game", category: "result", about: "played", weight: 100, text: /#/.test(played.san) || pat ? "It delivers checkmate." : `It wins the game (${after.result.reason}).` });
    if (pat) out.push({ concept: pat.concept, category: "tactic", about: "played", weight: 90, text: pat.text, cells: pat.cells });
    return out;
  }
  if (after.result?.status === "drawn") {
    const winning = expectedPoints(i.scores.best) >= 0.7;
    out.push({ concept: /stalemate/.test(String(after.result.reason)) ? "stalemate" : "repetition", category: "endgame", about: "played", weight: winning ? 95 : 50, text: `It ends the game in a draw (${after.result.reason})${winning ? " — from a winning position" : ""}.` });
  }

  const own = packConcepts(played, i.config?.concepts ?? []);
  // A pack's own explanation replaces the generic "uses an ability" sentence.
  out.push(...stepTactics(played).filter((x) => !(own.length && x.concept === "ability")), ...structureInsights(played, features), ...own);
  if (i.sacrifice && !bad) out.push({ concept: "sacrifice", category: "tactic", about: "played", weight: 65, text: "It gives up material on purpose: the engine's line shows enough in return." });

  // What the move allows: the opponent's best reply line.
  const reply = i.replyLine;
  if (reply?.pv.length && !after.result) {
    const m = mateIn(reply);
    const line = playOut(after, reply.pv, 6);
    if (m !== null && m > 0) {
      out.push({ concept: "allows-mate", category: "tactic", about: "reply", weight: 95, text: m === 1 ? `It allows mate in one (${line.plies[0]?.rec.san || reply.pv[0]}).` : `It allows a forced mate in ${m}.`, line: { from: "after", moves: reply.pv.slice(0, m * 2 - 1) } });
      if (line.end.result?.status === "won") {
        const pat = matePattern(new Facts(line.end), line.plies.at(-1)?.player ?? "");
        if (pat) out.push({ concept: pat.concept, category: "tactic", about: "reply", weight: 70, text: pat.text, cells: pat.cells });
      }
    } else if (m !== null && m < 0) {
      // The opponent is mated in -m of its moves: the mover mates in -m more, counting this move -m + 1.
      const line = completeMate(after, [played.san, ...reply.pv.slice(0, -m * 2)]);
      out.push({ concept: "forced-mate", category: "tactic", about: "played", weight: 92, text: `It forces mate in ${-m + 1}.`, line: { from: "before", moves: line } });
    } else {
      if (bad) {
        const loss = describeLoss(line, mover, played.rec.piece && fa.onBoard(played.rec.piece) ? played.rec.piece : null);
        if (loss) out.push(loss);
      }
      const r0 = line.plies[0];
      if (r0 && bad) {
        const rs = stepOf(r0.before, r0.after, r0.player, r0.san, "reply");
        if (rs) out.push(...stepTactics(rs).filter((x) => REPLY_CONCEPTS.has(x.concept)).map((x) => ({ ...x, weight: x.weight + 5, line: { from: "after" as const, moves: line.plies.slice(0, 3).map((p) => p.san) } })));
      }
      if (bad) out.push(...lineInsights(line, line.plies[0]?.player ?? "", "reply", "after").filter((x) => x.concept !== "forcing-sequence" || bad));
      if (/stalemate/.test(String(line.end.result?.reason ?? "")) && expectedPoints(i.scores.best) >= 0.7) out.push({ concept: "stalemate-trick", category: "endgame", about: "reply", weight: 85, text: "It allows a stalemate trick: the opponent can force a stalemate.", line: { from: "after", moves: line.plies.map((p) => p.san) } });
    }
    // Patterns of the played move's own line (the move followed by the engine's continuation).
    if (!bad) {
      const own = playOut(before, [played.san, ...reply.pv], 7);
      out.push(...lineInsights(own, mover, "played", "before", { previousCapture: prevCap }));
    }
  }

  // What the better move would have done.
  const best = i.bestLine;
  if (best?.pv.length && i.bestDiffers && !GOOD.has(i.quality)) {
    const m = mateIn(best);
    const playedMate = i.scores.played >= MATE - 1000 ? Math.max(1, Math.round((MATE - i.scores.played) / 2)) : null;
    const line = playOut(before, best.pv, 6);
    if (m !== null && m > 0 && playedMate === null) out.push({ concept: "missed-mate", category: "tactic", about: "best", weight: 96, text: m === 1 ? `${line.plies[0]?.rec.san || best.pv[0]} was mate.` : `${line.plies[0]?.rec.san || best.pv[0]} would have forced mate in ${m}.`, line: { from: "before", moves: best.pv.slice(0, m * 2 - 1) } });
    else if (m !== null && m > 0 && playedMate !== null && playedMate > m) out.push({ concept: "faster-mate", category: "tactic", about: "best", weight: 40, text: `${line.plies[0]?.rec.san || best.pv[0]} mates faster (in ${m}, not ${playedMate}).`, line: { from: "before", moves: best.pv.slice(0, m * 2 - 1) } });
    else {
      const gain = describeGain(line, mover);
      if (gain) out.push(gain);
      const b0 = line.plies[0];
      if (b0) {
        const bs = stepOf(b0.before, b0.after, mover, b0.san, "best");
        if (bs) out.push(...stepTactics(bs).map((x) => ({ ...x, line: x.line ?? { from: "before" as const, moves: line.plies.slice(0, 3).map((p) => p.san) } })), ...structureInsights(bs, features));
      }
      out.push(...lineInsights(line, mover, "best", "before", { previousCapture: prevCap }));
    }
  }

  // Threats found by passing the turn (rules only): mate threats, prophylaxis, zugzwang.
  const opp = fa.opponents(mover)[0];
  if (opp && features.twoPlayers && !after.result && canPass(after)) {
    const quiet = !played.rec.captures.length;
    if (!bad && !/[+#]/.test(played.san)) {
      const t = threatsOf(after, mover);
      if (t.mate) out.push({ concept: "mate-threat", category: "tactic", about: "played", weight: 62, text: `It threatens mate (${t.mate.san}).`, ...(t.mate.from && t.mate.to ? { arrows: [{ from: t.mate.from, to: t.mate.to, tone: "good" as const }], cells: [t.mate.to] } : {}) });
    }
    if (!bad && quiet) {
      const was = threatsOf(before, opp);
      const now = threatsOf(after, opp);
      if (was.mate && !now.mate) out.push({ concept: "prophylaxis", category: "strategy", about: "played", weight: 64, text: `It stops the mate threat (${was.mate.san}).`, ...(was.mate.from && was.mate.to ? { arrows: [{ from: was.mate.from, to: was.mate.to, tone: "bad" as const }] } : {}) });
      else if (was.win && (!now.win || now.win.piece !== was.win.piece) && was.win.piece !== played.rec.piece && !out.some((x) => x.concept === "defence" || x.concept === "rescue")) out.push({ concept: "prophylaxis", category: "strategy", about: "played", weight: 38, text: `Prophylaxis: it takes away ${was.win.san}, which would have won the ${was.win.name}.`, ...(was.win.from && was.win.to ? { arrows: [{ from: was.win.from, to: was.win.to, tone: "bad" as const }] } : {}) });
    }
    if (bad && !reply?.pv.length) {
      const now = threatsOf(after, opp);
      if (now.mate) out.push({ concept: "allows-mate", category: "tactic", about: "reply", weight: 95, text: `It allows mate in one (${now.mate.san}).`, ...(now.mate.from && now.mate.to ? { arrows: [{ from: now.mate.from, to: now.mate.to, tone: "bad" as const }] } : {}) });
    }
    if (!bad && isEndgame(fa) && zugzwang(after, mover)) out.push({ concept: "zugzwang", category: "endgame", about: "played", weight: 66, text: "Zugzwang: every move the opponent has makes things worse — passing would hold, but passing is not allowed." });
  }

  // Only move: the second-best line is much worse.
  if (i.secondLine && !i.bestDiffers && expectedPoints(i.scores.best) - expectedPoints(i.secondLine.score) >= 0.2) out.push({ concept: "only-move", category: "tactic", about: "played", weight: 50, text: "It is the only move that keeps the position together: every other move is clearly worse." });

  // Swings of the result (winning chances).
  const wb = expectedPoints(i.scores.best);
  const wa = expectedPoints(i.scores.played);
  if (bad && wb >= 0.85 && wa <= 0.6) out.push({ concept: "throws-away-win", category: "result", about: "played", weight: 88, text: wa >= 0.4 ? "It throws away a winning position: the game is level again." : "It throws away a winning position and even turns it around." });
  else if (bad && wb >= 0.4 && wb <= 0.6 && wa <= 0.2) out.push({ concept: "missed-draw", category: "result", about: "played", weight: 80, text: "The position could still be held; after this move it is lost." });
  else if (!bad && wb <= 0.25 && wa >= 0.4) out.push({ concept: "saves-game", category: "result", about: "played", weight: 70, text: "It saves a difficult position." });
  if (!bad && wa >= 0.8 && played.rec.captures.length && fa.balance(mover) >= 2 && out.some((x) => x.concept === "trade")) out.push({ concept: "simplification", category: "strategy", about: "played", weight: 30, text: "Trading pieces while ahead brings the win closer: fewer pieces, less counterplay." });
  if (features.tags.has("bishop") && features.twoPlayers && reply?.pv.length && played.rec.captures.length) {
    const end = new Facts(playOut(after, reply.pv, 1).end);
    const opp = fa.opponents(mover)[0]!;
    const bishops = (f: Facts, p: string) => f.pieces(p).filter((x) => f.hasTag(x.id, "bishop")).length;
    if (bishops(played.before, mover) === 2 && bishops(end, mover) === 1 && bishops(end, opp) === 2 && played.rec.piece && played.before.hasTag(played.rec.piece, "bishop")) out.push({ concept: "bishop-pair", category: "strategy", about: "played", weight: 15, text: "It gives up the bishop pair: the opponent keeps both bishops." });
  }
  if (isEndgame(fa) && features.royal && !out.length && GOOD.has(i.quality)) out.push({ concept: "keeps-advantage", category: "result", about: "played", weight: 5, text: wa >= 0.8 ? "It keeps the winning advantage." : "It keeps the balance." });
  return out;
}

/** Findings about the better move worth mentioning: misses and big threats only. */
const BEST_WORTHY = new Set(["missed-mate", "faster-mate", "missed-win", "fork", "skewer", "double-attack", "discovered-attack", "double-check", "discovered-check", "trapped-piece", "removing-the-defender", "deflection", "decoy", "mate-threat"]);

const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
const sentence = (t: string) => t.replace(/\.$/, "");

/**
 * The short text of the review panel: one sentence on the move, and for errors the better move —
 * with its reason only when it was a miss (mate, material, a big tactic). No move sequences.
 */
function summarise(i: ExplainInput, insights: Insight[]): string {
  const label = qualityInfo(i.quality)?.label ?? i.quality;
  const playedSan = String((i.after.state.history.actions.at(-1)?.data as { san?: string } | undefined)?.san ?? "");
  if (i.quality === "book") return `${playedSan} is a book move.`;
  if (i.quality === "forced") return "The only legal move.";
  if (BAD.has(i.quality)) {
    // The concrete reason (material, mate, tactic) before the abstract one (a lost win).
    const concrete = insights.find((x) => (x.about === "played" || x.about === "reply") && x.weight >= 30 && BAD_CONCEPTS.has(x.concept));
    const result = insights.find((x) => x.category === "result" && (x.about === "played" || x.about === "reply"));
    const why = concrete ?? result;
    const better = i.bestLine && i.bestDiffers ? i.bestLine.san : null;
    const miss = insights.find((x) => x.about === "best" && BEST_WORTHY.has(x.concept));
    let text = `${label}${why ? ` — ${lower(sentence(why.text))}` : ""}.`;
    if (miss) text += ` ${sentence(miss.text)}.`;
    else if (better) text += ` Best was ${better}.`;
    return text;
  }
  const top = insights.find((x) => x.about === "played" && x.weight >= 10);
  if (i.quality === "great") return `${label} — the only move that keeps the upper hand${top ? `: ${lower(sentence(top.text))}` : ""}.`;
  if (i.quality === "brilliant") return `${label} — a sacrifice that works${top && top.concept !== "sacrifice" ? `: ${lower(sentence(top.text))}` : ""}.`;
  const miss = i.quality === "good" ? insights.find((x) => x.about === "best" && (x.concept === "missed-win" || x.concept === "missed-mate")) : undefined;
  if (miss) return `${label}, but ${lower(sentence(miss.text))}.`;
  return top ? `${label} — ${lower(sentence(top.text))}.` : `${label}.`;
}

/**
 * A mating line as the engine gave it, completed when the engine's line stops one move short of
 * the mate (`line` starts with the move played, from the position before `after`).
 */
function completeMate(after: GameSession, line: string[]): string[] {
  try {
    const p = playOut(after, line.slice(1), line.length);
    const end = p.end;
    if (end.result || p.plies.length !== line.length - 1) return line;
    const mover = end.actingPlayers()[0];
    if (!mover) return line;
    for (const a of end.legalActions(mover)) {
      const f = end.fork();
      if (f.submit(a.key, { player: mover }).ok && f.result?.status === "won" && f.result.winners.includes(mover)) return [...line, String((f.state.history.actions.at(-1)!.data as { san?: string }).san ?? end.sanOf(a))];
    }
  } catch {
    /* the engine's line is shown as it is */
  }
  return line;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Review configuration of a game: the gamemode's review settings and pack concepts (review_concept). */
export function reviewConfigOf(s: GameSession, packConcepts: PackConcept[] = []): ReviewConfig {
  const gm = s.world.gamemode as { review?: { disable?: string[]; concepts?: string[] } } | null;
  const defs = s.world.snapshot.definitions;
  const own = (gm?.review?.concepts ?? []).map((id) => defs[id] as unknown as PackConcept | undefined).filter((x): x is PackConcept => !!x).map((d, k) => ({ ...d, id: (gm!.review!.concepts![k] ?? d.id) }));
  return { disable: gm?.review?.disable ?? [], concepts: [...own, ...packConcepts] };
}
