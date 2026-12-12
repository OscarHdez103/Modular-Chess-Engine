/**
 * Visual movement editor (spec §31 "Piece editor"): movement rules as cards with an interactive
 * direction grid, symmetry, distance, behaviour (move / capture / ranged capture), jumping and
 * hopping, a combined board preview, presets and "copy movement from another piece". Every other
 * field of a rule stays editable under "All settings", and raw JSON is always available.
 */
import { suggestable } from "./hidden-packs.js";
import { useMemo, useRef, useState } from "react";
import { stableStringify, type JsonObject, type JsonValue } from "../../core/json.js";
import { Field, ObjectFields, type FormContext } from "./form.js";
import { ExpressionEditor } from "./ExpressionEditor.js";
import { DefIcon } from "../DefIcon.js";

type Rule = JsonObject & { type?: string; vectors?: number[][]; steps?: number[][]; symmetry?: string; minSteps?: JsonValue; maxSteps?: JsonValue };
type Mark = "move" | "capture" | "both" | "ranged" | "path";

const GRID = 4; // grid radius (9×9 around the piece)

export const MOVE_PRESETS: { key: string; label: string; icon: string; rule: Rule }[] = [
  { key: "king_step", label: "Step (1 square, any direction)", icon: "♔", rule: { type: "leap", vectors: [[0, 1], [1, 1]], symmetry: "rotate4" } },
  { key: "orthogonal", label: "Slide orthogonally (rook)", icon: "♖", rule: { type: "ray", vectors: [[0, 1]], symmetry: "rotate4", maxSteps: "unlimited" } },
  { key: "diagonal", label: "Slide diagonally (bishop)", icon: "♗", rule: { type: "ray", vectors: [[1, 1]], symmetry: "rotate4", maxSteps: "unlimited" } },
  { key: "all_directions", label: "Slide in 8 directions (queen)", icon: "♕", rule: { type: "ray", vectors: [[0, 1], [1, 1]], symmetry: "rotate4", maxSteps: "unlimited" } },
  { key: "knight", label: "Knight jump (1, 2)", icon: "♘", rule: { type: "leap", vectors: [[1, 2]], symmetry: "rotate8" } },
  { key: "camel", label: "Camel jump (1, 3)", icon: "🐫", rule: { type: "leap", vectors: [[1, 3]], symmetry: "rotate8" } },
  { key: "forward", label: "Step forward, no capture (pawn)", icon: "♙", rule: { type: "leap", vectors: [[0, 1]], destination: { empty: true, enemy: false }, capture: "none", threatens: false } },
  { key: "diagonal_capture", label: "Capture diagonally forward (pawn)", icon: "⚔", rule: { type: "leap", vectors: [[1, 1]], symmetry: "mirror", destination: { empty: false, enemy: true } } },
  { key: "hopper", label: "Capture by jumping one screen (cannon)", icon: "💥", rule: { type: "ray", vectors: [[0, 1]], symmetry: "rotate4", maxSteps: "unlimited", path: { screens: { count: 1 } }, destination: { empty: false, enemy: true } } },
  { key: "ranged", label: "Capture from a distance without moving (sniper)", icon: "🎯", rule: { type: "ray", vectors: [[1, 1]], symmetry: "rotate4", maxSteps: "unlimited", destination: { empty: false, enemy: true }, relocate: false } },
];

/** Vectors after applying the rule's symmetry ([right, forward]). */
export function expand(vectors: number[][], symmetry = "none"): number[][] {
  const out = new Map<string, number[]>();
  const add = (v: number[]) => out.set(`${v[0]},${v[1]}`, v);
  const rot4 = (v: number[]) => [v, [-v[1]!, v[0]!], [-v[0]!, -v[1]!], [v[1]!, -v[0]!]];
  for (const v of vectors) {
    if (symmetry === "mirror") (add(v), add([-v[0]!, v[1]!]));
    else if (symmetry === "rotate4") rot4(v).forEach(add);
    else if (symmetry === "rotate8") [...rot4(v), ...rot4([-v[0]!, v[1]!])].forEach(add);
    else add(v);
  }
  return [...out.values()];
}

const lit = (v: unknown, d: number) => (typeof v === "number" ? v : v === "unlimited" ? Infinity : d);

/** Behaviour of a rule: can it move to empty cells, capture, capture without moving? */
export function behaviour(r: Rule): "both" | "move" | "capture" | "ranged" {
  const d = (r.destination ?? {}) as { empty?: boolean; enemy?: boolean };
  const empty = d.empty ?? true;
  const enemy = (d.enemy ?? true) && r.capture !== "none";
  if (r.relocate === false && enemy) return "ranged";
  if (empty && enemy) return "both";
  return empty ? "move" : "capture";
}

const BEHAVIOUR: Record<string, { label: string; apply: (r: Rule) => Rule }> = {
  both: { label: "Move & capture", apply: ({ destination: _d, capture: _c, relocate: _r, threatens: _t, ...r }) => r },
  move: { label: "Move only", apply: ({ relocate: _r, ...r }) => ({ ...r, destination: { empty: true, enemy: false }, capture: "none", threatens: false }) },
  capture: { label: "Capture only", apply: ({ capture: _c, relocate: _r, threatens: _t, ...r }) => ({ ...r, destination: { empty: false, enemy: true } }) },
  ranged: { label: "Capture without moving", apply: ({ capture: _c, threatens: _t, ...r }) => ({ ...r, destination: { empty: false, enemy: true }, relocate: false }) },
};

/** Cells a rule reaches from the centre of an empty grid, with how. */
export function ruleCells(r: Rule, radius = GRID): Map<string, Mark> {
  const out = new Map<string, Mark>();
  const b = behaviour(r);
  const mark: Mark = b === "both" ? "both" : b;
  const put = (x: number, y: number, m: Mark = mark) => {
    if (Math.abs(x) <= radius && Math.abs(y) <= radius && (x || y)) out.set(`${x},${y}`, m);
  };
  if (r.type === "leap") for (const v of expand(r.vectors ?? [], r.symmetry)) put(v[0]!, v[1]!);
  else if (r.type === "ray") {
    const min = lit(r.minSteps, 1);
    const max = lit(r.maxSteps, 1);
    for (const v of expand(r.vectors ?? [], r.symmetry)) for (let k = Math.max(1, min); k <= Math.min(max, radius * 2); k++) put(v[0]! * k, v[1]! * k);
  } else if (r.type === "path") {
    let x = 0;
    let y = 0;
    const steps = r.steps ?? [];
    steps.forEach((s, i) => {
      x += s[0]!;
      y += s[1]!;
      if (i < steps.length - 1) put(x, y, "path");
      else put(x, y);
    });
  }
  return out;
}

const MARK_LABEL: Record<Mark, string> = { move: "move only", capture: "capture only", both: "move or capture", ranged: "capture without moving", path: "passes through" };

/** A small square diagram of reachable cells (used for rule cards, piece galleries, presets). */
export function MoveDiagram({ rules, size = 120, radius = GRID, onCell, selected, implied, testid }: { rules: Rule[]; size?: number; radius?: number; onCell?: (x: number, y: number) => void; selected?: Set<string>; implied?: Set<string>; testid?: string }) {
  const cells = new Map<string, Mark>();
  const leap = new Set<string>();
  for (const r of rules) {
    for (const [k, m] of ruleCells(r, radius)) {
      const prev = cells.get(k);
      cells.set(k, prev && prev !== m && prev !== "path" && m !== "path" ? "both" : (prev ?? m));
      if (r.type === "leap") leap.add(k);
    }
  }
  const n = radius * 2 + 1;
  const S = 10;
  return (
    <svg className={`ed-movegrid${onCell ? " editable" : ""}`} width={size} height={size} viewBox={`0 0 ${n * S} ${n * S}`} role={onCell ? "grid" : "img"} aria-label="Movement diagram" data-testid={testid}>
      {Array.from({ length: n * n }, (_, i) => {
        const gx = i % n;
        const gy = Math.floor(i / n);
        const x = gx - radius;
        const y = radius - gy;
        const key = `${x},${y}`;
        const m = cells.get(key);
        const sel = selected?.has(key);
        const imp = implied?.has(key);
        return (
          <g key={key} data-vector={key} data-mark={m} onClick={onCell ? () => onCell(x, y) : undefined}>
            <rect x={gx * S} y={gy * S} width={S} height={S} fill={(gx + gy) % 2 ? "#b58863" : "#f0d9b5"} opacity={0.55} />
            {sel && <rect x={gx * S + 0.6} y={gy * S + 0.6} width={S - 1.2} height={S - 1.2} fill="none" stroke="#f4d23c" strokeWidth={1.2} />}
            {imp && !sel && <rect x={gx * S + 1} y={gy * S + 1} width={S - 2} height={S - 2} fill="none" stroke="#f4d23c" strokeWidth={0.5} strokeDasharray="1.2 1" />}
            {m && <MarkGlyph m={m} cx={gx * S + S / 2} cy={gy * S + S / 2} leap={leap.has(key)} />}
          </g>
        );
      })}
      <text x={radius * S + S / 2} y={radius * S + S / 2 + 3.4} textAnchor="middle" fontSize={9} pointerEvents="none">♟</text>
    </svg>
  );
}

function MarkGlyph({ m, cx, cy, leap }: { m: Mark; cx: number; cy: number; leap: boolean }) {
  if (m === "path") return <circle cx={cx} cy={cy} r={1.2} fill="#888" pointerEvents="none" />;
  if (m === "capture") return <circle cx={cx} cy={cy} r={3.4} fill="none" stroke="#d63b3b" strokeWidth={1.4} pointerEvents="none" />;
  if (m === "ranged") return <path d={`M${cx - 3} ${cy}h6M${cx} ${cy - 3}v6`} stroke="#d63b3b" strokeWidth={1.4} pointerEvents="none" />;
  const fill = m === "move" ? "#2f7fd1" : "#3d9a4a";
  return leap ? <rect x={cx - 2.6} y={cy - 2.6} width={5.2} height={5.2} transform={`rotate(45 ${cx} ${cy})`} fill={fill} pointerEvents="none" /> : <circle cx={cx} cy={cy} r={2.6} fill={fill} pointerEvents="none" />;
}

export function MoveLegend() {
  return (
    <ul className="ed-legend">
      <li><i className="dot both" /> move or capture</li>
      <li><i className="dot move" /> move only</li>
      <li><i className="dot capture" /> capture only</li>
      <li><i className="dot ranged">+</i> capture without moving</li>
      <li><i className="dot leap" /> jumps (ignores pieces in between)</li>
    </ul>
  );
}

/** Editor for a piece's `movementRules` array. */
export function MovementEditor({ value, onChange, ctx, schema }: { value: JsonValue[]; onChange(v: JsonValue[]): void; ctx: FormContext; schema: Record<string, unknown> }) {
  const rules = value as Rule[];
  const [openIdx, setOpenIdx] = useState<number | null>(rules.length ? 0 : null);
  const [copying, setCopying] = useState(false);
  const ro = ctx.readOnly;
  const uniqueId = (base: string) => {
    const ids = new Set(rules.map((r) => String(r.id ?? "")));
    let id = base.replace(/[^A-Za-z0-9_]/g, "_");
    for (let i = 2; ids.has(id); i++) id = `${base}_${i}`;
    return id;
  };
  const add = (r: Rule, base: string) => {
    onChange([...rules, { id: uniqueId(base), ...structuredClone(r) }]);
    setOpenIdx(rules.length);
  };
  const set = (i: number, r: Rule) => onChange(rules.map((x, j) => (j === i ? r : x)));
  void schema;
  return (
    <div className="ed-movement" data-testid="movement-editor">
      <div className="ed-move-top">
        <div className="ed-move-preview">
          <MoveDiagram rules={rules} size={210} testid="movement-preview" />
          <MoveLegend />
        </div>
        {!ro && (
          <div className="ed-move-add">
            <div className="ed-ov-h">Add a movement</div>
            <div className="ed-presets">
              {MOVE_PRESETS.map((p) => (
                <button key={p.key} className="ed-preset" onClick={() => add(p.rule, p.key)} title={p.label} data-preset={p.key}>
                  <MoveDiagram rules={[p.rule]} size={44} radius={3} />
                  <span>{p.label}</span>
                </button>
              ))}
            </div>
            <div className="ed-row-btns">
              <button className="btn-secondary btn-sm" onClick={() => add({ type: "leap", vectors: [] }, "jump")}>＋ Custom jump</button>
              <button className="btn-secondary btn-sm" onClick={() => add({ type: "ray", vectors: [], maxSteps: "unlimited" }, "slide")}>＋ Custom slide</button>
              <button className="btn-secondary btn-sm" data-testid="copy-movement" onClick={() => setCopying(true)}>⧉ Copy from another piece…</button>
            </div>
          </div>
        )}
      </div>
      {rules.length === 0 && <div className="ed-banner info">This piece has no movement yet: choose a preset above, or copy the movement of another piece.</div>}
      {rules.map((r, i) => (
        <RuleCard
          key={i}
          rule={r}
          open={openIdx === i}
          toggle={() => setOpenIdx(openIdx === i ? null : i)}
          onChange={(nr) => set(i, nr)}
          onRemove={() => onChange(rules.filter((_, j) => j !== i))}
          onDuplicate={() => onChange([...rules.slice(0, i + 1), { ...structuredClone(r), id: uniqueId(String(r.id ?? "rule")) }, ...rules.slice(i + 1)])}
          onMove={(d) => {
            const n = [...rules];
            const [x] = n.splice(i, 1);
            n.splice(i + d, 0, x!);
            onChange(n);
          }}
          first={i === 0}
          last={i === rules.length - 1}
          ctx={ctx}
        />
      ))}
      {copying && (
        <CopyMovement
          ctx={ctx}
          onClose={() => setCopying(false)}
          onPick={(picked, replace) => {
            const base = replace ? [] : rules;
            const ids = new Set(base.map((r) => String(r.id ?? "")));
            const copies = picked.map((r) => {
              let id = String(r.id ?? "rule");
              for (let k = 2; ids.has(id); k++) id = `${String(r.id ?? "rule")}_${k}`;
              ids.add(id);
              return { ...structuredClone(r), id };
            });
            onChange([...base, ...copies]);
            setCopying(false);
          }}
        />
      )}
    </div>
  );
}

const HANDLED = ["type", "id", "vectors", "symmetry", "minSteps", "maxSteps", "destination", "capture", "relocate", "threatens", "path", "animation"];

const EASINGS = ["ease", "linear", "ease-in", "ease-out", "ease-in-out", "bounce"];
const EASING_CSS: Record<string, string> = { bounce: "cubic-bezier(.34,1.56,.64,1)" };

/** A movement rule's own animation (overrides the piece's), with a preview. */
function RuleAnimation({ value, onChange, ro }: { value: JsonObject | undefined; onChange(v: JsonObject | undefined): void; ro: boolean }) {
  const a = (value ?? {}) as { style?: string; durationMs?: number; easing?: string };
  const token = useRef<HTMLDivElement>(null);
  const set = (k: string, v: JsonValue | undefined) => {
    const next: JsonObject = { ...(value ?? {}) };
    if (v === undefined || v === "") delete next[k];
    else next[k] = v;
    onChange(Object.keys(next).length ? next : undefined);
  };
  const preview = () => {
    const el = token.current;
    if (!el || typeof el.animate !== "function") return;
    const ms = a.durationMs ?? 400;
    const easing = EASING_CSS[a.easing ?? ""] ?? a.easing ?? "ease";
    const from = "translate(0px, 0px)";
    const to = "translate(110px, 0px)";
    const style = a.style ?? "slide";
    const frames: Keyframe[] =
      style === "jump" ? [{ transform: from }, { transform: "translate(55px, -26px) scale(1.18)", offset: 0.5 }, { transform: to }]
      : style === "fade" ? [{ transform: from, opacity: 1 }, { transform: from, opacity: 0, offset: 0.45 }, { transform: to, opacity: 0, offset: 0.55 }, { transform: to, opacity: 1 }]
      : style === "none" ? [{ transform: to }, { transform: to }]
      : [{ transform: from }, { transform: to }];
    el.animate(frames, { duration: style === "none" ? 1 : ms, easing, fill: "forwards" });
  };
  return (
    <div className="ed-ctl" data-testid="rule-animation">
      <span>Animation</span>
      <div className="ed-inline">
        <select disabled={ro} value={a.style ?? ""} aria-label="Animation style" onChange={(e) => set("style", e.target.value)}>
          <option value="">as the piece</option>
          <option value="slide">slide</option>
          <option value="jump">jump</option>
          <option value="fade">fade</option>
          <option value="none">none (instant)</option>
        </select>
        <input type="number" min={0} max={3000} step={50} disabled={ro} placeholder="ms" aria-label="Animation duration" value={a.durationMs ?? ""} onChange={(e) => set("durationMs", e.target.value === "" ? undefined : Math.max(0, Math.min(3000, Number(e.target.value))))} />
        <select disabled={ro} value={a.easing ?? ""} aria-label="Animation easing" onChange={(e) => set("easing", e.target.value)}>
          <option value="">default easing</option>
          {EASINGS.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
        <button type="button" className="btn-ghost btn-sm" onClick={preview} data-testid="animation-preview">▶ Preview</button>
        <div className="ed-anim-track" aria-hidden><div ref={token} className="ed-anim-token">♞</div></div>
      </div>
    </div>
  );
}

const isVec = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every((x) => Number.isInteger(x));
/** Whether the behaviour buttons reproduce destination/capture/relocate exactly. */
function behaviourExact(r: Rule): boolean {
  const key = (x: Rule) => stableStringify([x.destination ?? null, x.capture ?? null, x.relocate ?? null]);
  return key(BEHAVIOUR[behaviour(r)]!.apply(r)) === key(r);
}
/**
 * Fields the simple controls can show without losing anything; every other field (or a value the
 * simple controls cannot represent, such as an unusual capture) stays in "All settings".
 */
export function simpleFields(r: Rule): string[] {
  const out = ["type", "id"];
  if (Array.isArray(r.vectors) && r.vectors.every(isVec)) out.push("vectors");
  if (r.symmetry === undefined || ["none", "mirror", "rotate4", "rotate8"].includes(String(r.symmetry))) out.push("symmetry");
  // Distances: numbers, "unlimited" or expressions all have a control.
  out.push("minSteps", "maxSteps");
  if (behaviourExact(r)) out.push("destination", "capture", "relocate");
  if (r.threatens === undefined || typeof r.threatens === "boolean") out.push("threatens");
  const p = r.path as { passThrough?: Record<string, unknown>; screens?: Record<string, unknown> } | undefined;
  const simplePath = !p || (Object.keys(p).every((k) => k === "passThrough" || k === "screens") && Object.keys(p.passThrough ?? {}).every((k) => ["friendly", "enemy", "neutral", "min", "max", "pieces"].includes(k)) && Object.keys(p.screens ?? {}).every((k) => k === "count"));
  if (simplePath) out.push("path");
  const anim = r.animation as Record<string, unknown> | undefined;
  if (!anim || Object.keys(anim).every((k) => k === "style" || k === "durationMs" || k === "easing")) out.push("animation");
  return out.filter((k) => HANDLED.includes(k));
}

/** Distance bound: a number, "unlimited" (maximum only) or a computed expression (e.g. from a variable). */
function StepsControl({ value, max, onChange, ctx }: { value: JsonValue | undefined; max?: boolean; onChange(v: JsonValue | undefined): void; ctx: FormContext }) {
  const ro = ctx.readOnly;
  const mode = value === "unlimited" ? "unlimited" : value === undefined || typeof value === "number" ? "fixed" : "computed";
  return (
    <div className="ed-steps" data-testid={max ? "max-steps" : "min-steps"}>
      <select disabled={ro} value={mode} aria-label={max ? "Maximum distance" : "Minimum distance"} onChange={(e) => onChange(e.target.value === "unlimited" ? "unlimited" : e.target.value === "fixed" ? 1 : { op: "add", args: [1, 0] })}>
        <option value="fixed">fixed</option>
        {max && <option value="unlimited">unlimited</option>}
        <option value="computed">computed</option>
      </select>
      {mode === "fixed" && <input type="number" min={1} readOnly={ro} value={typeof value === "number" ? value : 1} onChange={(e) => onChange(Math.max(1, Number(e.target.value) || 1))} />}
      {mode === "computed" && <ExpressionEditor value={value} onChange={(v) => onChange(v as JsonValue)} ctx={{ ...ctx, context: "pieceStatic", bindings: undefined }} type="integer" label={max ? "maxSteps" : "minSteps"} />}
    </div>
  );
}

function RuleCard({ rule: r, open, toggle, onChange, onRemove, onDuplicate, onMove, first, last, ctx }: { rule: Rule; open: boolean; toggle(): void; onChange(r: Rule): void; onRemove(): void; onDuplicate(): void; onMove(d: number): void; first: boolean; last: boolean; ctx: FormContext }) {
  const ro = ctx.readOnly;
  const simple = r.type === "leap" || r.type === "ray";
  const vectors = (r.vectors ?? []) as number[][];
  const selected = new Set(vectors.map((v) => `${v[0]},${v[1]}`));
  const implied = new Set(expand(vectors, r.symmetry).map((v) => `${v[0]},${v[1]}`));
  const b = behaviour(r);
  const prim = ctx.ext.primitive("movement", String(r.type));
  const toggleVector = (x: number, y: number) => {
    if (ro || (!x && !y)) return;
    const k = `${x},${y}`;
    const next = selected.has(k) ? vectors.filter((v) => `${v[0]},${v[1]}` !== k) : [...vectors, [x, y]];
    onChange({ ...r, vectors: next });
  };
  const path = (r.path ?? {}) as { passThrough?: { friendly?: boolean; enemy?: boolean; neutral?: boolean; min?: JsonValue; max?: JsonValue; pieces?: JsonObject }; screens?: { count: number } };
  const ptSchema = ((prim?.schema as { properties?: { path?: { properties?: { passThrough?: { properties?: Record<string, Record<string, unknown>> } } } } } | undefined)?.properties?.path?.properties?.passThrough?.properties ?? {}) as Record<string, Record<string, unknown>>;
  const pt = path.passThrough ?? {};
  const setPt = (k: string, v: JsonValue | undefined) => {
    const next: Record<string, JsonValue> = { ...(pt as Record<string, JsonValue>) };
    if (v === undefined || v === false) delete next[k];
    else next[k] = v;
    const { passThrough: _x, ...restPath } = path;
    setPath(Object.keys(next).length ? { ...restPath, passThrough: next } : restPath);
  };
  const passes = !!(pt.friendly || pt.enemy || pt.neutral || pt.pieces);
  const setPath = (p: typeof path) => {
    const clean = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && !(typeof v === "object" && v && !Object.values(v).some(Boolean))));
    const { path: _p, ...rest } = r;
    onChange(Object.keys(clean).length ? { ...rest, path: clean as JsonObject } : rest);
  };
  const unlimited = r.maxSteps === "unlimited";
  const computed = (x: unknown) => x !== undefined && typeof x !== "number" && x !== "unlimited";
  const shown = simple ? simpleFields(r) : ["type", "id"];
  return (
    <section className={`ed-rule${open ? " open" : ""}`} data-testid={`rule-${String(r.id ?? "")}`}>
      <header onClick={toggle}>
        <MoveDiagram rules={[r]} size={46} radius={3} />
        <div className="ed-rule-title">
          <b>{String(r.id ?? "(unnamed rule)")}</b>
          <span className="muted small">
            {r.type === "leap" ? "Jump" : r.type === "ray" ? `Slide${unlimited ? "" : ` ${computed(r.minSteps) ? "computed" : String(r.minSteps ?? 1)}–${computed(r.maxSteps) ? "computed" : String(r.maxSteps ?? 1)}`}` : String(r.type)} · {BEHAVIOUR[b]?.label}
            {r.symmetry && r.symmetry !== "none" ? ` · ${String(r.symmetry)}` : ""}
            {path.screens ? ` · over ${path.screens.count} screen` : ""}
            {passes || pt.min !== undefined ? ` · passes ${pt.min !== undefined ? `≥${typeof pt.min === "number" ? pt.min : "?"} ` : ""}${pt.max !== undefined ? `≤${typeof pt.max === "number" ? pt.max : "computed"} ` : ""}${pt.pieces ? "chosen " : ""}pieces` : ""}
          </span>
        </div>
        {!ro && (
          <span className="ed-item-tools" onClick={(e) => e.stopPropagation()}>
            <button className="ed-mini" disabled={first} aria-label="Move up" onClick={() => onMove(-1)}>▲</button>
            <button className="ed-mini" disabled={last} aria-label="Move down" onClick={() => onMove(1)}>▼</button>
            <button className="ed-mini" aria-label="Duplicate rule" onClick={onDuplicate}>⧉</button>
            <button className="ed-mini danger" aria-label="Remove rule" onClick={onRemove}>✕</button>
          </span>
        )}
        <span className="caret">{open ? "▾" : "▸"}</span>
      </header>
      {open && (
        <div className="ed-rule-body">
          <div className="ed-rule-main">
            {simple && (
              <div className="ed-rule-grid">
                <MoveDiagram rules={[r]} size={230} onCell={toggleVector} selected={selected} implied={implied} testid="direction-grid" />
                <div className="ed-help">Click squares to add or remove directions (yellow). With a symmetry, the dashed squares follow automatically. Up is the owner's forward.</div>
              </div>
            )}
            <div className="ed-rule-controls">
              <label className="ed-ctl">
                <span>Name</span>
                <input type="text" readOnly={ro} value={String(r.id ?? "")} onChange={(e) => onChange({ ...r, id: e.target.value.replace(/[^A-Za-z0-9_]/g, "_") })} />
              </label>
              <div className="ed-ctl">
                <span>Kind</span>
                <div className="seg">
                  {[["leap", "Jump"], ["ray", "Slide"]].map(([t, l]) => (
                    <button key={t} aria-selected={r.type === t} disabled={ro} onClick={() => onChange({ ...r, type: t!, ...(t === "ray" && r.maxSteps === undefined ? { maxSteps: "unlimited" } : {}) })}>{l}</button>
                  ))}
                  {!simple && <button aria-selected>{String(r.type)}</button>}
                </div>
              </div>
              {simple && (
                <div className="ed-ctl">
                  <span>Symmetry</span>
                  <select disabled={ro} value={String(r.symmetry ?? "none")} onChange={(e) => onChange({ ...r, symmetry: e.target.value })}>
                    <option value="none">None — exactly the squares chosen</option>
                    <option value="mirror">Mirror left/right</option>
                    <option value="rotate4">4 directions (rotations)</option>
                    <option value="rotate8">8 directions (rotations and mirror)</option>
                  </select>
                </div>
              )}
              {r.type === "ray" && (
                <div className="ed-ctl">
                  <span>Distance</span>
                  <div className="ed-distance">
                    from <StepsControl value={r.minSteps} ctx={ctx} onChange={(v) => onChange({ ...r, minSteps: v ?? 1 })} />
                    to <StepsControl value={r.maxSteps} max ctx={ctx} onChange={(v) => onChange({ ...r, maxSteps: v ?? 1 })} />
                  </div>
                  <div className="ed-help">“computed” uses an expression evaluated for each piece, e.g. a range that grows with a piece variable (<code>$piece.vars.level</code>) or a shared expression definition.</div>
                </div>
              )}
              <div className="ed-ctl">
                <span>Behaviour</span>
                <div className="seg wrap" role="radiogroup">
                  {Object.entries(BEHAVIOUR).map(([k, v]) => (
                    <button key={k} role="radio" aria-selected={b === k} disabled={ro} onClick={() => onChange(v.apply(r))} data-behaviour={k}>{v.label}</button>
                  ))}
                </div>
              </div>
              {r.type === "ray" && (
                <div className="ed-ctl">
                  <span>Jumping</span>
                  <div className="ed-jumps">
                    <label className="ed-check"><input type="checkbox" disabled={ro} checked={!!pt.friendly} onChange={(e) => setPt("friendly", e.target.checked)} /> passes through own pieces</label>
                    <label className="ed-check"><input type="checkbox" disabled={ro} checked={!!pt.enemy} onChange={(e) => setPt("enemy", e.target.checked)} /> passes through enemy pieces</label>
                    <label className="ed-check"><input type="checkbox" disabled={ro} checked={!!pt.neutral} onChange={(e) => setPt("neutral", e.target.checked)} /> passes through unowned pieces</label>
                    {(passes || pt.min !== undefined || pt.max !== undefined) && (
                      <div className="ed-pass" data-testid="pass-through">
                        <div className="ed-help">Which pieces, and how many, it may pass. All the limits below apply together; a filter alone allows pieces of any owner.</div>
                        <label className="ed-inline">must pass at least <Field schema={ptSchema.min ?? {}} name="min" value={pt.min} onChange={(v) => setPt("min", v)} ctx={{ ...ctx, context: "pieceStatic", bindings: undefined }} /> piece(s) before it can stop</label>
                        <label className="ed-inline">passes at most <Field schema={ptSchema.max ?? {}} name="max" value={pt.max} onChange={(v) => setPt("max", v)} ctx={{ ...ctx, context: "pieceStatic", bindings: undefined }} /> piece(s)</label>
                        <div className="ed-inline">only these pieces (types, tags, or a condition on <code>$passed</code>):</div>
                        <Field schema={ptSchema.pieces ?? {}} name="pieces" value={pt.pieces} onChange={(v) => setPt("pieces", v)} ctx={ctx} />
                      </div>
                    )}
                    <label className="ed-check">
                      <input type="checkbox" disabled={ro} checked={!!path.screens} onChange={(e) => setPath({ ...path, screens: e.target.checked ? { count: 1 } : undefined })} /> hopper: must jump exactly
                      <input type="number" min={1} disabled={!path.screens || ro} value={path.screens?.count ?? 1} onChange={(e) => setPath({ ...path, screens: { count: Math.max(1, Number(e.target.value) || 1) } })} /> piece(s)
                    </label>
                  </div>
                </div>
              )}
              {r.type === "leap" && <div className="ed-help">Jumps land directly on the target square: pieces in between do not block (like a knight).</div>}
              <RuleAnimation value={r.animation as JsonObject | undefined} ro={ro} onChange={(v) => onChange(v ? { ...r, animation: v } : (({ animation: _a, ...x }) => x)(r))} />
              <label className="ed-check">
                <input type="checkbox" disabled={ro} checked={r.threatens !== false} onChange={(e) => onChange(e.target.checked ? (({ threatens: _t, ...x }) => x)(r) : { ...r, threatens: false })} /> attacks the squares it reaches (gives check)
              </label>
            </div>
          </div>
          <details className="ed-advanced">
            <summary>All settings (conditions, tags, actions, captures…)</summary>
            {prim ? <ObjectFields schema={prim.schema as never} value={r} onChange={onChange} ctx={ctx} skip={shown} /> : <div className="muted small">Unknown movement type.</div>}
          </details>
        </div>
      )}
    </section>
  );
}

/** Pick another piece and copy (some of) its movement rules. */
function CopyMovement({ ctx, onPick, onClose }: { ctx: FormContext; onPick(rules: Rule[], replace: boolean): void; onClose(): void }) {
  const [q, setQ] = useState("");
  const [piece, setPiece] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const pieces = useMemo(() => ctx.registry.list("piece").filter((e) => suggestable(e.id)).map((e) => ({ id: e.id, name: String(e.raw.name ?? e.id), rules: ((ctx.registry.get(e.id)?.movementRules ?? e.raw.movementRules ?? []) as Rule[]) })).filter((p) => p.rules.length), [ctx.registry]);
  const shown = pieces.filter((p) => `${p.name} ${p.id}`.toLowerCase().includes(q.toLowerCase()));
  const cur = pieces.find((p) => p.id === piece);
  return (
    <div className="modal" role="dialog" aria-label="Copy movement" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ed-dialog wide">
        <h3>Copy movement from another piece</h3>
        <input autoFocus type="search" placeholder="Search pieces…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="ed-copy-grid">
          {shown.map((p) => (
            <button key={p.id} className={p.id === piece ? "on" : ""} onClick={() => { setPiece(p.id); setChosen(new Set(p.rules.map((_, i) => i))); }} data-piece={p.id}>
              <DefIcon icon={p.id} lookup={ctx.lookup} size={28} />
              <MoveDiagram rules={p.rules} size={64} radius={3} />
              <span>{p.name}</span>
            </button>
          ))}
        </div>
        {cur && (
          <div className="ed-copy-rules">
            {cur.rules.map((r, i) => (
              <label key={i} className="ed-check">
                <input type="checkbox" checked={chosen.has(i)} onChange={(e) => setChosen((s) => { const n = new Set(s); if (e.target.checked) n.add(i); else n.delete(i); return n; })} />
                <MoveDiagram rules={[r]} size={36} radius={3} /> {String(r.id ?? `rule ${i + 1}`)} <span className="muted small">{String(r.description ?? "")}</span>
              </label>
            ))}
          </div>
        )}
        <div className="ed-dlg-actions">
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-secondary" disabled={!cur || !chosen.size} onClick={() => onPick(cur!.rules.filter((_, i) => chosen.has(i)), true)}>Replace movement</button>
          <button className="btn-primary" disabled={!cur || !chosen.size} data-testid="copy-movement-add" onClick={() => onPick(cur!.rules.filter((_, i) => chosen.has(i)), false)}>Add to movement</button>
        </div>
      </div>
    </div>
  );
}

export { MARK_LABEL };
