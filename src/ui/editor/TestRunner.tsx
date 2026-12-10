/**
 * "Run last test": the editor's test button. It replays the most recent test configuration
 * (gamemode, starting position, opponent, seed) with the current — including unsaved — content;
 * its menu lists recent configurations, testing the open gamemode and a dialog for a new one.
 */
import { useMemo, useRef, useState } from "react";
import type { ContentRegistry } from "../../content/registry.js";
import type { JsonObject } from "../../core/json.js";
import { botProfiles } from "../bots.js";
import { Popover, usePopover } from "./Popover.js";

export interface TestConfig {
  gamemode: string;
  startingBoard?: string;
  /** A bot plays this player (others are human). */
  opponent?: { player: string; profile: string } | null;
  seed?: string;
  at?: number;
}

const KEY = "modular-chess.recent-tests";
export function loadRecentTests(): TestConfig[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as TestConfig[];
    return Array.isArray(v) ? v.filter((x) => x && typeof x.gamemode === "string") : [];
  } catch {
    return [];
  }
}
export function rememberTest(c: TestConfig): TestConfig[] {
  const same = (a: TestConfig) => a.gamemode === c.gamemode && a.startingBoard === c.startingBoard && a.seed === c.seed && a.opponent?.player === c.opponent?.player && a.opponent?.profile === c.opponent?.profile;
  const list = [{ ...c, at: Date.now() }, ...loadRecentTests().filter((x) => !same(x))].slice(0, 8);
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* not persisted */
  }
  return list;
}

export function testLabel(reg: ContentRegistry, c: TestConfig): string {
  const gm = String((reg.get(c.gamemode) as JsonObject | undefined)?.name ?? c.gamemode);
  const sb = c.startingBoard && (reg.get(c.gamemode) as JsonObject | undefined)?.startingBoards && ((reg.get(c.gamemode) as JsonObject).startingBoards as string[]).length > 1 ? ` · ${String((reg.get(c.startingBoard) as JsonObject | undefined)?.name ?? c.startingBoard)}` : "";
  const opp = c.opponent ? ` · ${String((reg.get(c.opponent.profile) as JsonObject | undefined)?.name ?? "bot")} as ${c.opponent.player}` : "";
  return `${gm}${sb}${opp}${c.seed ? ` · seed ${c.seed}` : ""}`;
}

export function TestRunner({ registry, current, run }: { registry: ContentRegistry; current: string | null; run(c: TestConfig): void }) {
  const [recent, setRecent] = useState<TestConfig[]>(loadRecentTests);
  const [open, setOpen] = usePopover();
  const [config, setConfig] = useState<TestConfig | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const valid = recent.filter((c) => registry.entry(c.gamemode));
  const last = valid[0] ?? (current ? { gamemode: current } : null);
  const go = (c: TestConfig) => {
    setRecent(rememberTest(c));
    setOpen(false);
    setConfig(null);
    run(c);
  };
  return (
    <div className="ed-test-split" ref={anchor}>
      <button className="btn-primary ed-test" data-testid="ed-test" disabled={!last} title={last ? `Run: ${testLabel(registry, last)} — uses your unsaved changes too (F5)` : "Open a gamemode to test it"} onClick={() => last && go(last)}>
        ▶ {valid[0] ? "Run last test" : "Test gamemode"}
        {last && <small className="ed-test-name">{testLabel(registry, last)}</small>}
      </button>
      <button className="btn-primary ed-test-more" aria-label="Test configurations" aria-expanded={open} data-testid="ed-test-menu" onClick={() => setOpen((o) => !o)}>▾</button>
      <Popover anchor={anchor} open={open} onClose={() => (setOpen(false), setConfig(null))} width={380} role="menu" label="Tests">
        {config ? (
          <TestConfigForm registry={registry} value={config} onChange={setConfig} onRun={() => go(config)} onCancel={() => setConfig(null)} />
        ) : (
          <div className="ed-pop-list" role="none">
            {current && (
              <button role="menuitem" className="ed-opt" onClick={() => go({ gamemode: current })} data-testid="ed-test-current">
                <span className="ed-opt-head"><b>▶ Test the open gamemode</b></span>
                <span className="ed-opt-desc">{testLabel(registry, { gamemode: current })}</span>
              </button>
            )}
            {valid.length > 0 && <div className="ed-pop-group">Recent tests</div>}
            {valid.map((c, i) => (
              <button key={i} role="menuitem" className="ed-opt" onClick={() => go(c)} data-testid="ed-test-recent">
                <span className="ed-opt-head"><b>{testLabel(registry, c)}</b></span>
              </button>
            ))}
            <div className="ed-pop-group">Configure</div>
            <button role="menuitem" className="ed-opt" data-testid="ed-test-new" onClick={() => setConfig({ gamemode: current ?? valid[0]?.gamemode ?? registry.list("gamemode")[0]?.id ?? "" })}>
              <span className="ed-opt-head"><b>New test configuration…</b></span>
              <span className="ed-opt-desc">Gamemode, starting position, a bot opponent and a seed.</span>
            </button>
          </div>
        )}
      </Popover>
    </div>
  );
}

function TestConfigForm({ registry, value, onChange, onRun, onCancel }: { registry: ContentRegistry; value: TestConfig; onChange(c: TestConfig): void; onRun(): void; onCancel(): void }) {
  const gms = registry.list("gamemode");
  const gm = registry.get(value.gamemode) as JsonObject | undefined;
  const boards = (gm?.startingBoards ?? []) as string[];
  const players = useMemo(() => ((gm?.players ?? []) as string[]).map((id) => String((registry.get(id) as JsonObject | undefined)?.playerId ?? id)), [gm, registry]);
  const bots = botProfiles(registry);
  return (
    <div className="ed-test-form" data-testid="ed-test-form">
      <label className="ed-dlg-row"><span>Gamemode</span>
        <select value={value.gamemode} onChange={(e) => onChange({ gamemode: e.target.value })} data-testid="ed-test-gamemode">
          {gms.map((g) => <option key={g.id} value={g.id}>{String(g.raw.name ?? g.id)}</option>)}
        </select>
      </label>
      {boards.length > 1 && (
        <label className="ed-dlg-row"><span>Position</span>
          <select value={value.startingBoard ?? boards[0]} onChange={(e) => onChange({ ...value, startingBoard: e.target.value })}>
            {boards.map((b) => <option key={b} value={b}>{String((registry.get(b) as JsonObject | undefined)?.name ?? b)}</option>)}
          </select>
        </label>
      )}
      <label className="ed-dlg-row"><span>Opponent</span>
        <select value={value.opponent ? `${value.opponent.player}|${value.opponent.profile}` : ""} onChange={(e) => { const [player, profile] = e.target.value.split("|"); onChange({ ...value, opponent: player && profile ? { player, profile } : null }); }} data-testid="ed-test-opponent">
          <option value="">Nobody — I play every side</option>
          {players.slice(1).concat(players.slice(0, 1)).flatMap((p) => bots.slice(0, 12).map((b) => <option key={`${p}|${b.id}`} value={`${p}|${b.id}`}>{b.name} plays {p}</option>))}
        </select>
      </label>
      <label className="ed-dlg-row"><span>Seed</span><input value={value.seed ?? ""} placeholder="random" onChange={(e) => onChange({ ...value, seed: e.target.value || undefined })} /></label>
      <p className="muted small">A fixed seed replays the same random choices. The test uses your unsaved changes; nothing is saved.</p>
      <div className="ed-dlg-actions">
        <button className="btn-ghost btn-sm" onClick={onCancel}>Back</button>
        <button className="btn-primary btn-sm" disabled={!value.gamemode} onClick={onRun} data-testid="ed-test-run">▶ Run</button>
      </div>
    </div>
  );
}
