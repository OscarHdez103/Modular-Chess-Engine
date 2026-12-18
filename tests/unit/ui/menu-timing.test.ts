/** Main-menu animation pace (Phase 7B fixes): about one move a second, slides never overlap. */
import { describe, expect, it } from "vitest";
import { MENU_TIMING } from "../../../src/ui/MenuBoard.js";

describe("main-menu animation timing", () => {
  it("plays about one move per second and finishes each slide before the next move", () => {
    const perMove = MENU_TIMING.moveMs + MENU_TIMING.thinkMs;
    expect(perMove).toBeGreaterThanOrEqual(900);
    expect(perMove).toBeLessThanOrEqual(1100);
    expect(MENU_TIMING.slideMs).toBeLessThan(MENU_TIMING.moveMs);
  });
});
