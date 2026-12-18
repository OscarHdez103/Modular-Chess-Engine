/**
 * The editor's AI panel (Phase 7B fixes): the same conversation as the AI screen (ai-store), aimed
 * at the pack being edited. It sees the open file (with unsaved changes) and anything referenced
 * with @ (definition ids, files or folders, chosen from a picker or typed); proposals are reviewed
 * per file, applied into the pack (open tabs follow), undone, validated and tested here.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { LocalAiBridge } from "../../authoring/backends.js";
import { AiChat, type ChatContext } from "../AiChat.js";
import { aiStore } from "../ai-store.js";
import { hiddenPacks, hiddenPacksVersion, onHiddenPacks, suggestable } from "./hidden-packs.js";
import { aiSettingsOf, useAiReady } from "../AiScreen.js";
import type { PlatformServices, Settings } from "../settings.js";
import type { EditorDoc, EditorWorkspace } from "./workspace.js";

const MAX_ATTACH = 12_000;

export function EditorAi({ ws, doc, platform, settings, onClose, onOpen, onTest, onValidate, onSetup }: {
  ws: EditorWorkspace;
  doc: EditorDoc | null;
  platform: PlatformServices & { localAi?: LocalAiBridge };
  settings: Settings;
  onClose: () => void;
  onOpen: (packId: string, file: string) => void;
  onTest: (gamemode: string) => void;
  onValidate: () => void;
  onSetup?: () => void;
}) {
  const bridge = platform.localAi ?? null;
  const ai = aiSettingsOf(settings, !!bridge);
  const ready = useAiReady(bridge, ai);
  // Packs hidden in the editor are not offered here either (they still load, and the AI still
  // knows their definitions when something depends on them).
  useSyncExternalStore(onHiddenPacks, hiddenPacksVersion);
  const hidden = hiddenPacks();
  const editable = ws.editablePacks().filter((p) => !hidden.has(p.id));
  // The choice lives in the AI store: hiding and showing the panel keeps the same conversation.
  const [target, setTargetState] = useState(() => {
    const t = aiStore.editorTarget;
    const f = aiStore.editorFocus ? aiStore.conversation(aiStore.editorFocus) : null;
    // Nothing chosen yet but a request of this panel is running or waiting: show it.
    if (!t.chosen && f && (f.running || f.unseen)) return ws.registry.packs.has(f.packId) ? { chosen: f.packId, newId: t.newId } : { chosen: "＋", newId: f.packId };
    return t;
  });
  const setTarget = (t: { chosen: string; newId: string }) => {
    aiStore.editorTarget = t;
    setTargetState(t);
  };
  const { chosen, newId } = target;
  const setChosen = (c: string) => setTarget({ chosen: c, newId });
  const setNewId = (n: string) => setTarget({ chosen, newId: n });
  // The pack being edited when it is editable; otherwise the one chosen here.
  const docPack = doc && editable.some((p) => p.id === doc.packId) ? doc.packId : null;
  // A pack chosen here that was hidden since: back to the default; a new pack once created: select it.
  useEffect(() => {
    if (chosen && chosen !== "＋" && hidden.has(chosen)) setChosen("");
    else if (chosen === "＋" && editable.some((p) => p.id === newId)) setChosen(newId);
  });
  const packId = chosen === "＋" ? newId : chosen || docPack || editable[0]?.id || newId;
  const isNew = !ws.registry.packs.has(packId);
  const idOk = /^[a-z][a-z0-9_]*$/.test(packId) && (!isNew || !ws.registry.packs.has(packId));
  const [withFile, setWithFile] = useState(true);
  const [refs, setRefs] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [q, setQ] = useState("");

  /** Things that can be referenced: definitions (by id), files and folders of the target pack. */
  const options = useMemo(() => {
    if (!picking) return [];
    const ql = q.toLowerCase();
    const defs = ws.search(q).filter((e) => suggestable(e.id)).slice(0, 30).map((e) => ({ key: e.id, label: `${e.id}`, hint: String(e.raw.name ?? "") }));
    const files = (ws.files.get(packId) ?? []).filter((f) => f.toLowerCase().includes(ql)).slice(0, 15).map((f) => ({ key: `${packId}/${f}`, label: `${packId}/${f}`, hint: "file" }));
    const folders = ws.foldersOf(packId).filter((f) => f.toLowerCase().includes(ql)).slice(0, 8).map((f) => ({ key: `${packId}/${f}/`, label: `${packId}/${f}/`, hint: "folder" }));
    return [...folders, ...files, ...defs].slice(0, 40);
  }, [picking, q, ws, packId]);

  /** Text of a reference: a definition (as written), a file (unsaved text when open) or a folder listing. */
  const resolve = async (ref: string): Promise<string | null> => {
    const entry = ws.registry.entry(ref);
    if (entry) {
      const open = ws.docs.get(`${entry.packId}/${entry.file}`);
      return `--- ${entry.id} (${entry.packId}/${entry.file}${entry.builtin ? ", built-in, read-only" : ""})\n${open?.text ?? JSON.stringify(entry.raw, null, 2)}`;
    }
    const slash = ref.indexOf("/");
    const pack = slash > 0 ? ref.slice(0, slash) : packId;
    const path = slash > 0 ? ref.slice(slash + 1) : ref;
    if (path.endsWith("/") || ws.foldersOf(pack).includes(path)) {
      const folder = path.replace(/\/$/, "");
      return `--- folder ${pack}/${folder}/: ${(ws.files.get(pack) ?? []).filter((f) => f.startsWith(`${folder}/`)).join(", ") || "(empty)"}`;
    }
    const open = ws.docs.get(`${pack}/${path}`);
    if (open) return `--- ${pack}/${path}\n${open.text}`;
    const info = ws.registry.packs.get(pack);
    const text = info ? await info.fs.readText(path).catch(() => null) : null;
    return text === null ? null : `--- ${pack}/${path}\n${text}`;
  };

  const getContext = async (): Promise<ChatContext> => {
    // Called when a request is sent: pin the panel to that pack, so opening another file (or
    // hiding the panel) does not switch to a different conversation while the AI works.
    if (!chosen && !isNew) setChosen(packId);
    const parts: string[] = [];
    const attachments: string[] = [];
    if (withFile && doc) {
      parts.push(`The user is looking at ${doc.packId}/${doc.file}${doc.id ? ` (${doc.id})` : ""}${doc.text !== doc.saved ? " — with unsaved changes, shown here" : ""}${doc.readOnly ? " — built-in, read-only (extend it or reference it; never change it)" : ""}:\n${doc.text.slice(0, MAX_ATTACH)}`);
      attachments.push(doc.file);
    }
    for (const r of refs) {
      const t = await resolve(r);
      if (t) {
        parts.push(t.slice(0, MAX_ATTACH));
        attachments.push(r);
      }
    }
    return parts.length ? { context: `Context from the editor:\n${parts.join("\n")}`, attachments } : { attachments };
  };

  return (
    <aside className="ed-ai" aria-label="AI assistant" data-testid="ed-ai">
      <div className="ed-ai-head">
        <b>✨ AI</b>
        <select value={chosen === "" ? "" : chosen} onChange={(e) => setChosen(e.target.value)} title="The pack the AI changes" data-testid="ed-ai-pack">
          <option value="">{docPack ? `📦 ${docPack} (open file)` : editable[0] ? `📦 ${editable[0].id}` : "📦 new pack"}</option>
          {editable.filter((p) => p.id !== docPack).map((p) => <option key={p.id} value={p.id}>📦 {p.id}</option>)}
          <option value="＋">＋ New pack…</option>
        </select>
        {chosen === "＋" && <input className="ed-ai-id" value={newId} onChange={(e) => setNewId(e.target.value.toLowerCase())} aria-label="New pack id" />}
        <span className="grow" />
        <button className="icon-btn" title="Validate the content (problems panel)" onClick={onValidate} data-testid="ed-ai-validate">✔</button>
        <button className={`icon-btn${ready.ready ? "" : " warn"}`} title={`Model: ${ready.label}`} onClick={onSetup}>🧠</button>
        <button className="icon-btn" title="Close the AI panel" aria-label="Close" onClick={onClose} data-testid="ed-ai-close">✕</button>
      </div>
      <AiChat
        compact
        packId={packId}
        name={packId}
        isNew={isNew}
        origin="editor"
        ready={ready.ready && idOk}
        notReady={!ready.ready ? <button className="link small" onClick={onSetup}>🧠 Set up a model →</button> : null}
        getContext={getContext}
        placeholder={doc ? `Ask about ${doc.file} or describe a change… (＠ attaches definitions)` : "Describe a change, or ask a question… (＠ attaches definitions)"}
        attachBar={
          <div className="ed-ai-attach">
            {doc && (
              <button className={`chip${withFile ? " on" : ""}`} onClick={() => setWithFile(!withFile)} title={withFile ? "The open file is sent with your message (unsaved changes included)" : "Not sending the open file"} data-testid="ed-ai-current">
                📄 {doc.file.split("/").pop()}{doc.text !== doc.saved ? " •" : ""}
              </button>
            )}
            {refs.map((r) => <button key={r} className="chip on" onClick={() => setRefs(refs.filter((x) => x !== r))} title="Remove">@{r.split(/[:/]/).filter(Boolean).pop()} ✕</button>)}
            <button className="chip" onClick={() => setPicking(!picking)} title="Reference a definition, file or folder" data-testid="ed-ai-at">＠</button>
            {picking && (
              <div className="ed-ai-picker">
                <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search definitions, files, folders…" data-testid="ed-ai-search" />
                <div className="ed-ai-options">
                  {options.map((o) => (
                    <button key={o.key} onClick={() => { if (!refs.includes(o.key)) setRefs([...refs, o.key]); setPicking(false); setQ(""); }}>
                      <span>{o.label}</span> <span className="muted tiny">{o.hint}</span>
                    </button>
                  ))}
                  {!options.length && <span className="muted tiny">Nothing found.</span>}
                </div>
              </div>
            )}
          </div>
        }
        onOpenFile={(f) => onOpen(packId, f)}
        onPlay={onTest}
      />
    </aside>
  );
}
