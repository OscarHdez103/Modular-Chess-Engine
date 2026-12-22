/** Review explanations: tactical, positional and endgame concepts from positions and engine lines. */
import { describe, expect, it } from "vitest";
import { explainMove, type ExplainInput } from "../../src/engines/insight/index.js";
import { MATE } from "../../src/engines/types.js";
import { CLASSIC, runtime } from "./chess-helpers.js";

async function explain(fen: string, san: string, o: Partial<Omit<ExplainInput, "before" | "after" | "mover">> & { best?: string[]; reply?: string[]; replyScore?: number; bestScore?: number } = {}) {
  const r = await runtime();
  const before = r.createSessionFromFen(CLASSIC, fen, { seed: "i", clock: null } as never);
  const mover = before.currentPlayer!;
  const after = before.fork();
  const res = after.submit(san, { player: mover });
  expect(res.ok, `${san} in ${fen}`).toBe(true);
  return explainMove({
    before,
    after,
    mover,
    quality: o.quality ?? "best",
    scores: o.scores ?? { best: 50, played: 50 },
    bestLine: o.best ? { san: o.best[0]!, pv: o.best, score: o.bestScore ?? 300 } : null,
    bestDiffers: !!o.best && o.best[0] !== san,
    replyLine: o.reply ? { pv: o.reply, score: o.replyScore ?? 0 } : null,
    ...(o.config ? { config: o.config } : {}),
  });
}
const concepts = (e: { insights: { concept: string }[] }) => e.insights.map((x) => x.concept);

describe("tactical concepts", () => {
  it("fork: the knight attacks king and rook; highlights and arrows point at both", async () => {
    const e = await explain("r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1", "Nc7+");
    const fork = e.insights.find((x) => x.concept === "fork")!;
    expect(fork.text).toMatch(/forks the king on e8 and rook on a8/);
    expect(fork.cells).toEqual(expect.arrayContaining(["c7", "e8", "a8"]));
    expect(fork.arrows?.map((a) => a.to).sort()).toEqual(["a8", "e8"]);
    expect(e.summary).toMatch(/forks/);
  });

  it("pin and skewer", async () => {
    expect(concepts(await explain("4k3/8/2n5/8/8/8/8/4KB2 w - - 0 1", "Bb5"))).toContain("pin");
    const sk = await explain("4q3/8/8/4k3/8/8/8/R6K w - - 0 1", "Re1+");
    expect(concepts(sk)).toContain("skewer");
    expect(sk.insights.find((x) => x.concept === "skewer")!.text).toMatch(/king and the queen/);
  });

  it("discovered and double check", async () => {
    expect(concepts(await explain("4k3/8/8/8/8/8/4N3/4R1K1 w - - 0 1", "Nc3"))).toContain("discovered-check");
    expect(concepts(await explain("4k3/8/8/8/4N3/8/8/4R1K1 w - - 0 1", "Nd6+"))).toContain("double-check");
  });

  it("mating patterns: back-rank and smothered mate", async () => {
    const br = await explain("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1", "Ra8#");
    expect(concepts(br)).toEqual(expect.arrayContaining(["checkmate", "back-rank-mate"]));
    const sm = await explain("6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1", "Nf7#");
    expect(concepts(sm)).toEqual(expect.arrayContaining(["checkmate", "smothered-mate"]));
  });

  it("a blunder that hangs the queen: the reply that takes it, and the better move", async () => {
    const e = await explain("4k3/8/4p3/8/8/8/8/3QK3 w - - 0 1", "Qd5", { quality: "blunder", scores: { best: 800, played: -100 }, reply: ["exd5"], best: ["Qa4+"], bestScore: 800 });
    const h = e.insights.find((x) => x.concept === "hanging-piece")!;
    expect(h.text).toBe("The queen can simply be taken.");
    expect(h.line).toEqual({ from: "after", moves: ["exd5"] });
    expect(e.summary).toBe("Blunder — the queen can simply be taken. Best was Qa4+.");
  });

  it("allows mate, missed mate and faster mate", async () => {
    const allows = await explain("6k1/5ppp/8/8/8/8/r7/R5K1 w - - 0 1", "Rb1", { quality: "blunder", scores: { best: 0, played: -MATE + 2 }, reply: ["Ra1#"], replyScore: MATE - 2 });
    expect(concepts(allows)).toContain("allows-mate");
    const missed = await explain("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1", "Rb1", { quality: "mistake", scores: { best: MATE - 2, played: 400 }, best: ["Ra8#"], bestScore: MATE - 2 });
    expect(missed.insights.find((x) => x.concept === "missed-mate")!.text).toBe("Ra8# was mate.");
    expect(missed.summary).toMatch(/Ra8# was mate\.$/);
  });

  it("removing the defender, read from the move's own line", async () => {
    const e = await explain("4k3/6p1/5n2/3p2B1/8/2N5/8/4K3 w - - 0 1", "Bxf6", { reply: ["gxf6", "Nxd5"] });
    const r = e.insights.find((x) => x.concept === "removing-the-defender")!;
    expect(r.text).toMatch(/removes the defender: the knight guarding the pawn on d5 is taken/);
    expect(r.line?.moves).toEqual(["Bxf6", "gxf6", "Nxd5"]);
  });

  it("a gamemode can disable concepts", async () => {
    const e = await explain("r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1", "Nc7+", { config: { disable: ["fork"], concepts: [] } });
    expect(concepts(e)).not.toContain("fork");
  });

  it("pack concepts match the move (action tags, pieces) and fill in placeholders", async () => {
    const e = await explain("4k3/8/8/8/8/8/4P3/4K3 w - - 0 1", "e4", { config: { disable: [], concepts: [{ id: "x:review_concept/pawn_dash", name: "Pawn dash", category: "rules", when: { pieceTags: ["pawn"] }, text: "The {piece} dashes from {from} to {to}." }] } });
    expect(e.insights.find((x) => x.concept === "x:review_concept/pawn_dash")!.text).toBe("The pawn dashes from e2 to e4.");
  });
});

describe("threats found by the rules (no engine lines needed)", () => {
  it("mate threat and prophylaxis against it", async () => {
    const t = await explain("r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/8/PPPP1PPP/RNBQK1NR w KQkq - 2 3", "Qh5");
    expect(t.insights.find((x) => x.concept === "mate-threat")!.text).toBe("It threatens mate (Qxf7#).");
    const p = await explain("r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3", "Qe7");
    expect(p.insights.find((x) => x.concept === "prophylaxis")!.text).toBe("It stops the mate threat (Qxf7#).");
  });

  it("a blunder that allows mate is explained even without the engine's reply line", async () => {
    const e = await explain("r5k1/5ppp/8/8/8/8/2N2PPP/6K1 w - - 0 1", "Nd4", { quality: "blunder", scores: { best: 0, played: -900 } });
    expect(e.insights.find((x) => x.concept === "allows-mate")!.text).toBe("It allows mate in one (Ra1#).");
    expect(e.summary).toBe("Blunder — it allows mate in one (Ra1#).");
  });

  it("x-ray: a battery behind the own rook", async () => {
    const e = await explain("3q2k1/8/8/8/8/8/3R4/4QK2 w - - 0 1", "Qd1");
    expect(e.insights.find((x) => x.concept === "x-ray")!.text).toMatch(/lines up behind the rook: a battery aimed at the queen on d8/);
  });

  it("pawn breaks in the middlegame", async () => {
    const e = await explain("rnbqkbnr/ppp2ppp/4p3/3pP3/3P4/8/PPP2PPP/RNBQKBNR b KQkq - 0 3", "c5");
    expect(e.insights.find((x) => x.concept === "pawn-break")!.text).toMatch(/strikes at the pawn on d4/);
  });

  it("zugzwang is not claimed when the opponent can hold", async () => {
    const e = await explain("8/8/4k3/8/8/4K3/4P3/8 w - - 0 1", "Ke4");
    expect(concepts(e)).not.toContain("zugzwang");
  });
});

describe("positional and endgame concepts", () => {
  it("passed pawn, open file", async () => {
    expect(concepts(await explain("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1", "exd5"))).toContain("passed-pawn");
    expect(concepts(await explain("4k3/pp3ppp/8/8/8/8/PP3PPP/R3K3 w - - 0 1", "Rd1"))).toContain("open-file");
  });

  it("opposition and the rule of the square (only in endings)", async () => {
    expect(concepts(await explain("8/8/4k3/8/8/4K3/4P3/8 w - - 0 1", "Ke4"))).toContain("opposition");
    expect(concepts(await explain("8/8/8/8/1P6/8/8/K5k1 w - - 0 1", "b5"))).toContain("rule-of-the-square");
    expect(concepts(await explain("8/8/3k4/8/1P6/8/8/K7 w - - 0 1", "b5"))).not.toContain("rule-of-the-square");
  });

  it("no pawn-structure concepts where there are no pawns; honest summary when nothing stands out", async () => {
    const e = await explain("4k3/8/8/8/8/8/8/R3K3 w - - 0 1", "Ra2");
    expect(concepts(e).filter((c) => /pawn|file/.test(c))).toEqual([]);
    expect(e.summary).toBe("Best.");
  });
});

describe("built-in review concept example", () => {
  it("Reserve Freeze explains the Freeze ability with its review concept", async () => {
    const r = await runtime();
    const s = r.createSession("examples:gamemode/reserve_freeze", { seed: "f", clock: null } as never);
    const freeze = s.legalActions().find((a) => a.kind === "ability")!;
    const after = s.fork();
    expect(after.submit(freeze.key, { player: s.currentPlayer! }).ok).toBe(true);
    const { reviewConfigOf } = await import("../../src/engines/insight/index.js");
    const e = explainMove({ before: s, after, mover: s.currentPlayer!, quality: "good", scores: { best: 0, played: 0 }, bestLine: null, bestDiffers: false, replyLine: null, config: reviewConfigOf(s) });
    const x = e.insights.find((i) => i.concept === "examples:review_concept/freeze")!;
    expect(x.label).toBe("Freeze");
    expect(x.text).toMatch(/^It freezes an enemy piece with Freeze/);
  });
});
