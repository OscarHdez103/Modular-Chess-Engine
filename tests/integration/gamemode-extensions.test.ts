/**
 * Gamemode extensions (2026-12-22): a separate pack adds clocks to Standard Chess (addition) and
 * an optional rule (option) without changing the Standard pack; games keep their extended rules.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { effectiveGamemode, extensionsFor, resolveExtensions } from "../../src/content/gamemode-extensions.js";
import { restoreSnapshot } from "../../src/content/snapshot.js";
import { manifest, runtimeWith } from "../helpers.js";

const CLASSIC = "standard:gamemode/classic";
const EXAMPLES = path.resolve(__dirname, "../../content/builtin/examples");

/**
 * The built-in examples' extension files as a separate custom pack "clock_extras" (what a user does
 * when copying them into their own pack: same files, their own ids, a manifest with dependencies).
 */
function examplePack(): Record<string, unknown> {
  const out: Record<string, unknown> = {
    "clock_extras/manifest.json": { ...manifest("clock_extras", { standard: "^1.0.0", examples: "^1.0.0" }) },
  };
  for (const dir of ["clocks", "gamemode_extensions", "review_concepts"]) {
    for (const f of readdirSync(path.join(EXAMPLES, dir))) {
      if (!f.endsWith(".json") || f === "freeze.json") continue;
      const text = readFileSync(path.join(EXAMPLES, dir, f), "utf8").replace(/examples:(clock|gamemode_extension|review_concept)\//g, "clock_extras:$1/");
      out[`clock_extras/${dir}/${f}`] = JSON.parse(text);
    }
  }
  return out;
}

describe("gamemode extensions", () => {
  it("built-in examples: two clocks for Standard Chess, an optional rule and review concepts (locked examples)", async () => {
    const { runtime, registry } = await runtimeWith({});
    const list = extensionsFor(registry, CLASSIC);
    expect(list.map((x) => [x.id, x.mode])).toEqual([
      ["examples:gamemode_extension/standard_hill", "option"],
      ["examples:gamemode_extension/standard_clocks", "addition"],
    ]);
    expect(effectiveGamemode(registry, CLASSIC, null)!.clocks).toEqual(expect.arrayContaining(["examples:clock/blitz_4_2", "examples:clock/classical_120_30"]));
    const s = runtime.createSession(CLASSIC, { seed: "b", clock: "examples:clock/blitz_4_2" });
    expect(s.clocks.remaining("white")).toBe(240_000);
    expect(registry.entry("examples:review_concept/freeze")!.status).toBe("valid");
    expect((registry.get("examples:gamemode/reserve_freeze") as { review?: { concepts: string[] } }).review?.concepts).toEqual(["examples:review_concept/freeze"]);
  });

  it("the example pack is valid and adds two clocks to Standard Chess without touching it", async () => {
    const { runtime, registry } = await runtimeWith(examplePack());
    for (const e of registry.list(undefined, { includeInvalid: true }).filter((x) => x.packId === "clock_extras")) expect(e.status, `${e.id}: ${JSON.stringify(e.diagnostics)}`).toBe("valid");
    const list = extensionsFor(registry, CLASSIC).filter((x) => x.packId === "clock_extras");
    expect(list.map((x) => [x.id, x.mode])).toEqual([
      ["clock_extras:gamemode_extension/standard_hill", "option"],
      ["clock_extras:gamemode_extension/standard_clocks", "addition"],
    ]);
    // The Standard gamemode definition itself is unchanged …
    expect((registry.get(CLASSIC) as { clocks: string[] }).clocks).not.toContain("clock_extras:clock/blitz_4_2");
    // … the effective one (what setup offers) has the new clocks.
    const eff = effectiveGamemode(registry, CLASSIC, null)!;
    expect(eff.clocks).toEqual(expect.arrayContaining(["standard:clock/blitz_3_2", "clock_extras:clock/blitz_4_2", "clock_extras:clock/classical_120_30"]));
    // A game with the new clock: the clock comes from the extension pack and runs.
    const s = runtime.createSession(CLASSIC, { seed: "x", clock: "clock_extras:clock/blitz_4_2" });
    expect(s.clocks.enabled()).toBe(true);
    expect(s.clocks.remaining("white")).toBe(240_000);
    expect(s.world.snapshot.definitions["clock_extras:clock/blitz_4_2"]).toBeTruthy();
    expect((s.world.snapshot.definitions[CLASSIC] as { extensions?: string[] }).extensions).toEqual(["clock_extras:gamemode_extension/standard_clocks", "examples:gamemode_extension/standard_clocks"]);
    // The optional rule is not in this game.
    expect((s.world.snapshot.definitions[CLASSIC] as { rulesets: string[] }).rulesets).not.toContain("examples:ruleset/king_of_the_hill");
  });

  it("an optional extension changes the rules only when switched on", async () => {
    const { runtime } = await runtimeWith(examplePack());
    const hill = runtime.createSession(CLASSIC, { seed: "h", clock: null, extensions: ["clock_extras:gamemode_extension/standard_hill"] });
    expect((hill.world.snapshot.definitions[CLASSIC] as { rulesets: string[] }).rulesets).toContain("examples:ruleset/king_of_the_hill");
    expect((hill.world.snapshot.definitions[CLASSIC] as { review: { concepts: string[] } }).review.concepts).toContain("clock_extras:review_concept/hill_king");
    // King walks to e4 and wins (the King of the Hill rule applies).
    for (const m of ["e3", "a6", "Ke2", "a5", "Kd3", "a4", "Ke4"]) expect(hill.submit(m, { player: hill.currentPlayer! }).ok, m).toBe(true);
    expect(hill.result?.winners).toEqual(["white"]);
    const plain = runtime.createSession(CLASSIC, { seed: "h", clock: null, extensions: [] });
    for (const m of ["e3", "a6", "Ke2", "a5", "Kd3", "a4", "Ke4"]) expect(plain.submit(m, { player: plain.currentPlayer! }).ok).toBe(true);
    expect(plain.result).toBeNull();
  });

  it("dependencies, conflicts and missing extensions are reported", async () => {
    const files = {
      ...examplePack(),
      "rival/manifest.json": manifest("rival", { standard: "^1.0.0", clock_extras: "^1.0.0" }),
      "rival/gamemode_extensions/x.json": { schemaVersion: 1, id: "rival:gamemode_extension/x", name: "Rival rule", extends: [CLASSIC], mode: "override", conflicts: ["clock_extras:gamemode_extension/standard_hill"], requires: [] },
      // No dependency on standard declared: the reference into it is an error.
      "nodeps/manifest.json": manifest("nodeps", {}),
      "nodeps/gamemode_extensions/y.json": { schemaVersion: 1, id: "nodeps:gamemode_extension/y", name: "Y", extends: [CLASSIC], mode: "addition" },
    };
    const { runtime, registry } = await runtimeWith(files);
    expect(registry.entry("nodeps:gamemode_extension/y")!.status).not.toBe("valid");
    expect(extensionsFor(registry, CLASSIC).map((x) => x.id)).not.toContain("nodeps:gamemode_extension/y");
    const r = resolveExtensions(registry, CLASSIC, ["rival:gamemode_extension/x", "clock_extras:gamemode_extension/standard_hill"]);
    expect(r.problems.join(" ")).toMatch(/cannot be used together/);
    expect(resolveExtensions(registry, CLASSIC, ["gone:gamemode_extension/z"]).problems.join(" ")).toMatch(/not available/);
    expect(() => runtime.createSession(CLASSIC, { extensions: ["gone:gamemode_extension/z"] })).toThrow(/not available/);
  });

  it("a game keeps its extended rules after the extension pack is disabled", async () => {
    const { runtime } = await runtimeWith(examplePack());
    const s = runtime.createSession(CLASSIC, { seed: "k", clock: "clock_extras:clock/blitz_4_2" });
    const stored = JSON.parse(JSON.stringify(s.world.snapshot));
    const off = await runtimeWith(examplePack(), { disabledPacks: ["clock_extras"] });
    expect(extensionsFor(off.registry, CLASSIC).filter((x) => x.packId === "clock_extras")).toEqual([]);
    expect((effectiveGamemode(off.registry, CLASSIC, null)!.clocks as string[])).not.toContain("clock_extras:clock/blitz_4_2");
    // The saved snapshot still restores and starts with the same clock.
    const snap = restoreSnapshot(stored);
    const again = off.runtime.createSession(CLASSIC, { snapshot: snap, seed: "k", clock: "clock_extras:clock/blitz_4_2" });
    expect(again.clocks.remaining("white")).toBe(240_000);
  });
});
