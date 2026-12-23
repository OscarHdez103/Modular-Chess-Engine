/**
 * The visual editor of a pack's manifest.json: name and description, version (with bump buttons),
 * the engine versions it works with, licence (suggestions, any text allowed), dependencies (pick
 * installed packs, version ranges with presets and a live check against what is installed,
 * optional dependencies, references not declared yet), changelog and the rarely needed fields.
 */
import { useMemo, useState, type ReactNode } from "react";
import semver from "semver";
import type { JsonObject, JsonValue } from "../../core/json.js";
import { ENGINE_VERSION } from "../../core/version.js";
import type { ContentRegistry } from "../../content/registry.js";

type Card = (key: string, title: string, icon: string, body: ReactNode, description?: string) => ReactNode;

export const LICENSES: { id: string; text: string }[] = [
  { id: "CC-BY-4.0", text: "Anyone may share and change it, with credit to you." },
  { id: "CC-BY-SA-4.0", text: "Like CC-BY, and changed versions must use the same licence." },
  { id: "CC-BY-NC-4.0", text: "Share and change with credit, but not for money." },
  { id: "CC0-1.0", text: "No rights reserved: anyone may do anything with it." },
  { id: "MIT", text: "A short permissive licence (common for code)." },
  { id: "Apache-2.0", text: "Permissive, with an explicit patent grant." },
  { id: "GPL-3.0-or-later", text: "Changed versions must stay open under the GPL." },
  { id: "All rights reserved", text: "Others may play it but not share or change it without asking you." },
];

const ENGINE_PRESETS = (() => {
  const major = semver.major(ENGINE_VERSION);
  const minor = semver.minor(ENGINE_VERSION);
  const next = major === 0 ? `<1.0.0` : `<${major + 1}.0.0`;
  return [
    { label: `This engine and its compatible updates (>=${major}.${minor}.0 ${next})`, value: `>=${major}.${minor}.0 ${next}` },
    { label: "Any engine version (*)", value: "*" },
    { label: `Exactly this engine (${ENGINE_VERSION})`, value: ENGINE_VERSION },
  ];
})();

/** Version-range presets for a dependency on a pack at `v`. */
export function rangePresets(v: string): { label: string; value: string }[] {
  const ok = semver.valid(v) ? v : "1.0.0";
  const major = semver.major(ok);
  return [
    { label: `Compatible updates (^${ok})`, value: `^${ok}` },
    { label: `Any ${major}.x version (^${major}.0.0)`, value: `^${major}.0.0` },
    { label: `Bug fixes only (~${ok})`, value: `~${ok}` },
    { label: `This version or newer (>=${ok})`, value: `>=${ok}` },
    { label: `Exactly ${ok}`, value: ok },
    { label: "Any version (*)", value: "*" },
  ];
}

/** Whether an installed pack version satisfies a range ("ok" / "no" / "bad-range" / "missing"). */
export function dependencyStatus(range: string, installed: string | undefined): "ok" | "no" | "bad-range" | "missing" {
  if (!semver.validRange(range)) return "bad-range";
  if (!installed) return "missing";
  return semver.satisfies(installed, range) ? "ok" : "no";
}

export function ManifestEditor({ value, onChange, readOnly, registry, packId, card }: { value: JsonObject; onChange: (v: JsonObject) => void; readOnly: boolean; registry: ContentRegistry; packId: string; card: Card }) {
  const v = value as Record<string, JsonValue>;
  const set = (k: string, x: JsonValue | undefined) => {
    const next = { ...v } as Record<string, JsonValue>;
    if (x === undefined || x === "") delete next[k];
    else next[k] = x;
    onChange(next as JsonObject);
  };
  const deps = (v.dependencies ?? {}) as Record<string, string>;
  const optional = (v.optionalDependencies ?? {}) as Record<string, string>;
  const installed = useMemo(() => [...registry.packs.values()].filter((p) => p.id !== packId), [registry, packId]);
  const versionOf = (id: string) => (registry.packs.get(id)?.manifest?.version as string | undefined) ?? undefined;
  const nameOf = (id: string) => String(registry.packs.get(id)?.manifest?.name ?? id);
  // Packs this pack's definitions reference (ids of other namespaces).
  const referenced = useMemo(() => {
    const out = new Set<string>();
    for (const e of registry.list(undefined, { includeInvalid: true })) {
      if (e.packId !== packId) continue;
      for (const m of JSON.stringify(e.raw).matchAll(/"([a-z][a-z0-9_]*):[a-z_]+\/[a-z0-9_/]+"/g)) if (m[1] !== packId && registry.packs.has(m[1]!)) out.add(m[1]!);
    }
    return out;
  }, [registry, packId]);
  const undeclared = [...referenced].filter((id) => !(id in deps) && !(id in optional));
  const [adding, setAdding] = useState("");

  const version = String(v.version ?? "");
  const validVersion = !!semver.valid(version);
  const bump = (kind: "patch" | "minor" | "major") => validVersion && set("version", semver.inc(version, kind)!);
  const engine = String(v.engineVersion ?? "");
  const engineOk = !!semver.validRange(engine) && semver.satisfies(ENGINE_VERSION, engine);
  const license = String(v.license ?? "");
  const known = LICENSES.find((l) => l.id.toLowerCase() === license.toLowerCase());

  const setDep = (id: string, range: string | null, opt: boolean) => {
    const d = { ...deps };
    const o = { ...optional };
    delete d[id];
    delete o[id];
    if (range !== null) (opt ? o : d)[id] = range;
    const next = { ...v } as Record<string, JsonValue>;
    next.dependencies = d;
    if (Object.keys(o).length) next.optionalDependencies = o;
    else delete next.optionalDependencies;
    onChange(next as JsonObject);
  };
  const addDep = (id: string) => {
    const ver = versionOf(id) ?? "1.0.0";
    setDep(id, `^${semver.valid(ver) ? `${semver.major(ver)}.0.0` : "1.0.0"}`, false);
  };

  const depRows = [...Object.entries(deps).map(([id, r]) => ({ id, r, opt: false })), ...Object.entries(optional).map(([id, r]) => ({ id, r, opt: true }))];
  const changelog = (Array.isArray(v.changelog) ? v.changelog : []) as { version: string; date?: string; changes: string[] }[];
  const setChangelog = (c: typeof changelog) => set("changelog", c.length ? (c as unknown as JsonValue) : undefined);

  return (
    <div className="ed-manifest" data-testid="manifest-editor">
      {card("mf-about", "About the pack", "📦", (
        <div className="mf-grid">
          <label>Name<input value={String(v.name ?? "")} disabled={readOnly} onChange={(e) => set("name", e.target.value)} data-testid="mf-name" /></label>
          <label>Author<input value={String(v.author ?? "")} disabled={readOnly} placeholder="You (shown in the pack list)" onChange={(e) => set("author", e.target.value)} data-testid="mf-author" /></label>
          <label className="wide">Description<textarea rows={3} value={String(v.description ?? "")} disabled={readOnly} placeholder="What the pack adds, in a sentence or two." onChange={(e) => set("description", e.target.value)} data-testid="mf-description" /></label>
          <div className="wide muted small">Pack id <code>{String(v.id ?? packId)}</code> — the namespace of every definition. Rename it from the pack's menu in the tree: that updates every identifier and reference.</div>
        </div>
      ), "Name, author and description shown in the pack list.")}
      {card("mf-version", "Version", "🏷", (
        <div className="mf-grid">
          <label>
            Pack version
            <span className="mf-inline">
              <input value={version} disabled={readOnly} onChange={(e) => set("version", e.target.value)} className={validVersion ? "" : "bad"} data-testid="mf-version" style={{ width: "8em" }} />
              {!readOnly && validVersion && (
                <>
                  <button className="btn-ghost btn-sm" title="A fix that changes nothing else" onClick={() => bump("patch")} data-testid="mf-bump-patch">+ fix</button>
                  <button className="btn-ghost btn-sm" title="New content; what existed still works the same" onClick={() => bump("minor")} data-testid="mf-bump-minor">+ feature</button>
                  <button className="btn-ghost btn-sm" title="Changes that can break games, saves or packs using this one" onClick={() => bump("major")} data-testid="mf-bump-major">+ breaking</button>
                </>
              )}
            </span>
            <span className={`small ${validVersion ? "muted" : "error"}`}>{validVersion ? "major.minor.patch — packs that depend on this one use it to check compatibility." : "Use three numbers: major.minor.patch (e.g. 1.2.0)."}</span>
          </label>
          <label>
            Works with engine versions
            <span className="mf-inline">
              <input value={engine} disabled={readOnly} onChange={(e) => set("engineVersion", e.target.value)} className={engineOk ? "" : "bad"} data-testid="mf-engine" style={{ width: "12em" }} />
              {!readOnly && (
                <select value="" onChange={(e) => e.target.value && set("engineVersion", e.target.value)} aria-label="Engine version presets" data-testid="mf-engine-preset">
                  <option value="">Presets…</option>
                  {ENGINE_PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                </select>
              )}
            </span>
            <span className={`small ${engineOk ? "muted" : "error"}`}>{engineOk ? `✓ This app's engine (${ENGINE_VERSION}) is in the range.` : semver.validRange(engine) ? `This app's engine (${ENGINE_VERSION}) is not in the range: the pack will not load.` : "Not a version range (e.g. >=0.1.0 <1.0.0, or *)."}</span>
          </label>
        </div>
      ))}
      {card("mf-license", "Licence", "⚖", (
        <div className="mf-grid">
          <label className="wide">
            Licence (any text; suggestions below)
            <input list="mf-licenses" value={license} disabled={readOnly} placeholder="e.g. CC-BY-4.0, or your own terms" onChange={(e) => set("license", e.target.value)} data-testid="mf-license" />
            <datalist id="mf-licenses">{LICENSES.map((l) => <option key={l.id} value={l.id}>{l.text}</option>)}</datalist>
            <span className="small muted" data-testid="mf-license-help">{known ? known.text : license ? "Your own terms." : "Say what others may do with your pack (share it, change it, sell it). Leave empty if you have not decided."}</span>
          </label>
          {!readOnly && (
            <div className="wide mf-chips">
              {LICENSES.map((l) => <button key={l.id} className={`chip${known?.id === l.id ? " on" : ""}`} title={l.text} onClick={() => set("license", l.id)}>{l.id}</button>)}
            </div>
          )}
        </div>
      ), "What others may do with your pack.")}
      {card("mf-deps", "Dependencies", "🔗", (
        <div className="mf-deps" data-testid="mf-deps">
          {undeclared.length > 0 && (
            <div className="ed-banner warn small" data-testid="mf-undeclared">
              Your definitions use {undeclared.map((id) => <b key={id}>{nameOf(id)} </b>)}without declaring {undeclared.length > 1 ? "them" : "it"}.
              {!readOnly && <button className="btn-primary btn-sm" onClick={() => { const d = { ...deps }; for (const id of undeclared) { const ver = versionOf(id) ?? "1.0.0"; d[id] = `^${semver.valid(ver) ? `${semver.major(ver)}.0.0` : "1.0.0"}`; } set("dependencies", d); }} data-testid="mf-add-undeclared">Add {undeclared.length > 1 ? "them" : "it"}</button>}
            </div>
          )}
          {depRows.length === 0 && <div className="muted small">No dependencies: the pack only uses its own definitions.</div>}
          {depRows.length > 0 && (
            <table className="mf-table">
              <thead><tr><th>Pack</th><th>Versions</th><th>Installed</th><th title="Optional: the pack also loads without it">Optional</th><th /></tr></thead>
              <tbody>
                {depRows.map(({ id, r, opt }) => {
                  const inst = versionOf(id);
                  const st = dependencyStatus(r, inst);
                  return (
                    <tr key={id} data-testid={`mf-dep-${id}`}>
                      <td><b>{nameOf(id)}</b> <code className="muted tiny">{id}</code>{referenced.has(id) && <span className="muted tiny"> · used</span>}</td>
                      <td>
                        <span className="mf-inline">
                          <input value={r} disabled={readOnly} onChange={(e) => setDep(id, e.target.value, opt)} className={st === "bad-range" ? "bad" : ""} style={{ width: "9em" }} aria-label={`Versions of ${id}`} data-testid={`mf-range-${id}`} />
                          {!readOnly && (
                            <select value="" onChange={(e) => e.target.value && setDep(id, e.target.value, opt)} aria-label={`Version presets for ${id}`} data-testid={`mf-range-preset-${id}`}>
                              <option value="">Presets…</option>
                              {rangePresets(inst ?? "1.0.0").map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                            </select>
                          )}
                        </span>
                      </td>
                      <td className={`small ${st === "ok" ? "ok" : "error"}`} data-testid={`mf-status-${id}`}>{st === "ok" ? `✓ ${inst}` : st === "no" ? `✗ ${inst} is not in the range` : st === "missing" ? (opt ? "not installed (optional)" : "✗ not installed") : "✗ not a range"}</td>
                      <td><input type="checkbox" checked={opt} disabled={readOnly} onChange={(e) => setDep(id, r, e.target.checked)} aria-label={`${id} is optional`} /></td>
                      <td>{!readOnly && <button className="ed-x" title={referenced.has(id) ? "Your definitions use this pack: they stop loading without the dependency" : "Remove"} onClick={() => setDep(id, null, opt)} data-testid={`mf-remove-${id}`}>✕</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {!readOnly && (
            <div className="mf-inline">
              <select value={adding} onChange={(e) => setAdding(e.target.value)} aria-label="Add a dependency" data-testid="mf-add-dep">
                <option value="">Add a dependency…</option>
                {installed.filter((p) => !(p.id in deps) && !(p.id in optional)).map((p) => <option key={p.id} value={p.id}>{String(p.manifest?.name ?? p.id)} ({p.id} {String(p.manifest?.version ?? "")})</option>)}
              </select>
              <button className="btn-secondary btn-sm" disabled={!adding} onClick={() => { addDep(adding); setAdding(""); }} data-testid="mf-add-dep-btn">＋ Add</button>
            </div>
          )}
          <div className="muted small">Definitions may only use other packs declared here. Versions: <code>^1.2.0</code> = 1.2.0 or any later 1.x; <code>~1.2.0</code> = 1.2.x; <code>*</code> = any.</div>
        </div>
      ), "Other packs this one uses, and which of their versions work.")}
      {card("mf-changelog", "Changelog", "📝", (
        <div className="mf-changelog" data-testid="mf-changelog">
          {changelog.map((c, i) => (
            <div key={i} className="mf-log">
              <span className="mf-inline">
                <input value={c.version} disabled={readOnly} onChange={(e) => setChangelog(changelog.map((x, j) => (j === i ? { ...x, version: e.target.value } : x)))} style={{ width: "7em" }} aria-label="Version" />
                <input type="date" value={c.date ?? ""} disabled={readOnly} onChange={(e) => setChangelog(changelog.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))} aria-label="Date" />
                {!readOnly && <button className="ed-x" title="Remove this entry" onClick={() => setChangelog(changelog.filter((_, j) => j !== i))}>✕</button>}
              </span>
              <textarea rows={Math.max(2, c.changes.length)} value={c.changes.join("\n")} disabled={readOnly} placeholder="One change per line" onChange={(e) => setChangelog(changelog.map((x, j) => (j === i ? { ...x, changes: e.target.value.split("\n") } : x)))} aria-label="Changes" />
            </div>
          ))}
          {!readOnly && !changelog.some((c) => c.version === version) && (
            <button className="btn-ghost btn-sm" onClick={() => setChangelog([{ version: version || "1.0.0", date: new Date().toISOString().slice(0, 10), changes: [""] }, ...changelog])} data-testid="mf-add-log">＋ Entry for version {version || "1.0.0"}</button>
          )}
        </div>
      ), "What changed in each version (optional).")}
      {card("mf-more", "More", "⚙", (
        <div className="mf-grid">
          <label>Preview image (path in the pack)<input value={String(v.preview ?? "")} disabled={readOnly} placeholder="e.g. assets/preview.png" onChange={(e) => set("preview", e.target.value)} /></label>
          <label>Folders to load (empty = all)<input value={Array.isArray(v.include) ? (v.include as string[]).join(", ") : ""} disabled={readOnly} placeholder="e.g. pieces, gamemodes" onChange={(e) => set("include", e.target.value.trim() ? e.target.value.split(",").map((x) => x.trim()).filter(Boolean) : undefined)} /></label>
        </div>
      ), "Preview image and which folders are loaded.")}
    </div>
  );
}
