/**
 * Move-quality classification (spec §26 R26.9): from the analysis engine's evaluations before and
 * after an action, expressed as expected points (winning chances) rather than raw centipawns, so a
 * 300 cp drop in an already decided position is not a "blunder" while a 150 cp drop in a balanced
 * one can be. Great and Brilliant are rare by construction; extreme classes need a reliable search.
 *
 * Classes: brilliant (!!), great (!), best (★), excellent, good, inaccuracy (?!), mistake (?),
 * blunder (??), forced (only legal action), book (a move of a recognised opening-book line).
 */
import { MATE } from "./types.js";

export const QUALITY = {
  book: { symbol: "", badge: "📖", color: "#a88865", label: "Book" },
  brilliant: { symbol: "!!", badge: "!!", color: "#1baca6", label: "Brilliant" },
  great: { symbol: "!", badge: "!", color: "#5c8bb0", label: "Great move" },
  best: { symbol: "", badge: "★", color: "#81b64c", label: "Best" },
  excellent: { symbol: "", badge: "✓", color: "#81b64c", label: "Excellent" },
  good: { symbol: "", badge: "✓", color: "#95af8a", label: "Good" },
  forced: { symbol: "", badge: "□", color: "#95af8a", label: "Forced" },
  inaccuracy: { symbol: "?!", badge: "?!", color: "#e6b52c", label: "Inaccuracy" },
  mistake: { symbol: "?", badge: "?", color: "#e68a29", label: "Mistake" },
  blunder: { symbol: "??", badge: "??", color: "#d63b3b", label: "Blunder" },
} as const;
export type QualityName = keyof typeof QUALITY;

/** Expected points (0–1) for a centipawn evaluation; mate scores map to 0/1. */
export function expectedPoints(cp: number): number {
  if (Math.abs(cp) >= MATE - 1000) return cp > 0 ? 1 : 0;
  return 1 / (1 + Math.exp(-0.00368208 * cp)); // ≈ the logistic used by common analysis tools
}

/** Expected-point thresholds (loss) for the error classes. */
export const THRESHOLDS = { excellent: 0.02, good: 0.05, inaccuracy: 0.1, mistake: 0.2 } as const;

export interface QualityInput {
  /** Evaluations from the mover's view, centipawns (mate scores near ±MATE). */
  before: number;
  after: number;
  playedKey: string;
  bestKey: string | null;
  /** Evaluation of the engine's second-best action (mover's view), if known. */
  secondBest?: number | null;
  /** Legal actions the mover had. */
  legalCount: number;
  /** The analysis was deep enough to trust extreme classes. */
  reliable: boolean;
  /** The action gives up material that the opponent can win (see isSacrifice). */
  sacrifice?: boolean;
  /** The action follows a recognised opening-book line from the game's start. */
  book?: boolean;
}

export function classifyMove(i: QualityInput): { quality: QualityName; loss: number; pointsLost: number } {
  const wb = expectedPoints(i.before);
  const wa = expectedPoints(i.after);
  const isBest = i.bestKey !== null && i.playedKey === i.bestKey;
  const pointsLost = isBest ? 0 : Math.max(0, wb - wa);
  const cap = (v: number) => (Math.abs(v) >= MATE - 1000 ? Math.sign(v) * 2000 : Math.max(-2000, Math.min(2000, v)));
  const loss = isBest ? 0 : Math.max(0, Math.round(cap(i.before) - cap(i.after)));
  if (i.legalCount <= 1) return { quality: "forced", loss, pointsLost };
  // Theory: book moves are not judged unless the engine finds a clear error (cooked lines).
  if (i.book && pointsLost < THRESHOLDS.mistake) return { quality: "book", loss, pointsLost };

  if (isBest || pointsLost <= 0.005) {
    // Exceptional moves: only when the search is reliable and the move matters.
    const second = i.secondBest ?? null;
    const onlyMove = second !== null && wb - expectedPoints(second) >= 0.2 && wb >= 0.3 && wa <= 0.97;
    if (i.reliable && i.sacrifice && wa >= 0.5 && wb <= 0.97 && (onlyMove || wa - expectedPoints(second ?? i.before) >= 0.05 || second === null)) return { quality: "brilliant", loss, pointsLost };
    if (i.reliable && onlyMove) return { quality: "great", loss, pointsLost };
    return { quality: isBest ? "best" : "excellent", loss, pointsLost };
  }
  let q: QualityName = pointsLost <= THRESHOLDS.excellent ? "excellent" : pointsLost <= THRESHOLDS.good ? "good" : pointsLost <= THRESHOLDS.inaccuracy ? "inaccuracy" : pointsLost <= THRESHOLDS.mistake ? "mistake" : "blunder";
  // Context: in a position that stays decided (still winning or already lost), errors are softened.
  if ((wa >= 0.9 || wb <= 0.1) && (q === "blunder" || q === "mistake")) q = wa >= 0.9 ? "inaccuracy" : "mistake";
  // Shallow or uncertain analysis never produces a blunder.
  if (!i.reliable && q === "blunder") q = "mistake";
  return { quality: q, loss, pointsLost };
}

/** Lookup by stored name (older records stored best/excellent/good/inaccuracy/mistake/blunder too). */
export function qualityInfo(name: string): (typeof QUALITY)[QualityName] | null {
  return (QUALITY as Record<string, (typeof QUALITY)[QualityName]>)[name] ?? null;
}


/**
 * One-line explanation of a classification, built from the same numbers it was derived from
 * (evaluations before/after from the mover's view, the engine's best move), so the review text
 * never contradicts the mark.
 */
/**
 * Review explanation of a move in chess terms: what it does (captures, threats, forks, defence,
 * development…), what it allows and what it missed — never raw evaluation numbers or winning
 * chances (the evaluation bar shows those).
 */
export function explainQuality(a: { quality: string; best?: string | null; bestSan?: string | null; book?: string | null; notes?: string[]; does?: string[]; bestDoes?: string[]; summary?: string }, playedSan: string): string {
  if (a.summary && a.quality !== "book") return a.summary;
  const label = qualityInfo(a.quality)?.label ?? a.quality;
  const does = (a.does ?? []).join(" ");
  const parts: string[] = [];
  switch (a.quality) {
    case "book":
      return `${playedSan} is a book move${a.book ? ` (${a.book})` : ""}.`;
    case "forced":
      return `${playedSan} was the only legal move.`;
    case "brilliant":
      parts.push(`${label}: ${playedSan} gives up material for a stronger position.`, does);
      break;
    case "great":
      parts.push(`${label}: ${playedSan} is the only move that keeps the upper hand.`, does);
      break;
    case "best":
      parts.push(`${label}: ${playedSan}.`, does);
      break;
    default: {
      parts.push(`${label}: ${playedSan}.`, does);
      const bad = ["inaccuracy", "mistake", "blunder"].includes(a.quality);
      if (bad) parts.push(...(a.notes ?? []));
      if (a.bestSan && a.bestSan !== playedSan && !(a.notes ?? []).some((n) => n.includes(a.bestSan!))) {
        const why = (a.bestDoes ?? []).map((x) => x.replace(/^It /, "it ")).join(" ");
        parts.push(why ? `${bad ? "Better was" : "Also strong:"} ${a.bestSan} — ${why}` : `${bad ? "Better was" : "The engine preferred"} ${a.bestSan}.`);
      }
    }
  }
  return parts.filter(Boolean).join(" ");
}
