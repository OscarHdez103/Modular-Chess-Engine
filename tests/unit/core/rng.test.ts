import { describe, expect, it } from "vitest";
import { Rng, createRngState, generateSeed } from "../../../src/core/rng.js";
import { hashJson, sha256Hex } from "../../../src/core/hash.js";
import { stableStringify } from "../../../src/core/json.js";

describe("seedable RNG (spec §7)", () => {
  it("is reproducible from the same seed", () => {
    const a = new Rng(createRngState("challenge-42"));
    const b = new Rng(createRngState("challenge-42"));
    const xs = Array.from({ length: 50 }, () => a.int(1, 100));
    const ys = Array.from({ length: 50 }, () => b.int(1, 100));
    expect(xs).toEqual(ys);
  });

  it("differs for different seeds", () => {
    const a = new Rng(createRngState("a"));
    const b = new Rng(createRngState("b"));
    expect(Array.from({ length: 10 }, () => a.nextUint32())).not.toEqual(Array.from({ length: 10 }, () => b.nextUint32()));
  });

  it("can be snapshotted and resumed exactly (saves / undo)", () => {
    const a = new Rng(createRngState("resume"));
    for (let i = 0; i < 17; i++) a.float();
    const snap = JSON.parse(JSON.stringify(a.snapshot()));
    const expected = [a.int(0, 9), a.int(0, 9), a.float()];
    const b = new Rng(snap);
    expect([b.int(0, 9), b.int(0, 9), b.float()]).toEqual(expected);
    expect(b.snapshot().draws).toBe(a.snapshot().draws);
  });

  it("respects integer bounds and covers the range", () => {
    const r = new Rng(createRngState("bounds"));
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const v = r.int(-2, 3);
      expect(v).toBeGreaterThanOrEqual(-2);
      expect(v).toBeLessThanOrEqual(3);
      seen.add(v);
    }
    expect(seen.size).toBe(6);
  });

  it("weighted choice follows weights approximately and never picks zero weight", () => {
    const r = new Rng(createRngState("weights"));
    const counts = { a: 0, b: 0, c: 0 };
    for (let i = 0; i < 10000; i++) counts[r.weightedPick([{ value: "a" as const, weight: 75 }, { value: "b" as const, weight: 25 }, { value: "c" as const, weight: 0 }])]++;
    expect(counts.c).toBe(0);
    expect(counts.a / 10000).toBeGreaterThan(0.72);
    expect(counts.a / 10000).toBeLessThan(0.78);
  });

  it("shuffle is a permutation; sample returns unique items", () => {
    const r = new Rng(createRngState("shuffle"));
    const xs = [1, 2, 3, 4, 5, 6, 7, 8];
    expect([...r.shuffle(xs)].sort()).toEqual(xs);
    const s = r.sample(xs, 5);
    expect(new Set(s).size).toBe(5);
    expect(() => r.sample(xs, 9)).toThrow();
  });

  it("fork creates an independent stream without consuming the parent", () => {
    const a = new Rng(createRngState("fork"));
    const before = a.snapshot();
    const f = a.fork("bot");
    f.nextUint32();
    expect(a.snapshot()).toEqual(before);
  });

  it("generateSeed produces non-empty seeds", () => {
    expect(generateSeed()).toMatch(/^[a-z0-9]{12}$/);
  });
});

describe("hashing and stable JSON", () => {
  it("stable stringify is key-order independent", () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: 3 } })).toBe(stableStringify({ a: { c: 3, d: 2 }, b: 1 }));
    expect(hashJson({ x: 1, y: 2 })).toBe(hashJson({ y: 2, x: 1 }));
  });
  it("sha256 matches a known vector", () => {
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
