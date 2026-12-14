/**
 * Visual expression builder. Any expression can be edited as blocks: plain values with
 * type-aware inputs, bindings ($piece.moveCount) with context-aware autocomplete, operations
 * picked from the operator catalogue (with their parameters explained), random values, lists and
 * nested expressions. Every node can be switched to raw JSON and back; unknown keys are kept, so
 * the visual editor never loses information.
 */
import { suggestable } from "./hidden-packs.js";
import { useMemo, useRef, useState } from "react";
import type { JsonObject, JsonValue } from "../../core/json.js";
import { adaptExample, exampleOfParam, fullOpExample } from "./examples.js";
import { typeToString } from "../../expressions/types.js";
import type { OperatorSpec, ParamSpec } from "../../expressions/registry.js";
import { elementType } from "../../content/scopes.js";
import { ArgsEditor, Field, JsonField, NumberInput, RefPicker, childPointer, revealsInside, type FormContext } from "./form.js";
import { FreeValue, KeyValueEditor } from "./FreeValue.js";
import { Popover, usePopover } from "./Popover.js";
import { TypePicker, findUsages, type TypeOption } from "./TypePicker.js";
import { BINDING_ALIASES, bindingsFor, describeExpr, fieldsOf, typeOfPath, CONTEXT_DOCS, type BindingInfo } from "./logic.js";

const isObj = (v: unknown): v is JsonObject => !!v && typeof v === "object" && !Array.isArray(v);
const CAT_LABEL: Record<string, string> = { literal: "Values", math: "Math", logic: "Logic", compare: "Comparison", collection: "Lists", random: "Random", state: "Game state", board: "Board", meta: "Advanced" };

/** Bindings visible at this point (context bindings, the trigger's event payload, loop variables). */
export function visibleBindings(ctx: FormContext): BindingInfo[] {
  const base = ctx.bindings ?? bindingsFor(ctx.ext, ctx.context, ctx.eventPayload);
  return [...(ctx.localBindings ?? []), ...base.filter((b) => !ctx.localBindings?.some((l) => l.name === b.name))];
}

type Shape = "number" | "boolean" | "text" | "binding" | "op" | "list" | "object" | "null" | "json";
const shapeOf = (v: unknown): Shape => {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number") return "number";
  if (typeof v === "boolean") return "boolean";
  if (typeof v === "string") return v.startsWith("$") && !v.startsWith("$$") ? "binding" : "text";
  if (Array.isArray(v)) return "list";
  if (isObj(v) && typeof v.op === "string") return "op";
  if (isObj(v)) return "object";
  return "json";
};
const SHAPES: [Shape, string][] = [["number", "Number"], ["boolean", "Yes / no"], ["text", "Text / id"], ["binding", "$ Binding"], ["op", "ƒ Operation"], ["list", "[ ] List"], ["object", "{ } Object"], ["null", "Nothing"], ["json", "JSON"]];

/** Initial value of an operator's parameters (required ones only, or the operator's example). */
export function opSkeleton(spec: OperatorSpec, keep?: JsonObject): JsonObject {
  if (spec.example !== undefined && !keep) return structuredClone(spec.example) as JsonObject;
  const out: JsonObject = { op: spec.op };
  for (const [k, p] of Object.entries(spec.params)) {
    if (keep && keep[k] !== undefined) {
      out[k] = keep[k]!;
      continue;
    }
    if (!p.required) continue;
    out[k] = defaultFor(p);
  }
  return out;
}
function defaultFor(p: ParamSpec): JsonValue {
  if (p.kind === "exprList") return [defaultOfType(typeToString(p.type)), defaultOfType(typeToString(p.type))];
  if (p.kind === "literal") {
    const s = p.schema as { enum?: JsonValue[]; type?: string; default?: JsonValue };
    return p.default !== undefined ? (p.default as JsonValue) : s.enum?.[0] ?? (s.type === "object" ? {} : s.type === "boolean" ? false : s.type === "number" || s.type === "integer" ? 0 : "");
  }
  return defaultOfType(typeToString(p.type));
}
function defaultOfType(t: string): JsonValue {
  if (/^(number|integer)/.test(t)) return 0;
  if (t.startsWith("boolean")) return true;
  if (t.startsWith("list")) return [];
  if (t === "piece") return "$piece";
  if (t.startsWith("player")) return "$player";
  if (t.startsWith("cell")) return "$destination";
  return 0;
}
const shapeDefault = (s: Shape, type: string, bindings: BindingInfo[]): JsonValue => {
  switch (s) {
    case "number": return 0;
    case "boolean": return true;
    case "text": return "";
    case "binding": return `$${(bindings.find((b) => type === "any" || b.type.split("|").some((x) => type.includes(x))) ?? bindings[0])?.name ?? "piece"}`;
    case "op": return { op: type.startsWith("boolean") ? "compare" : "add", ...(type.startsWith("boolean") ? { left: "$piece.moveCount", operator: "equal", right: 0 } : { args: [0, 1] }) };
    case "list": return [];
    case "null": return null;
    case "object": return {};
    case "json": return {};
  }
};

export function operatorOptions(ops: OperatorSpec[]): TypeOption[] {
  return ops.map((o) => ({
    value: o.op,
    label: o.op.replace(/([a-z])([A-Z])/g, "$1 $2"),
    category: CAT_LABEL[o.category] ?? o.category,
    description: `${o.description}${o.purity === "random" ? " (random — only where randomness is allowed)" : ""}`,
    params: Object.entries(o.params).map(([k, p]) => [k, `${p.required ? "" : "optional · "}${p.kind === "literal" ? "fixed value" : typeToString(p.type)} — ${p.description}`, exampleOfParam(k, p)] as [string, string, unknown]),
    example: o.example,
    examples: [...(o.examples ?? []), ...(Object.keys(o.params).length > 1 ? [{ label: "With every parameter", value: fullOpExample(o) }] : [])],
  }));
}

/** One expression (recursive). `type` is the expected result type (e.g. "integer", "boolean", "player"). */
export function ExpressionEditor({ value, onChange, ctx, type = "any", depth = 0, label }: { value: unknown; onChange(v: JsonValue): void; ctx: FormContext; type?: string; depth?: number; label?: string }) {
  const shape = shapeOf(value);
  const bindings = useMemo(() => visibleBindings(ctx), [ctx]);
  const [raw, setRaw] = useState(false);
  const ro = ctx.readOnly;
  const shapeSel = (
    <select className="ed-x-shape" disabled={ro} value={raw ? "json" : shape} onChange={(e) => { const s = e.target.value as Shape; setRaw(false); onChange(s === "json" ? ((value ?? null) as JsonValue) : shapeDefault(s, type, bindings)); if (s === "json") setRaw(true); }} aria-label={`${label ?? "Value"} kind`} title="What kind of value this is">
      {SHAPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
    </select>
  );
  if (raw || shape === "json") {
    return (
      <div className="ed-xp ed-xp-json">
        {shapeSel}
        <JsonField value={(value ?? null) as JsonValue} onChange={onChange} ctx={ctx} compact />
        {raw && shape !== "json" && <button className="ed-mini" title="Back to the visual editor" onClick={() => setRaw(false)}>◧</button>}
      </div>
    );
  }
  if (shape === "object") {
    // An object whose values are evaluated (e.g. a record stored in a variable).
    return (
      <div className="ed-xp ed-xp-object">
        {shapeSel}
        <KeyValueEditor value={value as JsonObject} onChange={onChange} ctx={ctx} label={label ?? "object"} keyLabel="key" valueEditor={(k, v, set) => <ExpressionEditor value={v} onChange={set} ctx={{ ...ctx, pointer: childPointer(ctx, k) }} type="any" depth={depth + 1} label={k} />} />
      </div>
    );
  }
  if (shape === "op") return <OpNode value={value as JsonObject} onChange={onChange} ctx={ctx} type={type} depth={depth} shapeSel={shapeSel} onRaw={() => setRaw(true)} />;
  if (shape === "list") {
    const list = value as JsonValue[];
    const el = /^list<(.+)>$/.exec(type)?.[1] ?? "any";
    return (
      <div className="ed-xp ed-xp-list">
        {shapeSel}
        <div className="ed-xp-items">
          {list.map((x, i) => (
            <div key={i} className="ed-xp-item">
              <ExpressionEditor value={x} ctx={{ ...ctx, pointer: childPointer(ctx, i) }} type={el} depth={depth + 1} onChange={(n) => onChange(list.map((y, j) => (j === i ? n : y)))} />
              {!ro && <button className="ed-mini danger" aria-label="Remove item" onClick={() => onChange(list.filter((_, j) => j !== i))}>✕</button>}
            </div>
          ))}
          {!ro && <button className="btn-ghost btn-sm" onClick={() => onChange([...list, defaultOfType(el)])}>＋ Add item</button>}
        </div>
      </div>
    );
  }
  return (
    <div className="ed-xp" data-pointer={ctx.pointer}>
      {shapeSel}
      {shape === "number" && <NumberInput value={value as number} integer={type.startsWith("integer")} readOnly={ro} onChange={onChange} />}
      {shape === "boolean" && (
        <label className="switch">
          <input type="checkbox" disabled={ro} checked={value === true} onChange={(e) => onChange(e.target.checked)} aria-label={label ?? "Value"} />
          <span className="track" /> {value ? "yes / true" : "no / false"}
        </label>
      )}
      {(shape === "text" || shape === "binding") && <BindingInput value={String(value)} onChange={onChange} ctx={ctx} bindings={bindings} expected={type} />}
      {shape === "null" && <span className="muted small">nothing (null)</span>}
    </div>
  );
}

/** An operation block: operator picker, parameters as nested editors, summary when collapsed. */
function OpNode({ value, onChange, ctx, type, depth, shapeSel, onRaw }: { value: JsonObject; onChange(v: JsonValue): void; ctx: FormContext; type: string; depth: number; shapeSel: React.ReactNode; onRaw(): void }) {
  const ops = ctx.operators ?? [];
  const spec = ops.find((o) => o.op === value.op);
  const [openState, setOpen] = useState(depth < 2);
  const open = openState || revealsInside(ctx, ctx.pointer);
  const ro = ctx.readOnly;
  const options = useMemo(() => operatorOptions(ops), [ops]);
  const set = (k: string, v: JsonValue | undefined) => {
    const n = { ...value };
    if (v === undefined) delete n[k];
    else n[k] = v;
    onChange(n);
  };
  const summary = describeExpr(value, ctx.lookup);
  const unknown = Object.keys(value).filter((k) => k !== "op" && !(spec && k in spec.params));
  const missing = spec ? Object.entries(spec.params).filter(([k, p]) => !p.required && value[k] === undefined) : [];
  return (
    <div className={`ed-xp ed-xp-op depth-${Math.min(depth, 3)}${spec?.purity === "random" ? " random" : ""}`} data-op={String(value.op)} data-pointer={ctx.pointer}>
      <div className="ed-xp-head">
        {shapeSel}
        <TypePicker
          adapt={(x) => adaptExample(x, visibleBindings(ctx).map((b) => b.name))}
          label="Operation"
          compact
          options={options}
          value={String(value.op)}
          disabled={ro}
          openDefinition={ctx.openDefinition}
          examples={(op) => findUsages(ctx.registry, "op", op)}
          onPick={(op, snippet) => {
            const s = ops.find((o) => o.op === op);
            if (snippet !== undefined) return onChange(structuredClone(snippet) as JsonValue);
            if (s) onChange(opSkeleton(s, value));
          }}
        />
        <button className="ed-mini" onClick={() => setOpen((o) => !o)} aria-expanded={open} title={open ? "Collapse" : "Expand"}>{open ? "▾" : "▸"}</button>
        <span className="ed-xp-sum" title={summary}>{summary}</span>
        <button className="ed-mini" title="Edit as JSON" onClick={onRaw}>{"{}"}</button>
      </div>
      {open && (
        <div className="ed-xp-params">
          {!spec && <div className="ed-error">Unknown operation “{String(value.op)}”.</div>}
          {spec && Object.entries(spec.params).filter(([k]) => value[k] !== undefined).map(([k, p]) => (
            <div key={k} className="ed-xp-param">
              <label title={p.description}>
                {k}
                {!p.required && !ro && <button className="ed-mini" aria-label={`Remove ${k}`} title="Remove (use the default)" onClick={() => set(k, undefined)}>✕</button>}
              </label>
              <ParamEditor name={k} p={p} value={value[k]} whole={value} onChange={(n) => set(k, n)} ctx={{ ...ctx, pointer: childPointer(ctx, k) }} depth={depth} />
              <span className="ed-help">{p.description} <span className="ed-param-eg">e.g. <code>{JSON.stringify(adaptExample(exampleOfParam(k, p), visibleBindings(ctx).map((b) => b.name)))}</code></span></span>
            </div>
          ))}
          {unknown.map((k) => (
            <div key={k} className="ed-xp-param">
              <label>{k}</label>
              <JsonField value={value[k]!} onChange={(n) => set(k, n)} ctx={ctx} compact />
              <span className="ed-help">Not a parameter of this operation (kept as written).</span>
            </div>
          ))}
          {!ro && missing.length > 0 && (
            <div className="ed-xp-more">
              {missing.map(([k, p]) => <button key={k} className="chip eg" data-testid={`param-add-${k}`} title={`${p.description} — added with an example value you can change`} onClick={() => set(k, adaptExample(exampleOfParam(k, p), visibleBindings(ctx).map((b) => b.name)) as JsonValue)}>＋ {k} <code>{JSON.stringify(adaptExample(exampleOfParam(k, p), visibleBindings(ctx).map((b) => b.name)))}</code></button>)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ParamEditor({ name, p, value, whole, onChange, ctx, depth }: { name: string; p: ParamSpec; value: unknown; whole: JsonObject; onChange(v: JsonValue): void; ctx: FormContext; depth: number }) {
  const ro = ctx.readOnly;
  if (p.kind === "expr") return <ExpressionEditor value={value} onChange={onChange} ctx={ctx} type={typeToString(p.type)} depth={depth + 1} label={name} />;
  if (p.kind === "exprList") {
    // Either separate items or one expression giving the whole list (e.g. a filter).
    const whole1 = value !== undefined && !Array.isArray(value);
    const modeSel = (
      <select className="ed-shape" disabled={ro} aria-label={`${name} shape`} data-testid={`xp-list-mode-${name}`} value={whole1 ? "one" : "items"} onChange={(e) => onChange(e.target.value === "one" ? (Array.isArray(value) && value.length === 1 ? (value[0] as JsonValue) : { op: "literal", value: (Array.isArray(value) ? value : []) as JsonValue[] }) : whole1 ? [value as JsonValue] : [])}>
        <option value="items">items</option>
        <option value="one">one list expression</option>
      </select>
    );
    if (whole1) {
      return (
        <div className="ed-xp-items">
          {modeSel}
          <ExpressionEditor value={value} onChange={onChange} ctx={ctx} type={`list<${typeToString(p.type)}>`} depth={depth + 1} label={name} />
        </div>
      );
    }
    const list = Array.isArray(value) ? (value as JsonValue[]) : [];
    return (
      <div className="ed-xp-items">
        {modeSel}
        {list.map((x, i) => (
          <div key={i} className="ed-xp-item">
            <ExpressionEditor value={x} ctx={{ ...ctx, pointer: childPointer(ctx, i) }} type={typeToString(p.type)} depth={depth + 1} onChange={(n) => onChange(list.map((y, j) => (j === i ? n : y)))} label={`${name} ${i + 1}`} />
            {!ro && <button className="ed-mini danger" aria-label={`Remove ${name} ${i + 1}`} onClick={() => onChange(list.filter((_, j) => j !== i))}>✕</button>}
          </div>
        ))}
        {!ro && <button className="btn-ghost btn-sm" onClick={() => onChange([...list, defaultOfType(typeToString(p.type))])}>＋ Add</button>}
      </div>
    );
  }
  if (p.kind === "body") {
    const as = typeof whole.as === "string" ? whole.as : "item";
    // The element's type, from the list being walked (a typed binding or an obvious operation).
    const src = whole[p.bindsElementOf ?? "list"];
    const viaPath = typeof src === "string" ? /^list<(.+)>$/.exec(typeOfPath(src, visibleBindings(ctx)) ?? "")?.[1] : undefined;
    const listType = viaPath ?? elementType(src);
    const local: BindingInfo[] = [{ name: as, type: listType, description: `The current element of “${p.bindsElementOf}”.` }, { name: "index", type: "integer", description: "Position of the current element (0-based)." }];
    return <ExpressionEditor value={value} onChange={onChange} ctx={{ ...ctx, localBindings: [...local, ...(ctx.localBindings ?? [])] }} type={typeToString(p.type)} depth={depth + 1} label={name} />;
  }
  // literal parameters
  const s = p.schema as { enum?: unknown[]; type?: string };
  if (name === "args" && whole.op === "call" && typeof whole.expression === "string") return <ArgsEditor refId={whole.expression} value={(isObj(value) ? value : {}) as JsonObject} onChange={onChange} ctx={ctx} />;
  if (p.refKind) return <RefPicker kind={p.refKind.split("|")[0]!} value={typeof value === "string" ? value : ""} onChange={onChange} ctx={ctx} />;
  if (s.enum) {
    return (
      <select disabled={ro} value={JSON.stringify(value)} onChange={(e) => onChange(JSON.parse(e.target.value) as JsonValue)} aria-label={name}>
        {s.enum.map((o) => <option key={JSON.stringify(o)} value={JSON.stringify(o)}>{String(o)}</option>)}
      </select>
    );
  }
  if (s.type === "string") {
    if (name === "key" && whole.op === "variable") return <VariableKeyInput value={String(value ?? "")} onChange={onChange} ctx={ctx} scope={String(whole.scope ?? "game")} />;
    return <input type="text" readOnly={ro} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} aria-label={name} />;
  }
  if (s.type === "boolean")
    return (
      <label className="switch">
        <input type="checkbox" disabled={ro} checked={value === true} onChange={(e) => onChange(e.target.checked)} aria-label={name} />
        <span className="track" />
      </label>
    );
  if (s.type === "number" || s.type === "integer") return <NumberInput value={typeof value === "number" ? value : undefined} integer={s.type === "integer"} readOnly={ro} onChange={onChange} />;
  if (name === "bindings" && whole.op === "let") return <LetBindings value={(isObj(value) ? value : {}) as JsonObject} onChange={onChange} ctx={ctx} depth={depth} />;
  if ((s as Record<string, unknown>)["x-expression"] !== undefined) {
    // let's `in` sees every binding.
    const inner = whole.op === "let" && name === "in" ? { ...ctx, localBindings: [...letNames(whole), ...(ctx.localBindings ?? [])] } : ctx;
    return <ExpressionEditor value={value} onChange={onChange} ctx={inner} type={String((s as Record<string, unknown>)["x-expression"] || "any")} depth={depth + 1} label={name} />;
  }
  const sc = s as Record<string, unknown>;
  if (sc.anyOf || sc.properties || sc.items || sc.additionalProperties) return <Field schema={sc as never} name={name} value={value} onChange={(v) => onChange((v ?? null) as JsonValue)} ctx={ctx} depth={depth + 1} />;
  return <FreeValue value={value} onChange={onChange} ctx={ctx} expressions={false} label={name} depth={depth + 1} />;
}

const letNames = (whole: JsonObject): BindingInfo[] => Object.keys(isObj(whole.bindings) ? whole.bindings : {}).map((n) => ({ name: n, type: "any", description: "Bound by this let." }));

/** `let` bindings: name → expression, in order; each one may use the names above it. */
function LetBindings({ value, onChange, ctx, depth }: { value: JsonObject; onChange(v: JsonValue): void; ctx: FormContext; depth: number }) {
  const names = Object.keys(value);
  return (
    <KeyValueEditor
      value={value}
      onChange={onChange}
      ctx={ctx}
      label="bindings"
      keyLabel="name"
      newValue={0}
      valueEditor={(k, v, set, i) => (
        <ExpressionEditor
          value={v}
          onChange={set}
          ctx={{ ...ctx, pointer: childPointer(ctx, k), localBindings: [...names.slice(0, i).map((n) => ({ name: n, type: "any", description: "Bound earlier in this let." })), ...(ctx.localBindings ?? [])] }}
          type="any"
          depth={depth + 1}
          label={k}
        />
      )}
    />
  );
}

/** Declared variables (definitions and gamemode/piece declarations), for key suggestions. */
export function declaredVariables(ctx: FormContext): { key: string; scope: string; type: string; description?: string }[] {
  const out: { key: string; scope: string; type: string; description?: string }[] = [];
  const add = (v: unknown, scope?: string) => {
    if (isObj(v) && typeof v.key === "string") out.push({ key: v.key, scope: String(v.scope ?? scope ?? "game"), type: String(v.type ?? "integer"), description: typeof v.description === "string" ? v.description : undefined });
  };
  for (const e of ctx.registry.list("variable" as never).filter((x) => suggestable(x.id))) add((e.raw as JsonObject).variable);
  for (const e of ctx.registry.list("gamemode" as never).filter((x) => suggestable(x.id))) {
    for (const v of ((e.raw as JsonObject).variables ?? []) as unknown[]) add(v);
    for (const v of ((e.raw as JsonObject).gameVariables ?? []) as unknown[]) add(v, "game");
  }
  for (const e of ctx.registry.list("piece" as never).filter((x) => suggestable(x.id))) for (const v of ((e.raw as JsonObject).variables ?? []) as unknown[]) add(v, "piece");
  const seen = new Set<string>();
  return out.filter((x) => !seen.has(`${x.scope}:${x.key}`) && seen.add(`${x.scope}:${x.key}`));
}

function VariableKeyInput({ value, onChange, ctx, scope }: { value: string; onChange(v: string): void; ctx: FormContext; scope: string }) {
  const vars = useMemo(() => declaredVariables(ctx), [ctx]);
  const id = `ed-varkeys-${scope}`;
  const known = vars.find((v) => v.key === value);
  return (
    <span className="ed-xp-varkey">
      <input list={id} type="text" readOnly={ctx.readOnly} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Variable key" />
      <datalist id={id}>{vars.filter((v) => v.scope === scope || scope === "game").map((v) => <option key={`${v.scope}${v.key}`} value={v.key}>{`${v.scope} · ${v.type}${v.description ? ` — ${v.description}` : ""}`}</option>)}</datalist>
      {known ? <span className="muted small">{known.scope} · {known.type}</span> : value && <span className="ed-warn small">not declared anywhere yet</span>}
    </span>
  );
}

/** Text or $binding input with autocomplete of the bindings (and their fields) available here. */
export function BindingInput({ value, onChange, ctx, bindings, expected = "any", placeholder }: { value: string; onChange(v: string): void; ctx: FormContext; bindings?: BindingInfo[]; expected?: string; placeholder?: string }) {
  const all = bindings ?? visibleBindings(ctx);
  const anchor = useRef<HTMLInputElement>(null);
  const [open, setOpen] = usePopover();
  const m = /^\$([A-Za-z_]\w*)?((?:\.\w*)*)$/.exec(value);
  const parts = m ? [m[1] ?? "", ...m[2]!.split(".").slice(1)] : null;
  // Suggestions: bindings while typing the name, fields of the type after a dot.
  const sugg = useMemo(() => {
    if (!parts) return [];
    const q = parts[0]!.toLowerCase();
    if (parts.length === 1) return all.filter((b) => b.name.toLowerCase().includes(q) || (q.length > 2 && (b.description.toLowerCase().includes(q) || BINDING_ALIASES[q] === b.name))).map((b) => ({ insert: `$${b.name}`, name: `$${b.name}`, type: b.type, description: b.description, event: b.fromEvent }));
    const head = `$${parts.slice(0, -1).join(".")}`;
    const t = typeOfPath(head, all);
    const last = parts[parts.length - 1]!.toLowerCase();
    const fields: { name: string; type: string; description: string }[] = t ? fieldsOf(t) : [];
    // Values whose fields come from content rather than a type: variables and the event payload.
    const vars = (scope: string) => declaredVariables(ctx).filter((v) => v.scope === scope).map((v) => ({ name: v.key, type: v.type, description: v.description ?? `${scope} variable` }));
    if (/\.vars$/.test(head)) fields.push(...vars(head === "$state.vars" ? "game" : t === "piece" || /piece/i.test(head) ? "piece" : "player"));
    else if (head === "$event") fields.push({ name: "type", type: "string", description: "The event type." }, { name: "timing", type: "string", description: "before or after." }, ...all.filter((b) => b.fromEvent).map((b) => ({ name: b.name, type: b.type, description: b.description })));
    const seen = new Set<string>();
    return fields.filter((f) => !seen.has(f.name) && seen.add(f.name) && f.name.toLowerCase().includes(last)).map((f) => ({ insert: `${head}.${f.name}`, name: `.${f.name}`, type: f.type, description: f.description, event: false }));
  }, [value, all]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = m ? typeOfPath(value, all) : null;
  const unknownHead = m && m[1] && !all.some((b) => b.name === m[1]);
  const ctxName = ctx.context && CONTEXT_DOCS[ctx.context];
  return (
    <span className="ed-xp-binding">
      <input
        ref={anchor}
        className={`ed-value${unknownHead ? " warn" : ""}`}
        readOnly={ctx.readOnly}
        value={value}
        placeholder={placeholder ?? (expected === "any" ? "text, or $ for a binding" : `${expected} — type $ for bindings`)}
        onFocus={() => value.startsWith("$") && setOpen(true)}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(e.target.value.startsWith("$"));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && open && sugg[0]) {
            e.preventDefault();
            onChange(sugg[0].insert);
          }
        }}
        aria-label="Value or binding"
        spellCheck={false}
      />
      {t && <span className="ed-xp-type" title="Type of this binding">{t}</span>}
      {unknownHead && (
        <span className="ed-warn small" title="This name is not bound here; it would be null when evaluated">
          ${m![1]} is not available here
          {BINDING_ALIASES[m![1]!] && all.some((b) => b.name === BINDING_ALIASES[m![1]!]) && (
            <button className="ed-link" onClick={() => onChange(value.replace(/^\$\w+/, `$${BINDING_ALIASES[m![1]!]}`))}>use ${BINDING_ALIASES[m![1]!]}</button>
          )}
        </span>
      )}
      {!ctx.readOnly && !value.startsWith("$") && (
        <button className="ed-mini" title="Insert a binding" onClick={() => { onChange("$"); setOpen(true); anchor.current?.focus(); }}>$</button>
      )}
      <Popover anchor={anchor} open={open && !ctx.readOnly} onClose={() => setOpen(false)} width={420} role="listbox" label="Bindings">
        <div className="muted small">{parts && parts.length > 1 ? "Fields" : `Available ${ctxName ? `in ${ctxName}` : "here"}`}{expected !== "any" ? ` · expected ${expected}` : ""}</div>
        <div className="ed-pop-list">
          {sugg.length === 0 && <div className="muted small">{parts && parts.length > 1 ? `No known fields for ${`$${parts.slice(0, -1).join(".")}`} (${typeOfPath(`$${parts.slice(0, -1).join(".")}`, all) ?? "unknown"} value).` : "No matching bindings. Names are case-sensitive."}</div>}
          {sugg.map((s) => (
            <button key={s.insert} role="option" className="ed-opt" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(s.insert); if (fieldsOf(s.type).length === 0) setOpen(false); }}>
              <span className="ed-opt-head"><b>{s.name}</b>{s.event && <span className="chip small">event</span>}<code>{s.type}</code></span>
              {s.description && <span className="ed-opt-desc">{s.description}</span>}
            </button>
          ))}
        </div>
        <div className="muted small">Type “.” after a binding for its fields, e.g. $piece.moveCount.</div>
      </Popover>
    </span>
  );
}
