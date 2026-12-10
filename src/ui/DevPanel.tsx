/**
 * Development and testing mode (spec §32): game-state inspector, structured event log with
 * action-chain stepping, "why" explanations, and tools — controllers (human ↔ bot), pause/step,
 * rewind, random seeds, editing variables, activating triggers, invoking actions, testing
 * conditions and running simulations. Changes made here are for testing only.
 */
import { pieceTypeValue } from "../rules/engine.js";
import type { EffectModifier } from "../effects/system.js";
import type { GameAction } from "../rules/types.js";
import type { PieceInstance } from "../state/types.js";
import { makeRef } from "../expressions/values.js";
import { useMemo, useState, useSyncExternalStore } from "react";
import type { JsonObject, JsonValue } from "../core/json.js";
import { logRecords, logVersion, onLog } from "../core/log.js";
import { explainMove, explainResult } from "../session/explain.js";
import type { GameSession } from "../session/session.js";
import type { GameController } from "./controller.js";

type Tab = "inspect" | "events" | "why" | "tools";

export interface DevHooks {
  /** Bot profiles that can take a seat (id → name). */
  profiles: { id: string; name: string }[];
  setController(player: string, profileId: string | null): void;
  /** Restarts the game with a seed and replays the first `actions` actions of this game. */
  restart(opts: { seed?: string; actions?: number }): void;
  seed: string;
}

/** Real references (as the game passes them): a hand-made `{ $ref }` object resolves no fields. */
const STATE = makeRef("state", "state");
const pRef = (id: string | null) => (id ? makeRef("player", id) : null);

export function DevPanel({ ctl, hooks, inspected, onClose }: { ctl: GameController; hooks: DevHooks; inspected: string | null; onClose(): void }) {
  useSyncExternalStore((f) => ctl.subscribe(f), () => ctl.version);
  const [tab, setTab] = useState<Tab>("inspect");
  const s = ctl.session;
  return (
    <aside className="dev-panel" data-testid="dev-panel" aria-label="Development mode">
      <header>
        <b>🛠 Test mode</b>
        <span className="muted small">{String(s.world.gamemode?.name ?? "")} · seed {hooks.seed}</span>
        {ctl.modifications.length > 0 && <span className="badge warn" title={ctl.modifications.join("\n")} data-testid="dev-modified">sandbox · modified</span>}
        <button className="btn-ghost btn-sm" aria-label="Close test mode" onClick={onClose}>✕</button>
      </header>
      <div className="seg dev-tabs" role="tablist">
        {(["inspect", "events", "why", "tools"] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} data-testid={`dev-tab-${t}`}>
            {{ inspect: "Inspector", events: "Events", why: "Why?", tools: "Tools" }[t]}
          </button>
        ))}
      </div>
      <div className="dev-body">
        {tab === "inspect" && <Inspector ctl={ctl} inspected={inspected} />}
        {tab === "events" && <Events s={s} />}
        {tab === "why" && <Why ctl={ctl} />}
        {tab === "tools" && <Tools ctl={ctl} hooks={hooks} />}
      </div>
    </aside>
  );
}

function Section({ title, children, open = true }: { title: string; children: React.ReactNode; open?: boolean }) {
  return (
    <details className="dev-sec" open={open}>
      <summary>{title}</summary>
      <div>{children}</div>
    </details>
  );
}

/** Editable variable table (writes the game state directly: testing only). */
function VarTable({ vars, onSet }: { vars: Record<string, JsonValue>; onSet(k: string, v: JsonValue): void }) {
  const entries = Object.entries(vars);
  if (!entries.length) return <div className="muted small">none</div>;
  return (
    <table className="dev-vars">
      <tbody>
        {entries.map(([k, v]) => (
          <tr key={k}>
            <th>{k}</th>
            <td>
              <input
                className="mono"
                defaultValue={JSON.stringify(v)}
                key={JSON.stringify(v)}
                aria-label={`Variable ${k}`}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  try {
                    onSet(k, JSON.parse((e.target as HTMLInputElement).value) as JsonValue);
                  } catch {
                    (e.target as HTMLInputElement).style.outline = "1px solid #d63b3b";
                  }
                }}
              />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function setVar(ctl: GameController, obj: Record<string, JsonValue>, k: string, v: JsonValue): void {
  const w = ctl.session.writer;
  w.transaction(() => w.set(obj, k, v));
  w.commit();
  ctl.markModified(`variable ${k} set to ${JSON.stringify(v)}`);
  ctl.notify();
}

function Inspector({ ctl, inspected }: { ctl: GameController; inspected: string | null }) {
  const s = ctl.session;
  const st = s.state;
  const [filter, setFilter] = useState("");
  const [cell, setCell] = useState("");
  const [pieceSel, setPieceSel] = useState<string | null>(inspected);
  const pid = pieceSel ?? inspected;
  const p = pid ? st.pieces[pid] : undefined;
  const cellState = cell && st.board.cells[cell] ? st.board.cells[cell] : null;
  const last = st.history.actions.at(-1);
  const legal = s.result ? [] : s.legalActions();
  const effects = [...st.effects, ...Object.values(st.players).flatMap((pl) => pl.effects), ...Object.values(st.pieces).flatMap((x) => x.effects)];
  const rulesets = (s.world.gamemode?.rulesets ?? []) as string[];
  const name = (id: string) => String((s.world.snapshot.definitions[id] as { name?: string } | undefined)?.name ?? id);
  return (
    <div className="dev-inspect" data-testid="dev-inspector">
      <dl className="dev-summary">
        <dt>Current player</dt><dd>{st.control.currentPlayer ? st.players[st.control.currentPlayer]?.name : "—"}</dd>
        <dt>Phase</dt><dd>{st.control.phase}</dd>
        <dt>Turn / move / ply</dt><dd>{st.control.turnNumber} / {st.control.moveNumber} / {st.control.ply}</dd>
        <dt>Actions this turn</dt><dd>{st.control.actionsThisTurn}</dd>
        <dt>Last move</dt><dd>{last ? `${String((last.data as { san?: string }).san ?? "")} (${last.player ?? "system"})` : "—"}</dd>
        <dt>Result</dt><dd>{s.result ? `${s.result.status} — ${s.result.reason}` : "in progress"}</dd>
      </dl>
      <Section title={`Pieces (${Object.values(st.pieces).filter((x) => x.location === "board").length} on board)`}>
        <input type="search" placeholder="filter by type, owner, cell…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <div className="dev-list">
          {Object.values(st.pieces)
            .filter((x) => `${x.id} ${x.type} ${x.owner} ${x.cell} ${x.location}`.toLowerCase().includes(filter.toLowerCase()))
            .slice(0, 120)
            .map((x) => (
              <button key={x.id} className={x.id === pid ? "on" : ""} onClick={() => setPieceSel(x.id)}>
                <code>{x.id}</code> {name(x.type)} · {x.owner} · {x.location === "board" ? x.cell : x.location}
              </button>
            ))}
        </div>
        {p && <PieceDetail ctl={ctl} p={p} name={name} legal={legal} />}
      </Section>
      <Section title="Cell" open={false}>
        <input list="dev-cells" placeholder="cell, e.g. e4" value={cell} onChange={(e) => setCell(e.target.value)} />
        <datalist id="dev-cells">{Object.keys(st.board.cells).slice(0, 400).map((c) => <option key={c} value={c} />)}</datalist>
        {cellState && <pre className="dev-json">{JSON.stringify({ ...cellState, occupant: st.occupancy[cell] ?? null }, null, 1)}</pre>}
      </Section>
      <AllVariables ctl={ctl} />
      <Section title="Game variables">
        <VarTable vars={st.vars.game} onSet={(k, v) => setVar(ctl, st.vars.game, k, v)} />
        {Object.keys(st.vars.turn).length > 0 && <><div className="muted small">turn</div><VarTable vars={st.vars.turn} onSet={(k, v) => setVar(ctl, st.vars.turn, k, v)} /></>}
      </Section>
      <Section title="Players">
        {st.playerOrder.map((pl) => (
          <div key={pl} className="dev-player">
            <b>{st.players[pl]!.name}</b> <span className="muted small">{st.players[pl]!.status}{st.players[pl]!.effects.length ? ` · effects: ${st.players[pl]!.effects.map((e) => e.effect).join(", ")}` : ""}</span>
            <VarTable vars={st.players[pl]!.vars} onSet={(k, v) => setVar(ctl, st.players[pl]!.vars, k, v)} />
            {st.vars.engine[pl] && <VarTable vars={st.vars.engine[pl]!} onSet={(k, v) => setVar(ctl, st.vars.engine[pl]!, k, v)} />}
          </div>
        ))}
      </Section>
      <Section title={`Active effects (${effects.length})`} open={false}>
        {effects.length ? <pre className="dev-json">{JSON.stringify(effects, null, 1)}</pre> : <div className="muted small">none</div>}
      </Section>
      <Section title={`Legal actions (${legal.length})`} open={false}>
        <div className="dev-chips">{legal.slice(0, 200).map((a) => <code key={a.key} title={a.key}>{s.sanOf(a)}</code>)}</div>
      </Section>
      <Section title="Rules, clocks and randomness" open={false}>
        <div className="small"><b>Rule sets:</b> {rulesets.map(name).join(", ")}</div>
        {Object.keys(st.toggles.rules).length + Object.keys(st.toggles.triggers).length > 0 && <pre className="dev-json">{JSON.stringify(st.toggles, null, 1)}</pre>}
        <div className="small"><b>Clocks:</b></div>
        <pre className="dev-json">{JSON.stringify(st.clocks, null, 1)}</pre>
        <div className="small"><b>Random number generator:</b></div>
        <pre className="dev-json">{JSON.stringify(st.rng)}</pre>
      </Section>
    </div>
  );
}

/** Everything about one piece: value (with where it comes from), modifiers, moves, variables, raw data. */
function PieceDetail({ ctl, p, name, legal }: { ctl: GameController; p: PieceInstance; name(id: string): string; legal: GameAction[] }) {
  const s = ctl.session;
  const t = s.world.pieceType(p.type);
  let value: number | string = "—";
  let mods: EffectModifier[] = [];
  try {
    value = p.location === "board" || p.location === "reserve" ? s.rules.materialValue(p.id) : "—";
    mods = s.effects.pieceModifiers(p);
  } catch (e) {
    value = `error: ${(e as Error).message}`;
  }
  const typeValue = pieceTypeValue(s.world, p);
  const moves = legal.filter((a) => a.piece === p.id);
  const decls = s.world.variables.list("piece", p.type);
  return (
    <div className="dev-detail" data-testid="dev-piece">
      <b>{name(p.type)}</b> <code>{p.id}</code> — {p.owner} on {p.cell ?? p.location}, moved {p.moveCount}×, captured {p.captureCount}×{p.previousCell ? `, came from ${p.previousCell}` : ""}
      <dl className="dev-summary" data-testid="dev-piece-value">
        <dt>Material value</dt>
        <dd>
          <b>{String(value)}</b>{" "}
          <span className="muted small">
            (type {t.materialValue}{typeValue !== t.materialValue ? ` → gamemode pieceValues ${typeValue}` : ""}{mods.some((m) => m.type === "materialValue") ? " → effects" : ""}{t.royal ? " · royal" : ""})
          </span>
        </dd>
        <dt>Tags</dt><dd>{t.tags.join(", ") || "—"}</dd>
        <dt>Effects</dt><dd>{p.effects.map((e) => `${name(e.effect)}${e.remaining !== null ? ` (${e.remaining} left)` : ""}`).join(", ") || "—"}</dd>
        <dt>Active modifiers</dt><dd>{mods.length ? mods.map((m) => JSON.stringify(m)).join(" · ") : "—"}</dd>
        <dt>Legal moves</dt><dd>{moves.length ? moves.slice(0, 40).map((a) => s.sanOf(a)).join(" ") : "none now"}</dd>
      </dl>
      <div className="muted small">Variables{decls.length ? ` (declared: ${decls.map((d) => `${d.key}: ${d.typeText}${d.visibility !== "all" ? `, visible to ${d.visibility}` : ""}`).join("; ")})` : ""}</div>
      <VarTable vars={p.vars} onSet={(k, v) => setVar(ctl, p.vars, k, v)} />
      <details>
        <summary className="small">All data (JSON)</summary>
        <pre className="dev-json">{JSON.stringify(p, null, 1)}</pre>
      </details>
    </div>
  );
}

/**
 * Every variable in the game, whatever its scope or visibility (test mode shows hidden ones too):
 * declarations with their current values, and storage the list above does not show.
 */
function AllVariables({ ctl }: { ctl: GameController }) {
  const s = ctl.session;
  const st = s.state;
  const decls = s.world.variables.all();
  const blocks: [string, Record<string, JsonValue>][] = [];
  for (const [id, t] of Object.entries(st.teams)) if (Object.keys(t.vars).length) blocks.push([`team ${id}`, t.vars]);
  for (const [id, v] of Object.entries(st.vars.pieceType)) if (Object.keys(v).length) blocks.push([`piece type ${id}`, v]);
  for (const [id, v] of Object.entries(st.vars.triggers)) if (Object.keys(v).length) blocks.push([`trigger ${id}`, v]);
  for (const [id, c] of Object.entries(st.board.cells)) if (Object.keys(c.vars).length) blocks.push([`cell ${id}`, c.vars]);
  const effs = [...st.effects, ...Object.values(st.players).flatMap((pl) => pl.effects), ...Object.values(st.teams).flatMap((t) => t.effects), ...Object.values(st.pieces).flatMap((x) => x.effects), ...Object.values(st.board.cells).flatMap((c) => c.effects)];
  for (const e of effs) if (Object.keys(e.vars).length) blocks.push([`effect ${e.effect}`, e.vars]);
  const piecesWith = (key: string) => Object.values(st.pieces).filter((x) => x.location === "board" && key in x.vars);
  return (
    <Section title={`All variables (${decls.length} declared)`} open={false}>
      <div data-testid="dev-all-vars">
        <table className="dev-vars decl">
          <thead><tr><th>Variable</th><th>Scope · type</th><th>Visibility</th><th>Current</th></tr></thead>
          <tbody>
            {decls.map((d) => {
              const cur =
                d.scope === "game" ? JSON.stringify(st.vars.game[d.key]) :
                d.scope === "turn" ? JSON.stringify(st.vars.turn[d.key]) :
                d.scope === "player" ? st.playerOrder.map((pl) => `${pl}: ${JSON.stringify(st.players[pl]!.vars[d.key])}`).join(", ") :
                d.scope === "team" ? Object.entries(st.teams).map(([id, t]) => `${id}: ${JSON.stringify(t.vars[d.key])}`).join(", ") :
                d.scope === "piece" ? piecesWith(d.key).slice(0, 8).map((x) => `${x.cell}: ${JSON.stringify(x.vars[d.key])}`).join(", ") + (piecesWith(d.key).length > 8 ? " …" : "") :
                d.scope === "pieceType" ? Object.entries(st.vars.pieceType).filter(([, v]) => d.key in v).map(([id, v]) => `${id.split("/").pop()}: ${JSON.stringify(v[d.key])}`).join(", ") :
                "—";
              return (
                <tr key={`${d.scope}:${d.key}:${d.source}`}>
                  <th title={d.source}>{d.label ?? d.key}{d.label ? <span className="muted"> ({d.key})</span> : null}</th>
                  <td>{d.scope} · {d.typeText}</td>
                  <td>{d.visibility}</td>
                  <td className="mono small">{cur || "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {blocks.map(([label, vars]) => (
          <div key={label}>
            <div className="muted small">{label}</div>
            <VarTable vars={vars} onSet={(k, v) => setVar(ctl, vars, k, v)} />
          </div>
        ))}
      </div>
    </Section>
  );
}

/** Structured event log, grouped by turn; selecting an action steps through its event chain. */
function Events({ s }: { s: GameSession }) {
  const [filter, setFilter] = useState("");
  const [chain, setChain] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const events = s.bus.log;
  const shown = events.filter((e) => !filter || e.type.includes(filter)).slice(-300);
  const groups = useMemo(() => {
    const g: { ply: number; player: string; items: typeof shown }[] = [];
    for (const e of shown) {
      const ply = Number(e.payload.ply ?? 0);
      const player = String((e.payload.actingPlayer as { id?: string } | null)?.id ?? "");
      if (!g.length || g.at(-1)!.ply !== ply) g.push({ ply, player, items: [] });
      g.at(-1)!.items.push(e);
    }
    return g;
  }, [shown]);
  const chainEvents = chain ? events.filter((e) => e.rootActionId === chain || e.id === chain) : [];
  const fmt = (v: unknown): string => {
    const o = v as Record<string, unknown> | null;
    if (o && typeof o === "object" && !Array.isArray(o) && typeof o.key === "string" && "kind" in o) {
      const at = (x: unknown) => ((x as { id?: string } | null)?.id ?? "");
      return `${String(o.kind)} ${at(o.from)}${o.to ? `→${at(o.to)}` : ""}${(o.captures as unknown[] | undefined)?.length ? " (capture)" : ""}`;
    }
    if (o && typeof o === "object" && ("$ref" in o || "ref" in o)) {
      const r = { kind: String(o.$ref ?? o.ref), id: String(o.id) };
      if (r.kind === "player") return s.state.players[r.id]?.name ?? r.id;
      if (r.kind === "piece") {
        const p = s.state.pieces[r.id];
        return p ? `${s.state.players[p.owner ?? ""]?.name ?? ""} ${String((s.world.snapshot.definitions[p.type] as { name?: string } | undefined)?.name ?? p.type)}` : r.id;
      }
      return r.id;
    }
    return typeof v === "object" ? JSON.stringify(v) : String(v);
  };
  const details = (e: (typeof events)[number]) =>
    Object.entries(e.payload)
      .filter(([k]) => !["actingPlayer", "turnNumber", "ply"].includes(k))
      .map(([k, v]) => `${k}: ${fmt(v)}`);
  return (
    <div className="dev-events" data-testid="dev-events">
      <input type="search" placeholder="filter by event type (piece.moved, trigger…)" value={filter} onChange={(e) => setFilter(e.target.value)} />
      {chain && (
        <div className="dev-chain" data-testid="dev-chain">
          <div className="dev-chain-bar">
            <b>Action chain</b>
            <button className="ed-mini" disabled={step <= 0} onClick={() => setStep(step - 1)}>◀</button>
            <span className="small">{step + 1} / {chainEvents.length}</span>
            <button className="ed-mini" disabled={step >= chainEvents.length - 1} onClick={() => setStep(step + 1)}>▶</button>
            <button className="ed-mini" onClick={() => setChain(null)}>✕</button>
          </div>
          {chainEvents.map((e, i) => (
            <div key={e.id} className={`dev-ev${i === step ? " cur" : ""}${i > step ? " later" : ""}`} style={{ paddingLeft: 8 + e.depth * 14 }}>
              <span className="ev-type">{e.type}</span> <span className="muted">{e.timing}</span>
              {i <= step && details(e).map((d) => <div key={d} className="ev-detail">{d}</div>)}
            </div>
          ))}
        </div>
      )}
      <div className="dev-log">
        {groups.reverse().map((g, i) => (
          <div key={i} className="dev-turn">
            <div className="dev-turn-head">Ply {g.ply}{g.player ? `: ${s.state.players[g.player]?.name ?? g.player}` : ""}</div>
            {g.items.map((e) => (
              <div key={e.id} className="dev-ev" style={{ paddingLeft: 8 + e.depth * 14 }}>
                <button className="ev-type link" title="Step through this action's event chain" onClick={() => { setChain(e.rootActionId ?? e.id); setStep(0); }}>{e.type}</button>
                {details(e).map((d) => <div key={d} className="ev-detail">{d}</div>)}
              </div>
            ))}
          </div>
        ))}
        {groups.length === 0 && <div className="muted small">No events yet.</div>}
      </div>
    </div>
  );
}

function Why({ ctl }: { ctl: GameController }) {
  useSyncExternalStore(onLog, logVersion);
  const s = ctl.session;
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const ex = from && to ? explainMove(s, from, to) : null;
  const triggers = s.triggers.log.slice(-40).reverse();
  const bots = logRecords("debug", "bot").slice(-12).reverse();
  const fail = s.lastFailure;
  const ruleErrors = logRecords("error", "rules").slice(-6).reverse();
  return (
    <div className="dev-why" data-testid="dev-why">
      {fail && (
        <div className="dev-verdict forbidden" data-testid="why-failure">
          <b>⚠ Last failed action (undone)</b>
          <div className="small">{fail.san || fail.key} by {fail.player}, at ply {fail.ply}</div>
          <div className="small mono">{fail.error}</div>
          <div className="muted small">It was a legal move, but running it raised an error (a trigger, action, variable or expression in the content), so everything it did was undone.</div>
        </div>
      )}
      <Section title="Is this move allowed?">
        <div className="dev-row">
          <input placeholder="from (e2)" value={from} onChange={(e) => setFrom(e.target.value.trim())} aria-label="From cell" data-testid="why-from" />
          <input placeholder="to (e4)" value={to} onChange={(e) => setTo(e.target.value.trim())} aria-label="To cell" data-testid="why-to" />
        </div>
        {ex && (
          <div className={`dev-verdict ${ex.verdict}`} data-testid="why-verdict">
            <b>{ex.verdict === "permitted" ? "✓ Permitted" : "✕ Forbidden"}</b>
            <ol>{ex.steps.map((x, i) => <li key={i}>{x}</li>)}</ol>
          </div>
        )}
      </Section>
      <Section title="Game state">
        <p className="small" data-testid="why-result">{explainResult(s)}</p>
      </Section>
      <Section title={`Triggers (${s.triggers.log.length})`}>
        {triggers.length === 0 && <div className="muted small">No trigger has been checked yet.</div>}
        {triggers.map((t, i) => (
          <div key={i} className={`dev-trig ${t.error ? "err" : t.activated ? "on" : "off"}`}>
            <b>{t.error ? "✕ failed" : t.activated ? "⚡ activated" : "· skipped"}</b> {t.trigger} <span className="muted">on {t.event} (ply {t.ply})</span>
            <div className="ev-detail">{t.reason}{t.error ? `: ${t.error}` : ""}</div>
          </div>
        ))}
      </Section>
      {ruleErrors.length > 0 && (
        <Section title={`Rule errors (${ruleErrors.length})`}>
          {ruleErrors.map((r, i) => <div key={i} className="ev-detail">{r.message}</div>)}
        </Section>
      )}
      <Section title="Engine decisions">
        {bots.length === 0 && <div className="muted small">No bot has moved yet.</div>}
        {bots.map((r, i) => <div key={i} className="ev-detail">{r.message}</div>)}
      </Section>
    </div>
  );
}

function Tools({ ctl, hooks }: { ctl: GameController; hooks: DevHooks }) {
  const s = ctl.session;
  const [seed, setSeed] = useState(hooks.seed);
  const [actionText, setActionText] = useState('[{ "type": "blockCell", "cell": "e4" }]');
  const [condText, setCondText] = useState('{ "type": "check" }');
  const [condDef, setCondDef] = useState("");
  const [out, setOut] = useState<string | null>(null);
  const [sim, setSim] = useState<{ n: number; done: number; results: Record<string, number>; plies: number } | null>(null);
  const defs = s.world.snapshot.definitions;
  const triggerIds = Object.keys(defs).filter((id) => id.includes(":trigger/"));
  const conditionIds = Object.keys(defs).filter((id) => id.includes(":condition/"));
  const bindings = () => ({ state: STATE, params: s.state.params, player: pRef(s.state.control.currentPlayer), owner: pRef(s.state.control.currentPlayer) });
  const runActions = (actions: unknown, label: string) => {
    try {
      s.writer.transaction(() => s.executor.execute(s.host, actions, bindings()));
      s.writer.commit();
      ctl.markModified(label);
      ctl.notify();
      setOut(`✓ ${label} ran.`);
    } catch (e) {
      setOut(`✕ ${label} failed: ${(e as Error).message}`);
    }
  };
  const testCondition = (c: unknown) => {
    try {
      const v = s.world.evaluator(s.state, { purity: "pure" }).evaluate(s.world.expandCondition(c), bindings() as never);
      setOut(`Condition → ${JSON.stringify(v)}`);
    } catch (e) {
      setOut(`✕ ${(e as Error).message}`);
    }
  };
  const simulate = (n: number) => {
    const results: Record<string, number> = {};
    let done = 0;
    let plies = 0;
    setSim({ n, done, results, plies });
    const one = () => {
      const f = s.fork();
      let k = 0;
      while (!f.result && k < 300) {
        const p = f.actingPlayers()[0];
        const legal = p ? f.legalActions(p) : [];
        if (!p || !legal.length) break;
        f.submit(legal[Math.floor(Math.random() * legal.length)]!.key, { player: p });
        k++;
      }
      const r = f.result ? (f.result.status === "won" ? `${f.result.winners.map((w) => f.state.players[w]?.name ?? w).join("+")} won (${f.result.reason})` : `${f.result.status} (${f.result.reason})`) : "unfinished (300 plies)";
      results[r] = (results[r] ?? 0) + 1;
      plies += k;
      done++;
      setSim({ n, done, results: { ...results }, plies });
      if (done < n) setTimeout(one, 0);
    };
    setTimeout(one, 0);
  };
  return (
    <div className="dev-tools" data-testid="dev-tools">
      <Section title="Players and bots">
        {s.state.playerOrder.map((p) => {
          const bot = ctl.bots?.seats.get(p);
          return (
            <div key={p} className="dev-row">
              <span className="dev-pname">{s.state.players[p]!.name}</span>
              <select value={bot?.profileId ?? ""} onChange={(e) => hooks.setController(p, e.target.value || null)} aria-label={`${p} controller`} data-testid={`dev-controller-${p}`}>
                <option value="">👤 Human</option>
                {hooks.profiles.map((b) => <option key={b.id} value={b.id}>🤖 {b.name}</option>)}
              </select>
            </div>
          );
        })}
        <div className="dev-row">
          {ctl.bots && <button className="btn-secondary btn-sm" onClick={() => ctl.setBotsPaused(!ctl.bots!.paused)}>{ctl.bots.paused ? "▶ Resume bots" : "⏸ Pause bots"}</button>}
          {ctl.bots?.paused && <button className="btn-secondary btn-sm" onClick={() => ctl.stepBots()}>⏯ Step one bot move</button>}
          <span className="muted small">Human seats can play both sides.</span>
        </div>
      </Section>
      <Section title="Time travel and randomness">
        <div className="dev-row">
          <button className="btn-secondary btn-sm" disabled={!s.state.history.actions.length} onClick={() => hooks.restart({ seed: hooks.seed, actions: Math.max(0, ctl.displayedIndex - (ctl.live ? 1 : 0)) })} data-testid="dev-rewind">⏪ {ctl.live ? "Undo last action" : `Rewind to position ${ctl.displayedIndex}`}</button>
          <span className="muted small">{ctl.live ? "Use the move list to choose an earlier position." : "Continues from the viewed position."}</span>
        </div>
        <div className="dev-row">
          <input className="mono" value={seed} onChange={(e) => setSeed(e.target.value)} aria-label="Seed" />
          <button className="btn-secondary btn-sm" onClick={() => hooks.restart({ seed })}>Restart with seed</button>
          <button className="btn-ghost btn-sm" onClick={() => hooks.restart({ seed: Math.random().toString(36).slice(2, 9) })}>🎲 New seed</button>
        </div>
      </Section>
      <Section title="Triggers and actions">
        <div className="dev-row wrap">
          {triggerIds.length === 0 && <span className="muted small">This gamemode has no triggers.</span>}
          {triggerIds.map((t) => <button key={t} className="btn-ghost btn-sm" title="Run the trigger's actions now (its conditions are not checked)" onClick={() => runActions((defs[t] as { actions?: unknown }).actions ?? [], `Trigger ${t}`)}>⚡ {String((defs[t] as { name?: string }).name ?? t)}</button>)}
        </div>
        <textarea className="mono" rows={3} value={actionText} onChange={(e) => setActionText(e.target.value)} aria-label="Actions (JSON)" />
        <button className="btn-secondary btn-sm" onClick={() => { try { runActions(JSON.parse(actionText), "Actions"); } catch (e) { setOut(`✕ ${(e as Error).message}`); } }} data-testid="dev-run-action">▶ Invoke actions</button>
      </Section>
      <Section title="Test a condition">
        <div className="dev-row">
          <select value={condDef} onChange={(e) => setCondDef(e.target.value)} aria-label="Condition definition">
            <option value="">Custom (JSON below)</option>
            {conditionIds.map((c) => <option key={c} value={c}>{String((defs[c] as { name?: string }).name ?? c)}</option>)}
          </select>
        </div>
        {!condDef && <textarea className="mono" rows={2} value={condText} onChange={(e) => setCondText(e.target.value)} aria-label="Condition (JSON)" />}
        <button className="btn-secondary btn-sm" onClick={() => { try { testCondition(condDef ? { type: "ref", condition: condDef } : JSON.parse(condText)); } catch (e) { setOut(`✕ ${(e as Error).message}`); } }} data-testid="dev-test-condition">▶ Evaluate now</button>
      </Section>
      {out && <div className="dev-out" role="status" data-testid="dev-out">{out}</div>}
      <Section title="Simulations">
        <div className="dev-row">
          {[10, 50].map((n) => <button key={n} className="btn-secondary btn-sm" disabled={!!sim && sim.done < sim.n} onClick={() => simulate(n)} data-testid={`dev-sim-${n}`}>Run {n} random games</button>)}
        </div>
        {sim && (
          <div className="small" data-testid="dev-sim">
            {sim.done}/{sim.n} games from this position{sim.done ? ` · average ${Math.round(sim.plies / sim.done)} plies` : ""}
            <ul>{Object.entries(sim.results).sort((a, b) => b[1] - a[1]).map(([r, c]) => <li key={r}>{r}: {c}</li>)}</ul>
          </div>
        )}
      </Section>
    </div>
  );
}

export type { JsonObject };
