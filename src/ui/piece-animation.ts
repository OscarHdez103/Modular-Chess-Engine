/**
 * Per-piece animations (piece `appearance.animations`): how a piece moves (slide, jump, fade,
 * none), appears (fade, grow) and disappears (fade, shrink), with its own duration and easing.
 * The global animation setting stays the master switch: 0 ms turns every animation off.
 */
import type { GameWorld } from "../state/world.js";

export type MoveStyle = "slide" | "jump" | "fade" | "none";
export interface PieceAnimations {
  move: { style: MoveStyle; durationMs: number; easing: string };
  appear: { style: "fade" | "grow" | "none"; durationMs: number };
  disappear: { style: "fade" | "shrink" | "none"; durationMs: number };
}

const EASING: Record<string, string> = { ease: "ease", linear: "linear", "ease-in": "ease-in", "ease-out": "ease-out", "ease-in-out": "ease-in-out", bounce: "cubic-bezier(.34,1.56,.64,1)" };

type Raw = { move?: { style?: MoveStyle; durationMs?: number; speed?: number; easing?: string }; appear?: { style?: "fade" | "grow" | "none"; durationMs?: number }; disappear?: { style?: "fade" | "shrink" | "none"; durationMs?: number } };

type MoveRaw = NonNullable<Raw["move"]>;

/**
 * The animation a movement rule sets for its moves (`animation` on the rule), from the rule key of
 * an action ("<definition>#<rule id>").
 */
export function ruleAnimation(world: GameWorld, ruleKey: string | undefined): MoveRaw | undefined {
  if (!ruleKey) return undefined;
  const hash = ruleKey.lastIndexOf("#");
  const def = world.snapshot.definitions[ruleKey.slice(0, hash)] as { movementRules?: { id?: string; animation?: MoveRaw }[] } | undefined;
  const id = ruleKey.slice(hash + 1);
  const rules = def?.movementRules ?? [];
  const rule = rules.find((r) => r.id === id) ?? (/^rule\d+$/.test(id) ? rules[Number(id.slice(4))] : undefined);
  return rule?.animation;
}

/** The rule key of a recorded move ("m:<piece>:<from>:<to>:<rule key>:…"), if any. */
export function ruleKeyOfAction(key: string | undefined): string | undefined {
  if (!key?.startsWith("m:")) return undefined;
  // Rule keys are "<pack>:<kind>/<name>#<rule id>" (one colon); later fields never come before.
  const parts = key.split("=")[0]!.split(":");
  return parts.length >= 6 && parts[5]!.includes("#") ? `${parts[4]}:${parts[5]}` : undefined;
}

/**
 * Animations of a piece type, with the global duration (ms) as the default and master switch; a
 * movement rule's own `animation` overrides the piece's move animation for its moves.
 */
export function pieceAnimations(world: GameWorld, type: string, globalMs: number, rule?: MoveRaw): PieceAnimations {
  const base = ((world.snapshot.definitions[type]?.appearance as { animations?: Raw } | undefined)?.animations ?? {}) as Raw;
  const raw: Raw = rule ? { ...base, move: { ...(base.move ?? {}), ...(rule.durationMs !== undefined || rule.speed !== undefined ? { durationMs: undefined, speed: undefined } : {}), ...rule } } : base;
  const off = globalMs <= 0;
  const dur = (ms: number | undefined, def: number) => (off ? 0 : Math.max(0, Math.min(3000, ms ?? def)));
  const moveStyle = off ? "none" : (raw.move?.style ?? "slide");
  return {
    move: { style: moveStyle, durationMs: dur(raw.move?.durationMs ?? (raw.move?.speed ? globalMs / raw.move.speed : undefined), globalMs), easing: EASING[raw.move?.easing ?? "ease"] ?? "ease" },
    appear: { style: off ? "none" : (raw.appear?.style ?? "none"), durationMs: dur(raw.appear?.durationMs, Math.max(globalMs, 200)) },
    disappear: { style: off ? "none" : (raw.disappear?.style ?? "none"), durationMs: dur(raw.disappear?.durationMs, Math.max(globalMs, 200)) },
  };
}

/** Keyframes of a jump from one point to another (arc upwards, slightly enlarged at the top). */
export function jumpKeyframes(from: [number, number], to: [number, number], size: number): Keyframe[] {
  const mid: [number, number] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 - size * 0.6];
  const t = (p: [number, number], s = 1) => ({ transform: `translate(${p[0]}px, ${p[1]}px) scale(${s})` });
  return [t(from), { ...t(mid, 1.18), offset: 0.5 }, t(to)];
}
