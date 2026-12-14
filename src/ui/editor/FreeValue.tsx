/**
 * Visual editor for values whose shape the schema leaves open (variable values, parameter
 * defaults, patches with custom keys, `let` bindings, literal values …). Every JSON value can be
 * built — text, number, yes/no, nothing, lists and objects with any keys, expressions — and the
 * raw JSON stays one click away, so nothing that JSON allows is lost.
 */
import { useState } from "react";
import type { JsonObject, JsonValue } from "../../core/json.js";
import { ExpressionEditor } from "./ExpressionEditor.js";
import { JsonField, NumberInput, childPointer, type FormContext } from "./form.js";

export type FreeKind = "text" | "number" | "boolean" | "nothing" | "list" | "object" | "expression" | "json";

const isObj = (v: unknown): v is JsonObject => !!v && typeof v === "object" && !Array.isArray(v);

/** What kind of value this is (expressions only when the place accepts them). */
export function kindOf(v: unknown, expressions: boolean): FreeKind {
  if (v === null || v === undefined) return "nothing";
  if (typeof v === "boolean") return "boolean";
  if (typeof v === "number") return "number";
  if (typeof v === "string") return expressions && v.startsWith("$") ? "expression" : "text";
  if (Array.isArray(v)) return "list";
  if (isObj(v) && expressions && typeof v.op === "string") return "expression";
  return "object";
}

const LABELS: Record<FreeKind, string> = { text: "text", number: "number", boolean: "yes / no", nothing: "nothing (null)", list: "list", object: "object (keys → values)", expression: "computed (expression)", json: "JSON" };

const convert = (v: unknown, to: FreeKind): JsonValue => {
  switch (to) {
    case "text": return typeof v === "string" ? v : v == null ? "" : typeof v === "object" ? "" : String(v);
    case "number": return typeof v === "number" ? v : Number.isFinite(Number(v)) && v !== "" && v != null && typeof v !== "object" ? Number(v) : 0;
    case "boolean": return v === true;
    case "nothing": return null;
    case "list": return Array.isArray(v) ? (v as JsonValue[]) : v == null || v === "" ? [] : [v as JsonValue];
    case "object": return isObj(v) && typeof v.op !== "string" ? v : {};
    case "expression": return typeof v === "string" && v.startsWith("$") ? v : isObj(v) && typeof v.op === "string" ? v : { op: "literal", value: (v ?? null) as JsonValue };
    case "json": return (v ?? null) as JsonValue;
  }
};

export function FreeValue({
  value, onChange, ctx, expressions = true, type = "any", depth = 0, label = "value", kinds,
}: {
  value: unknown; onChange(v: JsonValue): void; ctx: FormContext; expressions?: boolean; type?: string; depth?: number; label?: string;
  /** Restrict the kinds offered (e.g. only expressions and lists). */
  kinds?: FreeKind[];
}) {
  const [raw, setRaw] = useState(false);
  const ro = ctx.readOnly;
  const k = raw ? "json" : kindOf(value, expressions);
  const offered = (kinds ?? (["text", "number", "boolean", "nothing", "list", "object", ...(expressions ? ["expression"] : []), "json"] as FreeKind[])).filter((x) => x !== k).concat(k);
  const order: FreeKind[] = ["text", "number", "boolean", "nothing", "list", "object", "expression", "json"];
  return (
    <div className={`ed-free depth-${Math.min(depth, 3)}`} data-testid={`free-${label}`}>
      <select
        className="ed-shape"
        disabled={ro}
        aria-label={`${label} kind`}
        value={k}
        onChange={(e) => {
          const to = e.target.value as FreeKind;
          if (to === "json") return setRaw(true);
          setRaw(false);
          onChange(convert(value, to));
        }}
      >
        {order.filter((x) => offered.includes(x)).map((x) => <option key={x} value={x}>{LABELS[x]}</option>)}
      </select>
      <FreeBody kind={k} value={value} onChange={onChange} ctx={ctx} expressions={expressions} type={type} depth={depth} label={label} />
    </div>
  );
}

function FreeBody({ kind, value, onChange, ctx, expressions, type, depth, label }: { kind: FreeKind; value: unknown; onChange(v: JsonValue): void; ctx: FormContext; expressions: boolean; type: string; depth: number; label: string }) {
  const ro = ctx.readOnly;
  switch (kind) {
    case "text": return <input type="text" readOnly={ro} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} aria-label={label} />;
    case "number": return <NumberInput value={typeof value === "number" ? value : undefined} integer={false} readOnly={ro} onChange={onChange} />;
    case "boolean":
      return (
        <label className="switch">
          <input type="checkbox" disabled={ro} checked={value === true} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
          <span className="track" />
        </label>
      );
    case "nothing": return <span className="muted small">null</span>;
    case "expression": return <ExpressionEditor value={value} onChange={onChange} ctx={ctx} type={type} depth={depth + 1} label={label} />;
    case "json": return <JsonField value={(value ?? null) as JsonValue} onChange={onChange} ctx={ctx} />;
    case "list": {
      const list = Array.isArray(value) ? (value as JsonValue[]) : [];
      return (
        <div className="ed-free-items">
          {list.map((x, i) => (
            <div key={i} className="ed-free-item">
              <span className="muted small">{i + 1}</span>
              <FreeValue value={x} onChange={(n) => onChange(list.map((y, j) => (j === i ? n : y)))} ctx={{ ...ctx, pointer: childPointer(ctx, i) }} expressions={expressions} depth={depth + 1} label={`${label} ${i + 1}`} />
              {!ro && <button className="ed-mini danger" aria-label={`Remove ${label} ${i + 1}`} onClick={() => onChange(list.filter((_, j) => j !== i))}>✕</button>}
            </div>
          ))}
          {!ro && <button className="btn-ghost btn-sm" onClick={() => onChange([...list, list.length ? structuredClone(list[list.length - 1]!) : ""])}>＋ Add item</button>}
        </div>
      );
    }
    case "object": return <KeyValueEditor value={isObj(value) ? value : {}} onChange={onChange} ctx={ctx} expressions={expressions} depth={depth} label={label} />;
  }
}

/**
 * Keys → values with free keys (renaming keeps the order). `valueEditor` customises the values
 * (e.g. `let` bindings are expressions that may use the earlier names).
 */
export function KeyValueEditor({
  value, onChange, ctx, expressions = true, depth = 0, label = "value", keyLabel = "key", valueEditor, newValue = "",
}: {
  value: JsonObject; onChange(v: JsonObject): void; ctx: FormContext; expressions?: boolean; depth?: number; label?: string; keyLabel?: string;
  valueEditor?(key: string, v: JsonValue, set: (n: JsonValue) => void, index: number): React.ReactNode;
  newValue?: JsonValue;
}) {
  const ro = ctx.readOnly;
  const entries = Object.entries(value);
  const rebuild = (fn: (e: [string, JsonValue][]) => [string, JsonValue][]) => onChange(Object.fromEntries(fn(entries.map(([k, v]) => [k, v as JsonValue]))));
  const fresh = () => {
    let i = entries.length + 1;
    while (`${keyLabel}${i}` in value) i++;
    return `${keyLabel}${i}`;
  };
  return (
    <div className="ed-kv" data-testid={`kv-${label}`}>
      {entries.map(([k, v], i) => (
        <div key={i} className="ed-kv-row">
          <KeyInput value={k} taken={entries.map(([x]) => x).filter((x) => x !== k)} readOnly={ro} label={`${label} ${keyLabel} ${i + 1}`} onChange={(nk) => rebuild((e) => e.map(([x, y], j) => (j === i ? [nk, y] : [x, y])))} />
          <span className="ed-kv-arrow">→</span>
          <div className="ed-kv-value">
            {valueEditor
              ? valueEditor(k, v as JsonValue, (n) => rebuild((e) => e.map(([x, y], j) => (j === i ? [x, n] : [x, y]))), i)
              : <FreeValue value={v} onChange={(n) => rebuild((e) => e.map(([x, y], j) => (j === i ? [x, n] : [x, y])))} ctx={{ ...ctx, pointer: childPointer(ctx, k) }} expressions={expressions} depth={depth + 1} label={k} />}
          </div>
          {!ro && <button className="ed-mini danger" aria-label={`Remove ${k}`} onClick={() => rebuild((e) => e.filter((_, j) => j !== i))}>✕</button>}
        </div>
      ))}
      {!ro && <button className="btn-ghost btn-sm" data-testid={`kv-add-${label}`} onClick={() => onChange({ ...value, [fresh()]: structuredClone(newValue) })}>＋ Add {keyLabel}</button>}
    </div>
  );
}

/** A key, committed on blur so typing does not reorder or merge entries mid-word. */
function KeyInput({ value, taken, readOnly, label, onChange }: { value: string; taken: string[]; readOnly: boolean; label: string; onChange(v: string): void }) {
  const [draft, setDraft] = useState(value);
  const bad = draft.trim() === "" ? "A key is needed" : taken.includes(draft) ? "This key is already used" : null;
  return (
    <span className="ed-kv-key">
      <input
        type="text"
        className="mono"
        readOnly={readOnly}
        value={draft}
        aria-label={label}
        aria-invalid={!!bad}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => (bad ? setDraft(value) : draft !== value && onChange(draft))}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
      {bad && draft !== value ? <span className="ed-error small">{bad}</span> : null}
    </span>
  );
}
