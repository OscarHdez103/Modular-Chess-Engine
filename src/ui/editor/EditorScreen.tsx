/**
 * Content editor (spec §31): content tree (left), visual or raw JSON editing (centre), properties,
 * references and documentation (right), problems and log (bottom), and a toolbar with Save,
 * Reload, Undo, Redo, Validate, Test and Play. Built-in content is read-only and can be duplicated
 * into the user's packs.
 */
import { GlyphMaker } from "./GlyphEditor.js";
import { VisualPreview } from "../Visuals.js";
import { EditorAi } from "./EditorAi.js";
import { downloadBlob } from "../download.js";
import { Splitter, useEditorLayout, type HideablePanel } from "./layout.js";
import { CellAppearancePreview } from "../cell-appearance.js";
import { assetUrlById } from "../assets.js";
import { hiddenPacks, hiddenPacksVersion, onHiddenPacks, suggestable } from "./hidden-packs.js";
import { BackButton } from "../BackButton.js";
import { closeAllPopovers } from "./Popover.js";
import { ErrorBoundary } from "../ErrorBoundary.js";
import { PlayerRegions } from "./RegionsPanel.js";
import { glyphMarkup, resolvePieceColors, roleMarkupIn, type PieceStyle } from "../pieces.js";
import { bindingsFor, describeDefinition, type BindingInfo } from "./logic.js";
import { preferredRef, setExampleContexts, setExampleRefs } from "./examples.js";
import { SearchBar } from "./SearchBar.js";
import type { SearchHit } from "./search.js";
import { TestRunner, loadRecentTests, rememberTest, type TestConfig } from "./TestRunner.js";
import "./editor.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { KIND_FOLDERS, type DefinitionKind } from "../../core/ids.js";
import type { Diagnostic } from "../../core/diagnostics.js";
import type { JsonObject, JsonValue } from "../../core/json.js";
import { ManifestEditor } from "./ManifestEditor.js";
import { DEFINITION_SCHEMAS, manifestSchema } from "../../content/schema/definitions.js";
import type { ContentRegistry, DefinitionEntry } from "../../content/registry.js";
import type { Runtime } from "../../runtime/bootstrap.js";
import { engineCompatibility } from "../../engines/compat.js";
import { logRecords, logVersion, onLog } from "../../core/log.js";
import { DefIcon } from "../DefIcon.js";
import { MiniBoard } from "../screens.js";
import type { BoardTheme } from "../Board.js";
import { EditorWorkspace, parseDoc, stringify, type DeepSearchResult, type EditorDoc } from "./workspace.js";
import { Field, GENERAL, ObjectFields, initialValue, type FormContext } from "./form.js";
import { JsonEditor, formatJson, openJsonFind } from "./JsonEditor.js";
import { AppearancePreview, MovementTester } from "./PieceTester.js";
import { KINDS, KIND_ORDER, fieldLabel } from "./names.js";
import { ContentTree, type TreeAction } from "./ContentTree.js";
import { MovementEditor, MoveDiagram } from "./MovementEditor.js";
import { BoardEditor } from "./BoardEditor.js";
import { PositionEditor } from "./PositionEditor.js";
import { ClockPreview, ConditionBuilder, ConditionPreview, ControlDiagram, TriggerFlow } from "./LogicEditors.js";
import { BotTester } from "./BotTester.js";
import type { PlatformServices, Settings } from "../settings.js";

type Schema = Record<string, unknown> & { properties?: Record<string, Record<string, unknown>>; required?: string[]; description?: string; title?: string };

const KIND_LABEL: Record<string, string> = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.many]));
const KIND_ONE: Record<string, string> = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.one]));
const KIND_ICON: Record<string, string> = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.icon]));

export interface EditorProps {
  runtime: Runtime;
  registry: ContentRegistry;
  workspace: EditorWorkspace;
  theme: BoardTheme;
  onBack(): void;
  /** Starts a game of `gamemodeId` with the given (sandbox) runtime. */
  onTest(runtime: Runtime, registry: ContentRegistry, config: TestConfig): void;
  /** Saved content changed: the app reloads its registry. */
  onSaved(registry: ContentRegistry): void;
  platform: PlatformServices;
  /** Switches a pack on for play (the same as the Content Packs screen). */
  onEnablePack?(packId: string): Promise<void>;
  /** App settings (the AI panel reads the model settings). */
  settings?: Settings;
  /** Opens the AI model setup. */
  onAiSetup?(): void;
}

const VIEW_KEY = "modular-chess.editor-view";
/** Open/closed state of tree nodes and cards, kept across sessions. */
function loadOpenState(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(VIEW_KEY) ?? "{}") as Record<string, boolean>;
  } catch {
    return {};
  }
}
function saveOpenState(s: Record<string, boolean>): void {
  try {
    localStorage.setItem(VIEW_KEY, JSON.stringify(s));
  } catch {
    /* not persisted */
  }
}

export function EditorScreen({ workspace: ws, theme, onBack, onTest, onSaved, platform, onEnablePack, settings, onAiSetup }: EditorProps) {
  useSyncExternalStore((f) => ws.subscribe(f), () => ws.version);
  // Examples name real definitions and the bindings of the place they go.
  setExampleRefs((k) => preferredRef(ws.registry.list(k as never)));
  setExampleContexts((c) => bindingsFor(ws.runtime.registries.extensions, c).map((b) => b.name));
  const [active, setActiveState] = useState<string | null>(ws.view.active);
  const [mode, setModeState] = useState<Record<string, "visual" | "json">>(ws.view.mode);
  const setActive = (k: string | null) => {
    ws.view.active = k;
    setActiveState(k);
  };
  const setMode = (f: (m: Record<string, "visual" | "json">) => Record<string, "visual" | "json">) =>
    setModeState((m) => {
      const n = f(m);
      ws.view.mode = n;
      return n;
    });
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<string>("");
  const [openState, setOpenStateRaw] = useState<Record<string, boolean>>(() => ({ ...loadOpenState(), ...ws.view.open }));
  const setOpenState = (n: Record<string, boolean>) => {
    ws.view.open = n;
    saveOpenState(n);
    setOpenStateRaw(n);
  };
  const [bottom, setBottom] = useState<"problems" | "log" | "find" | null>("problems");
  // Resizable, hideable panels and the AI panel (sizes and visibility kept between sessions;
  // Reset layout restores the defaults). Hidden panels stay mounted, so nothing they hold is lost.
  const lay = useEditorLayout();
  const aiOpen = lay.aiOpen;
  const setAiOpen = (v: boolean) => {
    ws.view.aiOpen = v;
    lay.setAiOpen(v);
  };
  useEffect(() => {
    // The global AI indicator asks for the panel through the workspace view.
    if (ws.view.aiOpen && !lay.aiOpen) lay.setAiOpen(true);
    else ws.view.aiOpen = lay.aiOpen;
  });
  const [aiMounted, setAiMounted] = useState(aiOpen);
  if (aiOpen && !aiMounted) setAiMounted(true);
  const togglePanel = (p: HideablePanel) => lay.setHidden(p, !lay.hidden[p]);
  /** Opens a bottom tab on request (validate, deep search): a hidden bottom panel comes back. */
  const showBottom = (tab: "problems" | "log" | "find") => {
    setBottom(tab);
    if (lay.hidden.bottom) lay.setHidden("bottom", false);
  };
  /** A deep-search hit to show in the opened definition (its find bar opens on that match). */
  const [findReq, setFindReq] = useState<FindRequest | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        showBottom("find");
        setTimeout(() => (document.querySelector('[data-testid="ed-deep-input"]') as HTMLInputElement | null)?.focus(), 0);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  useEffect(() => {
    if (dialog) closeAllPopovers();
  }, [dialog]);
  const [tabMenu, setTabMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!tabMenu) return;
    const close = () => setTabMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("blur", close);
    window.addEventListener("mc:close-popovers", close);
    return () => (window.removeEventListener("click", close), window.removeEventListener("blur", close), window.removeEventListener("mc:close-popovers", close));
  }, [tabMenu]);
  /** Closes tabs, asking first when some have unsaved changes. */
  const closeTabs = (keys: string[]) => {
    if (!keys.length) return;
    if (keys.some((k) => { const d = ws.docs.get(k); return d && d.text !== d.saved; })) return setDialog({ kind: "close", keys });
    closeNow(keys);
  };
  const closeNow = (keys: string[]) => {
    const order = [...ws.docs.keys()];
    for (const k of keys) ws.close(k);
    if (active && keys.includes(active)) {
      const i = order.indexOf(active);
      const rest = order.filter((k) => !keys.includes(k));
      setActive(rest[Math.min(Math.max(0, i - 1), rest.length - 1)] ?? null);
    }
  };
  /** Shows a file in the content tree: clears filters, expands its pack and folders, scrolls to it. */
  const revealInTree = (packId: string, file: string) => {
    setQuery("");
    setKindFilter("");
    const parts = file.split("/").slice(0, -1);
    const open: Record<string, boolean> = { ...openState, [packId]: true };
    parts.forEach((_, i) => (open[`${packId}/${parts.slice(0, i + 1).join("/")}`] = true));
    setOpenState(open);
    setTimeout(() => {
      const el = document.querySelector(`[data-tree-path="${CSS.escape(`${packId}/${file}`)}"]`);
      el?.scrollIntoView({ block: "center" });
      el?.classList.add("flash");
      setTimeout(() => el?.classList.remove("flash"), 1200);
    }, 50);
  };
  const [toast, setToast] = useState<string | null>(null);
  const [jump, setJump] = useState<{ line: number; column: number; at: number } | null>(null);
  const [sandbox, setSandbox] = useState<{ runtime: Runtime; registry: ContentRegistry } | null>(null);
  const doc = active ? (ws.docs.get(active) ?? null) : null;

  const note = (t: string) => {
    setToast(t);
    setTimeout(() => setToast((x) => (x === t ? null : x)), 3500);
  };
  const guard = async (f: () => Promise<unknown>, ok?: string) => {
    try {
      await f();
      if (ok) note(ok);
    } catch (e) {
      note(`⚠ ${(e as Error).message}`);
    }
  };

  const open = useCallback(async (packId: string, file: string) => {
    const d = await ws.open(packId, file);
    setActive(d.key);
  }, [ws]);
  const openDefinition = useCallback((id: string) => {
    const e = ws.registry.entry(id);
    if (e) void open(e.packId, e.file);
    else note(`"${id}" does not exist (yet).`);
  }, [ws, open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Unsaved changes are validated (and a sandbox prepared) shortly after typing stops.
  const dirtyText = [...ws.docs.values()].map((d) => (d.text !== d.saved ? d.text : "")).join("\u0000");
  useEffect(() => {
    const t = setTimeout(() => {
      void ws.validate();
      void ws.sandbox().then(setSandbox).catch(() => setSandbox(null));
    }, 500);
    return () => clearTimeout(t);
  }, [ws, dirtyText, ws.registry]);

  /** Reload: shows changes made outside the editor and unsaved edits first, then asks. */
  const safeReload = async () => {
    const fresh = platform.refreshCustomContent ? await platform.refreshCustomContent() : null;
    const changes = fresh ? await ws.externalChanges(fresh) : [];
    const dirty = ws.dirty().filter((d) => !d.readOnly);
    if (!changes.length && !dirty.length) {
      await ws.reload();
      onSaved(ws.registry);
      return note("Reloaded: no changes on disk.");
    }
    setDialog({ kind: "reload", changes, fresh: fresh ?? {} });
  };

  const save = async (key?: string, force = false) => {
    // An invalid document can be saved anyway, or kept as a draft next to the saved version.
    if (key && !force) {
      const errs = await ws.errorsNow(key);
      if (errs.length) return setDialog({ kind: "saveInvalid", key, errors: errs.map((e) => e.message) });
    }
    await guard(async () => {
      if (key) await ws.save(key);
      else await ws.saveAll();
      onSaved(ws.registry);
    }, key ? "Saved." : "All changes saved.");
  };

  // Keyboard: Ctrl+S save, Ctrl+Shift+S save all, Ctrl+Z / Ctrl+Y outside the raw editor.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const inMonaco = (e.target as HTMLElement)?.closest?.(".ed-monaco");
      if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        void save(e.shiftKey ? undefined : (active ?? undefined));
      } else if (!inMonaco && (e.target as HTMLElement)?.tagName !== "INPUT" && (e.target as HTMLElement)?.tagName !== "TEXTAREA" && active) {
        if (e.key.toLowerCase() === "z") (e.preventDefault(), e.shiftKey ? ws.redo(active) : ws.undo(active));
        if (e.key.toLowerCase() === "y") (e.preventDefault(), ws.redo(active));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const lookup = useCallback((id: string) => {
    // Unsaved documents first, so previews follow the edits.
    for (const d of ws.docs.values()) {
      if (d.id === id && d.text !== d.saved) {
        const v = parseDoc(d.text).value;
        if (v) return v;
      }
    }
    return ws.registry.get(id) ?? ws.registry.entry(id)?.raw;
  }, [ws, ws.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirtyCount = ws.dirty().length;
  const problems = ws.problems.filter((d) => d.severity !== "info");
  const errors = problems.filter((d) => d.severity === "error").length;
  const gamemodeForTest = doc?.kind === "gamemode" ? doc.id : null;

  const test = async (c: TestConfig | string | null) => {
    const cfg = typeof c === "string" ? { gamemode: c } : c;
    if (!cfg) return note("Open a gamemode to test it.");
    await guard(async () => {
      const sb = await ws.sandbox();
      const e = sb.registry.entry(cfg.gamemode);
      if (!e || e.status !== "valid") throw new Error(`The gamemode has errors: ${(e?.diagnostics ?? []).filter((d) => d.severity === "error").map((d) => d.message).slice(0, 2).join("; ") || "not loaded"}`);
      rememberTest(cfg);
      onTest(sb.runtime, sb.registry, cfg);
    });
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "F5" || dialog) return;
      e.preventDefault();
      const last = loadRecentTests().find((c) => ws.registry.entry(c.gamemode)) ?? (gamemodeForTest ? { gamemode: gamemodeForTest } : null);
      if (last) void test(last);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  return (
    <div className={`editor${aiOpen && settings ? " with-ai" : ""}${bottom ? " bottom-open" : ""}`} style={lay.style} data-testid="editor">
      <header className="ed-toolbar">
        <BackButton onClick={() => (dirtyCount ? setDialog({ kind: "leave" }) : onBack())} testId="editor-back" />
        <div className="ed-title">
          <span className="ed-logo">✎</span> Content editor
        </div>
        <div className="ed-tools">
          <ToolBtn icon="💾" label="Save" disabled={!doc || doc.readOnly || doc.text === doc.saved} onClick={() => save(active!)} testid="ed-save" />
          <ToolBtn icon="🗂" label={`Save all${dirtyCount ? ` (${dirtyCount})` : ""}`} disabled={!dirtyCount} onClick={() => save()} testid="ed-save-all" />
          <ToolBtn icon="⟳" label="Reload" onClick={() => guard(safeReload)} testid="ed-reload" />
          <ToolBtn icon="📚" label="Library" onClick={() => setDialog({ kind: "library" })} testid="ed-library" />
          <span className="sep" />
          <ToolBtn icon="↶" label="Undo" disabled={!doc?.undo.length} onClick={() => active && ws.undo(active)} testid="ed-undo" />
          <ToolBtn icon="↷" label="Redo" disabled={!doc?.redo.length} onClick={() => active && ws.redo(active)} testid="ed-redo" />
          <span className="sep" />
          <ToolBtn icon="✔" label="Validate" onClick={() => guard(async () => { const p = await ws.validate(); showBottom("problems"); note(`${p.filter((d) => d.severity === "error").length} error(s), ${p.filter((d) => d.severity === "warning").length} warning(s).`); })} testid="ed-validate" />
          <TestRunner registry={sandbox?.registry ?? ws.registry} current={gamemodeForTest} run={(c) => void test(c)} />
          <span className="sep" />
          <span className="ed-view-toggles" role="group" aria-label="Panels">
            <ToolBtn icon="◧" label="Files" pressed={!lay.hidden.tree} onClick={() => togglePanel("tree")} testid="ed-toggle-tree" />
            <ToolBtn icon="◨" label="Properties" pressed={!lay.hidden.side} onClick={() => togglePanel("side")} testid="ed-toggle-side" />
            <ToolBtn icon="⬓" label="Panel" pressed={!lay.hidden.bottom} onClick={() => togglePanel("bottom")} testid="ed-toggle-bottom" />
            {settings && <ToolBtn icon="✨" label="AI" pressed={aiOpen} onClick={() => setAiOpen(!aiOpen)} testid="ed-ai-toggle" />}
          </span>
          <ToolBtn icon="⊞" label="Reset layout" disabled={!lay.custom} onClick={() => { lay.reset(); ws.view.aiOpen = false; }} testid="ed-reset-layout" />
        </div>
      </header>

      <aside className={`ed-tree${lay.hidden.tree ? " ed-hidden" : ""}`} aria-label="Content" aria-hidden={lay.hidden.tree || undefined}>
        <button className="ed-hide-btn" title="Hide the file tree (◧ Files in the toolbar shows it again)" aria-label="Hide the file tree" onClick={() => togglePanel("tree")} data-testid="ed-hide-tree">⟨</button>
        <Splitter edge="right" panel="tree" label="the content tree" onSize={(v) => lay.set("tree", v)} onReset={() => lay.set("tree", undefined)} />
        <div className="ed-tree-head">
          <input type="search" placeholder="Search name, id, kind:piece, tag:x…" value={query} onChange={(e) => setQuery(e.target.value)} data-testid="ed-search" />
          <div className="ed-tree-actions">
            <select aria-label="Filter by kind" value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
              <option value="">All kinds</option>
              {KIND_ORDER.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
            <button className="btn-secondary btn-sm" data-testid="ed-new" onClick={() => setDialog({ kind: "new" })}>＋ New</button>
            <button className="btn-ghost btn-sm" title="New content pack" onClick={() => setDialog({ kind: "pack" })}>＋ Pack</button>
            <label className="btn-ghost btn-sm ed-import" title="Import a pack bundle (.json: exported from the editor, or an AI proposal's download)">
              ⤒
              <input type="file" accept=".json,application/json" hidden data-testid="ed-import" onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void f.text().then((t) => guard(async () => { const r = await ws.importBundle(JSON.parse(t) as unknown); onSaved(ws.registry); note(r.errors ? `Imported pack "${r.id}": ${r.errors} file${r.errors > 1 ? "s" : ""} with errors to fix (marked in the tree).` : `Imported pack "${r.id}".`); }));
              }} />
            </label>
          </div>
        </div>
        <ContentTree
          ws={ws}
          query={query}
          kindFilter={kindFilter}
          active={doc}
          lookup={lookup}
          note={note}
          collapsed={openState}
          setCollapsed={setOpenState}
          {...(platform.revealFile ? { reveal: platform.revealFile } : {})}
          onAction={(a: TreeAction) => {
            if (a.kind === "open") void open(a.packId, a.file);
            else if (a.kind === "duplicate" || a.kind === "references") setDialog({ kind: a.kind, entry: a.entry });
            else if (a.kind === "rename") setDialog({ kind: "rename", key: `${a.packId}/${a.path}`, folder: a.folder });
            else if (a.kind === "delete") setDialog(a.entry && !a.folder ? { kind: "delete", entry: a.entry } : { kind: "deletePath", packId: a.packId, path: a.path, folder: a.folder });
            else if (a.kind === "newFolder") setDialog({ kind: "newFolder", packId: a.packId, folder: a.folder });
            else if (a.kind === "newDefinition") setDialog({ kind: "new", packId: a.packId, folder: a.folder });
            else if (a.kind === "export") {
              // The same exports as elsewhere: Content Packs' .mcpack archive, the editor's JSON bundle, a plain zip.
              const id = a.packId;
              if (a.format === "json") guard(async () => downloadJson(`${id}.pack.json`, await ws.exportPack(id)), "Pack exported (JSON bundle).");
              else if (a.format === "zip") guard(async () => downloadBlob(`${id}.zip`, (await ws.exportZip(id)) as BlobPart, "application/zip"), "Pack exported (.zip).");
              else guard(async () => downloadBlob(`${id}.mcpack`, (await ws.exportArchive(id)) as BlobPart, "application/zip"), "Pack exported (.mcpack).");
            } else if (a.kind === "pack") {
              if (a.action === "settings") void open(a.packId, "manifest.json");
              else void ws.packDependents(a.packId).then((dependents) => setDialog({ kind: "packOp", action: a.action as "rename" | "duplicate" | "delete", packId: a.packId, dependents }));
            }
          }}
        />
      </aside>

      <main className="ed-main">
        <Tabs ws={ws} active={active} setActive={setActive} onClose={closeTabs} onMenu={(e, key) => { e.preventDefault(); closeAllPopovers(); setTabMenu({ key, x: Math.min(e.clientX, window.innerWidth - 240), y: Math.min(e.clientY, window.innerHeight - 300) }); }} />
        {tabMenu && (
          <div className="ed-menu" role="menu" style={{ left: tabMenu.x, top: tabMenu.y }} onClick={(e) => e.stopPropagation()} data-testid="tab-menu">
            {(() => {
              const d = ws.docs.get(tabMenu.key);
              const item = (label: string, f: () => void, disabled = false, testid?: string) => (
                <button role="menuitem" disabled={disabled} data-testid={testid} onClick={() => { setTabMenu(null); f(); }}>{label}</button>
              );
              const keys = [...ws.docs.keys()];
              const entry = d?.id ? ws.registry.entry(d.id) : undefined;
              return (
                <>
                  {item("Close", () => closeTabs([tabMenu.key]), false, "tab-close")}
                  {item("Close others", () => closeTabs(keys.filter((k) => k !== tabMenu.key)), keys.length < 2, "tab-close-others")}
                  {item("Close all", () => closeTabs(keys), false, "tab-close-all")}
                  {item("Close saved tabs", () => closeTabs(keys.filter((k) => ws.docs.get(k)!.text === ws.docs.get(k)!.saved)))}
                  <hr />
                  {item("Find references", () => entry && setDialog({ kind: "references", entry }), !entry, "tab-references")}
                  {item("Reveal in file tree", () => d && revealInTree(d.packId, d.file), false, "tab-reveal")}
                  {item("Open file location", () => d && platform.revealFile?.(!!ws.packs().find((p) => p.id === d.packId)?.builtin, `${d.packId}/${d.file}`), !platform.revealFile, "tab-open-location")}
                  {item("Copy identifier", () => d?.id && void navigator.clipboard?.writeText(d.id), !d?.id)}
                </>
              );
            })()}
          </div>
        )}
        {doc ? (
          <ErrorBoundary
            label="This document"
            resetKey={`${doc.key}|${mode[doc.key] ?? "visual"}`}
            actions={<button className="btn-secondary btn-sm" onClick={() => setMode((x) => ({ ...x, [doc.key]: "json" }))}>Edit as JSON</button>}
          >
          <DocView
            key={doc.key}
            ws={ws}
            doc={doc}
            mode={mode[doc.key] ?? "visual"}
            setMode={(m) => setMode((x) => ({ ...x, [doc.key]: m }))}
            lookup={lookup}
            openDefinition={openDefinition}
            jump={jump}
            find={findReq?.key === doc.key ? findReq : null}
            theme={theme}
            sandbox={sandbox}
            onDuplicate={() => doc.id && setDialog({ kind: "duplicate", entry: ws.registry.entry(doc.id)! })}
            openState={openState}
            setOpenState={setOpenState}
            platform={platform}
            onCopyField={(field, defKind, apply) => setDialog({ kind: "copyField", field, defKind, apply })}
            onTest={(startingBoard?: string) => test(doc.id ? { gamemode: doc.id, ...(startingBoard ? { startingBoard } : {}) } : null)}
            onEnablePack={onEnablePack}
            onSave={() => void save(doc.key)}
          />
          </ErrorBoundary>
        ) : (
          <Welcome ws={ws} onNew={() => setDialog({ kind: "new" })} onOpen={open} />
        )}
      </main>

      <aside className={`ed-side${lay.hidden.side ? " ed-hidden" : ""}`} aria-label="Properties" aria-hidden={lay.hidden.side || undefined}>
        <button className="ed-hide-btn" title="Hide the properties (◨ Properties in the toolbar shows them again)" aria-label="Hide the properties" onClick={() => togglePanel("side")} data-testid="ed-hide-side">⟩</button>
        <Splitter edge="left" panel="side" label="the properties" onSize={(v) => lay.set("side", v)} onReset={() => lay.set("side", undefined)} />
        {doc ? <Inspector ws={ws} doc={doc} openDefinition={openDefinition} lookup={lookup} onRename={() => setDialog({ kind: "rename", key: doc.key })} onChangeId={() => doc.id && setDialog({ kind: "changeId", entry: ws.registry.entry(doc.id)! })} note={note} /> : <div className="muted small pad">Select a definition to see its properties, references and documentation.</div>}
      </aside>

      <footer className={`ed-bottom${bottom ? " open" : ""}${lay.layout.bottom ? " sized" : ""}${lay.hidden.bottom ? " ed-hidden" : ""}`} aria-hidden={lay.hidden.bottom || undefined}>
        {bottom && <Splitter edge="top" panel="bottom" label="the bottom panel" onSize={(v) => lay.set("bottom", v)} onReset={() => lay.set("bottom", undefined)} />}
        <div className="ed-bottom-tabs" role="tablist">
          <button role="tab" aria-selected={bottom === "problems"} onClick={() => setBottom(bottom === "problems" ? null : "problems")} data-testid="ed-problems-tab">
            Problems {errors ? <span className="badge err">{errors}</span> : null}
            {problems.length - errors ? <span className="badge warn">{problems.length - errors}</span> : null}
          </button>
          <button role="tab" aria-selected={bottom === "find"} onClick={() => setBottom(bottom === "find" ? null : "find")} title="Deep search: any text inside every definition (Ctrl+Shift+F)" data-testid="ed-deep-tab">🔎 Find in all files</button>
          <button role="tab" aria-selected={bottom === "log"} onClick={() => setBottom(bottom === "log" ? null : "log")}>Log</button>
          <span className="ed-status muted small">{dirtyCount ? `${dirtyCount} unsaved` : "All saved"} · {ws.registry.list().length} definitions</span>
          <button className="ed-hide-btn inline" title="Hide the bottom panel (⬓ Panel in the toolbar shows it again)" aria-label="Hide the bottom panel" onClick={() => togglePanel("bottom")} data-testid="ed-hide-bottom">⌄</button>
        </div>
        {bottom === "problems" && <Problems problems={problems} ws={ws} onGo={async (d) => { if (d.packId && d.file) { await open(d.packId, d.file); const line = lineOfPointer(ws.docs.get(`${d.packId}/${d.file}`)?.text ?? "", d.pointer); if (line) { setMode((m) => ({ ...m, [`${d.packId}/${d.file}`]: "json" })); setJump({ line, column: 1, at: Date.now() }); } } }} />}
        {bottom === "log" && <LogView />}
        {bottom === "find" && (
          <DeepSearch
            ws={ws}
            onGo={async (r, hit, q) => {
              await open(r.packId, r.file);
              const key = `${r.packId}/${r.file}`;
              const d = ws.docs.get(key);
              if (d && parseDoc(d.text).error) {
                const line = lineOfPointer(d.text, hit.pointer);
                setMode((m) => ({ ...m, [key]: "json" }));
                if (line) setJump({ line, column: 1, at: Date.now() });
              } else {
                setMode((m) => ({ ...m, [key]: "visual" }));
                setFindReq({ key, ...q, pointer: hit.pointer, start: hit.start, at: Date.now() });
              }
            }}
          />
        )}
      </footer>

      {aiMounted && settings && (
        <div className={`ed-ai-dock${aiOpen ? "" : " ed-hidden"}`}>
          <Splitter edge="left" panel="ai" label="the AI panel" onSize={(v) => lay.set("ai", v)} onReset={() => lay.set("ai", undefined)} />
          <EditorAi
            ws={ws}
            doc={doc ?? null}
            platform={platform}
            settings={settings}
            onClose={() => setAiOpen(false)}
            onOpen={(packId, file) => void open(packId, file)}
            onTest={(gamemode) => void test({ gamemode })}
            onValidate={() => guard(async () => { const p = await ws.validate(); showBottom("problems"); note(`${p.filter((d) => d.severity === "error").length} error(s), ${p.filter((d) => d.severity === "warning").length} warning(s).`); })}
            {...(onAiSetup ? { onSetup: onAiSetup } : {})}
          />
        </div>
      )}
      {toast && <div className="ed-toast" role="status">{toast}</div>}
      {dialog && <DialogView dialog={dialog} ws={ws} close={() => setDialog(null)} onBack={onBack} note={note} open={open} setActive={setActive} onSaved={() => onSaved(ws.registry)} />}
    </div>
  );
}

function ToolBtn({ icon, label, onClick, disabled, testid, pressed }: { icon: string; label: string; onClick(): void; disabled?: boolean; testid?: string; pressed?: boolean }) {
  return (
    <button className={`ed-tool${pressed ? " on" : ""}`} disabled={disabled} onClick={onClick} title={pressed === undefined ? label : `${pressed ? "Hide" : "Show"} ${label === "Panel" ? "the bottom panel" : label === "Files" ? "the file tree" : label === "AI" ? "the AI assistant" : "the properties"}`} aria-pressed={pressed} data-testid={testid}>
      <span aria-hidden>{icon}</span>
      <span className="lbl">{label}</span>
    </button>
  );
}

// ───────────────────────────── tree ─────────────────────────────

function Tree({ ws, query, kind, active, collapsed, setCollapsed, onOpen, onAction, lookup, onExport }: { ws: EditorWorkspace; query: string; kind: string; active: EditorDoc | null; collapsed: Record<string, boolean>; setCollapsed(f: (c: Record<string, boolean>) => Record<string, boolean>): void; onOpen(p: string, f: string): void; onAction(a: "duplicate" | "delete" | "references", e: DefinitionEntry): void; lookup: (id: string) => unknown; onExport(packId: string): void }) {
  const matches = useMemo(() => new Set((query ? ws.search(query) : ws.entries()).filter((e) => !kind || e.kind === kind).map((e) => e.id)), [ws, query, kind, ws.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const filtering = !!query || !!kind;
  return (
    <div className="ed-tree-body" role="tree">
      {ws.packs().map((p) => {
        const entries = ws.entries(p.id).filter((e) => matches.has(e.id));
        if (filtering && !entries.length) return null;
        const open = filtering || !collapsed[p.id];
        const byKind = new Map<string, DefinitionEntry[]>();
        for (const e of entries) byKind.set(e.kind, [...(byKind.get(e.kind) ?? []), e]);
        return (
          <div key={p.id} className="ed-pack" role="treeitem" aria-expanded={open}>
            <button className="ed-pack-head" onClick={() => setCollapsed((c) => ({ ...c, [p.id]: !c[p.id] }))}>
              <span className="caret">{open ? "▾" : "▸"}</span>
              <span className="ed-pack-name">{String(p.manifest?.name ?? p.id)}</span>
              {p.builtin ? <span className="lock" title="Built-in pack: read-only. Duplicate definitions into your own pack to change them.">🔒</span> : <span className="mine">yours</span>}
              <span className="count">{entries.length}</span>
            </button>
            {!p.builtin && open && (
              <div className="ed-pack-tools">
                <button className="link small" onClick={() => onOpen(p.id, "manifest.json")}>Manifest</button>
                <button className="link small" onClick={() => onExport(p.id)} data-testid={`ed-export-${p.id}`}>Export</button>
              </div>
            )}
            {open &&
              [...byKind].sort((a, b) => KIND_ORDER.indexOf(a[0]) - KIND_ORDER.indexOf(b[0])).map(([k, list]) => {
                const key = `${p.id}/${k}`;
                const kOpen = filtering || collapsed[key] === false || (collapsed[key] === undefined && !p.builtin);
                return (
                  <div key={k} className="ed-kind">
                    <button className="ed-kind-head" onClick={() => setCollapsed((c) => ({ ...c, [key]: kOpen }))}>
                      <span className="caret">{kOpen ? "▾" : "▸"}</span>
                      <span className="kico">{KIND_ICON[k]}</span> {KIND_LABEL[k] ?? k}
                      <span className="count">{list.length}</span>
                    </button>
                    {kOpen &&
                      list.sort((a, b) => String(a.raw.name ?? a.id).localeCompare(String(b.raw.name ?? b.id))).map((e) => {
                        const dirty = ws.docs.get(`${e.packId}/${e.file}`);
                        return (
                          <div key={e.id} className={`ed-entry${active?.key === `${e.packId}/${e.file}` ? " on" : ""}${e.status !== "valid" ? " invalid" : ""}`} role="treeitem" data-testid={`ed-entry-${e.id}`}>
                            <button className="ed-entry-main" onClick={() => onOpen(e.packId, e.file)} title={`${e.id}\n${e.file}`}>
                              <span className="eico"><DefIcon icon={e.raw.icon ?? (e.kind === "piece" ? e.id : undefined)} lookup={lookup} size={16} fallback={<span className="kico">{KIND_ICON[e.kind]}</span>} /></span>
                              <span className="ename">{String(e.raw.name ?? e.id.split("/").pop())}</span>
                              {dirty && dirty.text !== dirty.saved ? <span className="dot-dirty" title="Unsaved changes">●</span> : null}
                              {e.status !== "valid" ? <span className="err-mark" title={e.diagnostics.filter((d) => d.severity === "error").map((d) => d.message).join("\n")}>!</span> : null}
                            </button>
                            <span className="ed-entry-tools">
                              <button title="Duplicate into your pack" aria-label={`Duplicate ${e.id}`} onClick={() => onAction("duplicate", e)}>⧉</button>
                              <button title="Find references" aria-label={`References to ${e.id}`} onClick={() => onAction("references", e)}>⇆</button>
                              {!p.builtin && <button title="Delete" aria-label={`Delete ${e.id}`} onClick={() => onAction("delete", e)}>🗑</button>}
                            </span>
                          </div>
                        );
                      })}
                  </div>
                );
              })}
          </div>
        );
      })}
    </div>
  );
}

function Tabs({ ws, active, setActive, onClose, onMenu }: { ws: EditorWorkspace; active: string | null; setActive(k: string): void; onClose(keys: string[]): void; onMenu(e: React.MouseEvent, key: string): void }) {
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  if (!ws.docs.size) return null;
  return (
    <div className="ed-tabs" role="tablist" onDragOver={(e) => drag && e.preventDefault()} onDrop={() => { if (drag && !over) ws.reorder(drag, null); setDrag(null); setOver(null); }} data-testid="ed-tabs">
      {[...ws.docs.values()].map((d) => {
        const v = parseDoc(d.text).value;
        return (
          <div
            key={d.key}
            className={`ed-tab${d.key === active ? " on" : ""}${over === d.key && drag !== d.key ? " drop" : ""}`}
            role="tab"
            aria-selected={d.key === active}
            data-key={d.key}
            draggable
            onDragStart={(e) => { e.dataTransfer.setData("application/x-mc-tab", d.key); e.dataTransfer.effectAllowed = "move"; setDrag(d.key); }}
            onDragOver={(e) => { if (!drag) return; e.preventDefault(); e.stopPropagation(); setOver(d.key); }}
            onDrop={(e) => { e.stopPropagation(); if (drag) ws.reorder(drag, d.key); setDrag(null); setOver(null); }}
            onDragEnd={() => { setDrag(null); setOver(null); }}
            onContextMenu={(e) => onMenu(e, d.key)}
            onAuxClick={(e) => e.button === 1 && onClose([d.key])}
          >
            <button onClick={() => setActive(d.key)} title={`${d.id ?? d.key}\n${d.packId}/${d.file}`}>
              {d.readOnly ? "🔒 " : ""}
              {String(v?.name ?? d.file.split("/").pop())}
              {d.text !== d.saved ? <span className="dot-dirty">●</span> : null}
            </button>
            <button className="close" aria-label={`Close ${d.key}`} onClick={() => onClose([d.key])}>✕</button>
          </div>
        );
      })}
    </div>
  );
}

function Welcome({ ws, onNew, onOpen }: { ws: EditorWorkspace; onNew(): void; onOpen(p: string, f: string): void }) {
  const mine = ws.editablePacks();
  const gms = ws.registry.list("gamemode");
  return (
    <div className="ed-welcome">
      <h2>Create and change content without writing JSON</h2>
      <p className="muted">Open a definition from the tree, or start with one of these. Built-in content is protected: duplicate it into one of your packs to change it.</p>
      <div className="ed-welcome-grid">
        <button className="ed-card-btn" onClick={onNew}>
          <span className="big">＋</span>
          <b>New definition</b>
          <span className="muted small">A piece, gamemode, board, bot… from scratch or from a copy</span>
        </button>
        {gms.slice(0, 5).map((g) => (
          <button key={g.id} className="ed-card-btn" onClick={() => onOpen(g.packId, g.file)}>
            <span className="big"><DefIcon icon={g.raw.icon} lookup={(x) => ws.registry.get(x)} size={30} fallback="🎮" /></span>
            <b>{String(g.raw.name)}</b>
            <span className="muted small">{g.builtin ? "built-in gamemode" : `in ${g.packId}`}</span>
          </button>
        ))}
      </div>
      {!mine.length && <p className="muted small">You have no editable pack yet — creating a definition makes one for you.</p>}
    </div>
  );
}

// ───────────────────────────── document view ─────────────────────────────

function DocView({ ws, doc, mode, setMode, lookup, openDefinition, jump, find, theme, sandbox, onDuplicate, onTest, openState, setOpenState, platform, onCopyField, onEnablePack, onSave }: { onSave?(): void; onEnablePack?(packId: string): Promise<void>; ws: EditorWorkspace; doc: EditorDoc; mode: "visual" | "json"; setMode(m: "visual" | "json"): void; lookup: (id: string) => unknown; openDefinition(id: string): void; jump: { line: number; column: number; at: number } | null; find?: FindRequest | null; theme: BoardTheme; sandbox: { runtime: Runtime; registry: ContentRegistry } | null; onDuplicate(): void; onTest(startingBoard?: string): void; openState: Record<string, boolean>; setOpenState(s: Record<string, boolean>): void; platform: PlatformServices; onCopyField(field: string, kind: DefinitionKind, apply: (v: JsonValue) => void): void }) {
  // Starting board chosen in the gamemode overview: also used by the Test buttons.
  const [testBoard, setTestBoard] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Each tab keeps its scroll position (restored once the content has laid out).
  useLayoutEffect(() => {
    const y = ws.view.scroll[doc.key];
    if (!y) return;
    let n = 0;
    const tick = () => {
      if (scrollRef.current) scrollRef.current.scrollTop = y;
      if (++n < 4 && scrollRef.current && Math.abs(scrollRef.current.scrollTop - y) > 2) requestAnimationFrame(tick);
    };
    tick();
  }, [doc.key, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  // Find / replace (Ctrl+F, Ctrl+H): the visual editor's own bar, or the code editor's widget.
  const [search, setSearch] = useState<{ replace: boolean; at: number } | null>(null);
  const [reveal, setReveal] = useState<string | null>(null);
  // A deep-search hit: open this definition's find bar on it.
  useEffect(() => {
    if (find) setSearch({ replace: false, at: find.at });
  }, [find?.at]); // eslint-disable-line react-hooks/exhaustive-deps
  const [findNote, setFindNote] = useState("");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || !["f", "h"].includes(e.key.toLowerCase())) return;
      if ((e.target as HTMLElement)?.closest?.(".monaco-editor")) return; // the code editor handles its own keys
      if (document.querySelector(".ed-dialog, .modal")) return;
      e.preventDefault();
      const replace = e.key.toLowerCase() === "h";
      if (mode === "json" || parseDoc(doc.text).error) openJsonFind(doc.key, replace);
      else setSearch({ replace, at: Date.now() });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [doc.key, doc.text, mode]);
  const revealHit = (hit: SearchHit | null) => {
    if (!hit) return setReveal(null);
    const top = hit.pointer.split("/")[1]?.replace(/~1/g, "/").replace(/~0/g, "~");
    if (top) {
      const keys = [`card:${kind}:${top}`, `card:${kind}:general`, `card:${kind}:settings`];
      if (keys.some((k) => openState[k] === false)) setOpenState({ ...openState, ...Object.fromEntries(keys.map((k) => [k, true])) });
    }
    setReveal(hit.pointer);
    // After the blocks opened: scroll to the closest element of the match and highlight it.
    setTimeout(() => {
      const root = scrollRef.current;
      if (!root) return;
      let p = hit.pointer;
      let el: Element | null = null;
      while (p && !(el = root.querySelector(`[data-pointer="${CSS.escape(p)}"]`))) p = p.slice(0, p.lastIndexOf("/"));
      if (!el && top) el = root.querySelector(`[data-testid="section-${CSS.escape(top)}"]`);
      if (!el) return;
      root.querySelectorAll(".ed-search-hit").forEach((x) => x.classList.remove("ed-search-hit"));
      el.classList.add("ed-search-hit");
      el.scrollIntoView({ block: "center" });
      const field = [...el.querySelectorAll("input, textarea")].find((x) => (x as HTMLInputElement).value?.includes(hit.text.slice(hit.start, hit.start + hit.length))) as HTMLInputElement | undefined;
      if (field && hit.kind === "value" && field.type === "text") {
        try {
          const at = field.value.indexOf(hit.text.slice(hit.start, hit.start + hit.length));
          field.setSelectionRange(at, at + hit.length);
        } catch {
          /* not selectable */
        }
      }
    }, 60);
  };
  const parsed = parseDoc(doc.text);
  const kind = doc.kind ?? (doc.file === "manifest.json" ? null : (Object.entries(KIND_FOLDERS).find(([, f]) => doc.file.startsWith(`${f}/`))?.[0] as DefinitionKind | undefined) ?? null);
  // The identifier is optional in files (generated from pack, folder and file name when absent).
  const isManifest = doc.file === "manifest.json";
  const schema = useMemo(() => {
    if (isManifest) return manifestSchema as unknown as Schema;
    if (!kind) return null;
    const base = DEFINITION_SCHEMAS[kind] as unknown as Schema;
    const props = base.properties ?? {};
    return { ...base, required: (base.required ?? []).filter((k) => k !== "id"), properties: { ...props, ...(props.id ? { id: { ...props.id, description: `Optional. Without it the identifier is generated from the pack, folder and file name${doc.id ? ` (now: ${doc.id})` : ""}; give one to keep it when the file is renamed or moved.` } } : {}) } } as Schema;
  }, [kind, doc.id, isManifest]);
  const ctx: FormContext = {
    registry: ws.registry,
    ext: ws.runtime.registries.extensions,
    lookup,
    readOnly: doc.readOnly,
    openDefinition,
    extraIds: [...ws.docs.values()].filter((d) => d.id && d.kind).map((d) => ({ id: d.id!, kind: d.kind!, name: String(parseDoc(d.text).value?.name ?? d.id) })),
    conditions: ws.runtime.registries.conditions.list().map((c) => ({ type: c.type, category: c.category, description: c.description, schema: c.schema as Record<string, unknown> })),
    ws,
    packId: doc.packId,
    file: doc.file,
    operators: ws.runtime.registries.operators.list().filter((o) => !o.deprecated),
    localBindings: definitionBindings(kind, parsed.value),
    pointer: "",
    reveal,
  };
  const v = parsed.value;
  const set = (next: JsonObject) => ws.updateValue(doc.key, next);
  const entry = doc.id ? ws.registry.entry(doc.id) : undefined;
  const errs = (ws.problems.filter((d) => d.packId === doc.packId && d.file === doc.file && d.severity === "error"));
  const effectiveMode = parsed.error || !schema ? "json" : mode;
  const saved = parseDoc(doc.saved).value;
  const card = (key: string, title: string, icon: string, body: ReactNode, description?: string) => (
    <Card persistKey={`card:${kind}:${key}`} openState={openState} setOpenState={setOpenState} title={title} icon={icon} description={description} testid={`section-${key}`}>
      {body}
    </Card>
  );
  /** Kind-specific visual editors: they replace the generic card of the fields they handle. */
  const special: Record<string, ReactNode> = {};
  if (v && kind === "visual") special.visualPreview = card("visualPreview", "Preview", "✨", <VisualPreview spec={v as Record<string, unknown>} asset={(id) => (id ? assetUrlById((x) => ws.registry.get(x), id) : null)} />, "How this visual looks on the board (replays every few seconds).");
  if (v && kind === "cell_appearance") special.cellPreview = card("cellPreview", "Preview", "🟫", <CellAppearancePreview spec={v as Record<string, unknown>} asset={(id) => (id ? assetUrlById((x) => ws.registry.get(x), id) : null)} />, "How matching cells look at full, medium and low intensity.");
  if (v && kind === "glyph") special.glyphMaker = card("glyphMaker", "Make from pictures", "🖼", <GlyphMaker value={v} onChange={set} ctx={ctx} />, "Trace a white and a black picture (or one) into a recolourable shape.");
  if (v && kind === "piece") special.movementRules = card("movementRules", "Movement", "♞", <MovementEditor value={(v.movementRules ?? []) as JsonValue[]} onChange={(n) => set({ ...v, movementRules: n })} ctx={ctx} schema={schema!} />, "How the piece moves and captures.");
  if (v && kind === "board") special.dimensions = card("board", "Board", "▦", <BoardEditor value={v} onChange={set} ctx={ctx} />, "Paint cells, regions, terrain and portals.");
  if (v && kind === "starting_board") special.pieces = card("pieces", "Position", "⊞", <PositionEditor value={v} onChange={set} ctx={ctx} saved={saved} />, "Drag pieces from the palette; right-click removes.");
  if (v && kind === "trigger") special.event = card("flow", "When · If · Then", "⚡", <TriggerFlow value={v} onChange={set} ctx={ctx} events={ws.runtime.registries.events.list()} schema={schema as never} runtime={sandbox?.runtime ?? null} />);
  if (v && kind === "condition") special.condition = card("condition", "Condition", "❓", <><ConditionBuilder value={v.condition} onChange={(n) => set({ ...v, condition: n })} ctx={ctx} /><ConditionPreview value={v.condition} runtime={sandbox?.runtime ?? null} gamemode="standard:gamemode/classic" /></>);
  if (v && kind === "control") special.phases = card("phases", "Turns and phases", "🔁", <ControlDiagram value={v} onChange={set} ctx={ctx} />);
  if (v && kind === "clock") special.type = card("preview", "Clock preview", "⏱", <ClockPreview value={v} />);
  if (v && typeof v.extends === "string" && v.extends) special.inheritance = card("inheritance", `Inherited from ${String((lookup(v.extends) as { name?: string } | undefined)?.name ?? v.extends)}`, "🧬", <InheritancePanel value={v} parent={lookup(v.extends) as JsonObject | undefined} readOnly={doc.readOnly} onChange={set} openParent={() => openDefinition(String(v.extends))} />, "Fields this definition takes from its parent; override or remove any of them.");
  if (v && (kind === "piece" || kind === "player" || kind === "variable")) special.varHelp = card("varHelp", "Variables: where declared, how to use", "🔢", <VariableHelp kind={kind} value={v} selfId={doc.id} registry={ws.registry} openDefinition={openDefinition} />, "Scope, initial value and how to read or change each variable.");
  if (v && kind === "player") special.piecePreview = card("piecePreview", "Pieces and colours", "🎨", <PlayerPiecesPreview value={v} onChange={doc.readOnly ? undefined : (pc) => set({ ...v, pieceColors: pc } as JsonObject)} />);
  if (v && kind === "player") special.regions = card("regions", "Regions (roles)", "🗺", <PlayerRegions key={doc.key} value={v} onChange={set} ctx={ctx} selfId={doc.id} />, "Which board region each role (promotion, pawnStart, …) means for this player.");
  if (v && kind === "bot_profile") special.engine = card("test", "Test the bot", "🤖", <BotTester profile={v} runtime={sandbox?.runtime ?? null} registry={sandbox?.registry ?? null} platform={platform} />);
  const handled: Record<string, string[]> = { trigger: ["event", "conditions", "actions", "timing", "enabled"], condition: ["condition"], starting_board: ["pieces"], player: ["regions"], piece: ["movementRules"], control: ["phases", "initialPlayer", "turnOrder", "orderMode", "actionsPerTurn", "skipEliminated"] };
  return (
    <div className="ed-doc">
      {doc.draft != null && doc.draft !== doc.text ? (
        <div className="ed-draft-bar" role="status" data-testid="draft-bar">
          <span>A draft of this file with unsaved changes was kept (the saved version is still the one in use).</span>
          <button onClick={() => ws.restoreDraft(doc.key)} data-testid="draft-restore">Open the draft</button>
          <button onClick={() => void ws.discardDraft(doc.key)} data-testid="draft-discard">Discard it</button>
        </div>
      ) : null}
      <div className="ed-doc-head">
        <span className="ed-doc-icon"><DefIcon icon={v?.icon ?? (kind === "piece" || kind === "asset" ? doc.id : undefined)} lookup={lookup} size={34} fallback={<span>{isManifest ? "📦" : KIND_ICON[kind ?? ""] ?? "📄"}</span>} /></span>
        <div className="ed-doc-title">
          <h2>{String(v?.name ?? doc.file)}</h2>
          <div className="muted small">
            <span className="kind-badge">{isManifest ? "📦 Pack manifest" : <>{KIND_ICON[kind ?? ""]} {kind ? KIND_ONE[kind] : "file"}</>}</span> <code>{doc.id ?? doc.file}</code>
            {errs.length ? <span className="status err">{errs.length} error{errs.length > 1 ? "s" : ""}</span> : entry?.status === "valid" ? <span className="status ok">valid</span> : null}
          </div>
        </div>
        <div className="ed-doc-tools">
          {doc.readOnly && (
            <button className="btn-primary btn-sm" data-testid="ed-duplicate-readonly" onClick={onDuplicate} title="Built-in content cannot be changed: make your own copy">
              ⧉ Duplicate to edit
            </button>
          )}
          {kind === "gamemode" && <button className="btn-secondary btn-sm" onClick={() => onTest(testBoard ?? undefined)}>▶ Test</button>}
          <button className="btn-ghost btn-sm" title="Find (Ctrl+F) and replace (Ctrl+H) in this definition" data-testid="ed-find-btn" onClick={() => (effectiveMode === "json" ? openJsonFind(doc.key, false) : setSearch({ replace: false, at: Date.now() }))}>🔍</button>
          <div className="seg" role="tablist" aria-label="Editing mode">
            <button role="tab" aria-selected={effectiveMode === "visual"} disabled={!!parsed.error || !schema} onClick={() => setMode("visual")} data-testid="ed-mode-visual">Visual</button>
            <button role="tab" aria-selected={effectiveMode === "json"} onClick={() => setMode("json")} data-testid="ed-mode-json">JSON</button>
          </div>
          {effectiveMode === "json" && !doc.readOnly && (
            <button className="btn-ghost btn-sm" title="Format the JSON" onClick={() => { const f = formatJson(doc.text); if (f) ws.update(doc.key, f); }}>{"{ }"} Format</button>
          )}
        </div>
      </div>
      {search && effectiveMode === "visual" && v && (
        <SearchBar
          key={`${doc.key}|${find?.at ?? 0}`}
          {...(find ? { initial: find } : {})}
          value={v}
          readOnly={doc.readOnly}
          replaceOpen={search.replace}
          onClose={() => { setSearch(null); setReveal(null); scrollRef.current?.querySelectorAll(".ed-search-hit").forEach((x) => x.classList.remove("ed-search-hit")); }}
          onReveal={revealHit}
          onReplace={(nv, note) => { if (nv !== v) set(nv as JsonObject); setFindNote(note); }}
        />
      )}
      {search && findNote && <div className="muted small ed-find-note" data-testid="ed-find-note">{findNote}</div>}
      {(() => {
        const pk = ws.registry.packs.get(doc.packId);
        if (!pk || pk.status !== "disabled") return null;
        const byUser = pk.reason === "disabled by the user";
        return (
          <div className="ed-banner warn" data-testid="ed-pack-disabled">
            <div>
              ⏸ Pack <b>{pk.manifest?.name ?? pk.id}</b> is switched off{byUser ? "" : ` (${pk.reason})`}. You can still edit and save its files, but its definitions are not loaded: they are not
              checked against other content, other packs cannot reference them, they are not offered when starting a game, and Test is unavailable. Switch the pack on to validate, reference, test or play it.
            </div>
            {byUser && onEnablePack && <button className="btn-primary btn-sm" data-testid="ed-enable-pack" onClick={() => void onEnablePack(pk.id)}>Enable pack</button>}
          </div>
        );
      })()}
      {doc.readOnly && <div className="ed-banner info">🔒 Built-in content is read-only. Explore it freely, or duplicate it into one of your packs to make changes (it is also a template: Library → Use as template).</div>}
      {parsed.error && (
        <div className="ed-banner err" data-testid="ed-json-error">
          JSON error at line {parsed.error.line}, column {parsed.error.column}: {parsed.error.message}. The visual editor returns when the JSON is valid.
        </div>
      )}
      {effectiveMode === "json" ? (
        <div className="ed-raw">
          <JsonEditor doc={doc} registry={ws.registry} ext={ws.runtime.registries.extensions} onChange={(t) => ws.update(doc.key, t)} onSave={() => (onSave ? onSave() : void ws.save(doc.key))} jump={jump} />
        </div>
      ) : (
        v && schema && isManifest ? (
          <div className="ed-visual" data-testid="visual-editor" ref={scrollRef} onScroll={(e) => (ws.view.scroll[doc.key] = e.currentTarget.scrollTop)}>
            <ManifestEditor value={v} onChange={set} readOnly={doc.readOnly} registry={ws.registry} packId={doc.packId} card={card} />
          </div>
        ) : v && schema && (
          <div className="ed-visual" data-testid="visual-editor" ref={scrollRef} onScroll={(e) => (ws.view.scroll[doc.key] = e.currentTarget.scrollTop)}>
            {kind === "gamemode" && <GamemodeOverview ws={ws} id={doc.id} value={v} lookup={lookup} theme={theme} sandbox={sandbox} openDefinition={openDefinition} onTest={onTest} board={testBoard} setBoard={setTestBoard} />}
            {kind === "piece" && doc.id && <PieceOverview ws={ws} id={doc.id} lookup={lookup} sandbox={sandbox} />}
            {SUMMARY_KINDS.has(kind!) && (
              <Card persistKey={`card:${kind}:summary`} openState={openState} setOpenState={setOpenState} title="What it does" icon="📖" description="Generated from the definition: it always matches what will run." testid="section-summary">
                <div className="ed-summary">{describeDefinition(kind!, v, lookup).map((l, i) => <div key={i} className={l.startsWith("  ") ? "step" : ""}>{l.trim()}</div>)}</div>
              </Card>
            )}
            {Object.values(special)}
            <Sections schema={schema} value={withoutRemoved(v)} onChange={(n) => set(keepRemoved(v, n))} ctx={ctx} skip={handled[kind!] ?? []} openState={openState} setOpenState={setOpenState} kind={kind!} onCopyField={(f, apply) => onCopyField(f, kind!, apply)} />
          </div>
        )
      )}
    </div>
  );
}

/** Names a definition itself binds: its parameters ($name) and an ability's chosen targets. */
function definitionBindings(kind: string | null, v: JsonObject | null | undefined): BindingInfo[] {
  if (!v) return [];
  const out: BindingInfo[] = [];
  if (Array.isArray(v.parameters)) for (const p of v.parameters as JsonObject[]) if (typeof p.name === "string") out.push({ name: p.name, type: String(p.type ?? "any"), description: `Parameter of this ${kind}${p.description ? `: ${String(p.description)}` : ""} (passed in args by whoever uses it).` });
  if (kind === "ability" && Array.isArray(v.targets)) for (const t of v.targets as JsonObject[]) if (typeof t.name === "string") out.push({ name: t.name, type: String(t.kind ?? "any"), description: `Target chosen by the player when using this ability (${String(t.kind)}).` });
  return out;
}

const SUMMARY_KINDS = new Set(["condition", "action", "expression", "trigger", "effect", "ability", "ruleset", "control", "variable"]);

const isRemoved = (x: unknown) => !!x && typeof x === "object" && !Array.isArray(x) && (x as { $delete?: unknown }).$delete === true;
/** The fields shown in the form: "removed from the parent" markers are not values to edit. */
function withoutRemoved(v: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(v).filter(([, x]) => !isRemoved(x))) as JsonObject;
}
/** Puts the removal markers back after a form edit (unless the field was set again). */
function keepRemoved(orig: JsonObject, next: JsonObject): JsonObject {
  const out = { ...next } as Record<string, JsonValue>;
  for (const [k, x] of Object.entries(orig)) if (isRemoved(x) && !(k in out)) out[k] = x as JsonValue;
  return out as JsonObject;
}

const VAR_READ: Record<string, (k: string) => string> = {
  piece: (k) => `$piece.vars.${k}`,
  player: (k) => `$player.vars.${k} (or $owner.vars.${k})`,
  team: (k) => `$player.team.vars.${k}`,
  game: (k) => `$state.vars.${k}`,
  cell: (k) => `$piece.cell.vars.${k} (any cell)`,
  pieceType: (k) => `$piece.type.vars.${k}`,
};
/**
 * The variables a piece, player or variable file declares: scope, initial value, how to read and
 * change them, and other files declaring variables that also apply (piece-scope variable files).
 */
function VariableHelp({ kind, value, selfId, registry, openDefinition }: { kind: string; value: JsonObject; selfId: string | null; registry: ContentRegistry; openDefinition(id: string): void }) {
  type D = { key?: string; scope?: string; type?: string; default?: unknown };
  const own: D[] = kind === "variable" ? [value.variable as D].filter(Boolean) : ((value.variables ?? []) as D[]);
  const implied = kind === "piece" ? "piece" : kind === "player" ? "player" : "game";
  const files = kind === "piece" ? registry.list("variable").filter((e) => ((e.raw as JsonObject).variable as D | undefined)?.scope === "piece") : [];
  return (
    <div className="ed-varhelp" data-testid="var-help">
      {own.length === 0 && <p className="muted small">No variables declared here.{kind !== "variable" ? " Add them under Variables (scope piece by default), or create a separate Variable file." : ""}</p>}
      {own.length > 0 && (
        <table className="ed-inherit-table">
          <thead><tr><th>Variable</th><th>Scope</th><th>Initial value</th><th>Read with</th></tr></thead>
          <tbody>
            {own.map((d, i) => {
              const sc = d.scope ?? implied;
              return (
                <tr key={i} data-testid={`var-help-${d.key}`}>
                  <td><b>{d.key}</b> <span className="muted">{d.type ?? "integer"}</span></td>
                  <td>{sc}{!d.scope && kind !== "variable" ? <span className="muted"> (implied)</span> : null}{kind === "piece" && sc !== "piece" && sc !== "pieceType" ? <div className="muted tiny">declared for the whole game</div> : null}</td>
                  <td><code>{d.default === undefined ? "type default" : JSON.stringify(d.default)}</code></td>
                  <td><code>{(VAR_READ[sc] ?? ((k: string) => `variable (scope ${sc}, key ${k})`))(d.key ?? "?")}</code></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="muted small">
        Change with the <code>setVariable</code> / <code>modifyVariable</code> actions (<code>scope</code>, <code>key</code>, <code>target</code> = the piece or player), read anywhere as above or with the
        <code> variable</code> operation. {kind === "piece" ? "Every piece of this type (starting, created or transformed into it) gets piece-scope variables at their initial values; a starting board can give placed pieces other values (its pieces' \"vars\"). " : ""}
        Inline declarations live with what they describe; a separate Variable file is shared and easier to find — both work the same.
      </p>
      {files.length > 0 && (
        <p className="small">
          Piece variables from variable files (every piece has them): {files.map((e) => <button key={e.id} className="link" onClick={() => openDefinition(e.id)}>{String(((e.raw as JsonObject).variable as D).key)}</button>)}
        </p>
      )}
      {selfId ? null : null}
    </div>
  );
}

/** Fields never inherited (metadata of the definition itself). */
const OWN_FIELDS = new Set(["id", "name", "extends", "schemaVersion", "comment"]);
/**
 * What a definition inherits (`extends`): each parent field it does not set, with its value;
 * "Override" copies it in to edit, "Remove" stops inheriting it ({"$delete": true}), "Restore"
 * inherits it again. An empty list or "" also replaces the parent's value.
 */
function InheritancePanel({ value, parent, readOnly, onChange, openParent }: { value: JsonObject; parent: JsonObject | undefined; readOnly: boolean; onChange(v: JsonObject): void; openParent(): void }) {
  if (!parent) return <div className="ed-error small">The parent definition was not found.</div>;
  const isDel = (x: unknown) => !!x && typeof x === "object" && !Array.isArray(x) && (x as { $delete?: unknown }).$delete === true;
  const keys = Object.keys(parent).filter((k) => !OWN_FIELDS.has(k));
  const inherited = keys.filter((k) => !(k in value));
  const removed = Object.keys(value).filter((k) => isDel(value[k]));
  const overridden = keys.filter((k) => k in value && !isDel(value[k]));
  const short = (x: unknown) => { const t = JSON.stringify(x); return t.length > 90 ? `${t.slice(0, 88)}…` : t; };
  const set = (k: string, x: JsonValue | undefined) => { const n = { ...value } as Record<string, JsonValue>; if (x === undefined) delete n[k]; else n[k] = x; onChange(n as JsonObject); };
  return (
    <div className="ed-inherit" data-testid="inheritance">
      <p className="muted small">Objects merge with the parent's; lists and values replace it. <button className="link" onClick={openParent}>Open parent ↗</button></p>
      <table className="ed-inherit-table">
        <tbody>
          {inherited.map((k) => (
            <tr key={k} data-testid={`inherit-${k}`}>
              <td><b>{k}</b></td>
              <td><code>{short(parent[k])}</code></td>
              <td className="ed-inherit-act">
                {!readOnly && <button className="btn-secondary btn-sm" title="Copy the parent's value here to change it" onClick={() => set(k, structuredClone(parent[k]) as JsonValue)}>Override</button>}
                {!readOnly && <button className="btn-ghost btn-sm" data-testid={`inherit-remove-${k}`} title="Do not inherit this field" onClick={() => set(k, { $delete: true })}>Remove</button>}
              </td>
            </tr>
          ))}
          {removed.map((k) => (
            <tr key={k} className="removed" data-testid={`inherit-${k}`}>
              <td><b>{k}</b></td>
              <td className="muted">removed (not inherited){k in parent ? <> — parent: <code>{short(parent[k])}</code></> : null}</td>
              <td className="ed-inherit-act">{!readOnly && <button className="btn-secondary btn-sm" onClick={() => set(k, undefined)}>Restore</button>}</td>
            </tr>
          ))}
          {overridden.map((k) => (
            <tr key={k} className="over" data-testid={`inherit-${k}`}>
              <td><b>{k}</b></td>
              <td className="muted">overridden here — parent: <code>{short(parent[k])}</code></td>
              <td className="ed-inherit-act">{!readOnly && <button className="btn-ghost btn-sm" title="Delete this definition's value and inherit the parent's" onClick={() => set(k, undefined)}>Use parent's</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const GLYPHS = ["king", "queen", "rook", "bishop", "knight", "pawn"] as const;
/** Live preview of a player's pieces, with the drawing style (white-set or black-set) chooser. */
function PlayerPiecesPreview({ value, onChange }: { value: JsonObject; onChange?: (pc: JsonObject) => void }) {
  const pc = (value.pieceColors ?? {}) as { fill?: string; outline?: string; detail?: string; style?: PieceStyle };
  const base = String(value.color ?? "#888888");
  const row = (style: PieceStyle) => {
    const c = resolvePieceColors({}, { ...pc, style }, undefined, { color: base.startsWith("#") ? base : base === "white" ? "#ffffff" : base === "black" ? "#000000" : base, outline: "#262421" });
    return (
      <div className="ed-ppv-row" key={style}>
        {GLYPHS.map((g) => {
          const m = roleMarkupIn(g, c);
          return <svg key={g} viewBox={m.viewBox} width={40} height={40} dangerouslySetInnerHTML={{ __html: m.markup }} />;
        })}
        <span className="muted small">{style === "auto" ? `Automatic → ${c.style === "light" ? "white-piece" : "black-piece"} drawing` : style === "light" ? "White-piece drawing" : "Black-piece drawing"}</span>
      </div>
    );
  };
  const cur: PieceStyle = pc.style ?? "auto";
  return (
    <div className="ed-ppv" data-testid="player-pieces-preview">
      <p className="muted small">Built-in pieces are recoloured from either the white set's drawing (dark inner lines) or the black set's (light inner lines). <b>Automatic</b> picks by the fill's brightness: above 50 % → white-piece drawing. Fill, outline and detail then colour the drawing; set them under <i>Piece colours</i> below.</p>
      <div className="seg" role="radiogroup" aria-label="Piece drawing">
        {(["auto", "light", "dark"] as PieceStyle[]).map((st) => (
          <button key={st} role="radio" aria-checked={cur === st} aria-selected={cur === st} disabled={!onChange} data-testid={`piece-style-${st}`} onClick={() => onChange?.({ ...pc, style: st } as JsonObject)}>
            {st === "auto" ? "Automatic" : st === "light" ? "White-piece drawing" : "Black-piece drawing"}
          </button>
        ))}
      </div>
      {row(cur)}
      <details>
        <summary className="muted small">Compare all three</summary>
        {(["auto", "light", "dark"] as PieceStyle[]).filter((x) => x !== cur).map(row)}
      </details>
    </div>
  );
}

/** The definition as cards: General first, then one card per top-level property group. */
function Sections({ schema, value, onChange, ctx, skip, openState, setOpenState, kind, onCopyField }: { schema: Schema; value: JsonObject; onChange(v: JsonObject): void; ctx: FormContext; skip: string[]; openState: Record<string, boolean>; setOpenState(s: Record<string, boolean>): void; kind: string; onCopyField(field: string, apply: (v: JsonValue) => void): void }) {
  const props = schema.properties ?? {};
  const required = new Set(schema.required ?? []);
  const general = GENERAL.filter((k) => props[k]);
  const rest = Object.keys(props).filter((k) => !general.includes(k) && !skip.includes(k));
  const isComplex = (k: string) => {
    const s = props[k]!;
    const t = Array.isArray(s.type) ? s.type[0] : s.type;
    return t === "object" || t === "array" || !!s["x-primitive"] || !!s.anyOf || !!s["x-condition"];
  };
  const scalars = rest.filter((k) => !isComplex(k));
  const complex = rest.filter((k) => isComplex(k) && (required.has(k) || value[k] !== undefined));
  const absent = rest.filter((k) => isComplex(k) && !complex.includes(k));
  const sub = (keys: string[]): Schema => ({ ...schema, properties: Object.fromEntries(keys.map((k) => [k, props[k]!])), required: (schema.required ?? []).filter((k) => keys.includes(k)) });
  const P = { openState, setOpenState };
  return (
    <>
      <Card {...P} persistKey={`card:${kind}:general`} title="General" icon="ⓘ" testid="section-general" description={String(schema.description ?? "")}>
        <ObjectFields schema={sub(general.filter((k) => k !== "schemaVersion"))} value={value} onChange={onChange} ctx={ctx} skip={[...rest, ...skip, "schemaVersion"]} />
      </Card>
      {scalars.length > 0 && (
        <Card {...P} persistKey={`card:${kind}:settings`} title="Settings" icon="⚙">
          <ObjectFields schema={sub(scalars)} value={value} onChange={onChange} ctx={ctx} skip={[...general, ...skip, ...rest.filter((k) => !scalars.includes(k))]} />
        </Card>
      )}
      {complex.map((k) => (
        <Card
          {...P}
          key={k}
          persistKey={`card:${kind}:${k}`}
          title={fieldLabel(k)}
          description={String(props[k]!.description ?? "")}
          onRemove={required.has(k) || ctx.readOnly ? undefined : () => { const n = { ...value }; delete n[k]; onChange(n); }}
          onCopy={ctx.readOnly ? undefined : () => onCopyField(k, (nv) => onChange({ ...value, [k]: nv }))}
          testid={`section-${k}`}
        >
          <div data-pointer={`/${k}`}>
            <Field schema={props[k]!} name={k} value={value[k]} onChange={(nv) => onChange({ ...value, [k]: nv as JsonValue })} ctx={{ ...ctx, pointer: `/${k}` }} depth={0} />
          </div>
        </Card>
      ))}
      {absent.length > 0 && !ctx.readOnly && (
        <div className="ed-add-section">
          <span className="muted small">Add a section:</span>
          {absent.map((k) => (
            <button key={k} className="chip" title={String(props[k]!.description ?? "")} onClick={() => onChange({ ...value, [k]: initialValue(props[k] as never) })}>
              ＋ {fieldLabel(k)}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/** A collapsible card; its open/closed state is kept (per kind and section) across sessions. */
function Card({ title, icon, description, children, onRemove, onCopy, testid, persistKey, openState, setOpenState }: { title: string; icon?: string; description?: string; children: ReactNode; onRemove?: () => void; onCopy?: () => void; testid?: string; persistKey: string; openState: Record<string, boolean>; setOpenState(s: Record<string, boolean>): void }) {
  const open = openState[persistKey] ?? true;
  return (
    <section className={`ed-card${open ? "" : " closed"}`} data-testid={testid}>
      <header onClick={() => setOpenState({ ...openState, [persistKey]: !open })} aria-expanded={open}>
        <span className="caret">{open ? "▾" : "▸"}</span>
        {icon && <span className="ico">{icon}</span>}
        <h3>{title}</h3>
        {description && <span className="desc" title={description}>{description}</span>}
        {onCopy && <button className="ed-x copy" title={`Copy ${title} from another definition`} onClick={(e) => (e.stopPropagation(), onCopy())}>⧉ from…</button>}
        {onRemove && <button className="ed-x" title={`Remove ${title}`} onClick={(e) => (e.stopPropagation(), onRemove())}>✕</button>}
      </header>
      {open && (
        <div className="ed-card-body">
          <ErrorBoundary label={`“${title}”`} compact resetKey={persistKey}>{children}</ErrorBoundary>
        </div>
      )}
    </section>
  );
}

// ───────────────────────────── specialised headers ─────────────────────────────

function GamemodeOverview({ ws, id, value, lookup, theme, sandbox, openDefinition, onTest, board: chosen, setBoard: choose }: { ws: EditorWorkspace; id: string | null; value: JsonObject; lookup: (id: string) => unknown; theme: BoardTheme; sandbox: { runtime: Runtime; registry: ContentRegistry } | null; openDefinition(id: string): void; onTest(startingBoard?: string): void; board: string | null; setBoard(b: string | null): void }) {
  // The gamemode's starting boards as loaded (inherited ones included); the one picked here is also tested.
  const resolved = (id ? (sandbox?.registry.get(id) as { startingBoards?: string[] } | undefined)?.startingBoards : undefined) ?? (value.startingBoards as string[] | undefined) ?? [];
  const boards = resolved;
  const board = Math.max(0, chosen ? boards.indexOf(chosen) : 0);
  const setBoard = (i: number) => choose(boards[i] ?? null);
  const entry = id ? sandbox?.registry.entry(id) : undefined;
  const valid = entry?.status === "valid";
  const engines = useMemo(() => {
    if (!sandbox || !id || !valid) return [];
    try {
      const s = sandbox.runtime.createSession(id, { seed: "editor", clock: null });
      return sandbox.registry.list("engine").map((e) => ({ id: e.id, name: String(e.raw.name ?? e.id), c: engineCompatibility(sandbox.registry.get(e.id)!, s) }));
    } catch {
      return [];
    }
  }, [sandbox, id, valid]);
  const groups: [string, string, string[]][] = [
    ["Players", "👤", (value.players as string[]) ?? []],
    ["Rule sets", "📜", (value.rulesets as string[]) ?? []],
    ["Clocks", "⏱", (value.clocks as string[]) ?? []],
    ["Bot profiles", "🤖", (value.botProfiles as string[]) ?? []],
  ];
  return (
    <section className="ed-overview" data-testid="gamemode-overview">
      <div className="ed-ov-board">
        {sandbox && id && valid && boards[board] ? <MiniBoard runtime={sandbox.runtime} gamemode={id} startingBoard={boards[board]!} theme={theme} /> : <div className="ed-ov-empty muted small">{valid ? "No starting board" : "Fix the problems below to see the board"}</div>}
        {boards.length > 1 && (
          <select value={board} onChange={(e) => setBoard(Number(e.target.value))} aria-label="Starting board preview" data-testid="ed-test-board">
            {boards.map((b, i) => <option key={b} value={i}>{String((lookup(b) as { name?: string } | undefined)?.name ?? b)}</option>)}
          </select>
        )}
      </div>
      <div className="ed-ov-info">
        <div className="ed-ov-groups">
          {groups.map(([t, ico, ids]) => (
            <div key={t} className="ed-ov-group">
              <div className="t">{ico} {t} <span className="count">{ids.length}</span></div>
              <div className="ed-ov-chips">
                {ids.slice(0, 8).map((x) => (
                  <button key={x} className="ed-chip" onClick={() => openDefinition(x)} title={x}>
                    <DefIcon icon={(lookup(x) as { icon?: string } | undefined)?.icon} lookup={lookup} size={14} /> {String((lookup(x) as { name?: string } | undefined)?.name ?? x.split("/").pop())}
                  </button>
                ))}
                {ids.length > 8 && <span className="muted small">+{ids.length - 8}</span>}
              </div>
            </div>
          ))}
        </div>
        <div className="ed-ov-engines">
          <div className="t">⚙ Engines</div>
          {engines.length === 0 && <span className="muted small">{valid ? "No engines" : "—"}</span>}
          {engines.map((e) => (
            <span key={e.id} className={`ed-compat ${e.c.level}`} title={[...e.c.reasons, ...e.c.approximations].join("\n") || "Plays every rule of this gamemode"}>
              {e.c.level === "full" ? "✓" : e.c.level === "partial" ? "≈" : "✕"} {e.name}
            </span>
          ))}
        </div>
        <button className="btn-primary ed-test-big" onClick={() => onTest(boards[board])} disabled={!valid} data-testid="ed-test-overview">▶ Test gamemode{boards.length > 1 ? ` (${String((lookup(boards[board]!) as { name?: string } | undefined)?.name ?? boards[board])})` : ""}</button>
        {!valid && entry && <div className="ed-error small">{entry.diagnostics.filter((d) => d.severity === "error").slice(0, 3).map((d) => d.message).join(" · ")}</div>}
      </div>
    </section>
  );
}

function PieceOverview({ ws, id, lookup, sandbox }: { ws: EditorWorkspace; id: string; lookup: (id: string) => unknown; sandbox: { runtime: Runtime; registry: ContentRegistry } | null }) {
  const players = useMemo(() => {
    const all = ws.registry.list("player").map((e) => ({ ...(ws.registry.get(e.id) ?? e.raw), id: e.id }) as JsonObject);
    const std = all.filter((p) => String(p.id).startsWith("standard:"));
    return [...std, ...all.filter((p) => !String(p.id).startsWith("standard:"))].slice(0, 6);
  }, [ws.registry]); // eslint-disable-line react-hooks/exhaustive-deps
  const gms = ws.references(id).map((r) => r.from).filter((x) => x.includes(":gamemode/"));
  return (
    <section className="ed-overview piece" data-testid="piece-overview">
      <div>
        <h4 className="ed-ov-h">Appearance</h4>
        <AppearancePreview pieceId={id} lookup={lookup} players={players} />
      </div>
      <div>
        <h4 className="ed-ov-h">Movement test</h4>
        {sandbox ? <MovementTester runtime={sandbox.runtime} registry={sandbox.registry} pieceId={id} gamemodes={gms} /> : <span className="muted small">Preparing…</span>}
      </div>
    </section>
  );
}

// ───────────────────────────── inspector ─────────────────────────────

function Inspector({ ws, doc, openDefinition, lookup, onRename, onChangeId, note }: { ws: EditorWorkspace; doc: EditorDoc; openDefinition(id: string): void; lookup: (id: string) => unknown; onRename(): void; onChangeId(): void; note(t: string): void }) {
  const e = doc.id ? ws.registry.entry(doc.id) : undefined;
  const refsTo = doc.id ? ws.references(doc.id) : [];
  const uses = e ? [...new Set(e.references.map((r) => r.id))] : [];
  const kind = doc.kind;
  // The identifier is optional in files (generated from pack, folder and file name when absent).
  const schema = useMemo(() => {
    if (!kind) return null;
    const base = DEFINITION_SCHEMAS[kind] as unknown as Schema;
    const props = base.properties ?? {};
    return { ...base, required: (base.required ?? []).filter((k) => k !== "id"), properties: { ...props, ...(props.id ? { id: { ...props.id, description: `Optional. Without it the identifier is generated from the pack, folder and file name${doc.id ? ` (now: ${doc.id})` : ""}; give one to keep it when the file is renamed or moved.` } } : {}) } } as Schema;
  }, [kind, doc.id]);
  const explicit = !!parseDoc(doc.saved).value?.id;
  const copy = (t: string) => void navigator.clipboard?.writeText(t).then(() => note("Copied."), () => note(t));
  return (
    <div className="ed-inspector">
      <section>
        <h4>Definition</h4>
        <dl>
          <dt>Identifier</dt>
          <dd>
            <code className="sel">{doc.id ?? "—"}</code>
            {doc.id && <button className="ed-mini" title="Copy identifier" onClick={() => copy(doc.id!)}>⧉</button>}
            <div className="muted tiny">{explicit ? "Explicit (stays when the file moves)" : "Generated from pack, folder and file name"}</div>
          </dd>
          <dt>Pack</dt>
          <dd>{doc.packId}{doc.readOnly ? " 🔒" : ""}</dd>
          <dt>File</dt>
          <dd><code>{doc.file}</code></dd>
        </dl>
        {!doc.readOnly && (
          <div className="ed-row-btns">
            <button className="btn-secondary btn-sm" onClick={onRename}>Rename / move…</button>
            {doc.id && <button className="btn-secondary btn-sm" onClick={onChangeId}>Change id…</button>}
          </div>
        )}
      </section>
      <section>
        <h4>Used by <span className="count">{refsTo.length}</span></h4>
        {refsTo.length === 0 ? <div className="muted small">Nothing references this definition.</div> : (
          <ul className="ed-links">
            {refsTo.slice(0, 40).map((r, i) => (
              <li key={i}><button className="link" onClick={() => openDefinition(r.from)}><DefIcon icon={(lookup(r.from) as { icon?: string } | undefined)?.icon} lookup={lookup} size={14} /> {String((lookup(r.from) as { name?: string } | undefined)?.name ?? r.from)}</button> <span className="muted tiny">{r.pointer}</span></li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h4>Uses <span className="count">{uses.length}</span></h4>
        {uses.length === 0 ? <div className="muted small">No references.</div> : (
          <ul className="ed-links">
            {uses.slice(0, 40).map((u) => (
              <li key={u}><button className="link" onClick={() => openDefinition(u)}>{String((lookup(u) as { name?: string } | undefined)?.name ?? u)}</button></li>
            ))}
          </ul>
        )}
      </section>
      {schema && (
        <section>
          <h4>About {kind?.replace("_", " ")}s</h4>
          <p className="small">{String(schema.description ?? "")}</p>
          <details>
            <summary className="small">Fields</summary>
            <ul className="ed-fielddocs">
              {Object.entries(schema.properties ?? {}).map(([k, s]) => (
                <li key={k}><code>{k}</code>{(schema.required ?? []).includes(k) ? <span className="req">*</span> : null} <span className="muted small">{String(s.description ?? "")}</span></li>
              ))}
            </ul>
          </details>
        </section>
      )}
      {e && e.diagnostics.length > 0 && (
        <section>
          <h4>Diagnostics</h4>
          <ul className="ed-diags">{e.diagnostics.map((d, i) => <li key={i} className={d.severity}>{d.message}</li>)}</ul>
        </section>
      )}
    </div>
  );
}

// ───────────────────────────── bottom panel ─────────────────────────────

interface FindRequest {
  key: string;
  query: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  pointer: string;
  start: number;
  at: number;
}

/** Deep search: a text anywhere inside every definition and manifest (keys and values). */
function DeepSearch({ ws, onGo }: { ws: EditorWorkspace; onGo(r: DeepSearchResult, hit: SearchHit, q: { query: string; caseSensitive: boolean; wholeWord: boolean }): void }) {
  const [q, setQ] = useState("");
  const [cs, setCs] = useState(false);
  const [ww, setWw] = useState(false);
  const [withHidden, setWithHidden] = useState(false);
  const [deferred, setDeferred] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDeferred(q), 200);
    return () => clearTimeout(t);
  }, [q]);
  useSyncExternalStore(onHiddenPacks, hiddenPacksVersion);
  const hidden = hiddenPacks();
  const results = useMemo(() => ws.findEverywhere(deferred, { caseSensitive: cs, wholeWord: ww }, withHidden ? new Set() : hidden), [ws, ws.version, deferred, cs, ww, withHidden, hidden]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = results.reduce((n, r) => n + r.hits.length, 0);
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  return (
    <div className="ed-deep" data-testid="ed-deep">
      <div className="ed-deep-bar">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Text anywhere: a variable, an id, a key, a message…" aria-label="Find in all files" data-testid="ed-deep-input" autoFocus />
        <button className="ed-mini" aria-pressed={cs} onClick={() => setCs(!cs)} title="Match case">Aa</button>
        <button className="ed-mini" aria-pressed={ww} onClick={() => setWw(!ww)} title="Whole word">ab</button>
        {hidden.size > 0 && (
          <label className="small"><input type="checkbox" checked={withHidden} onChange={(e) => setWithHidden(e.target.checked)} /> include hidden packs</label>
        )}
        <span className="muted small" data-testid="ed-deep-count">{deferred ? `${total} match${total === 1 ? "" : "es"} in ${results.length} file${results.length === 1 ? "" : "s"}` : "Searches keys and values at any depth, unsaved changes included"}</span>
      </div>
      <ul className="ed-deep-results">
        {results.map((r) => {
          const k = `${r.packId}/${r.file}`;
          return (
            <li key={k}>
              <button className="ed-deep-file" onClick={() => setClosed({ ...closed, [k]: !closed[k] })}>
                <span className="caret">{closed[k] ? "▸" : "▾"}</span> <b>{r.name}</b> <span className="muted small">{k}</span> <span className="count">{r.hits.length}</span>
              </button>
              {!closed[k] && (
                <ul>
                  {r.hits.slice(0, 100).map((h, i) => (
                    <li key={i}>
                      <button className="ed-deep-hit" onClick={() => onGo(r, h, { query: deferred, caseSensitive: cs, wholeWord: ww })} data-testid="ed-deep-hit">
                        <span className="muted mono small">{h.pointer.replace(/~1/g, "/").replace(/~0/g, "~") || "/"}{h.kind === "key" ? " (key)" : ""}</span>
                        <span className="mono small">{snippet(h)}</span>
                      </button>
                    </li>
                  ))}
                  {r.hits.length > 100 && <li className="muted small">… {r.hits.length - 100} more in this file</li>}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function snippet(h: SearchHit) {
  const from = Math.max(0, h.start - 40);
  const to = Math.min(h.text.length, h.start + h.length + 40);
  return (
    <>
      {from > 0 ? "…" : ""}{h.text.slice(from, h.start)}<mark>{h.text.slice(h.start, h.start + h.length)}</mark>{h.text.slice(h.start + h.length, to)}{to < h.text.length ? "…" : ""}
    </>
  );
}

function Problems({ problems, onGo }: { problems: Diagnostic[]; ws: EditorWorkspace; onGo(d: Diagnostic): void }) {
  if (!problems.length) return <div className="ed-problems muted small pad" data-testid="ed-problems">No problems. ✓</div>;
  return (
    <ul className="ed-problems" data-testid="ed-problems">
      {problems.slice(0, 300).map((d, i) => (
        <li key={i} className={d.severity}>
          <button onClick={() => onGo(d)}>
            <span className="sev">{d.severity === "error" ? "⛔" : "⚠"}</span>
            <span className="msg">{d.message}</span>
            <span className="where muted">{d.packId}/{d.file}{d.pointer ? ` ${d.pointer}` : ""}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function LogView() {
  useSyncExternalStore(onLog, logVersion);
  const recs = logRecords("info").slice(-80).reverse();
  return (
    <ol className="ed-problems mono">
      {recs.length === 0 && <li className="muted small pad">No log entries.</li>}
      {recs.map((r, i) => <li key={i} className={r.level}><span className="muted">{new Date(r.t).toLocaleTimeString()}</span> <b>{r.channel}</b> {r.message}</li>)}
    </ol>
  );
}

/** Line of a JSON pointer in a document (best effort: the last key of the pointer). */
function lineOfPointer(text: string, pointer?: string): number | null {
  if (!text) return null;
  if (!pointer) return 1;
  const key = pointer.split("/").filter((x) => x && !/^\d+$/.test(x)).pop();
  if (!key) return 1;
  const i = text.indexOf(`"${key}"`);
  return i < 0 ? 1 : text.slice(0, i).split("\n").length;
}

// ───────────────────────────── dialogs ─────────────────────────────

type Dialog =
  | { kind: "new"; packId?: string; folder?: string; from?: string; defKind?: DefinitionKind }
  | { kind: "reload"; changes: { path: string; change: "added" | "changed" | "removed"; conflict: boolean }[]; fresh: Record<string, string> }
  | { kind: "library" }
  | { kind: "newFolder"; packId: string; folder: string }
  | { kind: "deletePath"; packId: string; path: string; folder: boolean }
  | { kind: "copyField"; field: string; defKind: DefinitionKind; apply(v: JsonValue): void }
  | { kind: "pack" }
  | { kind: "leave" }
  | { kind: "saveInvalid"; key: string; errors: string[] }
  | { kind: "close"; keys: string[] }
  | { kind: "packOp"; action: "rename" | "duplicate" | "delete"; packId: string; dependents: { pack: string; builtin: boolean; references: number }[] }
  | { kind: "rename"; key: string; folder?: boolean }
  | { kind: "duplicate"; entry: DefinitionEntry }
  | { kind: "delete"; entry: DefinitionEntry }
  | { kind: "references"; entry: DefinitionEntry }
  | { kind: "changeId"; entry: DefinitionEntry };

function DialogView({ dialog, ws, close, onBack, note, open, setActive, onSaved }: { dialog: Dialog; ws: EditorWorkspace; close(): void; onBack(): void; note(t: string): void; open(p: string, f: string): Promise<void>; setActive(k: string | null): void; onSaved(): void }) {
  const packs = ws.editablePacks();
  const [pack, setPack] = useState(dialog.kind === "new" && dialog.packId ? dialog.packId : (packs[0]?.id ?? ""));
  const [name, setName] = useState(dialog.kind === "duplicate" ? `${String(dialog.entry.raw.name ?? "Copy")} (copy)` : "");
  const [kind, setKind] = useState<DefinitionKind>(dialog.kind === "new" && dialog.defKind ? dialog.defKind : "gamemode");
  const [from, setFrom] = useState<string>(dialog.kind === "new" && dialog.from !== undefined ? dialog.from : "standard:gamemode/classic");
  const [inherit, setInherit] = useState(false);
  const [libKind, setLibKind] = useState<string>("piece");
  const [packId, setPackId] = useState("");
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState(dialog.kind === "rename" ? dialog.key.split("/").slice(1).join("/") : dialog.kind === "changeId" ? dialog.entry.id : dialog.kind === "newFolder" ? (dialog.folder ? `${dialog.folder}/` : "") : "");
  const [updateRefs, setUpdateRefs] = useState(true);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    try {
      await f();
      onSaved();
      close();
    } catch (e) {
      note(`⚠ ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  /** A pack to write into: the chosen one, or a new "my_content" pack. */
  const ensurePack = async () => {
    if (pack) return pack;
    await ws.createPack("my_content", "My content");
    return "my_content";
  };
  const packSelect = (
    <label className="ed-dlg-row">
      <span>Pack</span>
      <select value={pack} onChange={(e) => setPack(e.target.value)}>
        {packs.map((p) => <option key={p.id} value={p.id}>{String(p.manifest?.name ?? p.id)}</option>)}
        {!packs.length && <option value="">My content (new pack)</option>}
      </select>
    </label>
  );
  let body: ReactNode = null;
  let title = "";
  let actions: ReactNode = null;
  switch (dialog.kind) {
    case "new": {
      title = "New definition";
      const sources = ws.registry.list(kind).filter((e) => suggestable(e.id));
      body = (
        <>
          <div className="ed-kind-grid" role="radiogroup" aria-label="Kind">
            {KIND_ORDER.map((k) => (
              <button key={k} role="radio" aria-checked={k === kind} className={k === kind ? "on" : ""} onClick={() => { setKind(k as DefinitionKind); setFrom(ws.registry.list(k as DefinitionKind)[0]?.id ?? ""); }}>
                <span>{KIND_ICON[k]}</span>
                {KIND_ONE[k]}
              </button>
            ))}
          </div>
          <label className="ed-dlg-row"><span>Name</span><input ref={first} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Dragon" data-testid="ed-new-name" /></label>
          <label className="ed-dlg-row">
            <span>Start from</span>
            <select value={from} onChange={(e) => setFrom(e.target.value)} data-testid="ed-new-from">
              <option value="">Empty</option>
              {sources.map((s) => <option key={s.id} value={s.id}>{inherit ? "Inherit from" : "Copy of"} {String(s.raw.name ?? s.id)}</option>)}
            </select>
          </label>
          {from && (
            <label className="ed-dlg-row small">
              <span />
              <span><input type="checkbox" checked={inherit} onChange={(e) => setInherit(e.target.checked)} data-testid="ed-new-extend" /> Inherit (<code>extends</code>) instead of copying: changes to the original carry over; override or remove single fields</span>
            </label>
          )}
          {packSelect}
          {dialog.folder ? <p className="muted small">In folder <code>{dialog.folder}/</code></p> : null}
        </>
      );
      actions = <button className="btn-primary" disabled={!name.trim() || busy} data-testid="ed-new-create" onClick={() => run(async () => { const p = await ensurePack(); const d = await ws.create(p, kind, name.trim(), from || undefined, dialog.folder, inherit && !!from); setActive(d.key); })}>Create</button>;
      break;
    }
    case "pack":
      title = "New content pack";
      body = (
        <>
          <label className="ed-dlg-row"><span>Name</span><input ref={first} value={name} onChange={(e) => { setName(e.target.value); setPackId(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "p$1")); }} placeholder="My variants" /></label>
          <label className="ed-dlg-row"><span>Identifier</span><input value={packId} onChange={(e) => setPackId(e.target.value)} placeholder="my_variants" /></label>
          <p className="muted small">The identifier is the namespace of the pack's definitions (e.g. <code>{packId || "my_variants"}:piece/dragon</code>).</p>
        </>
      );
      actions = <button className="btn-primary" disabled={!packId || busy} onClick={() => run(() => ws.createPack(packId, name || packId))}>Create pack</button>;
      break;
    case "duplicate":
      title = `Duplicate ${String(dialog.entry.raw.name ?? dialog.entry.id)}`;
      body = (
        <>
          <label className="ed-dlg-row"><span>Name</span><input ref={first} value={name} onChange={(e) => setName(e.target.value)} /></label>
          {packSelect}
          <p className="muted small">The copy gets its own identifier; references inside it keep pointing to the same definitions.</p>
        </>
      );
      actions = <button className="btn-primary" disabled={!name.trim() || busy} data-testid="ed-dup-create" onClick={() => run(async () => { const p = await ensurePack(); const d = await ws.duplicate(dialog.entry.id, p, name.trim()); setActive(d.key); })}>Duplicate</button>;
      break;
    case "delete": {
      const refs = ws.references(dialog.entry.id);
      title = `Delete ${String(dialog.entry.raw.name ?? dialog.entry.id)}?`;
      body = refs.length ? (
        <div className="ed-banner err">
          Used by {refs.length} definition{refs.length > 1 ? "s" : ""}: {[...new Set(refs.map((r) => r.from))].slice(0, 6).join(", ")}. They will report a missing reference.
        </div>
      ) : (
        <p>The file <code>{dialog.entry.file}</code> will be deleted.</p>
      );
      actions = <button className="btn-danger" disabled={busy} data-testid="ed-delete-confirm" onClick={() => run(async () => { await ws.remove(`${dialog.entry.packId}/${dialog.entry.file}`); setActive(null); })}>Delete</button>;
      break;
    }
    case "references": {
      const refs = ws.references(dialog.entry.id);
      title = `References to ${String(dialog.entry.raw.name ?? dialog.entry.id)}`;
      body = refs.length ? (
        <ul className="ed-links">
          {refs.map((r, i) => <li key={i}><button className="link" onClick={() => { const e = ws.registry.entry(r.from); if (e) void open(e.packId, e.file); close(); }}>{r.from}</button> <span className="muted tiny">{r.pointer}</span></li>)}
        </ul>
      ) : <p className="muted">Nothing references it.</p>;
      break;
    }
    case "rename": {
      const [rp, ...rest] = dialog.key.split("/");
      const from = rest.join("/");
      title = dialog.folder ? "Rename or move folder" : "Rename or move file";
      body = (
        <>
          <label className="ed-dlg-row"><span>Path</span><input ref={first} value={text} onChange={(e) => setText(e.target.value)} data-testid="ed-rename-path" /></label>
          <label className="ed-check"><input type="checkbox" checked={updateRefs} onChange={(e) => setUpdateRefs(e.target.checked)} /> Keep identifiers (references stay valid)</label>
          <p className="muted small">Definitions with a generated identifier would get a new one from the new path. With this option the current identifier is written into the file, so nothing that references it breaks. Folders are created as needed.</p>
        </>
      );
      actions = (
        <button className="btn-primary" disabled={!text || text === from || busy} data-testid="ed-rename-ok" onClick={() => run(async () => {
          if (dialog.folder) await ws.moveFolder(rp!, from, text.replace(/\/+$/, ""));
          else {
            const d = await ws.move(dialog.key, text, updateRefs);
            setActive(d.key);
          }
        })}>Move</button>
      );
      break;
    }
    case "newFolder":
      title = "New folder";
      body = <label className="ed-dlg-row"><span>Folder</span><input ref={first} value={text} onChange={(e) => setText(e.target.value)} placeholder="pieces/fairy" data-testid="ed-folder-path" /></label>;
      actions = <button className="btn-primary" disabled={!text.replace(/\/+$/, "") || busy} onClick={() => run(() => ws.createFolder(dialog.packId, text.replace(/\/+$/, "")))}>Create</button>;
      break;
    case "deletePath": {
      const files = (ws.files.get(dialog.packId) ?? []).filter((f) => (dialog.folder ? f.startsWith(`${dialog.path}/`) : f === dialog.path));
      const ids = files.map((f) => ws.entryFor(dialog.packId, f)).filter(Boolean).map((e) => e!.id);
      const refs = ids.flatMap((id) => ws.references(id).filter((r) => !ids.includes(r.from)));
      title = `Delete ${dialog.path}?`;
      body = (
        <>
          <p>{files.length} file(s) will be deleted.</p>
          {refs.length > 0 && <div className="ed-banner err">Used elsewhere by {[...new Set(refs.map((r) => r.from))].slice(0, 6).join(", ")}.</div>}
        </>
      );
      actions = <button className="btn-danger" disabled={busy} onClick={() => run(async () => { for (const f of files) await ws.remove(`${dialog.packId}/${f}`); ws.folders.get(dialog.packId)?.delete(dialog.path); })}>Delete</button>;
      break;
    }
    case "reload": {
      title = "Reload content";
      const dirty = ws.dirty().filter((d) => !d.readOnly);
      body = (
        <div data-testid="reload-dialog">
          {dialog.changes.length ? (
            <>
              <p>Changed outside the editor:</p>
              <ul className="ed-changes">
                {dialog.changes.map((c) => <li key={c.path} className={c.conflict ? "conflict" : ""}><span className={`chg ${c.change}`}>{c.change}</span> <code>{c.path}</code>{c.conflict ? " — you also have unsaved edits here" : ""}</li>)}
              </ul>
            </>
          ) : <p>No files changed on disk.</p>}
          {dirty.length > 0 && (
            <>
              <p>Unsaved edits in the editor:</p>
              <ul className="ed-changes">{dirty.map((d) => <li key={d.key}><span className="chg changed">unsaved</span> <code>{d.key}</code></li>)}</ul>
            </>
          )}
        </div>
      );
      actions = (
        <>
          <button className="btn-danger" disabled={busy} onClick={() => run(() => ws.applyExternal(dialog.fresh, false))}>Reload and discard my edits</button>
          <button className="btn-primary" disabled={busy} data-testid="reload-keep" onClick={() => run(() => ws.applyExternal(dialog.fresh, true))}>Reload, keep my unsaved edits</button>
        </>
      );
      break;
    }
    case "library": {
      title = "Library — learn from existing content";
      const list = libKind ? ws.registry.list(libKind as DefinitionKind).filter((e) => suggestable(e.id)) : [];
      body = (
        <div className="ed-library" data-testid="library">
          <div className="seg wrap">{KIND_ORDER.map((k) => <button key={k} aria-selected={k === libKind} onClick={() => setLibKind(k)}>{KIND_ICON[k]} {KIND_LABEL[k]}</button>)}</div>
          <div className="ed-library-grid">
            {list.map((e) => (
              <div key={e.id} className="ed-lib-card" data-lib={e.id}>
                <div className="ed-lib-prev">
                  {e.kind === "piece" ? <><DefIcon icon={e.id} lookup={(x) => ws.registry.get(x)} size={40} /><MoveDiagram rules={((ws.registry.get(e.id)?.movementRules ?? []) as never)} size={64} radius={3} /></> : <DefIcon icon={e.raw.icon} lookup={(x) => ws.registry.get(x)} size={36} fallback={<span className="big">{KIND_ICON[e.kind]}</span>} />}
                </div>
                <b>{String(e.raw.name ?? e.id)}</b>
                <span className="muted small">{String(e.raw.description ?? "").slice(0, 110)}</span>
                <code className="muted tiny">{e.id}</code>
                <div className="ed-row-btns">
                  <button className="btn-ghost btn-sm" onClick={() => { void open(e.packId, e.file); close(); }}>Inspect</button>
                  <button className="btn-secondary btn-sm" onClick={() => { setKind(e.kind); setFrom(e.id); setName(`My ${String(e.raw.name ?? "copy")}`); setLibKind(""); }}>Use as template</button>
                </div>
              </div>
            ))}
          </div>
          {libKind === "" && (
            <div className="ed-banner info">
              New {KIND_ONE[kind]} from <b>{String(ws.registry.get(from)?.name ?? from)}</b>:
              <input value={name} onChange={(e) => setName(e.target.value)} />
              {packSelect}
              <button className="btn-primary btn-sm" disabled={!name.trim()} onClick={() => run(async () => { const p = await ensurePack(); const d = await ws.create(p, kind, name.trim(), from); setActive(d.key); })}>Create</button>
            </div>
          )}
        </div>
      );
      break;
    }
    case "copyField": {
      title = `Copy “${fieldLabel(dialog.field)}” from another ${KIND_ONE[dialog.defKind]?.toLowerCase()}`;
      const list = ws.registry.list(dialog.defKind).filter((e) => (ws.registry.get(e.id) ?? e.raw)[dialog.field] !== undefined);
      body = (
        <div className="ed-library-grid compact">
          {list.map((e) => (
            <button key={e.id} className="ed-lib-card" onClick={() => { dialog.apply(structuredClone((ws.registry.get(e.id) ?? e.raw)[dialog.field]!)); close(); }}>
              <DefIcon icon={e.raw.icon ?? (e.kind === "piece" ? e.id : undefined)} lookup={(x) => ws.registry.get(x)} size={26} fallback={KIND_ICON[e.kind]} />
              <b>{String(e.raw.name ?? e.id)}</b>
              <code className="muted tiny">{e.id}</code>
            </button>
          ))}
          {list.length === 0 && <p className="muted">No other definition has this field.</p>}
        </div>
      );
      break;
    }
    case "changeId": {
      const refs = ws.references(dialog.entry.id);
      title = "Change identifier";
      body = (
        <>
          <label className="ed-dlg-row"><span>New id</span><input ref={first} className="mono" value={text} onChange={(e) => setText(e.target.value)} /></label>
          <label className="ed-check"><input type="checkbox" checked={updateRefs} onChange={(e) => setUpdateRefs(e.target.checked)} /> Update {refs.length} reference{refs.length === 1 ? "" : "s"} in your packs</label>
        </>
      );
      actions = <button className="btn-primary" disabled={!text || text === dialog.entry.id || busy} onClick={() => run(async () => { const r = await ws.changeId(dialog.entry.id, text, updateRefs); note(`Identifier changed; ${r.updated.length} definition(s) updated${r.blocked.length ? `, ${r.blocked.length} built-in reference(s) cannot change` : ""}.`); })}>Change</button>;
      break;
    }
    case "packOp": {
      const pk = ws.packs().find((p) => p.id === dialog.packId);
      const pname = String(pk?.manifest?.name ?? dialog.packId);
      const deps = dialog.dependents;
      if (dialog.action === "delete") {
        title = `Delete the pack “${pname}”?`;
        body = (
          <>
            <p>Every file in <code>{dialog.packId}</code> is deleted. This cannot be undone (export the pack first to keep a copy).</p>
            {deps.length > 0 && <div className="ed-banner err">Used by: {deps.map((d) => `${d.pack}${d.references ? ` (${d.references} reference${d.references > 1 ? "s" : ""})` : " (dependency)"}`).join(", ")}. Those definitions will report missing references.</div>}
          </>
        );
        actions = <button className="btn-danger" data-testid="pack-delete-confirm" disabled={busy} onClick={() => run(async () => { await ws.deletePack(dialog.packId); onSaved(); note(`Pack "${dialog.packId}" deleted.`); })}>Delete pack</button>;
      } else {
        const renaming = dialog.action === "rename";
        title = renaming ? `Rename the pack “${pname}”` : `Duplicate the pack “${pname}”`;
        body = (
          <>
            <label className="ed-dlg-row"><span>Pack id</span><input ref={first} value={text || (renaming ? dialog.packId : `${dialog.packId}_copy`)} onChange={(e) => setText(e.target.value)} data-testid="pack-op-id" /></label>
            <label className="ed-dlg-row"><span>Name</span><input value={name || (renaming ? pname : `${pname} (copy)`)} onChange={(e) => setName(e.target.value)} data-testid="pack-op-name" /></label>
            <p className="muted small">
              {renaming
                ? `Every identifier "${dialog.packId}:…" becomes "<new id>:…": generated ids, explicit ids and references in your other packs (and their manifest dependencies) are updated.`
                : `A copy with its own namespace: ids "${dialog.packId}:…" inside it become "<new id>:…". The original is unchanged.`}
            </p>
            {renaming && deps.some((d) => d.builtin) && <div className="ed-banner err">Built-in packs refer to this pack and cannot change.</div>}
          </>
        );
        const id = text || (renaming ? dialog.packId : `${dialog.packId}_copy`);
        const nm = name || (renaming ? pname : `${pname} (copy)`);
        actions = (
          <button className="btn-primary" data-testid="pack-op-confirm" disabled={busy || !/^[a-z][a-z0-9_]*$/.test(id)} onClick={() => run(async () => {
            if (renaming) { const r = await ws.renamePack(dialog.packId, id, nm); note(`Pack renamed to "${id}"${r.updated.length ? `; ${r.updated.length} file(s) in other packs updated` : ""}.`); }
            else { await ws.duplicatePack(dialog.packId, id, nm); note(`Pack duplicated as "${id}".`); }
            onSaved();
          })}>{renaming ? "Rename" : "Duplicate"}</button>
        );
      }
      break;
    }
    case "close": {
      const dirty = dialog.keys.filter((k) => { const d = ws.docs.get(k); return d && d.text !== d.saved; });
      title = "Close without saving?";
      body = (
        <>
          <p>{dirty.length === 1 ? "This document has unsaved changes:" : `${dirty.length} documents have unsaved changes:`}</p>
          <ul className="ed-links">{dirty.map((k) => <li key={k}><code>{k}</code></li>)}</ul>
        </>
      );
      const finish = () => {
        const order = [...ws.docs.keys()];
        for (const k of dialog.keys) ws.close(k);
        const rest = order.filter((k) => !dialog.keys.includes(k));
        setActive(rest[rest.length - 1] ?? null);
      };
      actions = (
        <>
          <button className="btn-danger" onClick={() => { finish(); close(); }} data-testid="close-discard">Discard</button>
          <button className="btn-primary" onClick={() => run(async () => { for (const k of dirty) if (!ws.docs.get(k)!.readOnly) await ws.save(k); finish(); })} data-testid="close-save">Save and close</button>
        </>
      );
      break;
    }
    case "saveInvalid":
      title = "This definition has errors";
      body = (
        <>
          <p>Saving it as it is makes the definition invalid: games and other definitions that use it stop working until it is fixed. You can instead keep these changes as a <b>draft</b>: the saved version stays in use, and the draft is offered again when you open the file.</p>
          <ul className="ed-errors">{dialog.errors.slice(0, 5).map((e, i) => <li key={i}>{e}</li>)}</ul>
        </>
      );
      actions = (
        <>
          <button onClick={() => run(async () => { await ws.saveDraft(dialog.key); note("Kept as a draft; the saved version is unchanged."); close(); })} data-testid="save-draft">Keep as draft</button>
          <button className="btn-danger" onClick={() => run(async () => { await ws.save(dialog.key); onSaved(); note("Saved with errors."); close(); })} data-testid="save-anyway">Save anyway</button>
        </>
      );
      break;
    case "leave":
      title = "Leave the editor?";
      body = <p>{ws.dirty().length} document(s) have unsaved changes.</p>;
      actions = (
        <>
          <button className="btn-danger" onClick={() => { close(); onBack(); }}>Discard</button>
          <button className="btn-primary" onClick={() => run(async () => { await ws.saveAll(); onBack(); })}>Save all and leave</button>
        </>
      );
      break;
  }
  return (
    <div className="modal" role="dialog" aria-label={title} onPointerDown={(e) => e.target === e.currentTarget && close()} onKeyDown={(e) => e.key === "Escape" && close()}>
      <div className="ed-dialog">
        <h3>{title}</h3>
        <div className="ed-dlg-body">{body}</div>
        <div className="ed-dlg-actions">
          <button className="btn-ghost" onClick={close}>Cancel</button>
          {actions}
        </div>
      </div>
    </div>
  );
}

export { stringify };

/** Saves a JSON bundle through the browser's download (works in the desktop app too). */
function downloadJson(name: string, data: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
