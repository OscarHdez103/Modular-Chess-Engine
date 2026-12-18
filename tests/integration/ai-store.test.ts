/**
 * The AI conversation store (Phase 7B fixes): requests live outside the screens, duplicates are
 * refused, results arriving while nobody looks are flagged, proposals apply per file (re-validated),
 * a pack changed elsewhere is never overwritten, and undo restores files and unsaved editor text.
 * The model is a scripted OpenAI-compatible server (fetch stub).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { Runtime } from "../../src/runtime/bootstrap.js";
import { PersistedFileSystem } from "../../src/platform/memory-fs.js";
import { EditorWorkspace } from "../../src/ui/editor/workspace.js";
import { AiStore } from "../../src/ui/ai-store.js";
import { DEFAULT_LOCAL_AI } from "../../src/authoring/models.js";
import { builtinSource } from "../helpers.js";

const piece = (id: string, name: string) => ({
  id, name, symbol: name[0], materialValue: 3,
  movementRules: [{ id: "step", type: "leap", vectors: [[1, 0]], symmetry: "rotate4", destination: { empty: true, enemy: true }, capture: "destination" }],
});

/** A streaming chat-completions answer. */
function sse(text: string): Response {
  const body = `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`;
  return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(body)); c.close(); } }), { status: 200, headers: { "content-type": "text/event-stream" } });
}

async function setup(answers: (string | (() => Promise<Response>))[]) {
  const custom = new PersistedFileSystem("custom", {}, { write: () => {}, remove: () => {} });
  const rt = new Runtime({ sources: [builtinSource(), { fs: custom, builtin: false }] });
  const reg = await rt.content.reload();
  const ws = new EditorWorkspace(rt, reg, custom);
  await ws.createPack("mine", "Mine");
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => {
    calls.push(String(init.body));
    const a = answers.shift();
    if (a === undefined) throw new Error("no more answers");
    return typeof a === "string" ? sse(a) : a();
  });
  const store = new AiStore();
  store.deps = { runtime: rt, registry: () => ws.registry, workspace: () => ws, bridge: null, settings: () => ({ ...DEFAULT_LOCAL_AI, backend: "server", serverUrl: "http://127.0.0.1:1", serverModel: "m", plan: false, attempts: 1 }), onRegistry: () => {} };
  return { ws, store, calls };
}

const twoPieces = JSON.stringify({ summary: "Two pieces", files: { "pieces/alpha.json": piece("mine:piece/alpha", "Alpha"), "pieces/beta.json": piece("mine:piece/beta", "Beta") } });

afterEach(() => vi.unstubAllGlobals());

describe("AI conversation store", () => {
  it("keeps one request per pack, flags unseen results and applies only the chosen files", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { ws, store, calls } = await setup([async () => (await gate, sse(twoPieces))]);
    const first = store.send("mine", "add two pieces", { origin: "ai" });
    await vi.waitFor(() => expect(store.running().map((c) => c.packId)).toEqual(["mine"]));
    // A second request for the same pack while it runs is refused (no duplicate request).
    await expect(store.send("mine", "again", { origin: "ai" })).rejects.toThrow(/still working/);
    release();
    await first;
    expect(calls).toHaveLength(1);
    const conv = store.conversation("mine")!;
    expect(conv.running).toBeNull();
    expect(conv.unseen).toBe(true); // nobody was viewing it
    store.setViewing("mine");
    expect(store.conversation("mine")!.unseen).toBe(false);
    const turn = conv.turns[0]!;
    expect(turn.proposal?.valid).toBe(true);
    await store.apply("mine", turn.id, ["pieces/alpha.json"]);
    const after = store.conversation("mine")!.turns[0]!;
    expect(after.applyError).toBeUndefined();
    expect(after.state).toBe("partial");
    expect(after.skipped).toEqual(["pieces/beta.json"]);
    expect(ws.registry.has("mine:piece/alpha")).toBe(true);
    expect(ws.registry.has("mine:piece/beta")).toBe(false);
    // Undo removes the applied file again.
    await store.undo("mine");
    expect(ws.registry.has("mine:piece/alpha")).toBe(false);
  });

  it("never overwrites a pack changed since the AI read it, and undo restores unsaved editor text", async () => {
    const { ws, store } = await setup([JSON.stringify({ summary: "Gamma", files: { "pieces/gamma.json": piece("mine:piece/gamma", "Gamma") } }), JSON.stringify({ summary: "Gamma 2", files: { "pieces/gamma.json": piece("mine:piece/gamma", "Gamma Two") } })]);
    await store.send("mine", "add gamma", { origin: "editor" });
    const t1 = store.conversation("mine")!.turns[0]!;
    await store.apply("mine", t1.id);
    expect(ws.registry.get("mine:piece/gamma")?.name).toBe("Gamma");
    // The user edits the file in the editor (unsaved) and asks again: the AI sees the unsaved text.
    const doc = await ws.open("mine", "pieces/gamma.json");
    ws.update(doc.key, doc.text.replace('"Gamma"', '"Gamma (mine)"'));
    expect((await store.packFiles("mine"))["pieces/gamma.json"]).toContain("Gamma (mine)");
    await store.send("mine", "rename it", { origin: "editor" });
    const t2 = store.conversation("mine")!.turns[1]!;
    // Changed again after the AI read it: applying is refused.
    ws.update(doc.key, doc.text.replace('"Gamma (mine)"', '"Gamma (edited later)"'));
    await store.apply("mine", t2.id);
    expect(store.conversation("mine")!.turns[1]!.applyError).toMatch(/changed since the AI read it/);
    expect(ws.registry.get("mine:piece/gamma")?.name).toBe("Gamma");
    // Back to what the AI saw: applying works, the open document follows; undo brings the unsaved text back.
    ws.update(doc.key, doc.text.replace('"Gamma (edited later)"', '"Gamma (mine)"'));
    await store.apply("mine", t2.id);
    expect(store.conversation("mine")!.turns[1]!.state).toBe("applied");
    expect(ws.registry.get("mine:piece/gamma")?.name).toBe("Gamma Two");
    await store.undo("mine");
    expect(ws.registry.get("mine:piece/gamma")?.name).toBe("Gamma");
    expect(ws.docs.get(doc.key)!.text).toContain("Gamma (mine)");
  });

  it("cancels a running request and keeps the conversation", async () => {
    const { store } = await setup([() => new Promise<Response>(() => {})]);
    const p = store.send("mine", "slow", { origin: "ai" });
    await vi.waitFor(() => expect(store.running()).toHaveLength(1));
    store.cancel("mine");
    // Free at once (the model may need a moment to stop; a next request would wait for it).
    expect(store.running()).toHaveLength(0);
    expect(store.conversation("mine")!.turns[0]!.error).toBe("Cancelled.");
    await p;
    const t = store.conversation("mine")!.turns[0]!;
    expect(t.error).toBe("Cancelled.");
    expect(store.running()).toHaveLength(0);
  });
});
