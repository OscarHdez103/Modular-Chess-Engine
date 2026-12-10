/**
 * Engine-strength benchmark (spec §27 R27.39–R27.41): plays bot pairings through the real bot
 * pipeline (BotRunner → session validation) and reports the score with the implied Elo
 * difference and a 95 % interval.
 *   npx tsx tools/elo-bench.ts --games 20 --time 300 --pair stockfish:elo=1500,stockfish:elo=1900 [--pair …] [--json out.json]
 * Bot spec: <profile id or short name>[:elo=N|:elo=max]; short names: stockfish, fairy, builtin, random.
 */
import { writeFileSync } from "node:fs";
import { runMatch } from "../src/engines/batch.js";
import { defaultSources } from "../src/cli/paths.js";
import { nodeUciTransport } from "../src/platform/node-uci.js";
import { Runtime } from "../src/runtime/bootstrap.js";
import { botLabel, createSeats, type BotChoice } from "../src/ui/bots.js";

const SHORT: Record<string, string> = { stockfish: "standard:bot_profile/stockfish", fairy: "standard:bot_profile/fairy_stockfish", builtin: "standard:bot_profile/builtin", random: "standard:bot_profile/random" };
const args = process.argv.slice(2);
const opt = (n: string, d: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1]! : d;
};
const parse = (spec: string): BotChoice => {
  const [name, kv] = spec.split(":");
  const c: BotChoice = { profile: SHORT[name!] ?? name! };
  if (kv?.startsWith("elo=")) c.elo = kv.slice(4) === "max" ? "max" : Number(kv.slice(4));
  return c;
};
const pairs = args.flatMap((a, i) => (a === "--pair" ? [args[i + 1]!.split(",").map(parse)] : []));
const games = Number(opt("games", "20"));
const timeMs = Number(opt("time", "300"));
const gamemode = opt("gamemode", "standard:gamemode/classic");
const runtime = new Runtime({ sources: defaultSources() });
const registry = await runtime.content.reload();
const platform = { uciTransport: nodeUciTransport };

/** Elo difference implied by a score, with a normal-approximation 95 % interval. */
export function eloDiff(score: number, n: number): { diff: number; lo: number; hi: number } {
  const e = (s: number) => -400 * Math.log10(1 / Math.min(Math.max(s, 0.005), 0.995) - 1);
  const se = Math.sqrt(Math.max(score * (1 - score), 0.0025) / n);
  return { diff: Math.round(e(score)), lo: Math.round(e(score - 1.96 * se)), hi: Math.round(e(score + 1.96 * se)) };
}

const results: unknown[] = [];
const runPair = async ([a, b]: BotChoice[]) => {
  const labels = [botLabel(registry, a!), botLabel(registry, b!)];
  const t0 = Date.now();
  const { stats } = await runMatch({
    games,
    labels,
    maxPlies: 160,
    adjudicate: { cp: 700, plies: 4 },
    onGame: (g) => console.log(`  [${labels.join(" vs ")}] game ${g.index + 1}: ${g.result === "won" ? `${g.winnerBots.join()} won` : g.result} (${g.reason}, ${g.plies} plies)`),
    createSession: (i) => runtime.createSession(gamemode, { seed: `bench-${labels.join("|")}-${i}`, clock: null }),
    createSeats: (_i, session, assignment) => {
      const seats = createSeats(registry, session, Object.fromEntries(Object.entries(assignment).map(([p, k]) => [p, [a, b][k]!])), platform);
      for (const seat of seats.values()) {
        // Same move time for every bot (calibration time control), unless the strength policy set one.
        if (!seat.settings.limits.timeMs || seat.settings.maxStrength) seat.settings = { ...seat.settings, limits: { ...seat.settings.limits, timeMs: seat.settings.limits.timeMs && !seat.settings.maxStrength ? seat.settings.limits.timeMs : timeMs } };
        if (seat.settings.limits.depth && seat.engine.provider === "uci") seat.settings = { ...seat.settings, limits: { timeMs: seat.settings.limits.timeMs ?? timeMs } };
        seat.profile = { ...seat.profile, limits: seat.settings.limits as never };
      }
      return seats;
    },
  });
  const s = stats.bots[labels[0]!]!;
  const score = s.score / stats.games;
  const d = eloDiff(score, stats.games);
  const line = `${labels[0]} vs ${labels[1]}: +${s.wins} =${s.draws} -${s.losses}  score ${(score * 100).toFixed(0)}%  ⇒ Δ ${d.diff} [${d.lo}, ${d.hi}]  (${((Date.now() - t0) / 60000).toFixed(1)} min; endings ${JSON.stringify(stats.reasons)})`;
  console.log(line);
  results.push({ a: labels[0], b: labels[1], ...s, games: stats.games, score, ...d, reasons: stats.reasons });
};
const parallel = Number(opt("parallel", "2"));
for (let i = 0; i < pairs.length; i += parallel) await Promise.all(pairs.slice(i, i + parallel).map(runPair));
const out = args.includes("--json") ? opt("json", "") : "";
if (out) writeFileSync(out, JSON.stringify(results, null, 2));
process.exit(0);
