/**
 * Picks the parts of the authoring knowledge a request needs, within a size budget, for the
 * in-app assistant (small local models have small context windows). Matching is by words of the
 * request (and of the model's own plan) against kinds, primitives, conditions, operators, events
 * and the loaded definitions; core sections are always included. Rendering reuses reference.ts.
 */
import type { FieldDoc, Knowledge, OperatorDoc, PrimitiveDoc } from "./knowledge.js";

export interface Plan {
  kinds?: string[];
  primitives?: string[];
  conditions?: string[];
  operators?: string[];
  events?: string[];
  reuse?: string[];
}

const SYNONYMS: Record<string, string[]> = {
  move: ["movement", "leap", "ray", "path"], moves: ["movement", "leap", "ray"], jump: ["leap"], jumps: ["leap"], slide: ["ray"], slides: ["ray"], like: ["extends"],
  capture: ["captured", "capture", "piece.captured"], captures: ["captured", "capture"], promote: ["promotion"], promotes: ["promotion"], promotion: ["promotion"],
  when: ["trigger", "event"], after: ["trigger", "event"], every: ["trigger", "every"], turn: ["turn.started", "turn.ended", "control"], turns: ["control", "turn.ended"],
  random: ["random", "chance", "choice"], dice: ["random", "choice"], coin: ["flip", "random"], explode: ["explode", "removePiece", "burst"], explosion: ["burst", "explode"],
  win: ["victory", "endCondition", "declareWinner"], wins: ["victory", "declareWinner"], lose: ["declareLoser", "victory"], draw: ["draw"], check: ["royal", "check"], checkmate: ["victory", "royal"],
  board: ["board", "cells", "starting_board"], square: ["cell"], squares: ["cell"], cells: ["cell"], wall: ["blocked"], hole: ["excludedCells"],
  freeze: ["effect", "preventMovement"], frozen: ["effect", "preventMovement"], stuck: ["effect", "preventMovement"], ability: ["ability"], power: ["ability"], spell: ["ability"],
  timer: ["clock"], clock: ["clock"], bullet: ["clock"], blitz: ["clock"], rapid: ["clock"], increment: ["clock"], minute: ["clock"], minutes: ["clock"],
  extension: ["gamemode_extension"], extensions: ["gamemode_extension"], extend: ["gamemode_extension", "extends"], optional: ["gamemode_extension", "option"], option: ["gamemode_extension"], player: ["player"], players: ["player"], team: ["team"], bot: ["bot_profile"], score: ["variable", "vars"], points: ["variable", "vars"],
  visual: ["showVisual", "visual"], animation: ["showVisual", "visual"], message: ["showMessage"], appear: ["createPiece"], spawn: ["createPiece"], transform: ["transformPiece"],
};

const words = (t: string) => t.toLowerCase().match(/[a-z_.]{3,}/g) ?? [];

function terms(request: string, plan: Plan | null): Set<string> {
  const out = new Set<string>();
  for (const w of words(request)) {
    out.add(w);
    for (const s of SYNONYMS[w] ?? []) out.add(s.toLowerCase());
  }
  for (const list of Object.values(plan ?? {})) for (const x of list ?? []) out.add(String(x).toLowerCase());
  return out;
}

const score = (t: Set<string>, ...texts: (string | undefined)[]) => {
  let n = 0;
  const hay = texts.filter(Boolean).join(" ").toLowerCase();
  for (const w of t) if (hay.includes(w)) n += w.length > 5 ? 2 : 1;
  return n;
};

const fieldLine = (f: FieldDoc) => `${"  ".repeat(Math.max(0, f.path.split(".").length - 1))}- ${f.path}: ${f.type}${f.required ? " (required)" : ""}${f.description ? ` — ${f.description.slice(0, 160)}` : ""}${f.default !== undefined ? ` [default ${JSON.stringify(f.default)}]` : ""}${f.context ? ` [bindings: ${f.context}]` : ""}`;
const prim = (p: PrimitiveDoc, detail: boolean) => (detail ? [`* ${p.type}: ${p.description.slice(0, 220)}`, ...p.fields.filter((f) => f.path !== "onFailure" && f.path !== "comment").map((f) => `  ${fieldLine(f)}`), ...(p.example !== undefined ? [`  example: ${JSON.stringify(p.example)}`] : [])].join("\n") : `* ${p.type}: ${p.description.slice(0, 120)}`);
const opLine = (o: OperatorDoc, detail: boolean) => (detail ? `* ${o.op}(${o.params.map((p) => `${p.name}${p.required ? "" : "?"}: ${p.kind === "exprList" ? `list<${p.type}>` : p.type}`).join(", ")}) → ${o.returns} — ${o.description.slice(0, 160)}${o.example !== undefined ? ` e.g. ${JSON.stringify(o.example)}` : ""}` : `${o.op}`);

export interface Retrieved {
  text: string;
  /** Definition ids whose full JSON was included. */
  exampleIds: string[];
  /** Ids listed as available for reuse. */
  listedIds: string[];
}

/** The compact catalogue of names given to the model for planning. */
export function catalogue(k: Knowledge): string {
  return [
    `Kinds: ${k.kinds.map((x) => x.kind).join(", ")}`,
    ...Object.entries(k.primitives).map(([c, ps]) => `${c} primitive types: ${ps.map((p) => p.type).join(", ")}`),
    `Condition types: ${k.conditions.map((c) => c.type).join(", ")}`,
    `Operators: ${k.operators.map((o) => o.op).join(", ")}`,
    `Events: ${k.events.map((e) => e.type).join(", ")}`,
  ].join("\n");
}

/**
 * Worked recipes for tasks small models get wrong without a template: shown first (complete,
 * copyable JSON) when the request matches.
 */
const RECIPES: { when: (t: Set<string>) => boolean; text: (pack: string) => string }[] = [
  {
    when: (t) => t.has("clock") && (t.has("gamemode_extension") || t.has("standard") || t.has("existing") || t.has("chess")),
    text: (p) => [
      "## Recipe: add a time control to an existing gamemode (without changing it)",
      "Write a clock and a gamemode_extension that adds it. Do NOT write a new gamemode. Example (1 minute + 1 second per move, added to Standard Chess):",
      JSON.stringify({ "clocks/bullet_1_1.json": { schemaVersion: 1, id: `${p}:clock/bullet_1_1`, name: "Bullet 1+1", type: "fischer", initialSeconds: 60, incrementSeconds: 1 }, "gamemode_extensions/standard_bullet.json": { schemaVersion: 1, id: `${p}:gamemode_extension/standard_bullet`, name: "Bullet 1+1 for Standard Chess", extends: ["standard:gamemode/classic"], mode: "addition", adds: { clocks: [`${p}:clock/bullet_1_1`] } }, "manifest.json": { dependencies: { standard: "^1.0.0" } } }),
      'Clock "type": fischer (increment after each move), countdown (no increment), delay, bronstein, hourglass. Times are in seconds: "initialSeconds", "incrementSeconds". "extends" of an extension is a LIST of gamemode ids; "adds" holds the new options (clocks, startingBoards, botProfiles, openingBooks, reviewConcepts).',
    ].join("\n"),
  },
  {
    when: (t) => t.has("gamemode_extension") && !t.has("clock"),
    text: (p) => [
      "## Recipe: extend an existing gamemode (without changing it)",
      'A gamemode_extension: "extends" is a LIST of gamemode ids; "mode" is "addition" (new choices only: clocks, starting boards, bots, opening books), "option" (a switch at game setup; its rulesets/triggers/effects/abilities apply only when switched on) or "override" (replaces rule entries). Example of an optional rule:',
      JSON.stringify({ "gamemode_extensions/hill.json": { schemaVersion: 1, id: `${p}:gamemode_extension/hill`, name: "King of the Hill", extends: ["standard:gamemode/classic"], mode: "option", adds: { rulesets: [`${p}:ruleset/hill`] } } }),
    ].join("\n"),
  },
];

/** Reference sections and examples for a request, at most `budget` characters. */
export function retrieve(k: Knowledge, request: string, plan: Plan | null, budget: number, packId = "mypack"): Retrieved {
  const t = terms(request, plan);
  const parts: string[] = [];
  let used = 0;
  // The kinds index first (short), then primitives, conditions, operators, events, facts, kind fields, definitions, examples.
  const add = (s: string) => {
    // The parts are joined with newlines: those count towards the budget too.
    const cost = s.length + (parts.length ? 1 : 0);
    if (used + cost > budget) return false;
    parts.push(s);
    used += cost;
    return true;
  };
  // Primitives: names of all; details of the relevant ones (and those the plan names).
  const wanted = new Set((plan?.primitives ?? []).map((x) => x.toLowerCase()));
  for (const r of RECIPES) if (r.when(t)) add(r.text(packId) + "\n");
  add("## Definition kinds (folder)\n" + k.kinds.map((x) => `${x.kind} (${x.folder}/): ${x.description.slice(0, 100)}`).join("\n"));
  for (const [c, ps] of Object.entries(k.primitives)) {
    const ranked = [...ps].sort((a, b) => Number(wanted.has(b.type.toLowerCase())) - Number(wanted.has(a.type.toLowerCase())) || score(t, b.type, b.description) - score(t, a.type, a.description));
    const detail = ranked.filter((p) => wanted.has(p.type.toLowerCase()) || score(t, p.type, p.description) >= 2).slice(0, c === "action" ? 10 : 4);
    if (c === "movement" && !detail.some((p) => p.type === "leap")) detail.unshift(...ps.filter((p) => p.type === "leap" || p.type === "ray"));
    add(`\n## ${c} primitives (use only these types): ${ps.map((p) => p.type).join(", ")}\n${detail.map((p) => prim(p, true)).join("\n")}`);
  }
  const cw = new Set((plan?.conditions ?? []).map((x) => x.toLowerCase()));
  const conds = k.conditions.filter((c) => cw.has(c.type.toLowerCase()) || score(t, c.type, c.description) >= 2).slice(0, 8);
  add(`\n## Condition types: ${k.conditions.map((c) => c.type).join(", ")}\n${conds.map((c) => prim(c, true)).join("\n")}`);
  const ow = new Set((plan?.operators ?? []).map((x) => x.toLowerCase()));
  const ops = k.operators.filter((o) => ow.has(o.op.toLowerCase()) || score(t, o.op, o.description) >= 3).slice(0, 24);
  add(`\n## Expression operators (only these): ${k.operators.map((o) => o.op).join(", ")}\nSyntax: "$binding.field", {"op": "<operator>", ...params}, literals.\n${ops.map((o) => opLine(o, true)).join("\n")}`);
  const evs = k.events.filter((e) => (plan?.events ?? []).includes(e.type) || score(t, e.type, e.description) >= 2).slice(0, 8);
  add(`\n## Events (triggers): ${k.events.map((e) => e.type).join(", ")}\n${evs.map((e) => `* ${e.type}: ${e.description.slice(0, 140)} payload: ${Object.entries(e.payload).map(([n, ty]) => `$${n} ${ty}`).join(", ")}`).join("\n")}`);
  add(`\n## Facts\n${Object.entries(k.facts).filter(([o]) => ["piece", "cell", "player", "state"].includes(o)).map(([o, fs]) => `$${o}: ${fs.map((f) => f.name).join(", ")}`).join("\n")}`);
  // Kinds: the index always; fields of the core kinds and those asked for (each capped).
  const core = new Set(["gamemode", "piece", "ruleset", ...(plan?.kinds ?? [])]);
  const kinds = [...k.kinds].sort((a, b) => Number(core.has(b.kind)) - Number(core.has(a.kind)) || score(t, b.kind, b.description) - score(t, a.kind, a.description));
  for (const d of kinds.filter((x) => core.has(x.kind) || score(t, x.kind) > 0).slice(0, 6)) {
    const lines = d.fields.filter((f) => !["schemaVersion", "id", "name", "description", "author", "tags", "comment"].includes(f.path) && f.path.split(".").length <= 2).map(fieldLine);
    let text = `\n### ${d.kind} fields\n`;
    for (const l of lines) if (text.length + l.length < Math.min(6000, budget * 0.12)) text += `${l}\n`;
    add(text);
  }
  // Definitions available for reuse and full examples.
  const defs = k.packs.flatMap((p) => p.definitions.map((d) => ({ ...d, pack: p.id })));
  const reuse = new Set(plan?.reuse ?? []);
  const rankedDefs = defs.map((d) => ({ d, s: (reuse.has(d.id) ? 50 : 0) + score(t, d.id, d.name, d.description, (d.tags ?? []).join(" ")) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.d.id.localeCompare(b.d.id));
  const listed = rankedDefs.slice(0, 40).map((x) => x.d);
  add(`\n## Existing definitions you may reference or extend (declare their pack in dependencies)\n${listed.map((d) => `${d.id} — ${d.name}${d.description ? `: ${d.description.slice(0, 100)}` : ""}`).join("\n")}`);
  const exampleIds: string[] = [];
  const examplePool = [...rankedDefs.map((x) => x.d.id), ...k.examples.map((e) => e.id)];
  const byId = new Map(k.examples.map((e) => [e.id, e.json] as const));
  for (const id of examplePool) {
    if (exampleIds.length >= 4 || exampleIds.includes(id)) continue;
    const json = byId.get(id) ?? k.fullDefinitions?.[id];
    if (!json) continue;
    if (add(`\n### Example ${id}\n${JSON.stringify(json)}`)) exampleIds.push(id);
  }
  return { text: parts.join("\n"), exampleIds, listedIds: listed.map((d) => d.id) };
}
