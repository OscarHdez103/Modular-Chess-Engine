/** Gamemode piece values: every evaluation (rules, engines, analysis) uses them. */
import { expect, it } from "vitest";
import { engineCompatibility } from "../../src/engines/compat.js";
import { GenericEngine } from "../../src/engines/generic.js";
import { manifest, runtimeWith } from "../helpers.js";

const files = {
  "pv/manifest.json": manifest("pv", { standard: "^1.0.0" }),
  "pv/gamemodes/worthless_queens.json": {
    schemaVersion: 1,
    name: "Worthless queens",
    extends: "standard:gamemode/classic",
    pieceValues: [{ pieces: { types: ["standard:piece/queen"] }, value: 0 }, { pieces: { types: ["standard:piece/knight"] }, multiplier: 2 }],
  },
};
// White: king + rook; Black: king + queen, far apart (no captures within the search horizon).
const FEN = "q6k/8/8/8/8/8/8/2K3R1 w - - 0 1";
// Both a queen and a pawn are free to take: the knight on b3 takes the queen, the rook on h1 the pawn.
const CHOICE = "7k/8/7p/q7/8/1N6/8/2K4R w - - 0 1";

it("pieceValues replace and scale material values; the built-in engine follows them", async () => {
  const { runtime, registry } = await runtimeWith(files);
  const e = registry.list(undefined, { includeInvalid: true }).find((x) => x.packId === "pv");
  expect(e?.diagnostics.filter((d) => d.severity === "error").map((d) => `${d.pointer} ${d.message}`)).toEqual([]);
  const s = runtime.createSessionFromFen("pv:gamemode/worthless_queens", FEN, { seed: "t", clock: null } as never);

  const normal = runtime.createSessionFromFen("standard:gamemode/classic", FEN, { seed: "t", clock: null } as never);
  const eng = new GenericEngine("g", registry.get("standard:engine/generic")! as never);
  const ask = (ses: typeof s) => eng.analyse({ session: ses, player: ses.currentPlayer!, limits: { depth: 1 }, multiPV: 1, signal: new AbortController().signal });
  // Rook (5) against queen (9): White is worse with standard values, better when the queen is worth 0.
  expect((await ask(normal)).ranked[0]!.score).toBeLessThan(-300);
  expect((await ask(s)).ranked[0]!.score).toBeGreaterThan(300);
  // Given the choice, the built-in engine takes the queen normally, the pawn when the queen is worth 0.
  const c0 = runtime.createSessionFromFen("standard:gamemode/classic", CHOICE, { seed: "t", clock: null } as never);
  const c1 = runtime.createSessionFromFen("pv:gamemode/worthless_queens", CHOICE, { seed: "t", clock: null } as never);
  const of = (t: string) => Object.values(c1.state.pieces).find((p) => p.type === `standard:piece/${t}`)!.id;
  expect([c1.rules.materialValue(of("queen")), c1.rules.materialValue(of("pawn")), c1.rules.materialValue(of("knight"))]).toEqual([0, 1, 6]);
  expect((await ask(c0)).ranked[0]!.key).toMatch(/:b3:a5:/);
  expect((await ask(c1)).ranked[0]!.key).toMatch(/:h1:h6:/);

  // Engines with fixed piece values are not offered for such a gamemode.
  expect(engineCompatibility(registry.get("standard:engine/stockfish")! as never, s).ok).toBe(false);
  expect(engineCompatibility(registry.get("standard:engine/generic")! as never, s).ok).toBe(true);
});
