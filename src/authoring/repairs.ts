/**
 * Deterministic repairs of what language models commonly write wrong but has one right answer
 * (applied to AI proposals and to imported JSON bundles before validation):
 *
 *   - file paths with the pack namespace ("mypack:clocks/x.json") or characters that are not
 *     allowed in file names;
 *   - identifiers with the folder name instead of the kind ("mypack:clocks/x" → "mypack:clock/x"),
 *     also in references;
 *   - gamemode extensions: "extends" as one string, synonyms of "mode", and the added options
 *     (clocks, rulesets, …) written at the top level instead of inside "adds";
 *   - clocks: common names for the starting time and increment, and a missing or unknown type.
 *
 * Nothing is guessed when there is more than one plausible answer; the validator reports the rest.
 */
import { KIND_FOLDERS, parseId, type DefinitionKind } from "../core/ids.js";

const KINDS = Object.keys(KIND_FOLDERS) as DefinitionKind[];
/** Spellings of a kind → the kind ("clocks", "gamemode-extension", "gamemodeExtensions" …). */
const KIND_SPELLINGS = new Map<string, DefinitionKind>();
for (const k of KINDS) {
  const forms = [k, KIND_FOLDERS[k], k.replace(/_/g, "-"), KIND_FOLDERS[k].replace(/_/g, "-"), k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()), KIND_FOLDERS[k].replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())];
  for (const f of forms) KIND_SPELLINGS.set(f.toLowerCase(), k);
}
export const kindFromSpelling = (s: string): DefinitionKind | undefined => KIND_SPELLINGS.get(s.toLowerCase());

const LOOSE_ID = /^([a-z][a-z0-9_]*):([A-Za-z_-]+)\/([a-z0-9_][a-z0-9_/.-]*)$/;

/** An identifier whose kind is spelled another way, written correctly (null if it is not one). */
export function fixIdSpelling(s: string): string | null {
  if (parseId(s)) return null;
  const m = LOOSE_ID.exec(s);
  if (!m) return null;
  const kind = kindFromSpelling(m[2]!);
  return kind ? `${m[1]}:${kind}/${m[3]}` : null;
}

/** A file path as given by a model, made into a pack-relative path that every system accepts. */
export function cleanPath(raw: string, packId: string): string {
  let p = raw.replace(/\\/g, "/").replace(/^\.?\/+/, "");
  p = p.replace(new RegExp(`^${packId}/`), "");
  p = p.replace(/^[a-z][a-z0-9_]*:/, ""); // "mypack:clocks/x.json"
  p = p.replace(/[:*?"<>|]/g, "_");
  const [first, ...rest] = p.split("/");
  const kind = rest.length ? kindFromSpelling(first!) : undefined;
  if (kind) p = [KIND_FOLDERS[kind], ...rest].join("/");
  return p;
}

/** Fixes identifier spellings anywhere inside a value; records each distinct fix once. */
export function fixReferences(x: unknown, fixes: string[], where: string): unknown {
  if (typeof x === "string") {
    const f = fixIdSpelling(x);
    if (f) {
      const msg = `${where}: "${x}" → "${f}"`;
      if (!fixes.includes(msg)) fixes.push(msg);
      return f;
    }
    return x;
  }
  if (Array.isArray(x)) return x.map((v) => fixReferences(v, fixes, where));
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, fixReferences(v, fixes, where)]));
  return x;
}

const MODE_SYNONYMS: Record<string, "addition" | "option" | "override"> = {
  addition: "addition", additions: "addition", additive: "addition", add: "addition", adds: "addition", append: "addition", extend: "addition", extension: "addition",
  option: "option", optional: "option", options: "option", toggle: "option", switch: "option", "opt-in": "option", optin: "option",
  override: "override", overrides: "override", replace: "override", change: "override", changes: "override", modify: "override",
};
const ADD_KEYS = ["clocks", "startingBoards", "botProfiles", "openingBooks", "reviewConcepts", "rulesets", "triggers", "effects", "abilities", "cellAppearances", "parameters"];
const ADD_ALIASES: Record<string, string> = { bots: "botProfiles", bot_profiles: "botProfiles", starting_boards: "startingBoards", opening_books: "openingBooks", review_concepts: "reviewConcepts", cell_appearances: "cellAppearances", rules: "rulesets", clock: "clocks" };

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

/** Kind-specific repairs of one definition (changed in place). */
export function repairDefinition(kind: DefinitionKind, d: Record<string, unknown>, file: string, fixes: string[]): void {
  const fix = (m: string) => fixes.push(`${file}: ${m}`);
  // Inheritance names one parent.
  if (kind !== "gamemode_extension" && Array.isArray(d.extends) && d.extends.length === 1 && typeof d.extends[0] === "string") {
    d.extends = d.extends[0];
    fix('"extends" names one definition (not a list)');
  }
  if (kind === "gamemode_extension") {
    if (typeof d.extends === "string") {
      d.extends = [d.extends];
      fix('"extends" written as a list');
    }
    if (typeof d.mode === "string" && !["addition", "option", "override"].includes(d.mode)) {
      const m = MODE_SYNONYMS[d.mode.toLowerCase().trim()];
      if (m) {
        fix(`mode "${d.mode}" → "${m}"`);
        d.mode = m;
      }
    }
    // Options written at the top level (or with other names) belong inside "adds".
    const adds = (d.adds && typeof d.adds === "object" && !Array.isArray(d.adds) ? d.adds : (d.add && typeof d.add === "object" ? d.add : {})) as Record<string, unknown>;
    if (d.add && !d.adds) {
      delete d.add;
      fix('"add" → "adds"');
    }
    for (const [k, v] of Object.entries(adds)) {
      const to = ADD_ALIASES[k];
      if (to && !ADD_KEYS.includes(k)) {
        adds[to] = [...asList(adds[to]), ...asList(v)];
        delete adds[k];
        fix(`adds.${k} → adds.${to}`);
      }
    }
    for (const k of Object.keys(d)) {
      const to = ADD_KEYS.includes(k) ? k : ADD_ALIASES[k];
      if (!to) continue;
      const v = d[k];
      if (to !== "parameters" && !asList(v).every((x) => typeof x === "string")) continue;
      adds[to] = [...new Set([...asList(adds[to]), ...asList(v)])];
      delete d[k];
      fix(`"${k}" moved into "adds"`);
    }
    if (Object.keys(adds).length) d.adds = adds;
    for (const k of Object.keys(adds)) if (k !== "parameters" && !Array.isArray(adds[k])) adds[k] = asList(adds[k]);
    if (d.mode === undefined) {
      const rules = ["rulesets", "triggers", "effects", "abilities", "parameters"].some((k) => k in adds);
      d.mode = rules ? "option" : "addition";
      fix(`added "mode": "${d.mode}"`);
    }
  }
  if (kind === "clock") {
    const move = (names: string[], to: string, factor = 1) => {
      if (d[to] !== undefined) return;
      for (const n of names) {
        const v = d[n];
        const num = typeof v === "number" ? v : typeof v === "string" && /^\d+(\.\d+)?$/.test(v) ? Number(v) : null;
        if (num === null) continue;
        d[to] = num * factor;
        delete d[n];
        fix(`"${n}" → "${to}"${factor !== 1 ? ` (×${factor})` : ""}`);
        return;
      }
    };
    move(["initialTime", "initial", "time", "baseTime", "baseSeconds", "base", "startSeconds", "startTime", "seconds", "timeSeconds", "initialSecs"], "initialSeconds");
    move(["initialMinutes", "minutes", "baseMinutes", "timeMinutes"], "initialSeconds", 60);
    move(["increment", "inc", "incrementSecs", "bonus", "bonusSeconds", "addSeconds", "incrementPerMove"], "incrementSeconds");
    move(["delay", "delaySecs"], "delaySeconds");
    const types = ["none", "countdown", "fischer", "delay", "bronstein", "hourglass"];
    if (typeof d.type !== "string" || !types.includes(d.type)) {
      const t = typeof d.type === "string" ? d.type.toLowerCase() : "";
      const next = types.includes(t) ? t : /fischer|increment/.test(t) ? "fischer" : /bronstein/.test(t) ? "bronstein" : /delay/.test(t) ? "delay" : /hourglass/.test(t) ? "hourglass" : typeof d.delaySeconds === "number" ? "delay" : typeof d.incrementSeconds === "number" && d.incrementSeconds > 0 ? "fischer" : "countdown";
      fix(`type ${d.type === undefined ? "added" : `"${String(d.type)}" →`} "${next}"`);
      d.type = next;
    }
    for (const k of ["clockType"]) if (k in d && typeof d[k] === "string") {
      delete d[k];
      fix(`removed "${k}" (the clock's "type" says it)`);
    }
  }
}
