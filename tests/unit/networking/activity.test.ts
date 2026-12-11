import { describe, expect, it } from "vitest";
import { ACTIVITY, LobbyActivities, knightTargets, territoryPaint } from "../../../src/networking/activity.js";

describe("lobby pastimes", () => {
  it("territory: a star caught in a burst bursts too and every used star is replaced; stars never touch", () => {
    const r = territoryPaint(0, [0, 13, 40]);
    expect(r.starsHit.sort((a, b) => a - b)).toEqual([0, 13]);
    expect(r.cells).toContain(26); // second burst around 13 (column 1, row 1)
    expect(r.cells).not.toContain(40);
    let t = 0;
    const a = new LobbyActivities(() => t, 7);
    a.switchTo("territory", true);
    a.apply("x", "X", { op: "join" });
    const n = ACTIVITY.size;
    for (let i = 0; i < 300; i++) {
      t += 130;
      const v = a.view();
      if (v.phase !== "playing") break;
      for (const s of v.stars) for (const o of v.stars) if (s !== o) expect(Math.abs((s % n) - (o % n)) <= 1 && Math.abs(Math.floor(s / n) - Math.floor(o / n)) <= 1).toBe(false);
      for (const s of v.stars) expect(v.grid![s]).toBe(".");
      // Used stars are replaced while there is room.
      if ([...v.grid!].filter((c) => c === ".").length > 60) expect(v.stars.length).toBe(ACTIVITY.stars);
      const k = [...v.grid!].findIndex((c, i2) => c !== "a" && a.apply("x", "X", { op: "paint", cell: i2 }));
      void k;
    }
  });

  it("knight rush: knight jumps only, coins score; switching needs a pause unless the host switches", () => {
    let t = 0;
    const a = new LobbyActivities(() => t, 3);
    a.apply("x", "X", { op: "join" });
    a.apply("y", "Y", { op: "join" });
    a.switchTo("territory", true);
    a.apply("x", "X", { op: "join" });
    a.apply("y", "Y", { op: "join" });
    expect(a.apply("y", "Y", { op: "switch", kind: "knights" }, false)).toBe(false);
    expect(a.apply("h", "H", { op: "switch", kind: "knights" }, true)).toBe(true);
    const v = a.view();
    expect(v.kind).toBe("knights");
    expect(Object.keys(v.knights!).sort()).toEqual(["x", "y"]);
    expect(v.stars).toHaveLength(ACTIVITY.coins);
    const from = v.knights!.x!;
    const bad = [...Array(64).keys()].find((k) => k !== from && !knightTargets(from).includes(k))!;
    t += 500;
    expect(a.apply("x", "X", { op: "paint", cell: bad })).toBe(false);
    const ok = knightTargets(from).find((k) => k !== v.knights!.y)!;
    expect(a.apply("x", "X", { op: "paint", cell: ok })).toBe(true);
    expect(a.view().knights!.x).toBe(ok);
  });
});
