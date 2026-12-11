import { describe, expect, it } from "vitest";
import { ALL_AIDS, normalizeGameOptions } from "../../../src/session/options.js";

describe("game options: spectator aids", () => {
  it("default to all aids for spectators, separate from the players' aids", () => {
    const o = normalizeGameOptions({});
    expect(o.spectatorAids).toEqual(ALL_AIDS);
    expect(o.assistance).toBeNull();
  });
  it("keep a custom choice and 'same as players' (null); read the old yes/no switch", () => {
    expect(normalizeGameOptions({ spectatorAids: { evaluation: true, moveQuality: false, suggestions: "x" } }).spectatorAids).toEqual({ evaluation: true, moveQuality: false, suggestions: false });
    expect(normalizeGameOptions({ spectatorAids: null }).spectatorAids).toBeNull();
    expect(normalizeGameOptions({ spectatorAids: false }).spectatorAids).toBeNull();
    expect(normalizeGameOptions({ spectatorAids: true }).spectatorAids).toEqual(ALL_AIDS);
  });
  it("turning spectator aids on never changes the players' aids", () => {
    const o = normalizeGameOptions({ assistance: { evaluation: false, moveQuality: false, suggestions: false }, spectatorAids: ALL_AIDS });
    expect(o.assistance).toEqual({ evaluation: false, moveQuality: false, suggestions: false });
  });
});
