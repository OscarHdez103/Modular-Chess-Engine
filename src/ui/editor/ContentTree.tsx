/**
 * Content tree (spec §31): packs → folders → files, as stored. Collapsible (state kept), context
 * menus (open, show in file manager, rename, duplicate, move, cut/copy/paste, copy id, references,
 * delete), drag and drop to move files and folders, keyboard cut/copy/paste. Built-in packs are
 * read-only: they can be opened, copied, duplicated and revealed, never changed.
 */
import { hiddenPacks, hiddenPacksVersion, onHiddenPacks, setPackHidden } from "./hidden-packs.js";
import { closeAllPopovers } from "./Popover.js";
import { useEffect, useMemo, useState, useSyncExternalStore, type DragEvent, type MouseEvent, type ReactElement } from "react";
import { KIND_FOLDERS } from "../../core/ids.js";
import type { DefinitionEntry, PackInfo } from "../../content/registry.js";
import { DefIcon } from "../DefIcon.js";
import { KINDS } from "./names.js";
import type { EditorDoc, EditorWorkspace } from "./workspace.js";

export type TreeAction =
  | { kind: "open"; packId: string; file: string }
  | { kind: "rename"; packId: string; path: string; folder: boolean }
  | { kind: "duplicate"; entry: DefinitionEntry }
  | { kind: "references"; entry: DefinitionEntry }
  | { kind: "delete"; packId: string; path: string; folder: boolean; entry?: DefinitionEntry }
  | { kind: "newFolder"; packId: string; folder: string }
  | { kind: "newDefinition"; packId: string; folder: string }
  | { kind: "pack"; action: "rename" | "duplicate" | "delete" | "settings"; packId: string }
  | { kind: "export"; format: ExportFormat; packId: string };

/** Ways to export a pack (pack context menu). */
export type ExportFormat = "mcpack" | "json" | "zip";
export const EXPORT_FORMATS: { id: ExportFormat; label: string; detail: string; custom?: boolean }[] = [
  { id: "mcpack", label: "Shareable pack (.mcpack)", detail: "For other players: with the custom packs it needs; install it in Content Packs → Import.", custom: true },
  { id: "zip", label: "Pack folder (.zip)", detail: "The pack's files as folders: keep a copy, edit with other tools, use Git, give it to an AI." },
  { id: "json", label: "JSON bundle (.pack.json)", detail: "One text file with every file of the pack: editor import (⤒), the AI validator, pasting into a chat." },
];

interface Menu {
  x: number;
  y: number;
  packId: string;
  path: string;
  folder: boolean;
  entry?: DefinitionEntry;
}

const FOLDER_KIND: Record<string, string> = Object.fromEntries(Object.entries(KIND_FOLDERS).map(([k, f]) => [f, k]));

export function ContentTree({ ws, query, kindFilter, active, onAction, lookup, note, reveal, collapsed, setCollapsed }: { ws: EditorWorkspace; query: string; kindFilter: string; active: EditorDoc | null; onAction(a: TreeAction): void; lookup: (id: string) => unknown; note(t: string): void; reveal?: (builtin: boolean, path: string) => void; collapsed: Record<string, boolean>; setCollapsed(c: Record<string, boolean>): void }) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ packId: string; path: string; folder: boolean } | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  useSyncExternalStore(onHiddenPacks, hiddenPacksVersion);
  const hidden = hiddenPacks();
  useEffect(() => {
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("blur", close);
    window.addEventListener("mc:close-popovers", close);
    window.addEventListener("contextmenu", close, true);
    return () => (window.removeEventListener("click", close), window.removeEventListener("blur", close), window.removeEventListener("mc:close-popovers", close), window.removeEventListener("contextmenu", close, true));
  }, []);
  const filtering = !!query || !!kindFilter;
  const matches = useMemo(() => new Set((query ? ws.search(query) : ws.entries()).filter((e) => !kindFilter || e.kind === kindFilter).map((e) => `${e.packId}/${e.file}`)), [ws, ws.version, query, kindFilter]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (k: string, open: boolean) => setCollapsed({ ...collapsed, [k]: open });
  const writable = (p: PackInfo) => !p.builtin && !p.fs.readOnly;

  const doDrop = async (packId: string, folder: string, e: DragEvent) => {
    e.preventDefault();
    setDropTarget(null);
    const data = e.dataTransfer.getData("application/x-mc-path");
    if (!data) return;
    const src = JSON.parse(data) as { packId: string; path: string; folder: boolean };
    const name = src.path.split("/").pop()!;
    const to = folder ? `${folder}/${name}` : name;
    if (src.packId === packId && (to === src.path || (src.folder && (folder === src.path || folder.startsWith(`${src.path}/`))))) return;
    try {
      if (src.packId === packId && !ws.registry.packs.get(packId)!.builtin) {
        if (src.folder) await ws.moveFolder(packId, src.path, to);
        else await ws.moveFile(packId, src.path, to);
        note(`Moved to ${packId}/${to}. References are kept.`);
      } else {
        ws.clipboard = { mode: "copy", packId: src.packId, paths: [src.path] };
        await ws.paste(packId, folder);
        note(`Copied into ${packId}/${folder || "(pack root)"}.`);
      }
    } catch (err) {
      note(`⚠ ${(err as Error).message}`);
    }
  };

  const onKey = async (e: React.KeyboardEvent) => {
    if (!focus || !(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    const p = ws.registry.packs.get(focus.packId);
    if (k === "c" || k === "x") {
      if (k === "x" && p?.builtin) return note("Built-in content cannot be moved; use Copy.");
      ws.clipboard = { mode: k === "x" ? "cut" : "copy", packId: focus.packId, paths: [focus.path] };
      note(`${k === "x" ? "Cut" : "Copied"} ${focus.path}. Select a folder of your pack and paste (Ctrl+V).`);
      e.preventDefault();
    } else if (k === "v" && ws.clipboard && p && writable(p)) {
      e.preventDefault();
      const folder = focus.folder ? focus.path : focus.path.includes("/") ? focus.path.slice(0, focus.path.lastIndexOf("/")) : "";
      try {
        await ws.paste(focus.packId, folder);
        note("Pasted.");
      } catch (err) {
        note(`⚠ ${(err as Error).message}`);
      }
    }
  };

  const openMenu = (e: MouseEvent, m: Omit<Menu, "x" | "y">) => {
    e.preventDefault();
    e.stopPropagation();
    setFocus({ packId: m.packId, path: m.path, folder: m.folder });
    closeAllPopovers();
    setMenu({ ...m, x: Math.min(e.clientX, window.innerWidth - 240), y: Math.min(e.clientY, window.innerHeight - 380) });
  };

  const renderFolder = (p: PackInfo, folder: string, depth: number): ReactElement[] => {
    const files = ws.files.get(p.id) ?? [];
    const subfolders = ws.foldersOf(p.id).filter((f) => f.startsWith(folder ? `${folder}/` : "") && f.slice(folder ? folder.length + 1 : 0).split("/").length === 1 && f !== folder);
    const here = files.filter((f) => (folder ? f.startsWith(`${folder}/`) && !f.slice(folder.length + 1).includes("/") : !f.includes("/")));
    const out: ReactElement[] = [];
    for (const sf of subfolders) {
      const name = sf.split("/").pop()!;
      const inside = files.filter((f) => f.startsWith(`${sf}/`));
      const shownInside = filtering ? inside.filter((f) => matches.has(`${p.id}/${f}`)) : inside;
      if (filtering && !shownInside.length) continue;
      const key = `${p.id}/${sf}`;
      const open = filtering || (collapsed[key] ?? (!p.builtin && depth === 1));
      const kind = FOLDER_KIND[name];
      out.push(
        <div key={key} className="ed-folder" role="treeitem" aria-expanded={open}>
          <button
            className={`ed-folder-head${dropTarget === key ? " drop" : ""}${focus?.packId === p.id && focus.path === sf ? " focus" : ""}`}
            style={{ paddingLeft: 8 + depth * 14 }}
            onClick={() => (toggle(key, !open), setFocus({ packId: p.id, path: sf, folder: true }))}
            onContextMenu={(e) => openMenu(e, { packId: p.id, path: sf, folder: true })}
            draggable={writable(p)}
            onDragStart={(e) => e.dataTransfer.setData("application/x-mc-path", JSON.stringify({ packId: p.id, path: sf, folder: true }))}
            onDragOver={(e) => writable(p) && (e.preventDefault(), setDropTarget(key))}
            onDragLeave={() => setDropTarget(null)}
            onDrop={(e) => void doDrop(p.id, sf, e)}
            data-folder={key}
          >
            <span className="caret">{open ? "▾" : "▸"}</span>
            <span className="kico">{kind ? KINDS[kind]!.icon : "📁"}</span> {kind && depth === 1 ? KINDS[kind]!.many : name}
            <span className="count">{shownInside.length}</span>
          </button>
          {open && renderFolder(p, sf, depth + 1)}
        </div>,
      );
    }
    for (const f of here) {
      if (filtering && !matches.has(`${p.id}/${f}`)) continue;
      const e = ws.entryFor(p.id, f);
      const doc = ws.docs.get(`${p.id}/${f}`);
      const isActive = active?.key === `${p.id}/${f}`;
      const icon = e ? (e.raw.icon ?? (e.kind === "piece" ? e.id : e.kind === "asset" ? e.id : undefined)) : undefined;
      out.push(
        <div key={f} className={`ed-entry${isActive ? " on" : ""}${e && e.status !== "valid" ? " invalid" : ""}${focus?.packId === p.id && focus.path === f ? " focus" : ""}${ws.clipboard?.mode === "cut" && ws.clipboard.packId === p.id && ws.clipboard.paths.includes(f) ? " cut" : ""}`} role="treeitem" data-testid={e ? `ed-entry-${e.id}` : `ed-file-${p.id}/${f}`} data-tree-path={`${p.id}/${f}`}>
          <button
            className="ed-entry-main"
            style={{ paddingLeft: 10 + depth * 14 }}
            onClick={() => (setFocus({ packId: p.id, path: f, folder: false }), f.endsWith(".json") && onAction({ kind: "open", packId: p.id, file: f }))}
            onContextMenu={(ev) => openMenu(ev, { packId: p.id, path: f, folder: false, ...(e ? { entry: e } : {}) })}
            draggable
            onDragStart={(ev) => ev.dataTransfer.setData("application/x-mc-path", JSON.stringify({ packId: p.id, path: f, folder: false }))}
            title={`${e?.id ?? f}\n${f}`}
          >
            <span className="eico">
              <DefIcon icon={icon} lookup={lookup} size={16} fallback={<span className="kico">{e ? KINDS[e.kind]?.icon : /\.(png|jpe?g|gif|webp|svg)$/i.test(f) ? "🖼" : "📄"}</span>} />
            </span>
            <span className="ename">{e ? String(e.raw.name ?? e.id.split("/").pop()) : f.split("/").pop()}</span>
            {doc && doc.text !== doc.saved ? <span className="dot-dirty" title="Unsaved changes">●</span> : null}
            {e && e.status !== "valid" ? <span className="err-mark" title={e.diagnostics.filter((d) => d.severity === "error").map((d) => d.message).join("\n")}>!</span> : null}
          </button>
          <button className="ed-entry-more" aria-label="More actions" onClick={(ev) => openMenu(ev, { packId: p.id, path: f, folder: false, ...(e ? { entry: e } : {}) })}>⋯</button>
        </div>,
      );
    }
    return out;
  };

  const m = menu;
  const mp = m ? ws.registry.packs.get(m.packId) : undefined;
  const canWrite = !!mp && writable(mp);
  const item = (label: string, f: () => void, opts: { disabled?: boolean; danger?: boolean; hint?: string; testid?: string; sub?: string } = {}) => (
    <button role="menuitem" className={`${opts.danger ? "danger" : ""}${opts.sub ? " with-sub" : ""}`} disabled={opts.disabled} title={opts.hint} data-testid={opts.testid} onClick={(e) => { e.stopPropagation(); setMenu(null); f(); }}>
      {label}
      {opts.sub && <span className="menu-sub">{opts.sub}</span>}
    </button>
  );
  const parentOf = (path: string, folder: boolean) => (folder ? path : path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

  const hiddenHere = ws.packs().filter((p) => hidden.has(p.id));
  return (
    <div className="ed-tree-body" role="tree" tabIndex={0} onKeyDown={(e) => void onKey(e)}>
      {ws.packs().map((p) => {
        const isHidden = hidden.has(p.id);
        if (isHidden && !showHidden) return null;
        const count = (ws.files.get(p.id) ?? []).filter((f) => !filtering || matches.has(`${p.id}/${f}`)).length;
        if (filtering && !count) return null;
        const open = filtering || (collapsed[p.id] ?? !p.builtin);
        return (
          <div key={p.id} className={`ed-pack${isHidden ? " hidden-pack" : ""}`} role="treeitem" aria-expanded={open}>
            <div className="ed-pack-row">
            <button
              className={`ed-pack-head${dropTarget === p.id ? " drop" : ""}`}
              onClick={() => toggle(p.id, !open)}
              onContextMenu={(e) => openMenu(e, { packId: p.id, path: "", folder: true })}
              onDragOver={(e) => writable(p) && (e.preventDefault(), setDropTarget(p.id))}
              onDragLeave={() => setDropTarget(null)}
              onDrop={(e) => void doDrop(p.id, "", e)}
              data-pack={p.id}
            >
              <span className="caret">{open ? "▾" : "▸"}</span>
              <span className="ed-pack-name">{String(p.manifest?.name ?? p.id)}</span>
              {p.builtin ? <span className="lock" title="Built-in pack: read-only. Duplicate definitions into your own pack to change them.">🔒</span> : <span className="mine">yours</span>}
              {isHidden && <span className="mine hidden-chip">hidden</span>}
              <span className="count">{count}</span>
            </button>
            <button
                className="ed-pack-hide"
                onClick={(e) => { e.stopPropagation(); setPackHidden(p.id, !isHidden); note(isHidden ? `Showing "${String(p.manifest?.name ?? p.id)}" again.` : `Hid "${String(p.manifest?.name ?? p.id)}": it is left out of the tree, search and suggestions (games still use it).`); }}
                title={isHidden ? "Show this pack in the editor again" : "Hide this pack from the editor (tree, search and suggestions). Games still use it."}
                aria-label={isHidden ? `Show pack ${p.id}` : `Hide pack ${p.id}`}
                data-testid={`ed-pack-hide-${p.id}`}
              ><EyeIcon off={!isHidden} /></button>
            </div>
            {open && renderFolder(p, "", 1)}
          </div>
        );
      })}
      {hiddenHere.length > 0 && (
        <button className="link small ed-hidden-toggle" onClick={() => setShowHidden(!showHidden)} data-testid="ed-show-hidden">
          {showHidden ? `Hide the ${hiddenHere.length} hidden pack${hiddenHere.length > 1 ? "s" : ""} again` : `${hiddenHere.length} hidden pack${hiddenHere.length > 1 ? "s" : ""} (${hiddenHere.map((p) => String(p.manifest?.name ?? p.id)).join(", ")}) · show`}
        </button>
      )}
      {m && (
        <div
          className="ed-menu"
          role="menu"
          style={{ left: m.x, top: m.y }}
          ref={(el) => {
            // Keep the whole menu on screen (the pack menu is tall).
            if (!el) return;
            const r = el.getBoundingClientRect();
            if (r.bottom > window.innerHeight - 8) el.style.top = `${Math.max(8, window.innerHeight - r.height - 8)}px`;
            if (r.right > window.innerWidth - 8) el.style.left = `${Math.max(8, window.innerWidth - r.width - 8)}px`;
          }}
          onClick={(e) => e.stopPropagation()}
          data-testid="tree-menu"
        >
          {!m.folder && m.path.endsWith(".json") && item("Open", () => onAction({ kind: "open", packId: m.packId, file: m.path }))}
          {reveal && item("Show in file explorer", () => reveal(!!mp?.builtin, `${m.packId}/${m.path}`))}
          {!reveal && item("Show in file explorer", () => undefined, { disabled: true, hint: "Available in the desktop app" })}
          <hr />
          {!m.path && item(hidden.has(m.packId) ? "Show pack in the editor" : "Hide pack from the editor", () => setPackHidden(m.packId, !hidden.has(m.packId)), { hint: "Hidden packs are left out of the tree, search and suggestions; games still use them", testid: "menu-pack-hide" })}
          {!m.path && item("Pack settings (manifest)…", () => onAction({ kind: "pack", action: "settings", packId: m.packId }), { testid: "menu-pack-settings" })}
          {!m.path && item("Rename pack…", () => onAction({ kind: "pack", action: "rename", packId: m.packId }), { disabled: !canWrite, hint: canWrite ? "Change the pack's id and name; references follow" : "Built-in packs are read-only (see the editor guide to change them in the source files)", testid: "menu-pack-rename" })}
          {!m.path && item("Duplicate pack…", () => onAction({ kind: "pack", action: "duplicate", packId: m.packId }), { testid: "menu-pack-duplicate" })}
          {!m.path && item("Delete pack…", () => onAction({ kind: "pack", action: "delete", packId: m.packId }), { disabled: !canWrite, danger: true, testid: "menu-pack-delete" })}
          {!m.path && <hr />}
          {!m.path && <div className="ed-menu-label">⤓ Export</div>}
          {!m.path &&
            EXPORT_FORMATS.map((x) =>
              item(x.label, () => onAction({ kind: "export", format: x.id, packId: m.packId }), {
                sub: x.detail,
                disabled: !!x.custom && !!mp?.builtin,
                ...(x.custom && mp?.builtin ? { hint: "Built-in packs are already in every copy of the game" } : {}),
                testid: `menu-export-${x.id}`,
              }),
            )}
          {!m.path && <hr />}
          {m.folder && item("New definition here…", () => onAction({ kind: "newDefinition", packId: m.packId, folder: m.path }), { disabled: !canWrite })}
          {m.folder && item("New folder…", () => onAction({ kind: "newFolder", packId: m.packId, folder: m.path }), { disabled: !canWrite })}
          {m.entry && item("Duplicate…", () => onAction({ kind: "duplicate", entry: m.entry! }), { testid: "menu-duplicate" })}
          {m.path && item("Rename / move…", () => onAction({ kind: "rename", packId: m.packId, path: m.path, folder: m.folder }), { disabled: !canWrite, hint: canWrite ? undefined : "Built-in content is read-only" })}
          <hr />
          {m.path && item("Cut", () => { ws.clipboard = { mode: "cut", packId: m.packId, paths: [m.path] }; note(`Cut ${m.path}: choose a folder and Paste.`); }, { disabled: !canWrite })}
          {m.path && item("Copy", () => { ws.clipboard = { mode: "copy", packId: m.packId, paths: [m.path] }; note(`Copied ${m.path}: choose a folder of your pack and Paste.`); }, { testid: "menu-copy" })}
          {item(`Paste${ws.clipboard ? ` (${ws.clipboard.paths[0]!.split("/").pop()})` : ""}`, () => void ws.paste(m.packId, parentOf(m.path, m.folder)).then(() => note("Pasted."), (err: Error) => note(`⚠ ${err.message}`)), { disabled: !ws.clipboard || !canWrite, testid: "menu-paste" })}
          {m.entry && item("Copy identifier", () => void navigator.clipboard?.writeText(m.entry!.id).then(() => note(`Copied ${m.entry!.id}`), () => note(m.entry!.id)))}
          {m.entry && item("Find references", () => onAction({ kind: "references", entry: m.entry! }))}
          <hr />
          {m.path && item("Delete…", () => onAction({ kind: "delete", packId: m.packId, path: m.path, folder: m.folder, ...(m.entry ? { entry: m.entry } : {}) }), { disabled: !canWrite, danger: true, hint: canWrite ? undefined : "Built-in content cannot be deleted" })}
        </div>
      )}
    </div>
  );
}

/** Eye (show) / crossed-out eye (hide) icon. */
function EyeIcon({ off }: { off: boolean }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
      {off && <path d="M4 4l16 16" />}
    </svg>
  );
}
