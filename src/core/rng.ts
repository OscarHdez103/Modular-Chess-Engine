/**
 * Seedable, serialisable pseudo-random number generator (spec §7).
 *
 * Algorithm: sfc32 (Small Fast Counting, 128-bit state), seeded from a string via cyrb128.
 * The full state is plain data (`RngState`) stored inside GameState, so saves, undo, replays and
 * transaction rollbacks restore randomness exactly. Never use Math.random() for anything
 * authoritative.
 */

export interface RngState {
  seed: string;
  state: [number, number, number, number];
  draws: number;
}

/** cyrb128 string hash → four 32-bit words. */
function cyrb128(str: string): [number, number, number, number] {
  let h1 = 1779033703,
    h2 = 3144134277,
    h3 = 1013904242,
    h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

export function createRngState(seed: string): RngState {
  const rng = new Rng({ seed, state: cyrb128(seed), draws: 0 });
  // Warm up to decorrelate similar seeds.
  for (let i = 0; i < 15; i++) rng.nextUint32();
  return { ...rng.snapshot(), draws: 0 };
}

/** Generates a human-friendly random seed. Uses the platform CSPRNG when present. */
export function generateSeed(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(12);
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => void } }).crypto;
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256); // non-authoritative seed creation only
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

export class Rng {
  private a: number;
  private b: number;
  private c: number;
  private d: number;
  private draws: number;
  readonly seed: string;

  constructor(state: RngState) {
    this.seed = state.seed;
    [this.a, this.b, this.c, this.d] = state.state;
    this.draws = state.draws;
  }

  snapshot(): RngState {
    return { seed: this.seed, state: [this.a, this.b, this.c, this.d], draws: this.draws };
  }

  nextUint32(): number {
    this.a >>>= 0;
    this.b >>>= 0;
    this.c >>>= 0;
    this.d >>>= 0;
    let t = (this.a + this.b) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.d = (this.d + 1) | 0;
    t = (t + this.d) | 0;
    this.c = (this.c + t) | 0;
    this.draws++;
    return t >>> 0;
  }

  /** Uniform float in [0, 1). */
  float(): number {
    return this.nextUint32() / 4294967296;
  }

  /** Uniform integer in [min, max] inclusive, without modulo bias. */
  int(min: number, max: number): number {
    if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) {
      throw new RangeError(`Invalid integer range [${min}, ${max}]`);
    }
    const range = max - min + 1;
    if (range > 4294967296) throw new RangeError("Integer range too large");
    const limit = Math.floor(4294967296 / range) * range;
    let x: number;
    do x = this.nextUint32();
    while (x >= limit);
    return min + (x % range);
  }

  chance(probability: number): boolean {
    if (probability <= 0) return false;
    if (probability >= 1) return true;
    return this.float() < probability;
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new RangeError("Cannot pick from an empty list");
    return items[this.int(0, items.length - 1)]!;
  }

  weightedPick<T>(items: readonly { value: T; weight: number }[]): T {
    const total = items.reduce((s, i) => s + Math.max(0, i.weight), 0);
    if (items.length === 0 || total <= 0) throw new RangeError("Weighted choice needs a positive total weight");
    let r = this.float() * total;
    for (const item of items) {
      const w = Math.max(0, item.weight);
      if (r < w) return item.value;
      r -= w;
    }
    // Floating-point fallthrough: last item with positive weight.
    for (let i = items.length - 1; i >= 0; i--) if (items[i]!.weight > 0) return items[i]!.value;
    throw new RangeError("unreachable");
  }

  /** Fisher–Yates shuffle returning a new array. */
  shuffle<T>(items: readonly T[]): T[] {
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(0, i);
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  }

  /** `count` distinct items in random order. */
  sample<T>(items: readonly T[], count: number): T[] {
    if (count > items.length) throw new RangeError(`Cannot sample ${count} unique items from ${items.length}`);
    return this.shuffle(items).slice(0, count);
  }

  /** Derives an independent, deterministic stream (e.g. for a bot) without consuming this one. */
  fork(label: string): Rng {
    return new Rng(createRngState(`${this.seed}|${this.a},${this.b},${this.c},${this.d}|${label}`));
  }
}
