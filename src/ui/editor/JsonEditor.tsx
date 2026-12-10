/**
 * Raw JSON editor (Monaco, loaded on first use): syntax highlighting, schema validation with error
 * markers, completion of properties, reference ids and primitive types, formatting, search and
 * replace (Ctrl+F / Ctrl+H) and the usual keyboard shortcuts. One model per open document.
 */
import { useEffect, useRef, useState } from "react";
import type { ContentExtensions } from "../../content/extensions.js";
import type { ContentRegistry } from "../../content/registry.js";
import type { EditorDoc } from "./workspace.js";

type MonacoModule = typeof import("./monaco.js");
let loading: Promise<MonacoModule> | null = null;
const loadMonaco = () => (loading ??= import("./monaco.js"));

/** Cursor, selection and scroll of each document's JSON view, kept while switching tabs. */
const VIEW_STATES = new Map<string, unknown>();

/** The code editor of each open JSON tab (find/replace is started from the editor's toolbar or keys). */
const EDITORS = new Map<string, { focus(): void; getAction(id: string): { run(): unknown } | null }>();
/** Opens the code editor's own find (or find-and-replace) widget for a document. */
export function openJsonFind(docKey: string, replace: boolean): boolean {
  const ed = EDITORS.get(docKey);
  if (!ed) return false;
  ed.focus();
  void ed.getAction(replace ? "editor.action.startFindReplaceAction" : "actions.find")?.run();
  return true;
}

export function JsonEditor({ doc, registry, ext, onChange, onSave, jump }: { doc: EditorDoc; registry: ContentRegistry; ext: ContentExtensions; onChange(text: string): void; onSave(): void; jump?: { line: number; column: number; at: number } | null }) {
  const host = useRef<HTMLDivElement>(null);
  const editorRef = useRef<import("monaco-editor").editor.IStandaloneCodeEditor | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const save = useRef(onSave);
  save.current = onSave;

  useEffect(() => {
    let editor: import("monaco-editor").editor.IStandaloneCodeEditor | null = null;
    let disposed = false;
    loadMonaco()
      .then(({ monaco, editorSchema, setDocSchema }) => {
        if (disposed || !host.current) return;
        const uri = monaco.Uri.parse(`file:///${doc.key}`);
        const model = monaco.editor.getModel(uri) ?? monaco.editor.createModel(doc.text, "json", uri);
        if (model.getValue() !== doc.text) model.setValue(doc.text);
        if (doc.kind) setDocSchema(uri.toString(), editorSchema(doc.kind, registry, ext));
        editor = monaco.editor.create(host.current, {
          model,
          theme: "mc-dark",
          automaticLayout: true,
          minimap: { enabled: false },
          readOnly: doc.readOnly,
          fontSize: 13,
          tabSize: 2,
          scrollBeyondLastLine: false,
          formatOnPaste: true,
          fixedOverflowWidgets: true,
          quickSuggestions: { strings: true, other: true, comments: false },
          renderValidationDecorations: "on",
        });
        editorRef.current = editor;
        EDITORS.set(doc.key, editor as never);
        const saved = VIEW_STATES.get(doc.key);
        if (saved) editor.restoreViewState(saved as never);
        editor.onDidChangeModelContent(() => change.current(model.getValue()));
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => save.current());
      })
      .catch((e: unknown) => {
        console.warn("The code editor could not start:", e);
        setFailed(e instanceof Error ? e.message : String(e));
      });
    return () => {
      disposed = true;
      if (editor) VIEW_STATES.set(doc.key, editor.saveViewState());
      if (editor && EDITORS.get(doc.key) === (editor as never)) EDITORS.delete(doc.key);
      editor?.dispose();
      editorRef.current = null;
    };
  }, [doc.key, doc.readOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  // External changes (visual editor, undo, reload) flow into the model.
  useEffect(() => {
    const m = editorRef.current?.getModel();
    if (m && m.getValue() !== doc.text) m.pushEditOperations([], [{ range: m.getFullModelRange(), text: doc.text }], () => null);
  }, [doc.text]);

  useEffect(() => {
    const e = editorRef.current;
    if (e && jump) {
      e.revealLineInCenter(jump.line);
      e.setPosition({ lineNumber: jump.line, column: jump.column });
      e.focus();
    }
  }, [jump]);

  if (failed) {
    // Fallback: a plain text area (the editor bundle could not load).
    return <textarea className="ed-raw-fallback mono" data-testid="raw-editor" readOnly={doc.readOnly} spellCheck={false} value={doc.text} onChange={(e) => onChange(e.target.value)} />;
  }
  return <div ref={host} className="ed-monaco" data-testid="raw-editor" />;
}

/** Formats the open document in the raw editor (2-space JSON). */
export function formatJson(text: string): string | null {
  try {
    return `${JSON.stringify(JSON.parse(text), null, 2)}\n`;
  } catch {
    return null;
  }
}
