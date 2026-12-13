/**
 * Spec §43 (R43.30) / §44: the engine has no per-gamemode code. The rule layers (everything below
 * engines, persistence, networking and the UI) never name a gamemode, a content definition of the
 * example or challenge packs, or a variant by name — every variant is data. Engine translations
 * (Fairy-Stockfish) map generic rule entries, not gamemodes.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../../src");
const CORE = ["core", "content", "expressions", "state", "board", "variables", "movement", "conditions", "actions", "triggers", "events", "rules", "control", "clocks", "abilities", "effects", "session"];
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(path.join(dir, f)).isDirectory() ? files(path.join(dir, f)) : /\.tsx?$/.test(f) ? [path.join(dir, f)] : []));
/** Code without comments and without description texts (strings after `description:`). */
const code = (src: string) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1")
    .replace(/description:\s*(['"`])(?:\\.|(?!\1).)*\1/g, "description: ''")
    // Documentation examples shown in the editor (example: / examples: fields) may name example content.
    .split("\n")
    .filter((line) => !/\bexamples?\s*:\s*[[{"'`]/.test(line))
    .join("\n");

describe("no gamemode-specific code in the rule layers", () => {
  const all = CORE.flatMap((l) => (statSync(path.join(SRC, l), { throwIfNoEntry: false })?.isDirectory() ? files(path.join(SRC, l)) : []));
  it("finds the source files", () => expect(all.length).toBeGreaterThan(40));
  it("never references example/challenge content or gamemode ids", () => {
    // Definition schemas carry documentation examples (src/content/schema), which may name example content.
    const bad = all.filter((f) => !f.includes(`${path.sep}content${path.sep}schema${path.sep}`)).flatMap((f) => [...code(readFileSync(f, "utf8")).matchAll(/["'`](?:examples|challenges):[a-z_]+\/[a-z0-9_]+|["'`]standard:gamemode\/[a-z0-9_]+/g)].map((m) => `${path.relative(SRC, f)}: ${m[0]}`));
    expect(bad).toEqual([]);
  });
  it("never branches on a variant's name", () => {
    const names = /["'`](?:crazyhouse|loop_crazyhouse|horde|king_of_the_hill|three_check|chess960|marseillais|king_capture|fog_of_war|atomic|four_player|progressive|dice_chess)["'`]/gi;
    const bad = all.flatMap((f) => [...code(readFileSync(f, "utf8")).matchAll(names)].map((m) => `${path.relative(SRC, f)}: ${m[0]}`));
    expect(bad).toEqual([]);
  });
});
