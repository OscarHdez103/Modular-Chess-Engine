/**
 * Schema-driven visual editing (spec §31): every definition kind gets a form generated from its
 * JSON Schema (TypeBox), with widgets for references, icons, colours, primitives and expressions.
 *
 * Lossless: the form edits a copy of the parsed JSON and only touches the paths the user changes.
 * Optional fields are added explicitly ("+ Add"), defaults are never written, and fields the schema
 * does not know are shown and kept as they are.
 */
import { GlyphPicker } from "./GlyphEditor.js";
import { suggestable } from "./hidden-packs.js";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Popover, usePopover } from "./Popover.js";
import { ErrorBoundary } from "../ErrorBoundary.js";
import { adaptExample, exampleOfSchema, fullSchemaExample, minimalSchemaExample } from "./examples.js";
import { childScope, sequentialScope, type ScopeNames } from "../../content/scopes.js";
import type { ContentExtensions } from "../../content/extensions.js";
import type { ContentRegistry } from "../../content/registry.js";
import type { DefinitionKind } from "../../core/ids.js";
import type { JsonObject, JsonValue } from "../../core/json.js";
import { DefIcon } from "../DefIcon.js";
import { singular } from "./names.js";
import { ConditionBuilder } from "./LogicEditors.js";
import { AssetBrowser, toBase64 } from "./AssetBrowser.js";
import type { EditorWorkspace } from "./workspace.js";
import type { OperatorSpec } from "../../expressions/registry.js";
import { ExpressionEditor, visibleBindings } from "./ExpressionEditor.js";
import { TypePicker, findUsages, type TypeOption } from "./TypePicker.js";
import { describeAction, describeDefinition, type BindingInfo } from "./logic.js";
import { FreeValue } from "./FreeValue.js";

type Schema = Record<string, unknown> & {
  type?: string | string[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  anyOf?: Schema[];
  oneOf?: Schema[];
  enum?: unknown[];
  const?: unknown;
  description?: string;
  title?: string;
  default?: unknown;
  minimum?: number;
  maximum?: number;
  patternProperties?: Record<string, Schema>;
  additionalProperties?: boolean | Schema;
};

export interface FormContext {
  registry: ContentRegistry;
  ext: ContentExtensions;
  lookup: (id: string) => unknown;
  readOnly: boolean;
  openDefinition(id: string): void;
  /** Ids defined in unsaved documents (offered in reference pickers too). */
  extraIds?: { id: string; kind: string; name: string }[];
  /** Condition primitives (for the visual condition builder). */
  conditions?: { type: string; category: string; description: string; schema: Record<string, unknown> }[];
  /** The workspace and the open document (asset browser, imports). */
  ws?: EditorWorkspace;
  packId?: string;
  file?: string;
  /** Expression operators (for the visual expression builder). */
  operators?: OperatorSpec[];
  /** Evaluation context of the field being edited (x-context), e.g. "condition", "action", "movement". */
  context?: string;
  /** Payload of the trigger's event (bound at the top level inside the trigger). */
  eventPayload?: Record<string, string>;
  /** Precomputed bindings (overrides context). */
  bindings?: BindingInfo[];
  /** Extra names bound by an enclosing block (forEach/map/filter variables, parameters). */
  localBindings?: BindingInfo[];
  /** JSON pointer of the value being edited (search reveals and highlights by pointer). */
  pointer?: string;
  /** A pointer to reveal: collapsed blocks on its path open. */
  reveal?: string | null;
}

/** Context with names a block introduces (forEach `as`, `let`, …) added to the local bindings. */
export function withNames(ctx: FormContext, names: ScopeNames | null, why = "introduced by the enclosing block"): FormContext {
  if (!names || !Object.keys(names).length) return ctx;
  const add: BindingInfo[] = Object.entries(names).map(([name, type]) => ({ name, type, description: name === "index" ? "Position of the current element (0-based)." : `Local name ${why}.` }));
  return { ...ctx, localBindings: [...add, ...(ctx.localBindings ?? []).filter((b) => !(b.name in names))] };
}

/** Pointer of a child value. */
export const childPointer = (ctx: FormContext, key: string | number) => `${ctx.pointer ?? ""}/${String(key).replace(/~/g, "~0").replace(/\//g, "~1")}`;
/** Whether a block at `pointer` must be open to show the search result. */
export const revealsInside = (ctx: FormContext, pointer: string | undefined) => !!ctx.reveal && pointer !== undefined && (ctx.reveal === pointer || ctx.reveal.startsWith(`${pointer}/`));

/** Metadata shown first, in the "General" card. */
export const GENERAL = ["name", "description", "icon", "author", "tags", "id", "extends", "comment", "schemaVersion"];

const literalOptions = (s: Schema): unknown[] | null => {
  if (s.enum) return s.enum;
  const alts = s.anyOf ?? s.oneOf;
  if (alts?.length && alts.every((a) => "const" in a)) return alts.map((a) => a.const);
  return null;
};
const typeOf = (s: Schema): string | undefined => (Array.isArray(s.type) ? s.type.find((t) => t !== "null") : s.type);
const isRecord = (s: Schema) => typeOf(s) === "object" && !s.properties && (s.patternProperties || (typeof s.additionalProperties === "object" && s.additionalProperties));
const recordValueSchema = (s: Schema): Schema => (s.patternProperties ? Object.values(s.patternProperties)[0]! : (s.additionalProperties as Schema));
const label = (key: string) => key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const isObj = (v: unknown): v is JsonObject => !!v && typeof v === "object" && !Array.isArray(v);

/** Empty value for a newly added field (the schema default when there is one). */
export function initialValue(s: Schema): JsonValue {
  if (s.default !== undefined) return structuredClone(s.default) as JsonValue;
  const lit = literalOptions(s);
  if (lit?.length) return lit[0] as JsonValue;
  if (s["x-primitive"]) return { type: "" };
  if (s["x-condition"]) return true;
  if (s["x-expression"] !== undefined) {
    const t = String(s["x-expression"]);
    return /^(integer|number)/.test(t) ? 0 : t.startsWith("boolean") ? true : t.startsWith("list") ? [] : null;
  }
  switch (typeOf(s)) {
    case "string":
      return "";
    case "number":
    case "integer":
      return s.minimum ?? 0;
    case "boolean":
      return false;
    case "array":
      return [];
    case "object": {
      const o: JsonObject = {};
      for (const r of s.required ?? []) if (s.properties?.[r]) o[r] = initialValue(s.properties[r]!);
      return o;
    }
  }
  return "";
}

// ───────────────────────────── object forms ─────────────────────────────

export function ObjectFields({ schema, value, onChange, ctx, skip = [], depth = 0 }: { schema: Schema; value: JsonObject; onChange(v: JsonObject): void; ctx: FormContext; skip?: string[]; depth?: number }) {
  const props = schema.properties ?? {};
  const required = new Set(schema.required ?? []);
  const keys = Object.keys(props).filter((k) => !skip.includes(k) && !(props[k]!["x-editor"] as { hidden?: boolean } | undefined)?.hidden);
  // Pinned fields are always offered (common choices, e.g. a piece's shape or image), set or not.
  const pinned = (k: string) => !!(props[k]!["x-editor"] as { pinned?: boolean } | undefined)?.pinned;
  const shown = keys.filter((k) => required.has(k) || value[k] !== undefined || pinned(k));
  const addable = keys.filter((k) => !shown.includes(k));
  const unknown = Object.keys(value).filter((k) => !props[k] && !skip.includes(k));
  const set = (k: string, v: JsonValue | undefined) => {
    const next = { ...value };
    if (v === undefined) delete next[k];
    else next[k] = v;
    onChange(next);
  };
  return (
    <div className="ed-fields">
      {shown.map((k) => (
        <FieldRow key={k} name={k} schema={props[k]!} required={required.has(k)} ctx={ctx} pointer={childPointer(ctx, k)} onRemove={required.has(k) || ctx.readOnly || value[k] === undefined ? undefined : () => set(k, undefined)} onExample={ctx.readOnly ? undefined : (v) => set(k, v)}>
          <Field schema={props[k]!} name={k} value={value[k]} onChange={(v) => set(k, v)} ctx={{ ...withNames(ctx, childScope(value, k), `by this ${String(value.type ?? "block")}`), pointer: childPointer(ctx, k) }} depth={depth + 1} />
        </FieldRow>
      ))}
      {unknown.map((k) => (
        <FieldRow key={k} name={k} schema={{ description: "Not part of this definition kind's schema: kept as it is." }} ctx={ctx} pointer={childPointer(ctx, k)} unknown onRemove={ctx.readOnly ? undefined : () => set(k, undefined)}>
          <FreeValue value={value[k]} onChange={(v) => set(k, v)} ctx={{ ...ctx, pointer: childPointer(ctx, k) }} expressions={false} label={k} />
        </FieldRow>
      ))}
      {addable.length > 0 && !ctx.readOnly && <AddField options={addable.map((k) => ({ key: k, schema: props[k]! }))} onAdd={(k) => set(k, initialValue(props[k]!))} />}
    </div>
  );
}

function AddField({ options, onAdd }: { options: { key: string; schema: Schema }[]; onAdd(k: string): void }) {
  return (
    <select className="ed-add" aria-label="Add a field" value="" onChange={(e) => e.target.value && onAdd(e.target.value)}>
      <option value="">＋ Add field…</option>
      {options.map((o) => (
        <option key={o.key} value={o.key} title={String(o.schema.description ?? "")}>
          {label(o.key)}
          {o.schema.description ? ` — ${String(o.schema.description).slice(0, 70)}` : ""}
        </option>
      ))}
    </select>
  );
}

/** Example values shown beside a field: its schema's own examples, else one built from its type. */
function fieldExamples(name: string, schema: Schema): unknown[] {
  const own = schema.examples as unknown[] | undefined;
  if (Array.isArray(own) && own.length) return own.slice(0, 3);
  if (schema["x-expression"] === undefined && !schema["x-primitive"] && !schema["x-condition"]) return [];
  const v = exampleOfSchema(schema, name);
  return v === undefined ? [] : [v];
}

function FieldRow({ name, schema, required, children, onRemove, unknown, pointer, onExample, ctx }: { name: string; schema: Schema; required?: boolean; children: ReactNode; ctx: FormContext; onRemove?: () => void; unknown?: boolean; pointer?: string; onExample?: (v: JsonValue) => void }) {
  const t = typeOf(schema);
  const wide = (t === "object" || t === "array" || !!schema["x-primitive"] || isRecord(schema)) && !schema["x-ref"];
  const egs = unknown ? [] : fieldExamples(name, schema).map((x) => (schema["x-context"] ? x : adaptExample(x, visibleBindings(ctx).map((b) => b.name))));
  return (
    <div className={`ed-row${wide ? " wide" : ""}${unknown ? " unknown" : ""}`} data-field={name} data-pointer={pointer}>
      <div className="ed-label">
        <span title={String(schema.description ?? "")}>
          {label(name)}
          {required ? <span className="req" title="Required">*</span> : null}
        </span>
        {onRemove && (
          <button className="ed-x" title={`Remove ${label(name)} (the default applies)`} aria-label={`Remove ${name}`} onClick={onRemove}>
            ✕
          </button>
        )}
      </div>
      <div className="ed-control">
        <ErrorBoundary label={`The field “${name}”`} compact>{children}</ErrorBoundary>
        {schema.description && !wide ? <div className="ed-help">{String(schema.description)}</div> : null}
        {schema.description && wide ? <div className="ed-help top">{String(schema.description)}</div> : null}
        {egs.length > 0 && (
          <div className="ed-help ed-param-eg" data-testid={`field-eg-${name}`}>
            e.g.{" "}
            {egs.map((x, i) => onExample ? (
              <button key={i} className="chip eg" title="Use this example (replaces the value)" onClick={() => onExample(structuredClone(x) as JsonValue)}><code>{JSON.stringify(x)}</code></button>
            ) : <code key={i}>{JSON.stringify(x)} </code>)}
          </div>
        )}
      </div>
    </div>
  );
}

// ───────────────────────────── fields ─────────────────────────────

export function Field({ schema, name, value, onChange, ctx: outer, depth = 0 }: { schema: Schema; name: string; value: unknown; onChange(v: JsonValue | undefined): void; ctx: FormContext; depth?: number }) {
  const xc = schema["x-context"] as string | undefined;
  const ctx = xc && xc !== outer.context ? { ...outer, context: xc, bindings: undefined } : outer;
  const ro = ctx.readOnly;
  const ref = schema["x-ref"] as { kind: string } | undefined;
  if (schema["x-glyph"]) return <GlyphPicker value={value} onChange={(v) => onChange(v)} ctx={ctx} />;
  if (schema["x-glyph-markup"]) return <textarea className="mono ed-markup" rows={4} readOnly={ro} value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value || undefined)} spellCheck={false} />;
  if (ref?.kind === "asset" && ctx.ws) return <AssetPicker value={typeof value === "string" ? value : ""} onChange={onChange} ctx={ctx} />;
  if (ref) return <RefPicker kind={ref.kind} value={typeof value === "string" ? value : ""} onChange={onChange} ctx={ctx} />;
  if (schema["x-condition"]) return <ConditionBuilder value={value} onChange={onChange} ctx={ctx} />;
  if (name === "file" && ctx.ws && ctx.packId && ctx.file?.includes("asset")) return <AssetFileField value={typeof value === "string" ? value : ""} onChange={onChange} ctx={ctx} />;
  if (schema["x-icon"] || name === "icon") return <IconPicker value={typeof value === "string" ? value : ""} onChange={(v) => onChange(v || undefined)} ctx={ctx} />;
  if (schema["x-primitive"]) return <PrimitiveField category={String(schema["x-primitive"])} value={value} onChange={onChange} ctx={ctx} depth={depth} />;
  if (schema["x-condition-body"]) return <ConditionBuilder value={value} onChange={onChange} ctx={{ ...ctx, context: ctx.context ?? "condition" }} />;
  if (schema["x-patch-of"]) return <PatchField category={String(schema["x-patch-of"])} value={isObj(value) ? value : {}} onChange={onChange} ctx={ctx} depth={depth} />;
  if (schema["x-primitive-inline"]) return <InlinePrimitiveRef category={String(schema["x-primitive-inline"])} value={value} onChange={onChange} ctx={ctx} depth={depth} />;
  if (Array.isArray(schema.items) && typeOf(schema) === "array") return <TupleField items={schema.items as Schema[]} value={Array.isArray(value) ? value : []} onChange={onChange} ctx={ctx} name={name} depth={depth} />;
  if (schema["x-expression-body"]) return <ExpressionEditor value={value} onChange={onChange} ctx={ctx} type="any" label={name} />;
  if (schema["x-expression"] !== undefined && Array.isArray(schema["x-literals"]) && schema["x-literal-choice"])
    return <LiteralOrExpression literals={schema["x-literals"] as string[]} value={value} onChange={onChange} ctx={ctx} type={String(schema["x-expression"] || "any")} name={name} />;
  if (schema["x-expression"] !== undefined) return <ExpressionEditor value={value} onChange={onChange} ctx={ctx} type={String(schema["x-expression"] || "any")} label={name} />;
  if (schema.title === "Variable declaration") return <VariableDeclField schema={schema} value={isObj(value) ? value : {}} onChange={onChange} ctx={ctx} depth={depth} />;
  const lit = literalOptions(schema);
  if (lit) {
    // Literal alternatives may carry a title and description (shown as the option and below it).
    const info = (o: unknown) => ((schema.anyOf ?? schema.oneOf ?? []) as Schema[]).find((a) => a.const === o) as (Schema & { title?: string }) | undefined;
    const cur = value ?? schema.default ?? lit[0];
    const desc = info(cur)?.description;
    return (
      <span className="ed-lit">
        <select disabled={ro} value={JSON.stringify(cur)} onChange={(e) => onChange(JSON.parse(e.target.value) as JsonValue)} aria-label={name}>
          {lit.map((o) => (
            <option key={JSON.stringify(o)} value={JSON.stringify(o)} title={info(o)?.description as string | undefined}>
              {info(o)?.title ? `${String(info(o)!.title)}` : String(o)}
            </option>
          ))}
        </select>
        {desc ? <span className="ed-help inline">{String(desc)}</span> : null}
      </span>
    );
  }
  const alts = schema.anyOf ?? schema.oneOf;
  if (alts?.length) return <UnionField alts={alts} name={name} value={value} onChange={onChange} ctx={ctx} depth={depth} />;
  const t = typeOf(schema);
  if (t === "boolean")
    return (
      <label className="switch">
        <input type="checkbox" disabled={ro} checked={value === true} onChange={(e) => onChange(e.target.checked)} />
        <span className="track" />
      </label>
    );
  if (t === "number" || t === "integer")
    return <NumberInput value={typeof value === "number" ? value : undefined} integer={t === "integer"} min={schema.minimum} max={schema.maximum} readOnly={ro} onChange={onChange} />;
  if (t === "string") {
    if (/colou?r|fill|outline|detail|tint/i.test(name) || schema.format === "color" || schema["x-color"]) return <ColorField value={typeof value === "string" ? value : ""} onChange={onChange} readOnly={ro} />;
    if (name === "description" || name === "comment" || (typeof value === "string" && value.length > 70))
      return <textarea rows={Math.min(8, Math.max(2, String(value ?? "").length / 60 + 1))} readOnly={ro} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
    return <input type="text" readOnly={ro} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
  }
  if (t === "array" && schema.items) return <ArrayField items={schema.items} name={name} value={Array.isArray(value) ? (value as JsonValue[]) : []} onChange={onChange} ctx={ctx} depth={depth} />;
  if (t === "null") return <span className="muted small">none</span>;
  if (t === "object" && isRecord(schema)) return <RecordField valueSchema={recordValueSchema(schema)} value={isObj(value) ? value : {}} onChange={onChange} ctx={ctx} depth={depth} />;
  if (t === "object" && schema.properties) {
    return (
      <div className={`ed-object depth-${Math.min(depth, 3)}`}>
        <ObjectFields schema={schema} value={isObj(value) ? value : {}} onChange={onChange} ctx={ctx} depth={depth} />
      </div>
    );
  }
  // Open-ended values (any JSON): built visually, with raw JSON one choice away.
  return <FreeValue value={value} onChange={onChange} ctx={ctx} expressions={!!schema["x-free-expressions"]} label={name} depth={depth} />;
}

/** Fixed-length lists such as coordinates [x, y]. */
function TupleField({ items, value, onChange, ctx, name, depth }: { items: Schema[]; value: unknown[]; onChange(v: JsonValue[]): void; ctx: FormContext; name: string; depth: number }) {
  return (
    <span className="ed-tuple">
      {items.map((it, i) => (
        <Field key={i} schema={it} name={`${name} ${i + 1}`} value={value[i]} onChange={(v) => onChange(items.map((_, j) => (j === i ? (v ?? null) : ((value[j] ?? initialValue(items[j]!)) as JsonValue))))} ctx={ctx} depth={depth + 1} />
      ))}
    </span>
  );
}

/**
 * A patch of another primitive (modifyMovement / amend `set`): the fields of every type of that
 * category can be added; keys outside them are kept and edited as free values.
 */
function PatchField({ category, value, onChange, ctx, depth }: { category: string; value: JsonObject; onChange(v: JsonValue): void; ctx: FormContext; depth: number }) {
  const schema = useMemo(() => patchSchema(ctx.ext, category), [ctx.ext, category]);
  const [custom, setCustom] = useState("");
  return (
    <div className={`ed-object depth-${Math.min(depth, 3)}`} data-testid={`patch-${category}`}>
      <ObjectFields schema={schema} value={value} onChange={onChange} ctx={ctx} depth={depth} />
      {!ctx.readOnly && (
        <span className="ed-patch-custom">
          <input type="text" className="mono" placeholder="custom key" value={custom} aria-label="Custom key" onChange={(e) => setCustom(e.target.value)} />
          <button className="btn-ghost btn-sm" disabled={!custom.trim() || custom in value} onClick={() => { onChange({ ...value, [custom.trim()]: "" }); setCustom(""); }}>＋ Add key</button>
        </span>
      )}
    </div>
  );
}

/** Every property of every primitive of a category (patches may set any of them). */
export function patchSchema(ext: ContentExtensions, category: string): Schema {
  const props: Record<string, Schema> = {};
  const owners: Record<string, string[]> = {};
  for (const p of ext.primitiveTypes(category)) {
    for (const [k, v] of Object.entries(((p.schema as Schema).properties ?? {}) as Record<string, Schema>)) {
      if (k === "type" || k === "id" || k === "key") continue;
      (owners[k] ??= []).push(p.type);
      props[k] ??= v;
    }
  }
  for (const [k, v] of Object.entries(props)) props[k] = { ...v, description: `${String(v.description ?? "")}${v.description ? " " : ""}(${category === "rule" ? "entries" : "rules"}: ${owners[k]!.slice(0, 6).join(", ")}${owners[k]!.length > 6 ? ", …" : ""})` };
  return { type: "object", properties: props };
}

/** A named reference or an inline primitive (e.g. a region inside a region union). */
function InlinePrimitiveRef({ category, value, onChange, ctx, depth }: { category: string; value: unknown; onChange(v: JsonValue | undefined): void; ctx: FormContext; depth: number }) {
  const inline = isObj(value);
  return (
    <div className="ed-union">
      <select className="ed-shape" disabled={ctx.readOnly} value={inline ? "inline" : "name"} aria-label={`${category} shape`} onChange={(e) => onChange(e.target.value === "inline" ? { type: ctx.ext.primitiveTypes(category)[0]?.type ?? "cells" } : "")}>
        <option value="name">by name</option>
        <option value="inline">defined here</option>
      </select>
      {inline ? <PrimitiveField category={category} value={value} onChange={onChange} ctx={ctx} depth={depth + 1} /> : <input type="text" readOnly={ctx.readOnly} value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value)} aria-label={`${category} name`} />}
    </div>
  );
}

/** A choice among named values, or "Computed" for an expression (e.g. a capture's reserveAs). */
function LiteralOrExpression({ literals, value, onChange, ctx, type, name }: { literals: string[]; value: unknown; onChange(v: JsonValue | undefined): void; ctx: FormContext; type: string; name: string }) {
  const computed = value !== undefined && !literals.includes(value as string);
  return (
    <span className="ed-literal-expr">
      <select
        disabled={ctx.readOnly}
        data-testid={`literal-choice-${name}`}
        value={computed ? "__expr" : String(value ?? literals[0])}
        onChange={(e) => onChange(e.target.value === "__expr" ? { op: "if", condition: true, then: null, else: null } : e.target.value)}
      >
        {literals.map((l) => (
          <option key={l} value={l}>
            {l}
          </option>
        ))}
        <option value="__expr">computed…</option>
      </select>
      {computed ? <ExpressionEditor value={value} onChange={onChange} ctx={ctx} type={type} label={name} /> : null}
    </span>
  );
}

export function NumberInput({ value, integer, min, max, readOnly, onChange }: { value: number | undefined; integer: boolean; min?: number; max?: number; readOnly: boolean; onChange(v: number): void }) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  useEffect(() => setText(value === undefined ? "" : String(value)), [value]);
  return (
    <input
      type="number"
      className="num"
      readOnly={readOnly}
      step={integer ? 1 : "any"}
      min={min}
      max={max}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value !== "" && Number.isFinite(n)) onChange(integer ? Math.round(n) : n);
      }}
    />
  );
}

function ColorField({ value, onChange, readOnly }: { value: string; onChange(v: string): void; readOnly: boolean }) {
  const hex = /^#[0-9a-f]{6}$/i.test(value) ? value : "#888888";
  return (
    <span className="ed-color">
      <input type="color" disabled={readOnly} value={hex} onChange={(e) => onChange(e.target.value)} aria-label="Pick colour" />
      <input type="text" readOnly={readOnly} value={value} placeholder="#rrggbb or CSS colour" onChange={(e) => onChange(e.target.value)} />
    </span>
  );
}

/** Union of shapes (e.g. a number or an object): choose the shape, then edit it. */
function UnionField({ alts, name, value, onChange, ctx, depth }: { alts: Schema[]; name: string; value: unknown; onChange(v: JsonValue | undefined): void; ctx: FormContext; depth: number }) {
  const match = (a: Schema) => {
    const t = typeOf(a);
    if ("const" in a) return value === a.const;
    if (t === "array") return Array.isArray(value);
    if (t === "object") return isObj(value);
    if (t === "integer" || t === "number") return typeof value === "number";
    if (t === "string") return typeof value === "string";
    if (t === "boolean") return typeof value === "boolean";
    return false;
  };
  const idx = Math.max(0, alts.findIndex(match));
  const names = alts.map((a, i) => String(a.title ?? ("const" in a ? String(a.const) : typeOf(a) ?? `option ${i + 1}`)));
  return (
    <div className="ed-union">
      {alts.length > 1 && (
        <select className="ed-shape" disabled={ctx.readOnly} value={idx} onChange={(e) => onChange(initialValue(alts[Number(e.target.value)]!))} aria-label={`${name} shape`}>
          {names.map((n, i) => (
            <option key={i} value={i}>
              {n}
            </option>
          ))}
        </select>
      )}
      <Field schema={alts[idx]!} name={name} value={value} onChange={onChange} ctx={ctx} depth={depth} />
    </div>
  );
}

function ArrayField({ items, name, value, onChange, ctx, depth }: { items: Schema; name: string; value: JsonValue[]; onChange(v: JsonValue[]): void; ctx: FormContext; depth: number }) {
  const ro = ctx.readOnly;
  const ref = items["x-ref"] as { kind: string } | undefined;
  const move = (i: number, d: number) => {
    const n = [...value];
    const [x] = n.splice(i, 1);
    n.splice(i + d, 0, x!);
    onChange(n);
  };
  if (ref) {
    // List of references: chips with icons, reorder by arrows, add from a picker.
    return (
      <div className="ed-chips">
        {value.map((v, i) => (
          <span key={`${String(v)}${i}`} className="ed-chip">
            <DefIcon icon={(ctx.lookup(String(v)) as { icon?: string } | undefined)?.icon} lookup={ctx.lookup} size={16} />
            <button className="link" title={`Open ${String(v)}`} onClick={() => ctx.openDefinition(String(v))}>
              {nameOf(ctx, String(v))}
            </button>
            {!ro && i > 0 && <button className="ed-mini" aria-label="Move up" onClick={() => move(i, -1)}>‹</button>}
            {!ro && i < value.length - 1 && <button className="ed-mini" aria-label="Move down" onClick={() => move(i, 1)}>›</button>}
            {!ro && <button className="ed-mini" aria-label={`Remove ${String(v)}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>✕</button>}
          </span>
        ))}
        {!ro && <RefPicker kind={ref.kind} value="" placeholder="＋ Add…" exclude={value.map(String)} onChange={(v) => v && onChange([...value, v])} ctx={ctx} />}
      </div>
    );
  }
  const t = typeOf(items);
  if (t === "string" && !literalOptions(items) && !items["x-expression"]) {
    return <TagInput value={value.map(String)} onChange={onChange} readOnly={ro} />;
  }
  return (
    <div className="ed-list">
      {value.map((v, i) => (
        <div key={i} className={`ed-item depth-${Math.min(depth, 3)}`} data-pointer={childPointer(ctx, i)}>
          <div className="ed-item-head">
            <span className="muted ed-item-title" title={items["x-primitive"] === "action" ? describeAction(v, ctx.lookup) : undefined}>{items["x-primitive"] === "action" ? `${i + 1}. ${describeAction(v, ctx.lookup)}` : itemTitle(v, i)}</span>
            {!ro && (
              <span className="ed-item-tools">
                <button className="ed-mini" disabled={i === 0} aria-label="Move up" onClick={() => move(i, -1)}>▲</button>
                <button className="ed-mini" disabled={i === value.length - 1} aria-label="Move down" onClick={() => move(i, 1)}>▼</button>
                <button className="ed-mini" aria-label="Duplicate" onClick={() => onChange([...value.slice(0, i + 1), structuredClone(v), ...value.slice(i + 1)])}>⧉</button>
                <button className="ed-mini danger" aria-label="Remove" onClick={() => onChange(value.filter((_, j) => j !== i))}>✕</button>
              </span>
            )}
          </div>
          <Field schema={items} name={name} value={v} onChange={(nv) => onChange(value.map((x, j) => (j === i ? (nv as JsonValue) : x)))} ctx={{ ...withNames(ctx, value.slice(0, i).reduce<ScopeNames | null>((acc, x) => { const s = sequentialScope(x); return s ? { ...(acc ?? {}), ...s } : acc; }, null), "by an earlier action of this list"), pointer: childPointer(ctx, i) }} depth={depth} />
        </div>
      ))}
      {!ro && (
        <button className="btn-secondary btn-sm ed-add-item" onClick={() => onChange([...value, initialValue(items)])}>
          ＋ Add {singular(label(name)).toLowerCase()}
        </button>
      )}
    </div>
  );
}

const itemTitle = (v: unknown, i: number) => {
  if (isObj(v)) return `${i + 1}. ${String(v.name ?? v.label ?? v.type ?? v.key ?? v.id ?? "")}`;
  return `${i + 1}.`;
};

function TagInput({ value, onChange, readOnly }: { value: string[]; onChange(v: string[]): void; readOnly: boolean }) {
  const [text, setText] = useState("");
  const add = () => {
    const t = text.trim();
    if (t && !value.includes(t)) onChange([...value, t]);
    setText("");
  };
  return (
    <div className="ed-chips">
      {value.map((t) => (
        <span key={t} className="ed-chip tag">
          {t}
          {!readOnly && <button className="ed-mini" aria-label={`Remove ${t}`} onClick={() => onChange(value.filter((x) => x !== t))}>✕</button>}
        </span>
      ))}
      {!readOnly && <input className="ed-tag-input" placeholder="add…" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => (e.key === "Enter" || e.key === ",") && (e.preventDefault(), add())} onBlur={add} />}
    </div>
  );
}

function RecordField({ valueSchema, value, onChange, ctx, depth }: { valueSchema: Schema; value: JsonObject; onChange(v: JsonObject): void; ctx: FormContext; depth: number }) {
  const [key, setKey] = useState("");
  const entries = Object.entries(value);
  return (
    <div className="ed-record">
      {entries.map(([k, v]) => (
        <div key={k} className="ed-record-row" data-pointer={childPointer(ctx, k)}>
          <code className="ed-key">{k}</code>
          <div className="ed-record-val">
            <Field schema={valueSchema} name={k} value={v} onChange={(nv) => onChange({ ...value, [k]: nv as JsonValue })} ctx={{ ...ctx, pointer: childPointer(ctx, k) }} depth={depth} />
          </div>
          {!ctx.readOnly && (
            <button className="ed-mini danger" aria-label={`Remove ${k}`} onClick={() => onChange(Object.fromEntries(entries.filter(([x]) => x !== k)))}>
              ✕
            </button>
          )}
        </div>
      ))}
      {!ctx.readOnly && (
        <div className="ed-record-add">
          <input placeholder="key" value={key} onChange={(e) => setKey(e.target.value)} />
          <button className="btn-secondary btn-sm" disabled={!key || key in value} onClick={() => (onChange({ ...value, [key]: initialValue(valueSchema) }), setKey(""))}>
            ＋ Add entry
          </button>
        </div>
      )}
    </div>
  );
}

/** A polymorphic node (movement, condition, action, …): pick the primitive type, edit its parameters. */
function PrimitiveField({ category, value, onChange, ctx, depth }: { category: string; value: unknown; onChange(v: JsonValue): void; ctx: FormContext; depth: number }) {
  const types = ctx.ext.primitiveTypes(category);
  const v = isObj(value) ? value : { type: "" };
  const cur = types.find((t) => t.type === v.type);
  const options = useMemo(() => primitiveOptions(types), [types]);
  return (
    <div className={`ed-primitive depth-${Math.min(depth, 3)}`}>
      <div className="ed-prim-head">
        <TypePicker
          adapt={(x) => adaptExample(x, visibleBindings(ctx).map((b) => b.name))}
          label={`${category} type`}
          options={options}
          value={String(v.type ?? "")}
          disabled={ctx.readOnly}
          placeholder={`Choose a ${category} type…`}
          openDefinition={ctx.openDefinition}
          examples={(t) => findUsages(ctx.registry, "type", t, (path) => path.length > 0)}
          testid={`type-picker-${category}`}
          onPick={(t, snippet) => {
            if (snippet !== undefined) return onChange(structuredClone(snippet) as JsonValue);
            const keep = Object.fromEntries(Object.entries(v).filter(([k]) => ["comment", "onFailure"].includes(k)));
            onChange({ ...(initialValue(types.find((x) => x.type === t)?.schema as Schema) as JsonObject), ...keep, type: t });
          }}
        />
        {cur && <span className="ed-help inline">{cur.description}</span>}
      </div>
      {cur && <ObjectFields schema={cur.schema as Schema} value={v} onChange={onChange} ctx={ctx} skip={category === "action" && v.type === "call" ? ["type", "args"] : ["type"]} depth={depth} />}
      {cur && category === "action" && v.type === "call" && typeof v.action === "string" && v.action && (
        <ArgsEditor refId={v.action} value={(isObj(v.args) ? v.args : {}) as JsonObject} onChange={(a) => onChange(Object.keys(a).length ? { ...v, args: a } : (({ args: _a, ...x }) => x)(v))} ctx={ctx} />
      )}
      {!cur && v.type ? <JsonField value={v} onChange={onChange} ctx={ctx} /> : null}
    </div>
  );
}

/**
 * Arguments for a reusable definition (action, condition, expression): one row per declared
 * parameter, each with the visual expression editor; extra keys are kept.
 */
export function ArgsEditor({ refId, value, onChange, ctx }: { refId: string; value: JsonObject; onChange(v: JsonObject): void; ctx: FormContext }) {
  const def = ctx.lookup(refId) as { parameters?: unknown } | undefined;
  const params = (Array.isArray(def?.parameters) ? def!.parameters : []) as { name: string; type?: string; description?: string; required?: boolean; default?: unknown }[];
  const extra = Object.keys(value).filter((k) => !params.some((p) => p.name === k));
  const set = (k: string, v: JsonValue | undefined) => {
    const n = { ...value };
    if (v === undefined) delete n[k];
    else n[k] = v;
    onChange(n);
  };
  return (
    <div className="ed-args" data-testid="args-editor">
      <div className="ed-args-head muted small">{params.length ? "Arguments (each becomes $name inside it)" : "This definition declares no parameters."}</div>
      {params.map((p) => (
        <div key={p.name} className="ed-xp-param">
          <label title={p.description}>${p.name}{p.required !== false && p.default === undefined ? <span className="req">*</span> : null}</label>
          {value[p.name] === undefined ? (
            <button className="chip" disabled={ctx.readOnly} onClick={() => set(p.name, p.type === "integer" || p.type === "number" ? 0 : p.type === "boolean" ? true : `$${p.name}`)}>＋ set {p.type ? `(${p.type})` : ""}</button>
          ) : (
            <span className="ed-xp-item">
              <ExpressionEditor value={value[p.name]} onChange={(n) => set(p.name, n)} ctx={ctx} type={p.type ?? "any"} label={p.name} />
              {!ctx.readOnly && <button className="ed-mini danger" aria-label={`Remove ${p.name}`} onClick={() => set(p.name, undefined)}>✕</button>}
            </span>
          )}
          {p.description && <span className="ed-help">{p.description}</span>}
        </div>
      ))}
      {extra.map((k) => (
        <div key={k} className="ed-xp-param">
          <label>${k}</label>
          <span className="ed-xp-item">
            <ExpressionEditor value={value[k]} onChange={(n) => set(k, n)} ctx={ctx} label={k} />
            {!ctx.readOnly && <button className="ed-mini danger" aria-label={`Remove ${k}`} onClick={() => set(k, undefined)}>✕</button>}
          </span>
          <span className="ed-help ed-warn">Not a declared parameter (still passed).</span>
        </div>
      ))}
    </div>
  );
}

/** Picker options for the primitive types of a category (description and parameters from the schema). */
/** "Only the required parameters" and "With every parameter" examples of a primitive (plus its own). */
export function schemaExamples(type: string, schema: Record<string, unknown>, own?: { label: string; value: unknown }[]): { label: string; value: unknown }[] {
  const min = minimalSchemaExample(type, schema);
  const full = fullSchemaExample(type, schema);
  const out = [...(own ?? [])];
  out.push({ label: "Only the required parameters", value: min });
  if (JSON.stringify(full) !== JSON.stringify(min)) out.push({ label: "With every parameter", value: full });
  return out;
}

export function primitiveOptions(types: { type: string; description: string; schema: Record<string, unknown>; category?: string; status?: string; example?: unknown; examples?: { label: string; value: unknown }[] }[]): TypeOption[] {
  return types.map((t) => {
    const props = ((t.schema as Schema).properties ?? {}) as Record<string, Schema>;
    const req = new Set((t.schema as Schema).required ?? []);
    return {
      value: t.type,
      label: label(t.type),
      category: t.category ? label(t.category) : undefined,
      description: t.description,
      status: t.status,
      params: Object.entries(props)
        .filter(([k]) => !["type", "comment", "onFailure"].includes(k))
        .map(([k, s]) => {
          const ref = s["x-ref"] as { kind?: string } | undefined;
          const kind = s["x-expression"] !== undefined ? String(s["x-expression"] || "any") : ref?.kind ? `${ref.kind} id` : s["x-primitive"] ? `${String(s["x-primitive"])}s` : s["x-condition"] ? "condition" : (literalOptions(s)?.map(String).join(" | ") ?? typeOf(s) ?? "");
          return [k, `${req.has(k) ? "" : "optional · "}${kind ? `${kind} — ` : ""}${String(s.description ?? "")}`, exampleOfSchema(s, k)] as [string, string, unknown];
        }),
      example: t.example,
      examples: schemaExamples(t.type, t.schema, t.examples),
    };
  });
}

/** Raw JSON for one value (parsed on blur; errors shown inline). */
export function JsonField({ value, onChange, ctx, compact }: { value: JsonValue; onChange(v: JsonValue): void; ctx: FormContext; compact?: boolean }) {
  const text = useMemo(() => JSON.stringify(value, null, compact ? undefined : 2) ?? "", [value, compact]);
  const [draft, setDraft] = useState(text);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setDraft(text), [text]);
  return (
    <div className="ed-json">
      <textarea
        className="mono"
        rows={compact ? 1 : Math.min(10, draft.split("\n").length)}
        readOnly={ctx.readOnly}
        spellCheck={false}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          try {
            const v = JSON.parse(draft) as JsonValue;
            setError(null);
            if (draft !== text) onChange(v);
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      />
      {error && <div className="ed-error">{error}</div>}
    </div>
  );
}

const nameOf = (ctx: FormContext, id: string) => {
  const d = ctx.lookup(id) as { name?: string } | undefined;
  return d?.name ? String(d.name) : (ctx.extraIds?.find((x) => x.id === id)?.name ?? id);
};

/** Searchable reference picker: ids of one kind, with icons and names; opens the referenced definition. */
export function RefPicker({ kind, value, onChange, ctx, placeholder, exclude = [] }: { kind: string; value: string; onChange(v: string): void; ctx: FormContext; placeholder?: string; exclude?: string[] }) {
  const [open, setOpen] = usePopover();
  const anchor = useRef<HTMLButtonElement>(null);
  const [q, setQ] = useState("");
  const options = useMemo(() => {
    const all = [...ctx.registry.list(kind as DefinitionKind, { includeInvalid: true }).map((e) => ({ id: e.id, name: String(e.raw.name ?? e.id), icon: e.raw.icon, invalid: e.status !== "valid" })), ...(ctx.extraIds ?? []).filter((x) => x.kind === kind).map((x) => ({ id: x.id, name: x.name, icon: undefined, invalid: false }))];
    const seen = new Set<string>();
    return all.filter((o) => !seen.has(o.id) && seen.add(o.id) && !exclude.includes(o.id) && (o.id === value || suggestable(o.id)) && `${o.id} ${o.name}`.toLowerCase().includes(q.toLowerCase()));
  }, [ctx, kind, q, exclude, value]);
  const missing = value && !ctx.registry.entry(value) && !ctx.extraIds?.some((x) => x.id === value);
  return (
    <div className={`ed-ref${missing ? " missing" : ""}`}>
      <button ref={anchor} className="ed-ref-btn" disabled={ctx.readOnly} onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open} title={value || undefined}>
        {value ? (
          <>
            <DefIcon icon={(ctx.lookup(value) as { icon?: string } | undefined)?.icon} lookup={ctx.lookup} size={16} />
            <span>{nameOf(ctx, value)}</span>
            <code>{value}</code>
          </>
        ) : (
          <span className="muted">{placeholder ?? `Choose ${kind.replace("_", " ")}…`}</span>
        )}
        <span className="caret">▾</span>
      </button>
      {value && <RefPeek id={value} ctx={ctx} onReplace={ctx.readOnly ? undefined : onChange} />}
      {value && (
        <button className="ed-mini" title="Open definition" aria-label={`Open ${value}`} onClick={() => ctx.openDefinition(value)}>
          ↗
        </button>
      )}
      {missing && <span className="ed-error inline">not found</span>}
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={400} role="listbox" label={`Choose ${kind}`}>
          <input autoFocus placeholder={`Search ${kind.replace("_", " ")}s…`} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => {
            if (e.key === "Enter" && options[0]) {
              onChange(options[0].id);
              setOpen(false);
              setQ("");
            }
          }} />
          <div className="ed-pop-list">
            {options.length === 0 && <div className="muted small">Nothing found.</div>}
            {options.slice(0, 200).map((o) => (
              <button
                key={o.id}
                role="option"
                aria-selected={o.id === value}
                className={o.invalid ? "invalid" : ""}
                onClick={() => {
                  onChange(o.id);
                  setOpen(false);
                  setQ("");
                }}
              >
                <DefIcon icon={o.icon} lookup={ctx.lookup} size={18} />
                <span>{o.name}</span>
                <code>{o.id}</code>
              </button>
            ))}
          </div>
      </Popover>
    </div>
  );
}

const VAR_TYPES = ["integer", "number", "boolean", "string", "cell", "piece", "player", "pieceType", "any"];

/** Variable declaration: key with live validation, scope, a type selector and a default edited for that type. */
function VariableDeclField({ schema, value, onChange, ctx, depth }: { schema: Schema; value: JsonObject; onChange(v: JsonValue): void; ctx: FormContext; depth: number }) {
  const ro = ctx.readOnly;
  const key = String(value.key ?? "");
  const type = String(value.type ?? "integer");
  const list = /^list<(.+)>$/.exec(type);
  const base = list ? list[1]! : type;
  const keyError = !key ? "A key is required." : !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? "Use letters, digits and _, starting with a letter or _ (no spaces)." : null;
  const props = (schema.properties ?? {}) as Record<string, Schema>;
  const set = (k: string, v: JsonValue | undefined) => {
    const n = { ...value };
    if (v === undefined) delete n[k];
    else n[k] = v;
    onChange(n);
  };
  const setType = (t: string) => {
    const n: JsonObject = { ...value, type: t };
    // A default of the old type no longer fits: start from a sensible one.
    if (n.default !== undefined && typeof n.default !== "object") n.default = t.startsWith("list") ? [] : t === "boolean" ? false : t === "integer" || t === "number" ? 0 : t === "string" ? "" : null;
    if (!["integer", "number"].includes(t)) (delete n.min, delete n.max, delete n.bounds);
    onChange(n);
  };
  const numeric = !list && (base === "integer" || base === "number");
  const scopeAlts = (props.scope?.anyOf ?? []).map((a) => String(a.const));
  return (
    <div className={`ed-vardecl depth-${Math.min(depth, 3)}`} data-testid="variable-decl">
      <div className="ed-vardecl-main">
        <label>
          <span>Key</span>
          <input type="text" readOnly={ro} value={key} className={keyError ? "invalid" : ""} onChange={(e) => set("key", e.target.value)} aria-label="Variable key" placeholder="e.g. checksGiven" />
        </label>
        <label>
          <span>Scope</span>
          <select disabled={ro} value={String(value.scope ?? "")} onChange={(e) => set("scope", e.target.value || undefined)} aria-label="Variable scope">
            <option value="">(implied)</option>
            {scopeAlts.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
        <label>
          <span>Type</span>
          <span className="ed-vardecl-type">
            <select disabled={ro} value={list ? "list" : VAR_TYPES.includes(base) ? base : "custom"} onChange={(e) => setType(e.target.value === "list" ? `list<${base === "any" ? "integer" : base}>` : e.target.value === "custom" ? type : e.target.value)} aria-label="Variable type">
              {VAR_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              <option value="list">list of…</option>
              {!VAR_TYPES.includes(base) && !list && <option value="custom">{type}</option>}
            </select>
            {list && (
              <select disabled={ro} value={base} onChange={(e) => setType(`list<${e.target.value}>`)} aria-label="List element type">
                {VAR_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            )}
          </span>
        </label>
      </div>
      {keyError && <div className="ed-error">{keyError}</div>}
      <div className="ed-xp-param">
        <label title={String(props.default?.description ?? "")}>default</label>
        <ExpressionEditor value={value.default ?? (numeric ? 0 : base === "boolean" && !list ? false : null)} onChange={(n) => set("default", n)} ctx={{ ...ctx, context: "initialization", bindings: undefined }} type={type} label="Default value" />
        <span className="ed-help">Starting value ({type}). It may be an expression, evaluated once when the game starts.</span>
      </div>
      {numeric && (
        <div className="ed-vardecl-main">
          <label><span>Min</span><NumberInput value={typeof value.min === "number" ? value.min : undefined} integer={false} readOnly={ro} onChange={(n) => set("min", n)} /></label>
          <label><span>Max</span><NumberInput value={typeof value.max === "number" ? value.max : undefined} integer={false} readOnly={ro} onChange={(n) => set("max", n)} /></label>
        </div>
      )}
      <ObjectFields schema={schema} value={value} onChange={onChange} ctx={ctx} skip={["key", "scope", "type", "default", "min", "max"]} depth={depth + 1} />
    </div>
  );
}

/** Inline preview of a referenced definition: what it is and what it does, with Open. */
export function RefPeek({ id, ctx, onReplace }: { id: string; ctx: FormContext; onReplace?(newId: string): void }) {
  const [open, setOpen] = usePopover();
  const anchor = useRef<HTMLButtonElement>(null);
  const entry = ctx.registry.entry(id);
  if (!entry) return null;
  const raw = entry.raw as JsonObject;
  const lines = describeDefinition(entry.kind, raw, ctx.lookup);
  return (
    <>
      <button ref={anchor} className="ed-mini" title="Preview what it does" aria-label={`Preview ${id}`} onClick={() => setOpen((o) => !o)}>
        👁
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={440} label={`Preview of ${id}`} className="ed-peek">
        <div className="ed-opt-head">
          <DefIcon icon={raw.icon as string | undefined} lookup={ctx.lookup} size={20} />
          <b>{String(raw.name ?? id)}</b>
          <code>{entry.kind}</code>
        </div>
        {raw.description ? <div className="small">{String(raw.description)}</div> : null}
        {lines.length > 0 && <div className="ed-summary small">{lines.map((l, i) => <div key={i} className={l.startsWith("  ") ? "step" : ""}>{l.trim()}</div>)}</div>}
        <div className="ed-opt-head">
          <code className="muted">{id}</code>
          {onReplace && ctx.ws && ctx.packId && ctx.ws.editablePacks().some((p) => p.id === ctx.packId) && (
            <button className="btn-ghost btn-sm" title="Copy it into this pack and use the copy here (then change the copy freely)" onClick={() => {
              setOpen(false);
              void ctx.ws!.duplicate(id, ctx.packId!, `${String(raw.name ?? id.split("/").pop())} (copy)`).then((d) => d.id && onReplace(d.id));
            }}>⧉ Copy & use</button>
          )}
          <button className="btn-secondary btn-sm" onClick={() => { setOpen(false); ctx.openDefinition(id); }}>Open ↗</button>
        </div>
      </Popover>
    </>
  );
}

const EMOJI = ["♔", "♕", "♖", "♗", "♘", "♙", "👑", "⚔️", "🛡️", "🏰", "🐉", "🦄", "🐴", "🔥", "❄️", "⚡", "🌀", "🎲", "🎯", "⏱️", "🧠", "🤖", "👻", "💣", "🌋", "🌊", "🌙", "⭐", "💎", "🗡️", "🏹", "🧩"];

/** Icon: emoji, image asset or a piece (drawn with its appearance). */
export function IconPicker({ value, onChange, ctx }: { value: string; onChange(v: string): void; ctx: FormContext }) {
  const [tab, setTab] = useState<"emoji" | "asset" | "piece" | null>(null);
  const kind = value.includes(":piece/") ? "piece" : value.includes(":") ? "asset" : "emoji";
  return (
    <div className="ed-icon">
      <span className="ed-icon-preview" aria-label="Current icon">
        <DefIcon icon={value} lookup={ctx.lookup} size={30} fallback={<span className="muted">—</span>} />
      </span>
      {!ctx.readOnly && (
        <div className="ed-icon-tabs" role="tablist">
          {(["emoji", "asset", "piece"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t || (tab === null && kind === t && !!value)} className="chip" onClick={() => setTab(tab === t ? null : t)}>
              {t === "emoji" ? "Emoji" : t === "asset" ? "Image" : "Piece"}
            </button>
          ))}
          {value && (
            <button className="btn-ghost btn-sm" onClick={() => onChange("")}>
              Generated
            </button>
          )}
        </div>
      )}
      {tab === "emoji" && (
        <div className="ed-emoji-grid">
          <input className="ed-emoji-input" placeholder="Type or paste an emoji" value={kind === "emoji" ? value : ""} onChange={(e) => onChange(e.target.value)} />
          {EMOJI.map((e) => (
            <button key={e} className={e === value ? "on" : ""} onClick={() => onChange(e)}>
              {e}
            </button>
          ))}
        </div>
      )}
      {tab === "asset" && (ctx.ws ? <AssetPicker value={kind === "asset" ? value : ""} onChange={onChange} ctx={ctx} /> : <RefPicker kind="asset" value={kind === "asset" ? value : ""} onChange={onChange} ctx={ctx} placeholder="Choose an image asset…" />)}
      {tab === "piece" && <PieceGallery value={kind === "piece" ? value : ""} onChange={onChange} ctx={ctx} />}
    </div>
  );
}

function PieceGallery({ value, onChange, ctx }: { value: string; onChange(v: string): void; ctx: FormContext }) {
  const pieces = ctx.registry.list("piece");
  return (
    <div className="ed-piece-grid">
      {pieces.map((p) => (
        <button key={p.id} className={p.id === value ? "on" : ""} title={`${String(p.raw.name ?? p.id)} — ${p.id}`} onClick={() => onChange(p.id)}>
          <DefIcon icon={p.id} lookup={ctx.lookup} size={34} />
          <span>{String(p.raw.name ?? p.id)}</span>
        </button>
      ))}
    </div>
  );
}

/** An asset reference: preview, browse (gallery with search and import), open. */
export function AssetPicker({ value, onChange, ctx }: { value: string; onChange(v: string): void; ctx: FormContext }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const writable = !!ctx.ws && !!ctx.packId && !ctx.ws.registry.packs.get(ctx.packId)?.builtin;
  // Upload straight from here: the picture becomes an asset of this pack and is picked.
  const upload = async (f: File | undefined) => {
    if (!f || !ctx.ws || !ctx.packId) return;
    setBusy(`Importing ${f.name}…`);
    try {
      const id = await ctx.ws.importAsset(ctx.packId, f.name, /\.svg$/i.test(f.name) ? { text: await f.text() } : { base64: await toBase64(f) });
      onChange(id);
      setBusy(null);
    } catch (e) {
      setBusy(`⚠ ${(e as Error).message}`);
    }
  };
  const name = value ? String((ctx.lookup(value) as { name?: string } | undefined)?.name ?? value) : "";
  return (
    <div className="ed-assetpick">
      <button className="ed-asset-thumb" disabled={ctx.readOnly} onClick={() => setOpen(true)} title="Browse assets" data-testid="asset-pick">
        {value ? <DefIcon icon={value} lookup={ctx.lookup} size={40} fallback={<span className="muted small">?</span>} /> : <span className="muted">＋</span>}
      </button>
      <div className="ed-assetpick-info">
        <span>{name || <span className="muted">No image</span>}</span>
        {value && <code className="muted tiny">{value}</code>}
        <span className="ed-row-btns">
          {!ctx.readOnly && writable && (
            <label className="btn-primary btn-sm ed-upload" title="Add a picture from your device (PNG, JPEG, WebP, GIF or SVG) to this pack and use it">
              Upload…
              <input type="file" hidden accept=".svg,.png,.jpg,.jpeg,.gif,.webp,image/*" data-testid="asset-upload" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
          )}
          {!ctx.readOnly && <button className="btn-secondary btn-sm" onClick={() => setOpen(true)}>Browse…</button>}
          {value && <button className="btn-ghost btn-sm" onClick={() => ctx.openDefinition(value)}>Open ↗</button>}
          {value && !ctx.readOnly && <button className="btn-ghost btn-sm" onClick={() => onChange("")}>Remove</button>}
        </span>
        {busy && <span className="small">{busy}</span>}
      </div>
      {open && ctx.ws && <AssetBrowser ws={ctx.ws} value={value} packId={ctx.packId ?? null} onClose={() => setOpen(false)} onPick={(id) => { onChange(id); setOpen(false); }} />}
    </div>
  );
}

/** An asset definition's file: choose an image of the pack (with preview) or import one. */
function AssetFileField({ value, onChange, ctx }: { value: string; onChange(v: string): void; ctx: FormContext }) {
  const ws = ctx.ws!;
  const dir = ctx.file!.includes("/") ? ctx.file!.slice(0, ctx.file!.lastIndexOf("/")) : "";
  const files = (ws.files.get(ctx.packId!) ?? []).filter((f) => /\.(svg|png|jpe?g|gif|webp|wav|ogg|mp3)$/i.test(f));
  const rel = (f: string) => (dir && f.startsWith(`${dir}/`) ? f.slice(dir.length + 1) : `/${f}`);
  const [busy, setBusy] = useState<string | null>(null);
  const importFile = async (f: File | undefined) => {
    if (!f) return;
    setBusy("Importing…");
    try {
      const pack = ws.registry.packs.get(ctx.packId!)!;
      const target = `${dir ? `${dir}/` : ""}${f.name.toLowerCase().replace(/[^a-z0-9._-]+/g, "_")}`;
      await pack.fs.writeText(target, /\.svg$/i.test(f.name) ? await f.text() : await toBase64(f));
      await ws.indexFiles();
      onChange(rel(target));
      setBusy(null);
    } catch (e) {
      setBusy(`⚠ ${(e as Error).message}`);
    }
  };
  return (
    <div className="ed-filepick">
      <select disabled={ctx.readOnly} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Asset file">
        <option value="">Choose a file of this pack…</option>
        {value && !files.some((f) => rel(f) === value) && <option value={value}>{value} (missing)</option>}
        {files.map((f) => <option key={f} value={rel(f)}>{f}</option>)}
      </select>
      {!ctx.readOnly && (
        <label className="btn-secondary btn-sm ed-upload">
          ⤒ Import file…
          <input type="file" hidden accept=".svg,.png,.jpg,.jpeg,.gif,.webp,.wav,.ogg,.mp3" onChange={(e) => void importFile(e.target.files?.[0])} />
        </label>
      )}
      {busy && <span className="muted small">{busy}</span>}
    </div>
  );
}
