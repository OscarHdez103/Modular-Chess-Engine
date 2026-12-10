/**
 * Headless engine-versus-engine matches (spec §28 R28.29–R28.30):
 *   npm run match -- --gamemode standard:gamemode/classic --games 10 \
 *     --bot standard:bot_profile/builtin:elo=800 --bot standard:bot_profile/stockfish:elo=1500 [--max-plies 300] [--json out.json]
 */
import { writeFileSync } from "node:fs";
import { runMatch } from "../src/engines/batch.js";
import { defaultSources } from "../src/cli/paths.js";
import { nodeUciTransport } from "../src/platform/node-uci.js";
import { Runtime } from "../src/runtime/bootstrap.js";
import { botLabel, createSeats, type BotChoice } from "../src/ui/bots.js";

const args = process.argv.slice(2);
const opt = (name: string, d?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : d;
};
const bots: BotChoice[] = args
  .map((a, i) => (a === "--bot" ? args[i + 1]! : null))
  .filter((x): x is string => !!x)
  .map((spec) => {
    const [profile, ...kv] = spec.split(":level=").length > 1 || spec.includes(":elo=") ? [spec.replace(/:(level|elo)=.*$/, ""), spec.match(/:(level|elo)=(.*)$/)!.slice(1).join("=")] : [spec];
    const c: BotChoice = { profile: profile! };
    const [k, v] = (kv[0] ?? "").split("=");
    if (k === "elo") c.elo = v === "max" ? "max" : Number(v);
    return c;
  });
if (bots.length < 2) {
  console.error("Give at least two --bot <profile>[:elo=N|:elo=max]");
  process.exit(2);
}
const gamemode = opt("gamemode", "standard:gamemode/classic")!;
const runtime = new Runtime({ sources: defaultSources() });
const registry = await runtime.content.reload();
const platform = { uciTransport: nodeUciTransport };
const labels = bots.map((b, i) => `${String.fromCharCode(65 + i)}: ${botLabel(registry, b)}`);
const { games, stats } = await runMatch({
  games: Number(opt("games", "4")),
  labels,
  maxPlies: Number(opt("max-plies", "300")),
  createSession: (i) => runtime.createSession(gamemode, { seed: `match-${i}`, clock: null }),
  createSeats: (_i, session, assignment) => createSeats(registry, session, Object.fromEntries(Object.entries(assignment).map(([p, k]) => [p, bots[k]!])), platform),
  onGame: (g) => console.log(`#${g.index + 1} ${Object.entries(g.seats).map(([p, l]) => `${p}=${l.split(":")[0]}`).join(" ")} → ${g.result === "won" ? `${g.winnerBots.map((w) => w.split(":")[0]).join(",")} won` : g.result} (${g.reason}, ${g.plies} plies, ${(g.ms / 1000).toFixed(1)} s)`),
});
console.log("\nBot                                   Score   W   D   L");
for (const [name, b] of Object.entries(stats.bots)) console.log(`${name.padEnd(36)} ${String(b.score).padStart(6)} ${String(b.wins).padStart(3)} ${String(b.draws).padStart(3)} ${String(b.losses).padStart(3)}`);
console.log(`\n${stats.games} games, ${stats.averagePlies.toFixed(1)} plies on average; endings: ${Object.entries(stats.reasons).map(([r, n]) => `${r} ×${n}`).join(", ")}`);
const out = opt("json");
if (out) writeFileSync(out, JSON.stringify({ gamemode, bots: labels, stats, games }, null, 2));
process.exit(0);
