/**
 * Bot profiles (spec §27): turn an engine definition + bot profile (+ the player's chosen strength)
 * into search settings, and choose an action from the engine's ranking with one of the
 * configurable move-selection strategies. Choices are reproducible: randomness comes from a
 * seeded RNG, never Math.random.
 *
 * Strength is always an approximate Elo. Engines declare either a native Elo range
 * (`uci.eloOptions`, e.g. Stockfish 1320–3190) or an Elo model (`strength.model`: search settings
 * and deliberate-mistake rates at anchor Elo values, interpolated in between). A requested Elo inside the range is passed to the engine; below it, the engine
 * plays at its minimum and the documented approximation policy adds deliberate mistakes
 * (`approximated` = true, shown as "≈"). Requested Elo is never a measured rating (R27.41).
 */
import type { JsonObject } from "../core/json.js";
import { Rng, createRngState } from "../core/rng.js";
import type { GameAction } from "../rules/types.js";
import { MATE, type RankedAction, type SearchLimits } from "./types.js";

export const STRATEGIES = ["best", "nthBest", "random", "randomTopN", "randomWorstN", "weightedRank", "weightedEval", "targetEval", "matchQuality", "captureHighest", "preference", "condition"] as const;
export type Strategy = (typeof STRATEGIES)[number];

export interface Strength {
  /** Target Elo (approximate), or "max" for full strength. */
  elo?: number | "max";
}

export interface BotSettings {
  limits: SearchLimits;
  /** Elo passed to the engine (inside its supported range). */
  targetElo?: number;
  /** Elo the player asked for (may be outside the engine's range). */
  requestedElo?: number;
  maxStrength: boolean;
  /** The requested strength is simulated by the approximation policy (shown as "≈"). */
  approximated: boolean;
  /** How the requested Elo is realised: native (engine's own calibration), calibrated (our measured benchmark mapping), estimated (extrapolated), max. */
  eloKind?: "native" | "calibrated" | "estimated" | "max";
  /** Probability of a deliberate mistake on any move. */
  randomness: number;
  mistake: "random" | "worst" | "secondBest" | "weightedEval";
  /** For mistake "weightedEval": temperature in pawns of the evaluation-weighted mistake. */
  mistakeTemperature?: number;
  strategy: Strategy;
  n: number;
  temperature: number;
  /** targetEval: centipawns from the bot's perspective (0 = equalizer). */
  target: number;
  /** preference: expression scored per candidate ($action, $piece, $destination, $player); weight in centipawns per unit. */
  preference?: unknown;
  preferenceWeight: number;
  /** condition: only actions satisfying it (fallback: best). */
  condition?: unknown;
  thinkDelayMs: number;
  evaluation?: Record<string, number>;
  multiPV: number;
  /** Opening variety: choose randomly among moves within this many centipawns of the best. */
  openingTolerance?: number;
  /** Piece-specific search settings (per-candidate-group searches). */
  candidateGroups?: { pieces: unknown; limits?: SearchLimits }[];
}

export interface EloRange {
  min: number;
  max: number;
}

/** The Elo range the engine itself honours (UCI_Elo for Stockfish), if any. */
export function eloRange(engine: JsonObject): EloRange | null {
  const e = (engine.uci as { eloOptions?: { min?: number; max?: number } } | undefined)?.eloOptions;
  return e?.min !== undefined && e.max !== undefined ? { min: e.min, max: e.max } : null;
}

interface StrengthPolicy {
  /** Elo values offered to players (default: the native range). */
  offered?: { min: number; max: number };
  /** Below the native minimum: the engine plays at its minimum, choosing among its ranked moves
   * with `strategy` (temperature in pawns, interpolated native-min → offered-min) plus deliberate
   * random moves with a probability interpolated 0 → maxMistakeRate. */
  below?: { strategy?: "weightedEval" | "best"; temperature?: [number, number]; maxMistakeRate?: number; exponent?: number };
  /** Above the native maximum: full strength with the move time interpolated over the range (ms). */
  above?: { timeMs?: [number, number] };
  /** Engines without native Elo: settings at anchor Elo values (ascending), interpolated. */
  model?: EloAnchor[];
  /** Elo values covered by benchmark measurements. */
  calibrated?: EloRange;
  /** Legacy fields (Phase 4.0). */
  approximateDownTo?: number;
  maxMistakeRate?: number;
}

const policy = (engine: JsonObject) => (engine.strength ?? {}) as StrengthPolicy;

/**
 * One point of an Elo model: how the engine searches and how often (and how badly) it errs at
 * this Elo. Values between anchors are interpolated linearly (depth and quiescence rounded).
 */
export interface EloAnchor {
  elo: number;
  depth?: number;
  timeMs?: number;
  /** Capture-search depth at the horizon (0: pieces left hanging are not seen). */
  quiescence?: number;
  /** Probability of a deliberate mistake on a move. */
  mistakeRate?: number;
  /** How bad the mistakes are: evaluation-weighted temperature in pawns. */
  mistakeTemperature?: number;
}

/** The engine's Elo model (engines without native Elo limiting), sorted by Elo. */
export function eloModel(engine: JsonObject): EloAnchor[] | null {
  const m = (engine.strength as { model?: EloAnchor[] } | undefined)?.model;
  return Array.isArray(m) && m.length ? [...m].sort((a, b) => a.elo - b.elo) : null;
}

/** Settings of an Elo model at an Elo (clamped to the model's range). */
export function eloModelAt(model: EloAnchor[], elo: number): EloAnchor {
  if (elo <= model[0]!.elo) return model[0]!;
  const last = model[model.length - 1]!;
  if (elo >= last.elo) return last;
  const i = model.findIndex((a) => a.elo >= elo);
  const a = model[i - 1]!;
  const b = model[i]!;
  const t = (elo - a.elo) / (b.elo - a.elo);
  const lerp = (x?: number, y?: number) => (x === undefined ? y : y === undefined ? x : x + (y - x) * t);
  const r = (x?: number) => (x === undefined ? undefined : Math.round(x));
  return {
    elo,
    depth: r(lerp(a.depth, b.depth)),
    timeMs: r(lerp(a.timeMs, b.timeMs)),
    quiescence: r(lerp(a.quiescence, b.quiescence)),
    mistakeRate: lerp(a.mistakeRate, b.mistakeRate),
    mistakeTemperature: lerp(a.mistakeTemperature, b.mistakeTemperature),
  };
}

/** Elo values covered by benchmark measurements (labelled "calibrated"; outside: "estimated"). */
export function calibratedRange(engine: JsonObject): EloRange | null {
  return ((engine.strength as { calibrated?: EloRange } | undefined)?.calibrated) ?? null;
}

/** Elo values offered to players (native range extended by the approximation policy). */
export function eloOffered(engine: JsonObject): EloRange | null {
  const r = eloRange(engine);
  if (!r) {
    const m = eloModel(engine);
    const p = policy(engine);
    return m ? { min: p.offered?.min ?? m[0]!.elo, max: p.offered?.max ?? m[m.length - 1]!.elo } : null;
  }
  const p = policy(engine);
  return { min: p.offered?.min ?? p.approximateDownTo ?? r.min, max: p.offered?.max ?? r.max };
}

/** Lowest Elo offered to players. */
export function eloFloor(engine: JsonObject): number | null {
  return eloOffered(engine)?.min ?? null;
}

/** How a requested Elo is realised: natively by the engine, estimated by a documented policy, or full strength. */
export type EloKind = "native" | "estimated" | "max";

export interface EloPlan {
  kind: EloKind;
  /** Elo passed to the engine (native limiting), if any. */
  targetElo?: number;
  randomness: number;
  strategy?: Strategy;
  temperature?: number;
  /** Below the native range: deliberate mistakes are evaluation-weighted (pawns). */
  mistakeTemperature?: number;
  timeMs?: number;
}

/**
 * Approximation policy (docs/guides/engines-and-bots.md): inside the engine's native Elo range the
 * value is passed to the engine; below it the engine plays at its minimum while weaker play is
 * simulated by evaluation-weighted move choice and deliberate random moves; above it the engine
 * plays at full strength with a shorter move time. Estimated ratings are never measured ones.
 */
export function eloPlan(engine: JsonObject, elo: number | "max"): EloPlan {
  const r = eloRange(engine)!;
  const o = eloOffered(engine)!;
  const p = policy(engine);
  if (elo === "max") return { kind: "max", randomness: 0 };
  if (elo >= r.min && elo <= r.max) return { kind: "native", targetElo: elo, randomness: 0 };
  if (elo < r.min) {
    // The engine still plays at its native minimum (its own weakened bestmove); weaker ratings add
    // deliberate mistakes: with probability rate·lin^exponent the bot plays an evaluation-weighted
    // non-best move instead (temperature interpolated over the range). Continuous at the native minimum.
    const lin = r.min <= o.min ? 1 : Math.max(0, Math.min(1, (r.min - elo) / (r.min - o.min)));
    const [t0, t1] = p.below?.temperature ?? [1, 3];
    const rate = p.below?.maxMistakeRate ?? p.maxMistakeRate ?? 0.5;
    const curve = Math.pow(lin, p.below?.exponent ?? 1);
    return { kind: "estimated", targetElo: r.min, randomness: Math.round(rate * curve * 1000) / 1000, strategy: "best", mistakeTemperature: Math.round((t0 + (t1 - t0) * lin) * 100) / 100 };
  }
  const t = o.max <= r.max ? 1 : Math.max(0, Math.min(1, (elo - r.max) / (o.max - r.max)));
  const [m0, m1] = p.above?.timeMs ?? [50, 1500];
  return { kind: "estimated", randomness: 0, timeMs: Math.round(m0 + (m1 - m0) * t) };
}

/** Kept for compatibility: the below-range part of the policy. */
export function approximationFor(engine: JsonObject, elo: number): { targetElo: number; randomness: number } {
  const plan = eloPlan(engine, elo);
  return { targetElo: plan.targetElo ?? eloRange(engine)!.min, randomness: plan.randomness };
}

/**
 * Elo shown for a bot, as on a player card: "1800", "≈900", or for full strength "3190+" (above
 * the highest rating the engine can be set to; full strength itself has no measured rating).
 */
export function eloBadge(engine: JsonObject | undefined, s: BotSettings): string {
  if (s.maxStrength) {
    const top = engine ? eloOffered(engine)?.max : undefined;
    return top !== undefined ? `${top}+` : "";
  }
  if (s.requestedElo === undefined) return "";
  return `${(s.eloKind ?? (s.approximated ? "estimated" : "native")) === "native" ? "" : "≈"}${s.requestedElo}`;
}

/** Human-readable strength label: "1800 Elo (native)", "≈ 900 Elo (estimated)", "Maximum strength", "Level 6". */
export function strengthLabel(s: BotSettings): string {
  if (s.maxStrength) return "Maximum strength";
  if (s.requestedElo !== undefined) {
    const k = s.eloKind ?? (s.approximated ? "estimated" : "native");
    return k === "native" ? `${s.requestedElo} Elo (native)` : k === "calibrated" ? `≈ ${s.requestedElo} Elo (calibrated)` : `≈ ${s.requestedElo} Elo (estimated)`;
  }
  return "";
}

const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);

/** Effective settings: profile overrides engine defaults; strength is clamped to what the engine supports. */
export function botSettings(engine: JsonObject, profile: JsonObject, strength: Strength = {}): BotSettings {
  const st: Strength = { ...strength };
  const elo = eloRange(engine);
  const model = eloModel(engine);
  const limits: SearchLimits = { ...((engine.defaultLimits ?? {}) as SearchLimits), ...((profile.limits ?? {}) as SearchLimits) };
  const ownLimits = (profile.limits ?? {}) as SearchLimits;
  let randomness = num(profile.randomness, 0);
  let targetElo: number | undefined;
  let requestedElo: number | undefined;
  let approximated = false;
  let maxStrength = false;
  let eloStrategy: { strategy: Strategy; temperature: number } | null = null;
  let eloMistake: number | undefined;
  let eloKind: BotSettings["eloKind"];
  let modelEval: Record<string, number> | undefined;
  const cal = calibratedRange(engine);
  const want = st.elo ?? (profile.maxStrength === true ? "max" : profile.targetElo !== undefined ? Number(profile.targetElo) : "max");

  if (elo) {
    if (want === "max") maxStrength = true;
    else {
      const o = eloOffered(engine)!;
      requestedElo = Math.round(Math.max(o.min, Math.min(o.max, want)));
      const plan = eloPlan(engine, requestedElo);
      targetElo = plan.targetElo;
      randomness = Math.max(randomness, plan.randomness);
      approximated = plan.kind === "estimated";
      eloKind = plan.kind === "native" ? "native" : cal && requestedElo >= cal.min && requestedElo <= cal.max ? "calibrated" : "estimated";
      if (plan.timeMs !== undefined && ownLimits.timeMs === undefined) {
        limits.timeMs = plan.timeMs;
        delete limits.depth;
      }
      eloStrategy = plan.strategy && plan.strategy !== "best" ? { strategy: plan.strategy, temperature: plan.temperature ?? 1 } : null;
      if (plan.mistakeTemperature !== undefined) eloMistake = plan.mistakeTemperature;
    }
  } else if (model) {
    // Elo model: search depth/time, horizon capture search and deliberate mistakes by Elo.
    const top = model[model.length - 1]!;
    const at = want === "max" ? top : eloModelAt(model, Math.max(model[0]!.elo, Math.min(top.elo, want)));
    if (want === "max") maxStrength = true;
    else {
      requestedElo = Math.round(Math.max(model[0]!.elo, Math.min(top.elo, want)));
      approximated = true;
      eloKind = cal && requestedElo >= cal.min && requestedElo <= cal.max ? "calibrated" : "estimated";
    }
    if (ownLimits.depth === undefined && at.depth !== undefined) limits.depth = at.depth;
    if (ownLimits.timeMs === undefined && at.timeMs !== undefined) limits.timeMs = at.timeMs;
    if (at.quiescence !== undefined) modelEval = { quiescence: at.quiescence };
    if (profile.randomness === undefined && at.mistakeRate) {
      randomness = at.mistakeRate;
      eloMistake = at.mistakeTemperature ?? 1;
    }
  }

  const sel = (profile.selection ?? {}) as Partial<{ strategy: Strategy | "weighted"; n: number; temperature: number; target: number; preference: unknown; preferenceWeight: number; condition: unknown; mistake: BotSettings["mistake"] }>;
  // The Elo approximation only replaces the plain "best" choice; challenge strategies keep theirs.
  const own: Strategy = sel.strategy === "weighted" ? "weightedEval" : (sel.strategy ?? "best");
  // Elo-model mistakes weaken the plain "best" choice; challenge strategies keep their own rule
  // (their strength comes from the model's search settings only).
  if (model && own !== "best" && profile.randomness === undefined) {
    randomness = 0;
    eloMistake = undefined;
  }
  const strategy: Strategy = own === "best" && eloStrategy ? eloStrategy.strategy : own;
  const n = Math.max(1, Math.round(num(sel.n, strategy === "nthBest" ? 2 : 3)));
  const cap = Number((engine.capabilities as { multiPV?: number } | undefined)?.multiPV ?? 1);
  // Evaluation-weighted mistakes need the alternatives ranked (all of them for Elo models: a weak
  // player's mistakes include leaving pieces hanging, not only the near-best moves).
  const mistakePV = model ? 500 : 8;
  const multiPV = Math.min(cap, strategy === "best" || strategy === "captureHighest" ? (randomness > 0 && eloMistake !== undefined ? mistakePV : randomness > 0 && sel.mistake === "secondBest" ? 2 : 1) : strategy === "nthBest" || strategy === "randomTopN" ? n : 500);
  return {
    limits,
    ...(targetElo !== undefined ? { targetElo } : {}),
    ...(requestedElo !== undefined ? { requestedElo } : {}),
    maxStrength,
    approximated,
    ...(maxStrength ? { eloKind: "max" as const } : eloKind ? { eloKind } : {}),
    randomness,
    mistake: eloMistake !== undefined && !sel.mistake ? "weightedEval" : (sel.mistake ?? "random"),
    ...(eloMistake !== undefined ? { mistakeTemperature: eloMistake } : {}),
    strategy,
    n,
    temperature: own === "best" && eloStrategy ? eloStrategy.temperature : num(sel.temperature, 1),
    target: num(sel.target, 0),
    ...(sel.preference !== undefined ? { preference: sel.preference } : {}),
    preferenceWeight: num(sel.preferenceWeight, 100),
    ...(sel.condition !== undefined ? { condition: sel.condition } : {}),
    thinkDelayMs: num((profile.personality as { thinkDelayMs?: number } | undefined)?.thinkDelayMs, 0),
    ...(profile.evaluation || modelEval ? { evaluation: { ...(modelEval ?? {}), ...((profile.evaluation ?? {}) as Record<string, number>) } } : {}),
    multiPV: Math.max(1, multiPV),
    ...(Array.isArray(profile.candidateGroups) ? { candidateGroups: profile.candidateGroups as unknown as BotSettings["candidateGroups"] } : {}),
  };
}

/** Context some strategies need (supplied by the runner from the session). */
export interface SelectionContext {
  /** Material value captured by an action (captureHighest). */
  captureValue?(action: GameAction): number;
  /** Numeric preference of an action (preference strategy). */
  preference?(action: GameAction): number;
  /** Whether an action satisfies the profile's condition (condition strategy). */
  condition?(action: GameAction): boolean;
  /** The engine's own choice (native strength limiting): the "best" strategy plays it. */
  engineChoice?: string;
  /** Centipawns the opponent's previous move lost against the best move (matchQuality). */
  opponentLoss?: number | null;
}

/** Mate scores are kept apart from centipawns: compare on a single scale where any mate dominates. */
const scale = (r: RankedAction) => r.score;

/**
 * Picks an action key. Falls back deterministically: unknown/empty rankings → the first legal
 * action in rule order; fewer ranked moves than requested → the last available (spec R27.35).
 */
export function selectAction(settings: BotSettings, ranked: RankedAction[], legal: GameAction[], seed: string, ctx: SelectionContext = {}): string | null {
  if (!legal.length) return null;
  const rng = new Rng(createRngState(seed));
  const byKey = new Map(legal.map((a) => [a.key, a]));
  const valid = ranked.filter((r) => byKey.has(r.key));
  const pickRandom = (list: { key: string }[]) => list[rng.int(0, list.length - 1)]!.key;

  if (settings.randomness > 0 && rng.float() < settings.randomness) {
    if (settings.mistake === "worst" && valid.length) return valid[valid.length - 1]!.key;
    if (settings.mistake === "secondBest" && valid.length > 1) return valid[1]!.key;
    if (settings.mistake === "weightedEval") {
      // A mistake is always worse than what the bot would otherwise play (the engine's own choice
      // under native limiting, else the best line); smaller losses are likelier.
      const own = valid.find((r) => r.key === ctx.engineChoice) ?? valid[0]!;
      const ref = scale(own);
      const worse = valid.filter((r) => r.key !== own.key && scale(r) < ref);
      if (worse.length) {
        const t = Math.max(0.05, settings.mistakeTemperature ?? 1) * 100;
        return weighted(rng, worse, (r) => Math.exp((Math.max(scale(r), ref - 20 * t) - ref) / t));
      }
      if (ctx.engineChoice && byKey.has(ctx.engineChoice)) return ctx.engineChoice;
    }
    return pickRandom(legal);
  }
  if (settings.strategy === "random") return pickRandom(legal);
  if (settings.strategy === "best" && settings.openingTolerance !== undefined && settings.targetElo === undefined && valid.length > 1) {
    // Opening variety at full strength: any move practically as good as the best.
    const top = valid[0]!.score;
    const near = valid.filter((r) => r.score >= top - settings.openingTolerance! && Math.abs(r.score) < MATE - 1000);
    if (near.length > 1) return pickRandom(near);
  }
  if (settings.strategy === "best" && ctx.engineChoice && byKey.has(ctx.engineChoice)) return ctx.engineChoice;
  if (!valid.length) return legal[0]!.key;
  const best = valid[0]!;
  switch (settings.strategy) {
    case "nthBest":
      return valid[Math.min(settings.n, valid.length) - 1]!.key;
    case "randomTopN":
      return pickRandom(valid.slice(0, settings.n));
    case "randomWorstN":
      return pickRandom(valid.slice(Math.max(0, valid.length - settings.n)));
    case "weightedRank": {
      const t = Math.max(0.05, settings.temperature);
      return weighted(rng, valid, (_r, i) => Math.exp(-i / t));
    }
    case "weightedEval": {
      const t = Math.max(0.01, settings.temperature) * 100;
      return weighted(rng, valid, (r) => Math.exp((Math.max(scale(r), scale(best) - 20 * t) - scale(best)) / t));
    }
    case "targetEval": {
      // Closest to the target; a mate in either direction is never "close" unless no other move exists.
      const dist = (r: RankedAction) => (Math.abs(r.score) >= MATE - 1000 ? MATE + Math.abs(r.score) : Math.abs(r.score - settings.target));
      return [...valid].sort((a, b) => dist(a) - dist(b) || b.score - a.score)[0]!.key;
    }
    case "matchQuality": {
      const want = ctx.opponentLoss ?? 0;
      const loss = (r: RankedAction) => Math.max(0, Math.min(2000, scale(best) - scale(r)));
      return [...valid].sort((a, b) => Math.abs(loss(a) - want) - Math.abs(loss(b) - want) || b.score - a.score)[0]!.key;
    }
    case "captureHighest": {
      const value = (r: RankedAction) => ctx.captureValue?.(byKey.get(r.key)!) ?? byKey.get(r.key)!.captures.length;
      const top = Math.max(...valid.map(value));
      if (top <= 0) return best.key;
      return valid.find((r) => value(r) === top)!.key;
    }
    case "preference": {
      const w = settings.preferenceWeight;
      const score = (r: RankedAction) => (Math.abs(r.score) >= MATE - 1000 ? r.score : r.score + w * (ctx.preference?.(byKey.get(r.key)!) ?? 0));
      return [...valid].sort((a, b) => score(b) - score(a))[0]!.key;
    }
    case "condition": {
      const ok = valid.filter((r) => ctx.condition?.(byKey.get(r.key)!) ?? true);
      if (ok.length) return ok[0]!.key;
      const anyLegal = legal.find((a) => ctx.condition?.(a));
      return anyLegal?.key ?? best.key;
    }
    default:
      return best.key;
  }
}

function weighted(rng: Rng, list: RankedAction[], weight: (r: RankedAction, i: number) => number): string {
  const ws = list.map(weight);
  let x = rng.float() * ws.reduce((a, b) => a + b, 0);
  for (let i = 0; i < list.length; i++) if ((x -= ws[i]!) <= 0) return list[i]!.key;
  return list[list.length - 1]!.key;
}

/** Move-quality classes from centipawn loss (also used for imitation and game analysis). */
export const QUALITY_CLASSES = [
  { name: "best", maxLoss: 10, symbol: "", badge: "★", color: "#81b64c" },
  { name: "excellent", maxLoss: 30, symbol: "", badge: "!", color: "#5c8bb0" },
  { name: "good", maxLoss: 80, symbol: "", badge: "✓", color: "#77915f" },
  { name: "inaccuracy", maxLoss: 150, symbol: "?!", badge: "?!", color: "#e6b52c" },
  { name: "mistake", maxLoss: 300, symbol: "?", badge: "?", color: "#e68a29" },
  { name: "blunder", maxLoss: Infinity, symbol: "??", badge: "??", color: "#d63b3b" },
] as const;

export function classifyLoss(loss: number): (typeof QUALITY_CLASSES)[number] {
  return QUALITY_CLASSES.find((c) => loss <= c.maxLoss)!;
}
