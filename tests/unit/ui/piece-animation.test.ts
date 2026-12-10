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
