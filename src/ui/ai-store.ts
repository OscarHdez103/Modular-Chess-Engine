/**
 * AI pack creation state, independent of the screen showing it (Phase 7B fixes): one conversation
 * per pack with its turns, the running request (stage, streamed text, cancellation), proposals,
 * errors and the undo history. The AI screen, the editor's AI panel and the global "AI working"
 * chip all read the same store, so leaving a screen never loses or duplicates a request.
 */
import { useSyncExternalStore } from "react";
import { AuthoringAssistant, type Proposal, type Stage } from "../authoring/assistant.js";
import { DesktopLlamaBackend, OpenAiCompatibleBackend, type LocalAiBridge } from "../authoring/backends.js";
import { buildKnowledge, type Knowledge } from "../authoring/knowledge.js";
import { DEFAULT_LOCAL_AI, type LocalAiSettings } from "../authoring/models.js";
import { validatePacks } from "../authoring/validate.js";
import type { ContentRegistry } from "../content/registry.js";
import type { ArchivedPack } from "../persistence/archive.js";
import type { Runtime } from "../runtime/bootstrap.js";
import type { EditorWorkspace } from "./editor/workspace.js";

export type TurnState = "pending" | "applied" | "rejected" | "partial";

export interface AiTurn {
  id: number;
  request: string;
  /** What was attached (current file, references), for display. */
  attachments: string[];
  proposal: Proposal | null;
  error?: string;
  state: TurnState;
  /** Files left out when applying part of a proposal. */
  skipped?: string[];
  /** Applied although the validator found errors (to be fixed in the editor). */
  withErrors?: boolean;
  /** A problem when applying (e.g. a partial selection does not validate). */
  applyError?: string;
  /** Something to know about how it ran (e.g. the GPU could not start: running on the CPU). */
  notice?: string;
}

export interface AiConversation {
  packId: string;
  name: string;
  isNew: boolean;
  /** Where it was started ("ai" screen or "editor"), to return there. */
  origin: "ai" | "editor";
  turns: AiTurn[];
  running: { stage: Stage | { stage: "loading" }; startedAt: number } | null;
  /** A result arrived while nobody was looking (shown by the global indicator until seen). */
  unseen: boolean;
  undo: { label: string; files: Record<string, { disk: string | null; doc?: string }> }[];
}

interface Internal {
  conv: AiConversation;
  assistant: AuthoringAssistant | null;
  abort: AbortController | null;
  /** Files (disk + unsaved editor changes) when the assistant last read the pack. */
  seen: Record<string, string> | null;
  /** The request in progress (also after a cancel, until the model has really stopped). */
  settle: Promise<void> | null;
  current: AiTurn | null;
}

export interface AiStoreDeps {
  runtime: Runtime;
  registry(): ContentRegistry;
  workspace(): EditorWorkspace;
  bridge: LocalAiBridge | null;
  settings(): LocalAiSettings;
  onRegistry(r: ContentRegistry): void;
}

export class AiStore {
  private convs = new Map<string, Internal>();
  private listeners = new Set<() => void>();
  private snapshot: AiConversation[] = [];
  private loadedKey = "";
  /** The last request of the built-in model, until it has really stopped. */
  private modelSettle: Promise<void> | null = null;
  /** Why the loaded model runs on the CPU although a GPU backend was asked for. */
  private fallback: string | null = null;
  private knowledgeCache: { reg: ContentRegistry; k: Knowledge } | null = null;
  private seq = 0;
  deps: AiStoreDeps | null = null;
  /** The pack whose conversation the AI screen shows when it opens (the last one, or one chosen from the indicator). */
  focus: string | null = null;
  /**
   * The editor panel's choice of pack ("" = the open file's pack, "＋" = a new pack named newId),
   * kept here so hiding and showing the panel returns to the same conversation.
   */
  editorTarget: { chosen: string; newId: string } = { chosen: "", newId: "my_pack" };
  /** The pack of the editor panel's last request. */
  editorFocus: string | null = null;

  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  };
  getSnapshot = () => this.snapshot;
  private emit() {
    this.snapshot = [...this.convs.values()].map((x) => ({ ...x.conv, turns: [...x.conv.turns] }));
    for (const l of this.listeners) l();
  }

  conversation(packId: string): AiConversation | null {
    return this.snapshot.find((c) => c.packId === packId) ?? null;
  }
  running(): AiConversation[] {
    return this.snapshot.filter((c) => c.running);
  }
  get localAi(): LocalAiSettings {
    return { ...DEFAULT_LOCAL_AI, ...(this.deps?.settings() ?? {}), ...(this.deps?.bridge ? {} : { backend: "server" as const }) };
  }

  /** The pack as the AI should see it: saved files plus unsaved editor changes. */
  async packFiles(packId: string): Promise<Record<string, string>> {
    const d = this.deps!;
    const reg = d.registry();
    const ws = d.workspace();
    const files = reg.packs.has(packId) ? await ws.exportPack(packId) : {};
    for (const doc of ws.docs.values()) if (doc.packId === packId && !doc.readOnly && doc.text !== doc.saved) files[doc.file] = doc.text;
    return files;
  }

  private knowledge(): Knowledge {
    const reg = this.deps!.registry();
    if (this.knowledgeCache?.reg !== reg) this.knowledgeCache = { reg, k: buildKnowledge(this.deps!.runtime.registries, reg, { full: true }) };
    return this.knowledgeCache.k;
  }

  private async env(packId: string) {
    const reg = this.deps!.registry();
    const ws = this.deps!.workspace();
    const builtin: Record<string, string> = {};
    for (const p of reg.packs.values()) if (p.builtin) for (const [f, t] of Object.entries(await ws.exportPack(p.id))) builtin[`${p.folder}/${f}`] = t;
    const extra: ArchivedPack[] = [];
    for (const p of reg.packs.values()) if (!p.builtin && p.id !== packId && p.status === "loaded") extra.push({ id: p.id, files: await this.packFiles(p.id) });
    return { builtin, extra };
  }

  /** Sends a request. Refused while this pack's previous request is still running (no duplicates). */
  async send(packId: string, text: string, o: { name?: string; isNew?: boolean; origin: "ai" | "editor"; context?: string; attachments?: string[] }): Promise<void> {
    const d = this.deps;
    if (!d) throw new Error("The AI is not ready");
    let it = this.convs.get(packId);
    if (it?.conv.running) throw new Error("The AI is still working on this pack");
    // The built-in model runs one request at a time: a second one would only queue behind it in
    // the model process (or fight for memory), so it is refused with the pack that is busy.
    const busy = this.running().find((c) => c.packId !== packId);
    if (busy && d.settings().backend === "builtin") throw new Error(`The built-in model is still working on "${busy.name}". Wait for it or cancel it first.`);
    if (!it) {
      it = { conv: { packId, name: o.name ?? packId, isNew: !!o.isNew, origin: o.origin, turns: [], running: null, unseen: false, undo: [] }, assistant: null, abort: null, seen: null, settle: null, current: null };
      this.convs.set(packId, it);
    }
    // The built-in model is one per app: wait for any request still stopping in it (also of a
    // cleared conversation or another pack); a server handles its own queue.
    const builtinModel = d.settings().backend === "builtin" && !!d.bridge;
    const previous = builtinModel ? this.modelSettle : it.settle;
    const ai = this.localAi;
    const turn: AiTurn = { id: ++this.seq, request: text, attachments: o.attachments ?? [], proposal: null, state: "pending" };
    it.conv.turns.push(turn);
    it.conv.origin = o.origin;
    if (o.origin === "ai") this.focus = packId;
    else this.editorFocus = packId;
    const ac = new AbortController();
    it.abort = ac;
    it.conv.running = { stage: { stage: "planning" }, startedAt: Date.now() };
    it.current = turn;
    this.emit();
    let done!: () => void;
    it.settle = new Promise<void>((r) => (done = r));
    if (builtinModel) this.modelSettle = it.settle;
    try {
      // A cancelled request may still be stopping in the model: wait for it (never two at once).
      if (previous) await previous;
      if (ac.signal.aborted) throw new DOMException("cancelled", "AbortError");
      if (ai.backend === "builtin" && d.bridge) {
        const st = (await d.bridge.status()) as { models: { file: string; path: string }[]; engine?: { loaded?: string | null } | null };
        const model = st.models.find((m) => m.file === ai.model || m.path === ai.model);
        if (!model) throw new Error("Choose a model first (AI setup → Model).");
        const key = JSON.stringify([model.path, ai.gpuLayers, ai.threads, ai.contextSize]);
        // Also reload when the model process was restarted (stopped, crashed, unloaded elsewhere).
        if (this.loadedKey !== key || st.engine?.loaded !== model.path) {
          it.conv.running = { ...it.conv.running!, stage: { stage: "loading" } };
          this.emit();
          const info = (await d.bridge.load({ modelPath: model.path, gpuLayers: ai.gpuLayers, ...(ai.threads ? { threads: ai.threads } : {}), contextSize: ai.contextSize })) as { fallback?: string | null } | null;
          this.loadedKey = key;
          this.fallback = info?.fallback ?? null;
        }
      }
      if (ai.backend === "builtin" && this.fallback) turn.notice = `Running on the CPU: ${this.fallback}`;
      const files = await this.packFiles(packId);
      if (!it.assistant) {
        const backend = ai.backend === "builtin" && d.bridge ? new DesktopLlamaBackend(d.bridge) : new OpenAiCompatibleBackend(ai.serverUrl, ai.serverModel);
        it.assistant = new AuthoringAssistant({ backend, knowledge: this.knowledge(), env: await this.env(packId), target: { packId, name: it.conv.name, files, isNew: it.conv.isNew }, attempts: ai.attempts, maxTokens: ai.maxTokens, temperature: ai.temperature, contextTokens: ai.contextSize, plan: ai.plan });
      } else if (!it.conv.turns.some((t) => t !== turn && t.state === "pending" && t.proposal && !t.proposal.answer)) {
        // Nothing pending: start from the pack as it is now (including the user's own edits).
        it.assistant.reset(files);
      }
      it.seen = files;
      let last = 0;
      const p = await it.assistant.request(text, ac.signal, (s) => {
        // Streaming updates at most ~6 times a second.
        const now = Date.now();
        if (s.stage === "writing" && now - last < 160) return;
        last = now;
        it!.conv.running = { ...it!.conv.running!, stage: s };
        this.emit();
      }, o.context ? { context: o.context } : {});
      if (!ac.signal.aborted) {
        turn.proposal = p;
        if (p.answer) turn.state = "applied";
      }
    } catch (e) {
      turn.error = ac.signal.aborted ? "Cancelled." : (e as Error).message;
      turn.state = "rejected";
    } finally {
      done();
      if (it.settle && it.current === turn) it.settle = null;
      if (it.current === turn) {
        it.current = null;
        it.conv.running = null;
        it.abort = null;
        if (!ac.signal.aborted) it.conv.unseen = this.viewing !== packId;
      }
      this.emit();
    }
  }

  /** The pack whose conversation is on screen (null = none): its results are seen. */
  private viewing: string | null = null;
  setViewing(packId: string | null): void {
    this.viewing = packId;
    const it = packId ? this.convs.get(packId) : null;
    if (it?.conv.unseen) {
      it.conv.unseen = false;
      this.emit();
    }
  }

  /**
   * Cancels the running request. The conversation is free at once; if the model needs a moment to
   * stop, the next request waits for it rather than running beside it.
   */
  cancel(packId: string): void {
    const it = this.convs.get(packId);
    if (!it?.abort) return;
    it.abort.abort();
    const turn = it.current;
    if (turn) {
      turn.error = "Cancelled.";
      turn.state = "rejected";
    }
    it.current = null;
    it.abort = null;
    it.conv.running = null;
    this.emit();
  }

  /**
   * Applies a proposal (all its files, or only `only`); the unapplied proposals it builds on come
   * with it. Refused when the pack changed elsewhere since the AI read it, or when a partial
   * selection would leave the pack invalid. Open editor documents follow; an undo step is kept.
   */
  async apply(packId: string, turnId: number, only?: string[], o: { anyway?: boolean } = {}): Promise<void> {
    const it = this.convs.get(packId);
    const d = this.deps!;
    const turn = it?.conv.turns.find((t) => t.id === turnId);
    if (!it || !turn?.proposal) return;
    const ws = d.workspace();
    if (!ws.custom) throw new Error("Custom content cannot be written here.");
    turn.applyError = undefined;
    const current = await this.packFiles(packId);
    const same = (a: Record<string, string>, b: Record<string, string>) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v);
    if (it.seen && !same(it.seen, current)) {
      turn.applyError = "The pack changed since the AI read it (an edit in the editor?). Reject and ask again, so nothing is overwritten.";
      return this.emit();
    }
    const p = turn.proposal;
    let target = p.merged;
    const changed = [...Object.keys(p.files), ...p.deleted];
    const chosen = only ? changed.filter((f) => only.includes(f)) : changed;
    if (!p.valid && !o.anyway) {
      turn.applyError = "This proposal has errors: refine it, or apply it anyway and fix it in the editor.";
      return this.emit();
    }
    if (only) {
      target = { ...current };
      for (const f of chosen) {
        if (f in p.merged) target[f] = p.merged[f]!;
        else delete target[f];
      }
      const r = await validatePacks([{ id: packId, files: target }], await this.env(packId));
      if (!r.valid && !o.anyway) {
        turn.applyError = `Applying only these files leaves the pack invalid: ${r.problems.filter((x) => x.severity === "error").slice(0, 3).map((x) => x.message).join(" · ")}`;
        return this.emit();
      }
    }
    const writes = Object.entries(target).filter(([f, t]) => current[f] !== t);
    const deletes = Object.keys(current).filter((f) => !(f in target));
    const saved = await ws.exportPack(packId).catch(() => ({}) as Record<string, string>);
    const undo: AiConversation["undo"][number] = { label: p.summary, files: {} };
    for (const [f] of writes) undo.files[f] = { disk: saved[f] ?? null, ...(current[f] !== undefined && current[f] !== saved[f] ? { doc: current[f] } : {}) };
    for (const f of deletes) undo.files[f] = { disk: saved[f] ?? null, ...(current[f] !== saved[f] ? { doc: current[f] } : {}) };
    for (const [f, text] of writes) await ws.custom.writeText(`${packId}/${f}`, text);
    for (const f of deletes) await ws.custom.remove(`${packId}/${f}`);
    // Open documents of these files now show what was written.
    for (const f of [...writes.map(([x]) => x), ...deletes]) {
      const doc = ws.docs.get(`${packId}/${f}`);
      if (doc) doc.saved = doc.text;
    }
    await ws.reload();
    d.onRegistry(ws.registry);
    it.seen = await this.packFiles(packId);
    it.assistant?.reset(it.seen);
    it.conv.undo.push(undo);
    it.conv.isNew = false;
    for (const t of it.conv.turns) if (t === turn || (t.id < turn.id && t.state === "pending" && t.proposal)) t.state = only && chosen.length < changed.length ? "partial" : "applied";
    if (!p.valid) turn.withErrors = true;
    if (only) turn.skipped = changed.filter((f) => !only.includes(f));
    this.emit();
  }

  async reject(packId: string, turnId: number): Promise<void> {
    const it = this.convs.get(packId);
    if (!it) return;
    for (const t of it.conv.turns) if (t.id >= turnId && t.state === "pending") t.state = "rejected";
    it.seen = await this.packFiles(packId);
    it.assistant?.reset(it.seen);
    this.emit();
  }

  /** Restores the files of the last applied change (and the editor's unsaved text they replaced). */
  async undo(packId: string): Promise<void> {
    const it = this.convs.get(packId);
    const u = it?.conv.undo.pop();
    if (!it || !u) return;
    const ws = this.deps!.workspace();
    for (const [f, b] of Object.entries(u.files)) {
      if (b.disk === null) await ws.custom!.remove(`${packId}/${f}`);
      else await ws.custom!.writeText(`${packId}/${f}`, b.disk);
    }
    await ws.reload();
    for (const [f, b] of Object.entries(u.files)) {
      const doc = ws.docs.get(`${packId}/${f}`);
      if (doc && b.doc !== undefined) ws.update(doc.key, b.doc);
    }
    this.deps!.onRegistry(ws.registry);
    if (!ws.registry.packs.has(packId)) {
      // The pack itself was undone: the next request creates it again.
      it.conv.isNew = true;
      it.assistant = null;
    }
    it.seen = await this.packFiles(packId);
    it.assistant?.reset(it.seen);
    this.emit();
  }

  /** Starts the pack's conversation over (keeps nothing running). */
  clear(packId: string): void {
    const it = this.convs.get(packId);
    if (it?.conv.running) return;
    this.convs.delete(packId);
    this.emit();
  }
}

/** The one store of the app. */
export const aiStore = new AiStore();

export function useAiConversations(): AiConversation[] {
  return useSyncExternalStore(aiStore.subscribe, aiStore.getSnapshot);
}
