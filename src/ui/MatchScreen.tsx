/** Automated engine-versus-engine matches with results and statistics (spec §28 R28.29–R28.30). */
import { BackButton, ScreenHeader } from "./BackButton.js";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { GameController } from "./controller.js";
import type { ContentRegistry } from "../content/registry.js";
import { runMatch, type MatchGame, type MatchStats } from "../engines/batch.js";
import type { Runtime } from "../runtime/bootstrap.js";
import type { GameSession } from "../session/session.js";
import { botAvailability, botLabel, botProfiles, createSeats, strengthControl, strengthOf, type BotChoice, type EnginePlatform, type EngineResources } from "./bots.js";
import { botSettings } from "../engines/bots.js";
import type { JsonObject } from "../core/json.js";
import type { Person } from "./GameScreen.js";

/** How a watched game is shown: the full game screen, built by the app. */
export interface MatchGameView {
  key: string;
  onExit(): void;
  exitLabel: string;
  personOf(pid: string): Person | null;
  sidePanel: ReactNode;
}

const PACES = [
  { ms: 0, label: "As fast as possible" },
  { ms: 300, label: "Quick (0.3 s per move)" },
  { ms: 1000, label: "Watchable (1 s per move)" },
  { ms: 2500, label: "Slow (2.5 s per move)" },
];

export function MatchScreen({ runtime, registry, platform, resources, onBack, renderGame, prepareReview }: { runtime: Runtime; registry: ContentRegistry; platform: EnginePlatform; resources: EngineResources; onBack: () => void; renderGame?: (ctl: GameController, o: MatchGameView) => ReactNode; prepareReview?: (ctl: GameController, replay: () => GameSession) => void }) {
  const gamemodes = registry.list("gamemode");
  const [gm, setGm] = useState(gamemodes.find((g) => g.id === "standard:gamemode/classic")?.id ?? gamemodes[0]?.id ?? "");
  const profiles = useMemo(() => botProfiles(registry), [registry]);
  const preview = useMemo(() => {
    try {
      return runtime.createSession(gm, { seed: "preview", clock: null });
    } catch {
      return null;
    }
  }, [runtime, gm]);
  const ok = (id: string) => botAvailability(registry, id, preview, platform).ok;
  const [bots, setBots] = useState<BotChoice[]>([{ profile: "standard:bot_profile/builtin", elo: 800 }, { profile: "standard:bot_profile/random" }]);
  const [games, setGames] = useState(4);
  const [maxPlies, setMaxPlies] = useState(200);
  const [running, setRunning] = useState(false);
  const [stats, setStats] = useState<MatchStats | null>(null);
  const [log, setLog] = useState<MatchGame[]>([]);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  /** Every game of the run (live and finished), shown on demand in the full game view. */
  const played = useRef(new Map<number, { ctl: GameController; people: Record<string, Person> }>());
  /** How a bot is shown in the game view: profile name and icon, (Elo). */
  const personFor = (c: BotChoice): Person => {
    const profile = registry.get(c.profile) as JsonObject | undefined;
    const engine = registry.get(String(profile?.engine ?? "")) as JsonObject | undefined;
    const st = profile && engine && profile.adjustable !== false ? botSettings(engine, profile, strengthOf(c)) : null;
    const elo = !st ? "" : st.maxStrength ? "Max" : st.requestedElo !== undefined ? `${st.eloKind === "native" ? "" : "≈"}${st.requestedElo}` : "";
    return { name: String(profile?.name ?? c.profile), icon: profile?.icon ?? engine?.icon ?? "🤖", ...(elo ? { elo } : {}) };
  };
  const [live, setLive] = useState<number | null>(null);
  const [, setPrepared] = useState(0);
  /** Seed per game, to rebuild positions when exploring lines in review. */
  const seeds = useRef(new Map<number, string>());
  const playedMode = useRef(gm);
  /** Game shown in the game view (null = the results view); "follow" keeps showing the live game. */
  const [watching, setWatching] = useState<number | null>(null);
  const [follow, setFollow] = useState(false);
  const [pace, setPace] = useState(0);
  const paceRef = useRef(0);
  paceRef.current = pace;
  const followRef = useRef(false);
  followRef.current = follow;
  const labels = bots.map((b, i) => `${String.fromCharCode(65 + i)}: ${botLabel(registry, b)}`);

  const start = async () => {
    setError(null);
    setStats(null);
    setLog([]);
    setRunning(true);
    for (const g of played.current.values()) g.ctl.dispose();
    played.current.clear();
    playedMode.current = gm;
    const ac = new AbortController();
    abort.current = ac;
    const lineup = [...bots];
    try {
      await runMatch({
        games,
        labels,
        maxPlies,
        signal: ac.signal,
        createSession: (i) => {
          const seed = `match-${Date.now().toString(36)}-${i}`;
          seeds.current.set(i, seed);
          return runtime.createSession(gm, { seed, clock: null });
        },
        createSeats: (_i, session, assignment) => createSeats(registry, session, Object.fromEntries(Object.entries(assignment).map(([p, k]) => [p, bots[k]!])), platform, resources),
        pace: () => paceRef.current,
        onStart: (i, session, seatLabels) => {
          const ctl = new GameController(session, { humanPlayers: [], premovesEnabled: false, autoQueen: true, lowTimeMs: 0, spectator: true });
          ctl.undoEnabled = false;
          const people = Object.fromEntries(Object.entries(seatLabels).map(([p, l]) => [p, personFor(lineup[labels.indexOf(l)] ?? lineup[0]!)]));
          played.current.set(i, { ctl, people });
          setLive(i);
          if (followRef.current) setWatching(i);
        },
        onMove: (i) => played.current.get(i)?.ctl.syncRemote(),
        onGame: (g, s) => {
          played.current.get(g.index)?.ctl.syncRemote();
          setLog((l) => [...l, g]);
          setStats({ ...s, bots: { ...s.bots }, reasons: { ...s.reasons } });
        },
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
      setLive(null);
      abort.current = null;
    }
  };

  // Finished games open in review with the analysis engine.
  const shown = watching !== null ? played.current.get(watching) : undefined;
  useEffect(() => {
    // Finished: by the rules, or stopped by the match (move limit, adjudication, cancel).
    if (shown && watching !== null && (shown.ctl.session.state.result || log.some((g) => g.index === watching))) {
      const seed = seeds.current.get(watching)!;
      const mode = playedMode.current;
      prepareReview?.(shown.ctl, () => runtime.createSession(mode, { seed, clock: null }));
      setPrepared((n) => n + 1); // the game view shows the analysis engine choice
    }
  }, [shown, log.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => {
    abort.current?.abort();
    for (const g of played.current.values()) g.ctl.dispose();
  }, []);

  const paceSelect = (
    <label className="small match-pace">
      Pace
      <select value={pace} onChange={(e) => setPace(Number(e.target.value))} data-testid="match-pace" title="Pause between moves, so the games can be followed (changes the running match too)">
        {PACES.map((p) => <option key={p.ms} value={p.ms}>{p.label}</option>)}
      </select>
    </label>
  );

  if (shown && renderGame && watching !== null) {
    const n = played.current.size;
    const isLive = watching === live;
    const g = log.find((x) => x.index === watching);
    const go = (i: number) => {
      setFollow(false);
      setWatching(i);
    };
    return renderGame(shown.ctl, {
      key: `match-${watching}`,
      exitLabel: "Results",
      onExit: () => {
        setWatching(null);
        setFollow(false);
      },
      personOf: (pid) => shown.people[pid] ?? null,
      sidePanel: (
        <section className="match-nav" data-testid="match-nav" aria-label="Engine match">
          <header>
            <b>Game {watching + 1}</b> <span className="muted small">of {running ? `${games} (playing ${(live ?? 0) + 1})` : n}</span>
            {isLive ? <span className="chip warn">live</span> : g ? <span className="chip">{g.result === "won" ? `${g.winnerBots.map((w) => w.split(":")[0]).join(", ")} won` : g.result} · {g.reason}</span> : null}
          </header>
          <div className="row">
            <button className="btn-ghost btn-sm" disabled={watching === 0} onClick={() => go(watching - 1)} data-testid="match-prev">◀ Previous</button>
            <button className="btn-ghost btn-sm" disabled={watching >= n - 1} onClick={() => go(watching + 1)} data-testid="match-next">Next ▶</button>
            {running && live !== null && !(isLive && follow) && (
              <button className="btn-secondary btn-sm" onClick={() => { setFollow(true); setWatching(live); }} data-testid="match-follow">Follow live</button>
            )}
          </div>
          {running && paceSelect}
          <p className="muted small">{isLive ? "Playing now; the bots' moves appear as they are made." : "Finished game: step through it or review it with the engine."}</p>
        </section>
      ),
    });
  }

  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ gamemode: gm, bots: labels, stats, games: log }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "engine-match.json";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="setup match" data-testid="match-screen">
      <ScreenHeader back={<BackButton onClick={onBack} disabled={running} title={running ? "Cancel the match first" : undefined} testId="match-back" />} title="Engine matches" />
      <div className="panel">
        <p className="muted small">Bots play a series of games against each other, alternating sides. Every action goes through the rules engine.</p>
        <label>
          Game mode
          <select value={gm} onChange={(e) => setGm(e.target.value)} disabled={running} data-testid="match-gamemode">
            {gamemodes.map((g) => <option key={g.id} value={g.id}>{String(g.resolved?.name ?? g.id)}</option>)}
          </select>
        </label>
        {bots.map((b, i) => {
          const prof = profiles.find((p) => p.id === b.profile);
          const sc = prof ? strengthControl(prof.def, prof.engine) : null;
          const set = (n: BotChoice) => setBots(bots.map((x, k) => (k === i ? n : x)));
          return (
            <div key={i} className="player-row bot">
              <strong>{String.fromCharCode(65 + i)}</strong>
              <select aria-label={`Bot ${String.fromCharCode(65 + i)}`} data-testid={`match-bot-${i}`} value={b.profile} disabled={running} onChange={(e) => set({ profile: e.target.value })}>
                {profiles.map((p) => <option key={p.id} value={p.id} disabled={!ok(p.id)}>{p.icon} {p.name}{ok(p.id) ? "" : " (unavailable)"}</option>)}
              </select>
              {sc && (
                <label className="strength small">
                  Elo
                  <input type="number" min={sc.min} max={sc.max} step={50} disabled={running} value={b.elo === "max" || b.elo === undefined ? "" : b.elo} placeholder="max" onChange={(e) => set({ ...b, elo: e.target.value ? Number(e.target.value) : "max" })} />
                </label>
              )}
            </div>
          );
        })}
        <div className="row" style={{ gap: 12 }}>
          <label>Games <input type="number" min={1} max={200} value={games} disabled={running} data-testid="match-games" onChange={(e) => setGames(Math.max(1, Number(e.target.value)))} /></label>
          <label>Move limit (plies) <input type="number" min={10} max={2000} value={maxPlies} disabled={running} onChange={(e) => setMaxPlies(Math.max(10, Number(e.target.value)))} /></label>
        </div>
        {!bots.every((b) => ok(b.profile)) && <div className="warn small">A selected bot cannot play this gamemode.</div>}
        <div className="start-bar">
          {running ? <button className="btn-danger" onClick={() => abort.current?.abort()} data-testid="match-cancel">Cancel</button> : <button className="btn-primary" disabled={!bots.every((b) => ok(b.profile))} onClick={() => void start()} data-testid="match-start">Start match</button>}
        </div>
        {error && <div className="error small" role="alert">{error}</div>}
      </div>
      <div className="panel" aria-live="polite">
        <h3>Results {running && <span className="muted small">— game {log.length + 1} of {games}…</span>}</h3>
        {renderGame && (
          <div className="row match-watch">
            {running && live !== null && <button className="btn-primary btn-sm" onClick={() => { setFollow(true); setWatching(live); }} data-testid="match-watch">👁 Watch the games</button>}
            {paceSelect}
          </div>
        )}
        {stats ? (
          <>
            <table className="stats" data-testid="match-stats">
              <thead><tr><th>Bot</th><th>Score</th><th>W</th><th>D</th><th>L</th><th>Wins as first player</th></tr></thead>
              <tbody>
                {Object.entries(stats.bots).map(([name, b]) => (
                  <tr key={name}><td>{name}</td><td>{b.score}</td><td>{b.wins}</td><td>{b.draws}</td><td>{b.losses}</td><td>{b.asFirst.wins}/{b.asFirst.games}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="small">
              {stats.games} game(s) · average {stats.averagePlies.toFixed(1)} plies · {stats.averageMsPerPly.toFixed(0)} ms per ply{stats.errors ? ` · ${stats.errors} engine error(s) recovered` : ""}
            </p>
            <p className="small">Endings: {Object.entries(stats.reasons).map(([r, n]) => `${r} ×${n}`).join(", ")}</p>
            <ol className="small match-log">
              {log.map((g) => (
                <li key={g.index}>
                  {Object.entries(g.seats).map(([p, l]) => `${p}: ${l.split(":")[0]}`).join(" vs ")} — {g.result === "won" ? `${g.winnerBots.map((w) => w.split(":")[0]).join(", ")} won` : g.result} ({g.reason}, {g.plies} plies)
                  {renderGame && played.current.has(g.index) && <button className="link small" onClick={() => { setFollow(false); setWatching(g.index); }} data-testid={`match-review-${g.index}`}>review</button>}
                </li>
              ))}
            </ol>
            {!running && <button className="btn-secondary" onClick={exportJson}>Export results (JSON)</button>}
          </>
        ) : (
          <p className="muted small">{running ? "Playing the first game…" : "No match played yet."}</p>
        )}
      </div>
    </div>
  );
}
