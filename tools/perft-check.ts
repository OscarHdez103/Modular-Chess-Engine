import { Runtime } from "../src/runtime/bootstrap.js";
import { defaultSources } from "../src/cli/paths.js";
import { perft } from "../src/session/perft.js";
const r = new Runtime({ sources: defaultSources() });
await r.content.reload();
const maxDepth = Number(process.argv[2] ?? 3);
const positions: [string, number[]][] = [
  ["rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", [20, 400, 8902, 197281, 4865609]],
  ["r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", [48, 2039, 97862, 4085603]],
  ["8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", [14, 191, 2812, 43238, 674624]],
  ["r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", [6, 264, 9467, 422333]],
  ["rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", [44, 1486, 62379, 2103487]],
  ["r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10", [46, 2079, 89890, 3894594]],
];
for (const [fen, expected] of positions) {
  const s = r.createSessionFromFen("standard:gamemode/classic", fen, { seed: "p" });
  const res: string[] = [];
  for (let d = 1; d <= Math.min(maxDepth, expected.length); d++) {
    const t = performance.now();
    const n = perft(s, d);
    res.push(`d${d}=${n}${n === expected[d - 1] ? "✓" : `✗(exp ${expected[d - 1]})`} ${(performance.now() - t).toFixed(0)}ms`);
  }
  console.log(fen.split(" ")[0].slice(0, 30), res.join("  "));
}
