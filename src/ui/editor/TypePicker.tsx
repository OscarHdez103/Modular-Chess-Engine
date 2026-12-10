/**
 * Searchable, categorised picker for "what kind of thing is this" choices (action types,
 * condition types, movement/rule/placement primitives, expression operators). Each option shows
 * a description; the highlighted one shows its parameters, an example and where existing content
 * uses it, with buttons to insert that example or open the definition it comes from.
 */
import { useMemo, useRef, useState, type ReactNode } from "react";
import { Popover, usePopover } from "./Popover.js";

export interface TypeOption {
  value: string;
  label: string;
  category?: string;
  description?: string;
  /** Parameter name → short description (→ example value). */
  params?: [string, string, unknown?][];
  /** A ready-made value (inserted with "Use example"). */
  example?: unknown;
  /** More ready-made values: e.g. minimal and with every parameter. */
  examples?: { label: string; value: unknown }[];
  status?: string;
  icon?: ReactNode;
}

export interface ContentExample {
  id: string;
  name: string;
  snippet: unknown;
}

export function TypePicker({ options, value, onPick, placeholder = "Choose…", label, disabled, examples, openDefinition, compact, testid, adapt = (v) => v }: {
  /** Fits example values to where they will be inserted (available bindings). */
  adapt?(v: unknown): unknown;
  options: TypeOption[];
  value: string;
  onPick(value: string, snippet?: unknown): void;
  placeholder?: string;
  label: string;
  disabled?: boolean;
  /** Existing content using an option (shown in the detail pane). */
  examples?(value: string): ContentExample[];
  openDefinition?(id: string): void;
  compact?: boolean;
  testid?: string;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = usePopover();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [hi, setHi] = useState<string | null>(null);
  const cats = useMemo(() => [...new Set(options.map((o) => o.category ?? ""))].filter(Boolean), [options]);
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return options.filter((o) => (!cat || o.category === cat) && words.every((w) => `${o.value} ${o.label} ${o.description ?? ""} ${o.category ?? ""}`.toLowerCase().includes(w)));
  }, [options, q, cat]);
  const cur = options.find((o) => o.value === value);
  const focus = options.find((o) => o.value === (hi ?? value)) ?? shown[0];
  // Read-only pickers still open, to browse the catalogue and existing content.
  const pick = (v: string, snippet?: unknown) => {
    if (disabled) return setOpen(false);
    onPick(v, snippet);
    setOpen(false);
    setQ("");
  };
  const groups = cat || q ? [["", shown] as const] : cats.length ? cats.map((c) => [c, shown.filter((o) => o.category === c)] as const) : [["", shown] as const];
  const ex = focus && examples ? examples(focus.value) : [];
  return (
    <>
      <button ref={anchor} type="button" className={`ed-type-btn${compact ? " compact" : ""}${disabled ? " ro" : ""}`} onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open} aria-label={label} data-testid={testid} title={cur?.description}>
        {cur ? (
          <>
            {cur.icon}
            <b>{cur.label}</b>
            {!compact && cur.category && <span className="muted small">{cur.category}</span>}
          </>
        ) : (
          <span className="muted">{value ? value : placeholder}</span>
        )}
        <span className="caret">▾</span>
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={640} role="listbox" label={label} className="ed-type-pop">
        <input
          autoFocus
          placeholder="Search by name or what it does…"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setHi(null);
          }}
          onKeyDown={(e) => {
            const i = shown.findIndex((o) => o.value === focus?.value);
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const n = shown[Math.max(0, Math.min(shown.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
              if (n) setHi(n.value);
            } else if (e.key === "Enter" && focus) pick(focus.value);
          }}
        />
        {cats.length > 1 && (
          <div className="ed-pop-tabs" role="tablist">
            {["", ...cats].map((c) => (
              <button key={c || "all"} role="tab" aria-selected={cat === c} onClick={() => setCat(c)}>
                {c || "All"}
              </button>
            ))}
          </div>
        )}
        <div className="ed-pop-split">
          <div className="ed-pop-list">
            {shown.length === 0 && <div className="muted small">Nothing matches “{q}”.</div>}
            {groups.map(([g, list]) =>
              list.length ? (
                <div key={g || "all"}>
                  {g && <div className="ed-pop-group">{g}</div>}
                  {list.map((o) => (
                    <button key={o.value} role="option" aria-selected={o.value === value} className={`ed-opt${focus?.value === o.value ? " hi" : ""}`} onMouseEnter={() => setHi(o.value)} onFocus={() => setHi(o.value)} onClick={() => pick(o.value)} title={o.description}>
                      <span className="ed-opt-head">
                        {o.icon}
                        <b>{o.label}</b>
                        {o.status === "planned" && <span className="muted small">planned</span>}
                        <code>{o.value}</code>
                      </span>
                      {o.description && <span className="ed-opt-desc">{o.description}</span>}
                    </button>
                  ))}
                </div>
              ) : null,
            )}
          </div>
          {focus && (
            <div className="ed-pop-detail" aria-label="Details">
              <h4>{focus.label}</h4>
              {focus.description && <div>{focus.description}</div>}
              {focus.params && focus.params.length > 0 && (
                <table>
                  <tbody>
                    {focus.params.map(([n, d, ex]) => (
                      <tr key={n}>
                        <td>{n}</td>
                        <td>
                          {d}
                          {ex !== undefined && <div className="ed-param-eg">e.g. <code>{JSON.stringify(adapt(ex))}</code></div>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {focus.example !== undefined && (
                <>
                  <div className="muted small">Example</div>
                  <pre>{JSON.stringify(adapt(focus.example), null, 1)}</pre>
                  {!disabled && (
                    <button className="btn-secondary small" onClick={() => pick(focus.value, adapt(focus.example))}>
                      Use this example
                    </button>
                  )}
                </>
              )}
              {(focus.examples ?? []).filter((x) => JSON.stringify(x.value) !== JSON.stringify(focus.example)).map((x) => (
                <div key={x.label} data-testid={`picker-example-${x.label}`}>
                  <div className="muted small">{x.label}</div>
                  <pre>{JSON.stringify(adapt(x.value), null, 1)}</pre>
                  {!disabled && <button className="btn-secondary small" onClick={() => pick(focus.value, adapt(x.value))}>Use this example</button>}
                </div>
              ))}
              {ex.length > 0 && (
                <>
                  <div className="muted small">Used in content</div>
                  {ex.slice(0, 4).map((x, i) => (
                    <div key={`${x.id}${i}`} className="ed-pop-ex">
                      <div className="ed-opt-head">
                        <span>{x.name}</span>
                        {openDefinition && (
                          <button
                            className="ed-mini"
                            title="Open the definition"
                            onClick={() => {
                              setOpen(false);
                              openDefinition(x.id);
                            }}
                          >
                            ↗
                          </button>
                        )}
                        {!disabled && (
                          <button className="ed-mini" title="Insert a copy of this" onClick={() => pick(focus.value, x.snippet)}>
                            ⧉
                          </button>
                        )}
                      </div>
                      <pre>{JSON.stringify(x.snippet, null, 1).slice(0, 400)}</pre>
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </div>
      </Popover>
    </>
  );
}

/**
 * Finds objects in content whose `key` equals a value (e.g. {"type": "skipTurn"} or
 * {"op": "randomInt"}), for "used in content" examples. Results are cached per registry.
 */
const cache = new WeakMap<object, Map<string, ContentExample[]>>();
export function findUsages(registry: { list(kind?: undefined): { id: string; raw: unknown }[] }, key: string, value: string, where?: (path: string[]) => boolean): ContentExample[] {
  let m = cache.get(registry);
  if (!m) cache.set(registry, (m = new Map()));
  const ck = `${key}:${value}:${where ? where.toString() : ""}`;
  const hit = m.get(ck);
  if (hit) return hit;
  const out: ContentExample[] = [];
  const entries = registry.list();
  for (const e of entries) {
    const visit = (v: unknown, path: string[]) => {
      if (out.length >= 8 || !v || typeof v !== "object") return;
      if (Array.isArray(v)) return v.forEach((x, i) => visit(x, [...path, String(i)]));
      const o = v as Record<string, unknown>;
      if (o[key] === value && (!where || where(path))) {
        out.push({ id: e.id, name: String((e.raw as { name?: string }).name ?? e.id), snippet: o });
        return;
      }
      for (const [k, x] of Object.entries(o)) visit(x, [...path, k]);
    };
    visit(e.raw, []);
    if (out.length >= 8) break;
  }
  m.set(ck, out);
  return out;
}
