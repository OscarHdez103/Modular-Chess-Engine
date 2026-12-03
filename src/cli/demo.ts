/**
 * Phase 1 headless demo: loads content, creates the standard starting position and an example
 * position, and prints pseudo-legal moves and threat maps produced by the generic movement system.
 *   npm run demo [-- --start examples:starting_board/holes_demo] [-- --seed abc]
 */
import { Runtime } from "../runtime/bootstrap.js";
import { renderAscii } from "../state/queries.js";
import { defaultSources } from "./paths.js";

const argv = process.argv.slice(2);
const opt = (name: string, fallback: string) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1]! : fallback;
};
const runtime = new Runtime({ sources: defaultSources() });
await runtime.content.reload();

for (const start of [opt("--start", "standard:starting_board/classic"), "examples:starting_board/holes_demo"]) {
  const game = runtime.createGame(start, { seed: opt("--seed", "demo") });
  const { state, world } = game;
  const sym = (p: { type: string; owner: string | null }) => {
    const s = world.pieceType(p.type).symbol;
    return p.owner === "white" ? s.toUpperCase() : s.toLowerCase();
  };
  console.log(`\n=== ${world.startingBoard.name} (${start}) — seed "${state.rng.seed}", rules ${world.snapshot.hash.slice(0, 12)} ===`);
  console.log(renderAscii(state, world.topology, sym));
  for (const player of state.playerOrder) {
    const moves = Object.values(state.pieces)
      .filter((p) => p.owner === player && p.location === "board")
      .flatMap((p) => game.movement.generate(state, p.id).map((m) => `${sym(p)}${m.from}${m.captures.length ? "x" : "-"}${m.to}`));
    console.log(`${player}: ${moves.length} pseudo-legal moves: ${moves.join(" ")}`);
    const threats = [...game.movement.threatenedCells(state, player).keys()].sort();
    console.log(`${player}: attacks ${threats.length} cells`);
  }
}
