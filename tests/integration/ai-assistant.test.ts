/**
 * The in-app AI pack creator (Phase 7B) with scripted model answers: retrieval from the shared
 * knowledge, deterministic fixes, the app's own validation, the repair loop (the model sees the
 * validator's errors), refinement and cancellation; the OpenAI-compatible server backend.
 */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AuthoringAssistant, extractJson, normalisePack, type GenerateOptions, type LlmBackend } from "../../src/authoring/assistant.js";
import { OpenAiCompatibleBackend } from "../../src/authoring/backends.js";
import { buildKnowledge } from "../../src/authoring/knowledge.js";
import { retrieve } from "../../src/authoring/retrieval.js";
import { runtime } from "./chess-helpers.js";

const builtin = JSON.parse(readFileSync("resources/protected/builtin-content.json", "utf8")).files as Record<string, string>;

class Scripted implements LlmBackend {
  readonly label = "scripted";
  calls: GenerateOptions[] = [];
  constructor(private readonly answers: (string | ((o: GenerateOptions) => Promise<string>))[]) {}
  async generate(o: GenerateOptions): Promise<string> {
    this.calls.push(o);
    const a = this.answers.shift();
    if (a === undefined) throw new Error("no more scripted answers");
    if (typeof a === "function") return a(o);
    o.onText?.(a, 10);
    return a;
  }
}

const dragon = (extra: Record<string, unknown> = {}) => ({
  id: "wrong:piece/dragon", name: "Dragon", symbol: "D", materialValue: 8,
  movementRules: [
    { id: "jump", type: "leap", vectors: [[1, 2]], symmetry: "rotate8", destination: { empty: true, enemy: true }, capture: "destination" },
    { id: "slide", type: "ray", vectors: [[1, 1]], symmetry: "rotate4", maxSteps: "unlimited", destination: { empty: true, enemy: true }, capture: "destination" },
  ],
  ...extra,
});

describe("AI pack creator (assistant core)", async () => {
  const rt = await runtime();
  const k = buildKnowledge(rt.registries, rt.content.registry!, { full: true });
  const env = { builtin, smokePlies: 6 };
  const target = { packId: "dragons", name: "Dragons", files: {}, isNew: true };

  it("retrieves the relevant reference sections and examples within its budget", () => {
    const r = retrieve(k, "a piece that jumps like a knight and slides like a bishop", null, 30000);
    expect(r.text.length).toBeLessThanOrEqual(30000);
    expect(r.text).toContain("* leap:");
    expect(r.text).toContain("movement primitives (use only these types)");
    expect(r.listedIds).toContain("standard:piece/knight");
  });

  it("fixes ids, folders and dependencies itself, shows the model the validator's errors and accepts the repaired pack", async () => {
    const plan = JSON.stringify({ kinds: ["piece", "gamemode"], primitives: ["leap", "ray"], reuse: ["standard:piece/knight", "standard:gamemode/classic"] });
    // First answer: an invented operator in a trigger (rejected by validation); ids in another namespace; a file outside its folder.
    const bad = JSON.stringify({ summary: "Dragon chess", files: { "dragon.json": dragon(), "gamemodes/dragon_chess.json": { id: "wrong:gamemode/dragon_chess", name: "Dragon chess", extends: "standard:gamemode/classic" }, "triggers/roar.json": { name: "Roar", event: "piece.captured", actions: [{ type: "showMessage", text: { op: "concatenate", args: ["Roar"] } }] } } });
    const good = JSON.stringify({ summary: "Dragon chess", files: { "triggers/roar.json": { name: "Roar", event: "piece.captured", actions: [{ type: "showMessage", text: { op: "format", text: "Roar!", values: {} } }] } } });
    const backend = new Scripted([plan, bad, good]);
    const a = new AuthoringAssistant({ backend, knowledge: k, env, target, attempts: 3, contextTokens: 16384 });
    const stages: string[] = [];
    const p = await a.request("Add a dragon that jumps like a knight and slides like a bishop, and a gamemode", new AbortController().signal, (s) => stages.push(s.stage));
    expect(p.report.problems.filter((x) => x.severity === "error")).toEqual([]);
    expect(p.valid).toBe(true);
    expect(p.attempts).toBe(2);
    expect(p.report.summary).toMatch(/^VALID/);
    expect(p.report.gamemodes).toEqual([expect.objectContaining({ id: "dragons:gamemode/dragon_chess", ok: true })]);
    expect(Object.keys(p.merged).sort()).toEqual(["gamemodes/dragon_chess.json", "manifest.json", "pieces/dragon.json", "triggers/roar.json"]);
    expect(JSON.parse(p.merged["pieces/dragon.json"]!).id).toBe("dragons:piece/dragon");
    expect(JSON.parse(p.merged["manifest.json"]!).dependencies).toEqual({ standard: "^1.0.0" });
    expect(p.autoFixes.join(" ")).toMatch(/moved dragon\.json → pieces\/dragon\.json/);
    // The repair request quoted the real validator error.
    const repair = backend.calls[2]!.messages.at(-1)!.content;
    expect(repair).toContain('Unknown operator "concatenate"');
    expect(backend.calls[1]!.messages[0]!.content).toContain("Use ONLY the kinds");
    expect(stages).toEqual(expect.arrayContaining(["planning", "writing", "validating", "fixing"]));
  });

  it("never calls a pack valid that does not validate, and refines from the last proposal", async () => {
    const wrong = JSON.stringify({ files: { "pieces/x.json": { name: "X", symbol: "X", materialValue: 1, movementRules: [{ id: "m", type: "warp" }] } } });
    const backend = new Scripted([wrong, wrong]);
    const a = new AuthoringAssistant({ backend, knowledge: k, env, target, attempts: 2, plan: false });
    const p = await a.request("make x", new AbortController().signal);
    expect(p.valid).toBe(false);
    expect(p.report.problems.some((x) => x.code === "content.unknown-primitive")).toBe(true);
    // Refinement: the next request sees the files of the last proposal and the earlier request.
    const b2 = new Scripted([JSON.stringify({ summary: "fixed", files: { "pieces/x.json": { name: "X", symbol: "X", materialValue: 1, extends: "standard:piece/king" } } })]);
    (a as unknown as { o: { backend: LlmBackend } }).o.backend = b2;
    const q = await a.request("use the king's moves instead", new AbortController().signal);
    expect(b2.calls[0]!.messages[1]!.content).toContain("--- pieces/x.json");
    expect(b2.calls[0]!.messages[1]!.content).toContain("Earlier request: make x");
    expect(q.valid).toBe(true);
  });

  it("can be cancelled while the model writes", async () => {
    const backend = new Scripted([(o) => new Promise((_r, j) => o.signal.addEventListener("abort", () => j(new DOMException("cancelled", "AbortError"))))]);
    const a = new AuthoringAssistant({ backend, knowledge: k, env, target, plan: false });
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 20);
    await expect(a.request("anything", ac.signal)).rejects.toThrow(/cancelled/);
  });

  it("extracts JSON from fenced or chatty answers and normalises packs deterministically", () => {
    expect(extractJson('Sure!\n```json\n{"files": {"a": {"x": "}"}}}\n```')).toEqual({ files: { a: { x: "}" } } });
    expect(() => extractJson('{"files": {')).toThrow(/incomplete/);
    const n = normalisePack("p", "P", { "pieces/a.json": { name: "A", symbol: "A", materialValue: 1, extends: "standard:piece/rook", movementRules: [] } }, new Map([["standard", "1.0.0"]]));
    expect(JSON.parse(n.files["pieces/a.json"]!)).toMatchObject({ schemaVersion: 1, id: "p:piece/a" });
    expect(JSON.parse(n.files["manifest.json"]!)).toMatchObject({ id: "p", dependencies: { standard: "^1.0.0" } });
  });
});

describe("repairs of common model mistakes (clocks and gamemode extensions)", async () => {
  const rt = await runtime();
  const k = buildKnowledge(rt.registries, rt.content.registry!, { full: true });
  const env = { builtin, smokePlies: 4 };
  const known = new Map([["standard", "1.0.0"]]);
  // A local model's real answer (reported by the project owner): namespace in file paths, plural
  // kinds in ids, invented clock fields, "additive", options at the top level of the extension,
  // and an extra gamemode with "extends" as a list.
  const realAnswer = {
    "bullet_1_1:clocks/bullet_1min_1s.json": { schemaVersion: 1, id: "bullet_1_1:clocks/bullet_1min_1s", name: "Bullet 1m +1s", clockType: "per_player", initialTime: 60, increment: 1 },
    "gamemode_extensions/standard_chess_bullet.json": { schemaVersion: 1, id: "bullet_1_1:gamemode_extension/standard_chess_bullet", name: "Standard Chess Bullet Extension", mode: "additive", extends: ["standard:gamemode/classic"], clocks: ["bullet_1_1:clocks/bullet_1min_1s"] },
    "manifest.json": { schemaVersion: 1, id: "bullet_1_1", name: "bullet_1_1", version: "1.0.0", engineVersion: ">=0.1.0 <1.0.0", dependencies: { standard: "^1.0.0" } },
    "bullet_1_1:gamemodes/bullet_standard.json": { schemaVersion: 1, id: "bullet_1_1:gamemodes/bullet_standard", name: "Standard Chess (Bullet 1m +1s)", extends: ["standard:gamemode/classic"], clocks: ["bullet_1_1:clocks/bullet_1min_1s"] },
  };

  it("fixes paths, kind spellings, clock fields and the extension's shape deterministically", () => {
    const n = normalisePack("bullet_1_1", "Bullet", structuredClone(realAnswer), known);
    expect(Object.keys(n.files).sort()).toEqual(["clocks/bullet_1min_1s.json", "gamemode_extensions/standard_chess_bullet.json", "gamemodes/bullet_standard.json", "manifest.json"]);
    const clock = JSON.parse(n.files["clocks/bullet_1min_1s.json"]!);
    expect(clock).toMatchObject({ id: "bullet_1_1:clock/bullet_1min_1s", type: "fischer", initialSeconds: 60, incrementSeconds: 1 });
    expect(clock.clockType).toBeUndefined();
    const ext = JSON.parse(n.files["gamemode_extensions/standard_chess_bullet.json"]!);
    expect(ext).toMatchObject({ mode: "addition", extends: ["standard:gamemode/classic"], adds: { clocks: ["bullet_1_1:clock/bullet_1min_1s"] } });
    expect(ext.clocks).toBeUndefined();
    const gm = JSON.parse(n.files["gamemodes/bullet_standard.json"]!);
    expect(gm).toMatchObject({ id: "bullet_1_1:gamemode/bullet_standard", extends: "standard:gamemode/classic", clocks: ["bullet_1_1:clock/bullet_1min_1s"] });
  });

  it("the real answer becomes a valid proposal without another round with the model", async () => {
    const backend = new Scripted([JSON.stringify({ summary: "Bullet clock", files: realAnswer })]);
    const a = new AuthoringAssistant({ backend, knowledge: k, env, target: { packId: "bullet_1_1", name: "Bullet", files: {}, isNew: true }, attempts: 1, plan: false });
    const p = await a.request("Make a custom clock which is bullet 1minute with 1 second increment and add it to standard chess with a gamemode extension.", new AbortController().signal);
    expect(p.report.problems.filter((x) => x.severity === "error")).toEqual([]);
    expect(p.valid).toBe(true);
    // The model was shown the recipe for exactly this task.
    const system = backend.calls[0]!.messages[0]!.content;
    expect(system).toContain("Recipe: add a time control to an existing gamemode");
    expect(system).toContain('"mode":"addition"');
  });

  it("an extension whose \"extends\" is one string is read as a list (no inheritance error)", async () => {
    const files = {
      "manifest.json": { schemaVersion: 1, id: "one", name: "One", version: "1.0.0", engineVersion: "*", dependencies: { standard: "^1.0.0" } },
      "clocks/c.json": { schemaVersion: 1, id: "one:clock/c", name: "C", type: "fischer", initialSeconds: 60, incrementSeconds: 1 },
      "gamemode_extensions/e.json": { schemaVersion: 1, id: "one:gamemode_extension/e", name: "E", extends: "standard:gamemode/classic", mode: "addition", adds: { clocks: ["one:clock/c"] } },
    };
    const { runtimeWith } = await import("../helpers.js");
    const { registry } = await runtimeWith(Object.fromEntries(Object.entries(files).map(([f, v]) => [`one/${f}`, v])));
    const e = registry.entry("one:gamemode_extension/e")!;
    expect(e.status, JSON.stringify(e.diagnostics)).toBe("valid");
    expect(e.diagnostics.some((d) => d.code === "content.extends-list")).toBe(true);
  });
});

describe("OpenAI-compatible local server backend", () => {
  it("streams the answer, asks for JSON and stops when cancelled", async () => {
    let body: Record<string, unknown> = {};
    const server = createServer((req, res) => {
      let data = "";
      req.on("data", (c) => (data += c));
      req.on("end", () => {
        body = JSON.parse(data);
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const parts = ['{"files"', ": {}", "}"];
        if (body.max_tokens === 1) return void res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "{" } }] })}\n\n`); // never ends
        for (const p of parts) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`);
        res.end("data: [DONE]\n\n");
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    const b = new OpenAiCompatibleBackend(`http://127.0.0.1:${port}/v1`, "qwen2.5-coder:7b");
    const seen: string[] = [];
    const out = await b.generate({ messages: [{ role: "user", content: "x" }], maxTokens: 100, temperature: 0.2, json: true, signal: new AbortController().signal, onText: (t) => seen.push(t) });
    expect(out).toBe('{"files": {}}');
    expect(seen.at(-1)).toBe(out);
    expect(body).toMatchObject({ model: "qwen2.5-coder:7b", stream: true, response_format: { type: "json_object" } });
    const ac = new AbortController();
    const pending = b.generate({ messages: [{ role: "user", content: "x" }], maxTokens: 1, temperature: 0, json: true, signal: ac.signal });
    setTimeout(() => ac.abort(), 50);
    await expect(pending).rejects.toThrow();
    server.closeAllConnections();
    server.close();
  });
});
