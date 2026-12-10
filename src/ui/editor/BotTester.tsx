/**
 * Bot editor test bench (spec §31 "Engine and bot editor"): analyses a test position with the
 * profile's engine and settings, shows the ranked moves (ranked-move preview) and which move the
 * bot would choose, with an explanation of why (strategy, randomness, book, engine choice).
 */
import { useState } from "react";
import type { JsonObject } from "../../core/json.js";
import type { ContentRegistry } from "../../content/registry.js";
import type { Runtime } from "../../runtime/bootstrap.js";
import { botSettings, selectAction, strengthLabel } from "../../engines/bots.js";
import { bookMove, openingConfig } from "../../engines/openings.js";
import { createProvider, type EnginePlatform } from "../bots.js";
import { applicableBooks } from "../bots.js";

interface Result {
  rows: { san: string; score: number; mate?: number | null; chosen: boolean; key: string }[];
  why: string;
  label: string;
  depth: number;
}

export function BotTester({ profile, runtime, registry, platform }: { profile: JsonObject; runtime: Runtime | null; registry: ContentRegistry | null; platform: EnginePlatform }) {
  const gamemodes = registry?.list("gamemode").map((e) => e.id) ?? [];
  const [gm, setGm] = useState("standard:gamemode/classic");
  const [fen, setFen] = useState("");
  const [elo, setElo] = useState<string>("");
  const [res, setRes] = useState<Result | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const run = async () => {
    if (!runtime || !registry) return;
    setBusy("Analysing…");
    setRes(null);
    try {
      const engineId = String(profile.engine ?? "");
      const engine = registry.get(engineId);
      if (!engine) throw new Error(`Engine "${engineId}" is not available`);
      const s = fen.trim() ? runtime.createSessionFromFen(gm, fen.trim(), { seed: "bot-test", clock: null }) : runtime.createSession(gm, { seed: "bot-test", clock: null });
      const player = s.actingPlayers()[0];
      if (!player) throw new Error("Nobody is to move in this position");
      const settings = botSettings(engine, profile, elo ? (elo === "max" ? { elo: "max" } : { elo: Number(elo) }) : {});
      const provider = createProvider(engineId, engine, platform);
      const legal = s.legalActions(player);
      const o = openingConfig(profile);
      const book = o ? bookMove(s, o.books.length ? o.books : applicableBooks(registry, s), "bot-test") : null;
      const r = await provider.analyse({ session: s, player, limits: settings.limits, multiPV: Math.max(settings.multiPV, 5), signal: new AbortController().signal, ...(settings.targetElo !== undefined ? { targetElo: settings.targetElo } : {}) });
      provider.dispose();
      const key = book ?? selectAction(settings, r.ranked, legal, "bot-test", r.best ? { engineChoice: r.best } : {});
      const san = (k: string) => {
        const a = legal.find((x) => x.key === k);
        return a ? s.sanOf(a) : k;
      };
      const why = book
        ? `Opening book move (${san(book)}): the position is in one of the gamemode's opening books.`
        : key === r.best && settings.strategy === "best"
          ? `The engine's own choice at this strength (${strengthLabel(settings)}).`
          : `Strategy "${settings.strategy}"${settings.randomness ? ` with a ${Math.round(settings.randomness * 100)} % chance of a deliberate mistake (${settings.mistake})` : ""}${settings.temperature ? `, temperature ${settings.temperature}` : ""} selected ${key ? san(key) : "nothing"} among the ranked moves.`;
      setRes({ rows: r.ranked.slice(0, 8).map((x) => ({ key: x.key, san: san(x.key), score: x.score, mate: x.mate ?? null, chosen: x.key === key })), why, label: strengthLabel(settings), depth: r.depth });
      setBusy(null);
    } catch (e) {
      setBusy(`⚠ ${(e as Error).message}`);
    }
  };
  return (
    <section className="ed-overview bot" data-testid="bot-tester">
      <div>
        <h4 className="ed-ov-h">Test position</h4>
        <div className="ed-fields">
          <label className="ed-ctl"><span>Gamemode</span><select value={gm} onChange={(e) => setGm(e.target.value)}>{gamemodes.map((g) => <option key={g} value={g}>{String(registry?.get(g)?.name ?? g)}</option>)}</select></label>
          <label className="ed-ctl"><span>FEN (optional)</span><input className="mono" placeholder="start position" value={fen} onChange={(e) => setFen(e.target.value)} /></label>
          <label className="ed-ctl"><span>Strength</span><input placeholder="profile default, an Elo, or max" value={elo} onChange={(e) => setElo(e.target.value)} /></label>
          <button className="btn-primary" onClick={() => void run()} disabled={!runtime} data-testid="bot-test-run">▶ Analyse and choose</button>
          {busy && <span className="muted small" role="status">{busy}</span>}
        </div>
      </div>
      <div>
        <h4 className="ed-ov-h">Ranked moves</h4>
        {res ? (
          <>
            <ol className="ed-ranked" data-testid="bot-ranked">
              {res.rows.map((r) => (
                <li key={r.key} className={r.chosen ? "chosen" : ""}>
                  <b>{r.san}</b>
                  <span className="mono">{r.mate ? `M${r.mate}` : `${r.score >= 0 ? "+" : ""}${(r.score / 100).toFixed(2)}`}</span>
                  {r.chosen && <span className="q-pill" style={{ background: "#81b64c" }}>chosen</span>}
                </li>
              ))}
            </ol>
            <p className="small" data-testid="bot-why"><b>Why:</b> {res.why}</p>
            <p className="muted tiny">{res.label} · depth {res.depth}</p>
          </>
        ) : (
          <p className="muted small">Run the test to see the engine's ranking and the bot's choice.</p>
        )}
      </div>
    </section>
  );
}
