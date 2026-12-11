/** Per-piece animation settings resolve against the global animation speed (master switch). */
import { expect, it } from "vitest";
import { jumpKeyframes, pieceAnimations } from "../../../src/ui/piece-animation.js";

const world = (appearance: unknown) => ({ snapshot: { definitions: { "t:piece/p": { appearance } } } }) as never;

it("resolves styles, durations and easing; 0 ms globally turns everything off", () => {
  const w = world({ animations: { move: { style: "jump", speed: 2, easing: "bounce" }, appear: { style: "grow" }, disappear: { style: "shrink", durationMs: 500 } } });
  const a = pieceAnimations(w, "t:piece/p", 160);
  expect(a.move).toEqual({ style: "jump", durationMs: 80, easing: "cubic-bezier(.34,1.56,.64,1)" });
  expect(a.appear).toEqual({ style: "grow", durationMs: 200 });
  expect(a.disappear).toEqual({ style: "shrink", durationMs: 500 });
  const off = pieceAnimations(w, "t:piece/p", 0);
  expect([off.move.style, off.appear.style, off.disappear.style, off.move.durationMs]).toEqual(["none", "none", "none", 0]);
  expect(pieceAnimations(world({}), "t:piece/p", 160).move).toEqual({ style: "slide", durationMs: 160, easing: "ease" });
  const k = jumpKeyframes([0, 100], [100, 100], 100);
  expect(k[1]).toMatchObject({ offset: 0.5, transform: "translate(50px, 40px) scale(1.18)" });
});

it("a movement rule's own animation overrides the piece's move animation for its moves", async () => {
  const { ruleAnimation, ruleKeyOfAction } = await import("../../../src/ui/piece-animation.js");
  const w = { snapshot: { definitions: { "t:piece/p": { appearance: { animations: { move: { style: "slide", durationMs: 200 } } }, movementRules: [{ id: "step" }, { id: "blink", animation: { style: "fade", easing: "linear" } }] } } } } as never;
  expect(ruleKeyOfAction("m:p3:e2:e4:t:piece/p#blink::")).toBe("t:piece/p#blink");
  expect(ruleKeyOfAction("m:p3:e2:e4:t:piece/p#step:p9:#plant:pawn")).toBe("t:piece/p#step");
  expect(ruleKeyOfAction("a:x")).toBeUndefined();
  expect(pieceAnimations(w, "t:piece/p", 160, ruleAnimation(w, "t:piece/p#blink")).move).toEqual({ style: "fade", durationMs: 200, easing: "linear" });
  expect(pieceAnimations(w, "t:piece/p", 160, ruleAnimation(w, "t:piece/p#step")).move).toEqual({ style: "slide", durationMs: 200, easing: "ease" });
  expect(pieceAnimations(w, "t:piece/p", 0, ruleAnimation(w, "t:piece/p#blink")).move.style).toBe("none");
});
