/** In-memory content pack "m" composed with the built-in packs (pure-content variants for tests). */
import type { GameSession } from "../../src/session/session.js";
import { builtinSource, manifest, memorySource } from "../helpers.js";
import { Runtime } from "../../src/runtime/bootstrap.js";

export const STD_RULESETS = ["standard:ruleset/core", "standard:ruleset/special_moves", "standard:ruleset/royal_safety", "standard:ruleset/victory", "standard:ruleset/draws"];

export const meta = (id: string) => ({ schemaVersion: 1, id, name: id.split("/")[1], author: "test", tags: ["test"] });

export function gamemode(over: Record<string, unknown> = {}) {
  return {
    ...meta("m:gamemode/g"),
    players: ["standard:player/white", "standard:player/black"],
    startingBoards: ["standard:starting_board/classic"],
    rulesets: STD_RULESETS,
    control: "standard:control/alternating_turns",
    clocks: ["standard:clock/unlimited"],
    defaultClock: "standard:clock/unlimited",
    notation: "standard:notation/san",
    ...over,
  };
}

export async function load(files: Record<string, unknown>, extraPacks: Record<string, unknown> = {}) {
  const src = memorySource({ "m/manifest.json": manifest("m", { standard: "^1.0.0", examples: "^1.0.0" }), ...files, ...extraPacks });
  const runtime = new Runtime({ sources: [builtinSource(), src] });
  const registry = await runtime.content.reload();
  const bad = registry.list(undefined, { includeInvalid: true }).filter((e) => e.packId === "m" && (e.status !== "valid" || e.diagnostics.some((d) => d.severity === "error" || /Unknown property/.test(d.message))));
  return { runtime, registry, bad };
}

export async function session(files: Record<string, unknown>, seed = "m"): Promise<GameSession> {
  const { runtime, bad } = await load({ "m/gamemodes/g.json": gamemode(), ...files });
  if (bad.length) throw new Error(JSON.stringify(bad.map((b) => b.diagnostics.map((d) => `${b.id}: ${d.message}`)), null, 1));
  return runtime.createSession("m:gamemode/g", { seed });
}

