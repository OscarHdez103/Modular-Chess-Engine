/**
 * Visual logic editors (spec §31): the condition builder (nested ALL / ANY / NOT, reusable
 * condition references, comparisons with variable selectors, every condition primitive, evaluation
 * preview), the trigger workflow (WHEN / IF / THEN, enable, test), the control state machine, and
 * the clock preview with test controls. Raw expressions remain editable as JSON.
 */
import { makeRef } from "../../expressions/values.js";
import { useMemo, useState, type ReactNode } from "react";
import type { JsonObject, JsonValue } from "../../core/json.js";
import type { Runtime } from "../../runtime/bootstrap.js";
import { ArgsEditor, Field, JsonField, ObjectFields, RefPicker, initialValue, schemaExamples, type FormContext } from "./form.js";
import { adaptExample, exampleOfSchema } from "./examples.js";
import { fieldLabel } from "./names.js";
import { DEFINITION_SCHEMAS } from "../../content/schema/definitions.js";
import { ExpressionEditor, visibleBindings } from "./ExpressionEditor.js";
import { TypePicker, findUsages, type TypeOption } from "./TypePicker.js";
import { describeCondition } from "./logic.js";

const isObj = (v: unknown): v is JsonObject => !!v && typeof v === "object" && !Array.isArray(v);

/** Variables offered by the builder's value inputs (common bindings; any $path can be typed). */
export const VARIABLE_SUGGESTIONS = [
  "$piece", "$piece.type", "$piece.owner", "$piece.moveCount", "$piece.captureCount", "$piece.cell", "$piece.tags", "$piece.vars.",
  "$owner", "$player", "$player.vars.", "$origin", "$destination", "$destination.rank", "$destination.file", "$cell.terrain", "$cell.portal",
  "$captured", "$action", "$state.turnNumber", "$state.ply", "$state.phase", "$state.currentPlayer", "$state.vars.", "$params.", "$event.",
];

const OPS: [string, string][] = [["equal", "="], ["notEqual", "≠"], ["greater", ">"], ["greaterOrEqual", "≥"], ["less", "<"], ["lessOrEqual", "≤"]];
const CATEGORY: Record<string, string> = { logic: "Logic", piece: "Piece", board: "Board", game: "Game" };
const GROUP_LABEL: Record<string, string> = { all: "ALL of the following", any: "ANY of the following", none: "NONE of the following" };

/** Condition node editor (recursive). */
export function ConditionBuilder({ value, onChange, ctx, depth = 0, onRemove }: { value: unknown; onChange(v: JsonValue): void; ctx: FormContext; depth?: number; onRemove?: () => void }) {
  const prims = ctx.conditions ?? [];
  const ro = ctx.readOnly;
  // A list of conditions means "all".
  if (Array.isArray(value)) return <ConditionBuilder value={{ type: "all", conditions: value }} onChange={onChange} ctx={ctx} depth={depth} onRemove={onRemove} />;
  const kind: string = value === true || value === false || value === undefined ? "constant" : isObj(value) && typeof value.type === "string" ? value.type : isObj(value) && "op" in value ? (value.op === "compare" ? "op:compare" : "op") : "raw";
  const choose = (t: string) => {
    if (t === "constant") return onChange(true);
    if (t === "op") return onChange({ op: "and", args: [] });
    if (["all", "any", "none"].includes(t)) return onChange({ type: t, conditions: kind === t ? [] : value !== undefined && kind !== "constant" ? [value as JsonValue] : [] });
    if (t === "not") return onChange({ type: "not", condition: value !== undefined && kind !== "constant" ? (value as JsonValue) : true });
    if (t === "compare") return onChange({ type: "compare", left: "$piece.moveCount", operator: "equal", right: 0 });
    const p = prims.find((x) => x.type === t);
    // Required fields start with a value of their own type (a list stays a list, a number a number).
    const sch = (p?.schema ?? {}) as { required?: string[]; properties?: Record<string, never> };
    const req = (sch.required ?? []).filter((k) => k !== "type");
    onChange({ type: t, ...Object.fromEntries(req.map((k) => [k, sch.properties?.[k] ? initialValue(sch.properties[k]) : ""])) } as JsonObject);
  };
  const options: TypeOption[] = [
    { value: "constant", label: "Always / never", category: "Logic", description: "A fixed true or false." },
    ...prims.map((p) => ({
      value: p.type,
      label: fieldLabel(p.type),
      category: CATEGORY[p.category] ?? p.category,
      description: p.description,
      params: Object.entries(((p.schema as { properties?: Record<string, { description?: string }> }).properties ?? {}))
        .filter(([k]) => k !== "type" && k !== "comment")
        .map(([k, x]) => [k, String(x.description ?? ""), exampleOfSchema(x as never, k)] as [string, string, unknown]),
      example: (p as { example?: unknown }).example,
      examples: schemaExamples(p.type, p.schema, (p as { examples?: { label: string; value: unknown }[] }).examples),
    })),
    { value: "op", label: "Expression (advanced)", category: "Logic", description: "Any boolean expression built from operations." },
  ];
  const picker = (
    <TypePicker
      adapt={(x) => adaptExample(x, visibleBindings(ctx).map((b) => b.name))}
      label="Condition type"
      options={options}
      value={kind === "op:compare" ? "compare" : kind === "raw" ? "op" : kind}
      disabled={ro}
      openDefinition={ctx.openDefinition}
      examples={(t) => (["constant", "op"].includes(t) ? [] : findUsages(ctx.registry, "type", t, (path) => path.some((x) => /condition|when|activation|filter|match/i.test(x))))}
      testid="condition-type"
      onPick={(t, snippet) => (snippet !== undefined ? onChange(structuredClone(snippet) as JsonValue) : choose(t))}
    />
  );
  const shell = (body: ReactNode, cls = "") => (
    <div className={`ed-cond depth-${Math.min(depth, 3)} ${cls}`} data-condition={kind}>
      <div className="ed-cond-head">
        {picker}
        {depth > 0 || kind === "all" || kind === "any" ? <span className="ed-cond-sum" title={describeCondition(value, ctx.lookup)}>{describeCondition(value, ctx.lookup)}</span> : kind !== "constant" && kind !== "op" && kind !== "raw" && <span className="ed-help inline">{prims.find((p) => p.type === kind)?.description}</span>}
        {onRemove && !ro && <button className="ed-mini danger" aria-label="Remove condition" onClick={onRemove}>✕</button>}
      </div>
      {body}
    </div>
  );
  if (kind === "constant") {
    return shell(
      <div className="seg">
        <button aria-selected={value !== false} disabled={ro} onClick={() => onChange(true)}>Always (true)</button>
        <button aria-selected={value === false} disabled={ro} onClick={() => onChange(false)}>Never (false)</button>
      </div>,
    );
  }
  const v = value as JsonObject;
  if (kind === "all" || kind === "any" || kind === "none") {
    const list = (Array.isArray(v.conditions) ? v.conditions : []) as JsonValue[];
    return shell(
      <div className="ed-cond-group">
        <div className="ed-cond-label">{GROUP_LABEL[kind]}</div>
        {list.map((c, i) => (
          <ConditionBuilder key={i} value={c} depth={depth + 1} ctx={ctx} onChange={(n) => onChange({ ...v, conditions: list.map((x, j) => (j === i ? n : x)) })} onRemove={() => onChange({ ...v, conditions: list.filter((_, j) => j !== i) })} />
        ))}
        {!ro && <button className="btn-ghost btn-sm ed-add-cond" onClick={() => onChange({ ...v, conditions: [...list, { type: "compare", left: "$piece.moveCount", operator: "equal", right: 0 }] })}>＋ Add condition</button>}
      </div>,
      "group",
    );
  }
  if (kind === "not") {
    return shell(
      <div className="ed-cond-group">
        <div className="ed-cond-label">NOT</div>
        <ConditionBuilder value={v.condition} depth={depth + 1} ctx={ctx} onChange={(n) => onChange({ ...v, condition: n })} />
      </div>,
      "group",
    );
  }
  if (kind === "compare" || kind === "op:compare") {
    return shell(
      <div className="ed-compare">
        <ExpressionEditor value={v.left} ctx={ctx} label="Left side" onChange={(n) => onChange({ ...v, left: n })} depth={depth + 1} />
        <select disabled={ro} value={String(v.operator ?? "equal")} onChange={(e) => onChange({ ...v, operator: e.target.value })} aria-label="Operator">
          {OPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <ExpressionEditor value={v.right} ctx={ctx} label="Right side" onChange={(n) => onChange({ ...v, right: n })} depth={depth + 1} />
      </div>,
    );
  }
  if (kind === "ref") {
    return shell(
      <div className="ed-fields">
        <RefPicker kind="condition" value={String(v.condition ?? "")} onChange={(id) => onChange({ ...v, condition: id })} ctx={ctx} />
        {typeof v.condition === "string" && v.condition && <ArgsEditor refId={v.condition} value={(isObj(v.args) ? v.args : {}) as JsonObject} onChange={(a) => onChange(Object.keys(a).length ? { ...v, args: a } : (({ args: _a, ...x }) => x)(v))} ctx={ctx} />}
      </div>,
    );
  }
  const prim = prims.find((p) => p.type === kind);
  if (prim) return shell(<ObjectFields schema={prim.schema as never} value={v} onChange={(n) => onChange(n)} ctx={ctx} skip={["type"]} depth={depth + 1} />);
  if (kind === "op" || kind === "raw") return shell(<ExpressionEditor value={value} onChange={onChange} ctx={ctx} type="boolean" depth={depth + 1} label="Condition" />);
  return shell(<JsonField value={value as JsonValue} onChange={onChange} ctx={ctx} />);
}

/** Evaluates a condition in a fresh game of a gamemode (start position) — a quick preview. */
export function ConditionPreview({ value, runtime, gamemode }: { value: unknown; runtime: Runtime | null; gamemode: string }) {
  const [res, setRes] = useState<string | null>(null);
  const run = () => {
    if (!runtime) return setRes("Preparing…");
    try {
      const s = runtime.createSession(gamemode, { seed: "preview", clock: null });
      const expr = s.world.expandCondition(value);
      const cur = s.state.control.currentPlayer;
      const ref = (kind: "player", id: string | null) => (id ? makeRef(kind, id) : null);
      const out = s.world.evaluator(s.state, { purity: "pure" }).evaluate(expr, { state: makeRef("state", "state"), params: s.state.params, player: ref("player", cur), owner: ref("player", cur) } as never);
      setRes(`→ ${JSON.stringify(out)} at the start of ${String(runtime.content.registry.get(gamemode)?.name ?? gamemode)}`);
    } catch (e) {
      setRes(`Cannot evaluate here: ${(e as Error).message.slice(0, 160)} (it may need $piece or event data, available during play — use Test mode).`);
    }
  };
  return (
    <div className="ed-preview-row">
      <button className="btn-secondary btn-sm" onClick={run} data-testid="condition-preview">▶ Evaluate at start position</button>
      {res && <span className="small" role="status">{res}</span>}
    </div>
  );
}

// ───────────────────────────── triggers ─────────────────────────────

/** Runs a trigger's actions once in a fresh game (its conditions are evaluated first) and lists what happened. */
function TriggerTest({ value, runtime }: { value: JsonObject; runtime: Runtime | null }) {
  const [gm, setGm] = useState("standard:gamemode/classic");
  const [out, setOut] = useState<string[] | null>(null);
  const run = () => {
    if (!runtime) return setOut(["Preparing…"]);
    try {
      const s = runtime.createSession(gm, { seed: "trigger-test", clock: null });
      const cur = s.state.control.currentPlayer;
      const b = { state: makeRef("state", "state"), params: s.state.params, player: cur ? makeRef("player", cur) : null } as never;
      const lines: string[] = [];
      if (value.conditions !== undefined) {
        const ok = s.world.evaluator(s.state, { purity: "pure" }).evaluate(s.world.expandCondition(value.conditions), b);
        lines.push(`IF → ${JSON.stringify(ok)} at the start position${ok === true ? "" : " (actions run anyway for the test)"}`);
      }
      const before = s.bus.log.length;
      s.writer.transaction(() => s.executor.execute(s.host, value.actions ?? [], b));
      s.writer.commit();
      const evs = s.bus.log.slice(before).map((e) => `${e.type}${e.timing === "before" ? " (before)" : ""}`);
      lines.push(evs.length ? `THEN → ${evs.length} event(s): ${evs.slice(0, 12).join(", ")}` : "THEN → ran without events");
      setOut(lines);
    } catch (e) {
      setOut([`Failed: ${(e as Error).message.slice(0, 200)}`]);
    }
  };
  return (
    <div className="ed-preview-row">
      <select value={gm} onChange={(e) => setGm(e.target.value)} aria-label="Gamemode for the test">
        {(runtime?.content.registry.list("gamemode") ?? []).map((g) => <option key={g.id} value={g.id}>{String(g.raw.name ?? g.id)}</option>)}
      </select>
      <button className="btn-secondary btn-sm" onClick={run} data-testid="trigger-test">▶ Test the trigger</button>
      {out && <div className="small" role="status">{out.map((l) => <div key={l}>{l}</div>)}</div>}
    </div>
  );
}

export function TriggerFlow({ value, onChange, ctx: outer, events, schema, runtime }: { value: JsonObject; onChange(v: JsonObject): void; ctx: FormContext; events: { type: string; description: string; payload?: Record<string, string>; hasBefore?: boolean; cancellable?: boolean }[]; schema: { properties: Record<string, unknown> }; runtime?: Runtime | null }) {
  const ro = outer.readOnly;
  const ev = events.find((e) => e.type === value.event);
  const ctx: FormContext = { ...outer, eventPayload: ev?.payload, bindings: undefined };
  const eventOptions: TypeOption[] = events.map((e) => ({
    value: e.type,
    label: e.type,
    category: e.type.split(".")[0],
    description: `${e.description}${e.cancellable ? " Can be cancelled (timing: before)." : ""}`,
    params: Object.entries(e.payload ?? {}).filter(([k]) => !["turnNumber", "ply"].includes(k)).map(([k, t]) => [`$${k}`, t] as [string, string]),
  }));
  const evBindings = visibleBindings({ ...ctx, context: "action" }).filter((b) => b.fromEvent);
  const enabled = value.enabled !== false;
  const P = schema.properties;
  return (
    <section className="ed-flow" data-testid="trigger-flow">
      <div className="ed-flow-head">
        <label className="switch" title="Disabled triggers stay in the content but never run">
          <input type="checkbox" disabled={ro} checked={enabled} onChange={(e) => onChange(e.target.checked ? (({ enabled: _e, ...x }) => x)(value) : { ...value, enabled: false })} />
          <span className="track" /> {enabled ? "Enabled" : "Disabled"}
        </label>
      </div>
      <div className="ed-flow-step when">
        <div className="ed-flow-tag">WHEN</div>
        <div className="ed-flow-body">
          <div className="ed-inline-fields">
            <TypePicker label="Event" options={eventOptions} value={String(value.event ?? "")} disabled={ro} placeholder="Choose the event…" testid="trigger-event" openDefinition={ctx.openDefinition} examples={(t) => findUsages(ctx.registry, "event", t)} onPick={(t) => onChange({ ...value, event: t })} />
          </div>
          <span className="ed-help">{ev?.description ?? (value.event ? "Custom event (declared by a gamemode)." : "Choose the event (or a checkpoint under All settings).")}</span>
          {evBindings.length > 0 && (
            <div className="ed-bindings" aria-label="Bindings from the event">
              <span className="muted small">Inside IF and THEN you can use:</span>
              {evBindings.map((b) => <code key={b.name} className="ed-chip" title={`${b.type} — ${b.description}`}>${b.name}<span className="muted"> {b.type}</span></code>)}
              <code className="ed-chip" title="The event object with every payload field, plus $event.type and $event.timing">$event</code>
            </div>
          )}
          <div className="ed-inline-fields">
            <Field schema={P.timing as never} name="timing" value={value.timing} onChange={(n) => onChange(n === undefined ? value : { ...value, timing: n })} ctx={ctx} />
          </div>
        </div>
      </div>
      <div className="ed-flow-step if">
        <div className="ed-flow-tag">IF</div>
        <div className="ed-flow-body">
          <ConditionBuilder value={value.conditions ?? true} onChange={(n) => onChange(n === true ? (({ conditions: _c, ...x }) => x)(value) : { ...value, conditions: n })} ctx={ctx} />
        </div>
      </div>
      <div className="ed-flow-step then">
        <div className="ed-flow-tag">THEN</div>
        <div className="ed-flow-body">
          <Field schema={P.actions as never} name="actions" value={value.actions ?? []} onChange={(n) => onChange({ ...value, actions: n as JsonValue })} ctx={ctx} />
        </div>
      </div>
      <TriggerTest value={value} runtime={runtime ?? null} />
    </section>
  );
}

// ───────────────────────────── control (state machine) ─────────────────────────────

const ORDER_MODES: [string, string][] = [
  ["fixed", "Fixed — the sequence repeats as written"],
  ["reverse", "Reverse — the sequence is played backwards"],
  ["randomEachRound", "Random each round — shuffled at every round"],
];

/** Who plays when: first player, a turn sequence (repeats allowed), order mode, actions per turn. */
export function TurnOrderEditor({ value, onChange, ctx }: { value: JsonObject; onChange(v: JsonObject): void; ctx: FormContext }) {
  const ro = ctx.readOnly;
  const players = useMemo(() => [...new Set(ctx.registry.list("player").map((e) => String((e.raw as JsonObject).playerId ?? "")).filter(Boolean))], [ctx.registry]);
  const set = (k: string, v: JsonValue | undefined) => {
    const n = { ...value };
    if (v === undefined) delete n[k];
    else n[k] = v;
    onChange(n);
  };
  const order = value.turnOrder;
  const seq = Array.isArray(order) && order.every((x) => typeof x === "string") ? (order as string[]) : null;
  const ictx: FormContext = { ...ctx, context: "initialization", bindings: undefined };
  const cctx: FormContext = { ...ctx, context: "condition", bindings: undefined };
  const preview = seq ?? players.slice(0, 2);
  const apt = value.actionsPerTurn;
  return (
    <div className="ed-turns" data-testid="turn-order">
      <div className="ed-turns-grid">
        <div className="ed-xp-param">
          <label>First player</label>
          <ExpressionEditor value={value.initialPlayer ?? null} onChange={(n) => set("initialPlayer", n === null ? undefined : n)} ctx={ictx} type="player|string" label="First player" />
          <span className="ed-help">A player id (e.g. white), or an expression — {"{"}"op": "choice"{"}"} picks one at random. Nothing = the first player of the starting board.</span>
        </div>
        <div className="ed-xp-param">
          <label>Turn sequence</label>
          {order === undefined || seq ? (
            <div className="ed-seq" data-testid="turn-sequence">
              {(seq ?? []).map((p, i) => (
                <span key={i} className="ed-chip">
                  <b>{i + 1}</b> {p}
                  {!ro && i > 0 && <button className="ed-mini" aria-label={`Move ${p} earlier`} onClick={() => set("turnOrder", [...seq!.slice(0, i - 1), p, seq![i - 1]!, ...seq!.slice(i + 1)])}>‹</button>}
                  {!ro && <button className="ed-mini" aria-label={`Remove ${p} from the sequence`} onClick={() => set("turnOrder", seq!.length > 1 ? seq!.filter((_, j) => j !== i) : undefined)}>✕</button>}
                </span>
              ))}
              {!seq && <span className="muted small">Players in starting-board order.</span>}
              {!ro && (
                <select value="" aria-label="Add a player to the sequence" onChange={(e) => e.target.value && set("turnOrder", [...(seq ?? []), e.target.value])}>
                  <option value="">＋ add…</option>
                  {players.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              )}
              {!ro && <button className="btn-ghost btn-sm" title="Use an expression instead (e.g. shuffled at the start)" onClick={() => set("turnOrder", { op: "shuffle", list: seq ?? players.slice(0, 2) })}>ƒ expression</button>}
            </div>
          ) : (
            <ExpressionEditor value={order} onChange={(n) => set("turnOrder", n)} ctx={ictx} type="list<player>" label="Turn order" />
          )}
          <span className="ed-help">The order of turns; a player may appear several times (e.g. white, black, black gives Black two turns in a row).</span>
        </div>
        <div className="ed-xp-param">
          <label>Order mode</label>
          <select disabled={ro} value={String(value.orderMode ?? "fixed")} onChange={(e) => set("orderMode", e.target.value === "fixed" ? undefined : e.target.value)} aria-label="Order mode">
            {ORDER_MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div className="ed-xp-param">
          <label>Actions per turn</label>
          <span className="ed-xp-item">
            <ExpressionEditor value={apt ?? 1} onChange={(n) => set("actionsPerTurn", n === 1 ? undefined : n)} ctx={cctx} type="integer" label="Actions per turn" />
            {!ro && <button className="chip" title="One move on the first turn, two afterwards (Marseillais)" onClick={() => set("actionsPerTurn", { op: "if", condition: { op: "eq", args: ["$state.turnNumber", 1] }, then: 1, else: 2 })}>1 then 2</button>}
          </span>
          <span className="ed-help">Evaluated at each turn start, so it may depend on the game ($state.turnNumber, variables…).</span>
        </div>
        <div className="ed-xp-param">
          <label>Eliminated players</label>
          <label className="switch"><input type="checkbox" disabled={ro} checked={value.skipEliminated !== false} onChange={(e) => set("skipEliminated", e.target.checked ? undefined : false)} /><span className="track" /> skipped</label>
        </div>
      </div>
      <div className="ed-turns-preview" aria-label="Turn preview">
        {Array.from({ length: 8 }, (_, i) => {
          const p = preview.length ? preview[i % preview.length]! : "?";
          return <span key={i} className={`ed-turn-dot p-${p}`} title={`Turn ${i + 1}: ${p}`}>{i + 1}<small>{p}</small></span>;
        })}
        <span className="muted small">{value.orderMode === "randomEachRound" ? "(shuffled every round)" : value.orderMode === "reverse" ? "(reversed)" : ""}</span>
      </div>
      <div className="ed-recipes">
        <span className="muted small">Extra turns, skipped turns and conditional order changes are actions run by triggers — ready-made examples:</span>
        {[["examples:action/extra_turn", "Give an extra turn"], ["examples:action/skip_next_turn", "Skip the next turn"], ["examples:trigger/extra_turn_on_capture", "Extra turn after a capture"], ["examples:control/marseillais", "Two moves per turn"], ["examples:control/random_order", "Random order each round"]].map(([id, label]) =>
          ctx.registry.entry(id!) ? (
            <button key={id} className="chip" onClick={() => ctx.openDefinition(id!)} title={`Open ${id} (duplicate it to use it in your pack)`}>{label} ↗</button>
          ) : null,
        )}
      </div>
    </div>
  );
}

type Phase = JsonObject & { id: string; transitions?: (JsonObject & { to: string; at?: string })[]; permits?: string[]; automatic?: unknown[] };

export function ControlDiagram({ value, onChange, ctx }: { value: JsonObject; onChange(v: JsonObject): void; ctx: FormContext }) {
  const phases = ((value.phases ?? []) as Phase[]).filter((p) => p && typeof p.id === "string");
  const initial = String(value.initialPhase ?? phases[0]?.id ?? "");
  const [sel, setSel] = useState<string | null>(phases[0]?.id ?? null);
  const ro = ctx.readOnly;
  const W = 170;
  const Hh = 64;
  const cols = Math.max(1, Math.min(4, phases.length));
  const pos = new Map(phases.map((p, i) => [p.id, { x: 30 + (i % cols) * (W + 70), y: 30 + Math.floor(i / cols) * (Hh + 70) }]));
  const width = 60 + cols * (W + 70);
  const height = 60 + Math.ceil(Math.max(1, phases.length) / cols) * (Hh + 70);
  const setPhases = (list: Phase[]) => onChange({ ...value, phases: list as JsonValue[] });
  const addPhase = () => {
    let id = "phase";
    for (let i = 2; phases.some((p) => p.id === id); i++) id = `phase_${i}`;
    setPhases([...phases, { id, permits: ["move"] }]);
    setSel(id);
  };
  const cur = phases.find((p) => p.id === sel);
  const turnOrder = value.turnOrder;
  return (
    <section className="ed-control-editor" data-testid="control-diagram">
      <TurnOrderEditor value={value} onChange={onChange} ctx={ctx} />
      <div className="ed-ov-h">Phases and transitions</div>
      <svg className="ed-sm" viewBox={`0 0 ${width} ${height}`} width="100%" style={{ maxHeight: 360 }} role="img" aria-label="Phases and transitions">
        <defs>
          <marker id="sm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#9cc8ff" /></marker>
        </defs>
        {phases.flatMap((p) =>
          (p.transitions ?? []).map((t, i) => {
            const a = pos.get(p.id)!;
            const b = pos.get(t.to);
            if (!b) return null;
            const self = p.id === t.to;
            const x1 = a.x + W / 2, y1 = a.y + Hh, x2 = b.x + W / 2, y2 = b.y;
            const d = self ? `M${a.x + W} ${a.y + 20} C ${a.x + W + 50} ${a.y - 10}, ${a.x + W + 50} ${a.y + Hh + 10}, ${a.x + W} ${a.y + Hh - 16}` : `M${x1} ${y1} C ${x1} ${y1 + 40}, ${x2} ${y2 - 40}, ${x2} ${y2}`;
            return (
              <g key={`${p.id}-${i}`}>
                <path d={d} fill="none" stroke="#9cc8ff" strokeWidth={2} markerEnd="url(#sm-arrow)" />
                <text x={self ? a.x + W + 40 : (x1 + x2) / 2 + 6} y={self ? a.y + Hh / 2 : (y1 + y2) / 2} fontSize={11} fill="#c9d8ea">{t.at ?? "afterAction"}{t.when !== undefined ? " · if…" : ""}</text>
              </g>
            );
          }),
        )}
        {phases.map((p) => {
          const { x, y } = pos.get(p.id)!;
          return (
            <g key={p.id} onClick={() => setSel(p.id)} style={{ cursor: "pointer" }} data-phase={p.id}>
              <rect x={x} y={y} width={W} height={Hh} rx={12} fill={sel === p.id ? "#3a4b2e" : "#2f2d2a"} stroke={p.id === initial ? "#81b64c" : "#5c5a57"} strokeWidth={p.id === initial ? 3 : 1.5} />
              <text x={x + 12} y={y + 24} fontSize={15} fontWeight={700} fill="#fff">{p.id}{p.id === initial ? "  ●" : ""}</text>
              <text x={x + 12} y={y + 46} fontSize={11} fill="#bbb">{p.automatic?.length ? "automatic" : (p.permits ?? ["move", "drop", "ability", "pass"]).join(" · ")}{(p.transitions ?? []).length === 0 ? " · terminal" : ""}</text>
            </g>
          );
        })}
      </svg>
      <div className="ed-row-btns">
        {!ro && <button className="btn-secondary btn-sm" onClick={addPhase}>＋ Add phase</button>}
        {cur && !ro && <button className="btn-ghost btn-sm" onClick={() => onChange({ ...value, initialPhase: cur.id })}>Make “{cur.id}” the initial phase</button>}
        <span className="muted small">● = initial phase (green border). Phases without transitions are terminal for the turn cycle.</span>
      </div>
      {cur && (
        <div className="ed-cellprops">
          <div className="ed-ov-h">Phase “{cur.id}”</div>
          <Field
            schema={(DEFINITION_SCHEMAS.control as unknown as { properties: { phases: { items: never } } }).properties.phases.items}
            name="phase"
            value={cur}
            ctx={ctx}
            onChange={(n) => {
              const np = n as Phase;
              setPhases(phases.map((p) => (p.id === cur.id ? np : p)));
              if (np.id !== cur.id) setSel(np.id);
            }}
          />
          {!ro && <button className="btn-danger btn-sm" onClick={() => { setPhases(phases.filter((p) => p.id !== cur.id)); setSel(null); }}>Delete phase</button>}
        </div>
      )}
    </section>
  );
}


// ───────────────────────────── clocks ─────────────────────────────

/** Simulates a clock: both players' time over a few moves with the configured rules. */
export function ClockPreview({ value }: { value: JsonObject }) {
  const [thinking, setThinking] = useState(10);
  const [moves, setMoves] = useState(6);
  const init = Number(value.initialSeconds ?? 300);
  const inc = Number(value.incrementSeconds ?? 0);
  const delay = Number(value.delaySeconds ?? 0);
  const type = String(value.type ?? "fischer");
  const rows = useMemo(() => {
    const t = [init, init];
    const out: { move: number; player: number; spent: number; left: number }[] = [];
    for (let m = 0; m < moves * 2; m++) {
      const p = m % 2;
      let spent = thinking;
      if (type === "delay" || type === "simpleDelay") spent = Math.max(0, thinking - delay);
      t[p] = t[p]! - spent;
      if (type === "bronstein") t[p] = t[p]! + Math.min(delay || inc, thinking);
      else if (type !== "delay" && type !== "simpleDelay") t[p] = t[p]! + inc;
      out.push({ move: Math.floor(m / 2) + 1, player: p, spent, left: t[p]! });
    }
    return out;
  }, [init, inc, delay, type, thinking, moves]);
  const fmt = (s: number) => (s < 0 ? "flag!" : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`);
  const unlimited = value.type === "none" || value.type === "unlimited" || value.initialSeconds === undefined;
  return (
    <section className="ed-clock" data-testid="clock-preview">
      <div className="ed-clock-faces">
        <div className="face"><span className="muted small">White</span><b>{unlimited ? "∞" : fmt(init)}</b></div>
        <div className="face"><span className="muted small">Black</span><b>{unlimited ? "∞" : fmt(init)}</b></div>
        <div className="muted small">{unlimited ? "No time limit." : `${type} · ${init}s${inc ? ` + ${inc}s per move` : ""}${delay ? ` · ${delay}s delay` : ""}`}</div>
      </div>
      {!unlimited && (
        <>
          <div className="ed-ctl inline">
            <span>Test: each move takes</span>
            <input type="number" min={0} value={thinking} onChange={(e) => setThinking(Math.max(0, Number(e.target.value)))} /> s, for
            <input type="number" min={1} max={40} value={moves} onChange={(e) => setMoves(Math.max(1, Math.min(40, Number(e.target.value))))} /> moves each
          </div>
          <table className="ed-clock-table">
            <thead><tr><th>Move</th><th>White</th><th>Black</th></tr></thead>
            <tbody>
              {Array.from({ length: moves }, (_, i) => (
                <tr key={i}><td>{i + 1}</td><td>{fmt(rows[i * 2]!.left)}</td><td>{fmt(rows[i * 2 + 1]!.left)}</td></tr>
              ))}
            </tbody>
          </table>
          <div className="muted tiny">A preview of the configured rules (stages, penalties and custom clock actions apply in real games; try them with Test gamemode).</div>
        </>
      )}
    </section>
  );
}
