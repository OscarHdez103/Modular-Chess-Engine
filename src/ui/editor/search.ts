/**
 * Find and replace inside one definition (the visual editor's Ctrl+F / Ctrl+H). Matches are
 * located by JSON pointer so the editor can reveal them even inside collapsed sections. Only
 * editable values are replaced: strings (and whole numbers by numbers); keys, the identifier and
 * the schema version are never changed here.
 */
import type { JsonValue } from "../../core/json.js";

export interface SearchOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
}

export interface SearchHit {
  pointer: string;
  /** A property name or a value. */
  kind: "key" | "value";
  text: string;
  /** Position of the match inside `text`. */
  start: number;
  length: number;
  /** Whether Replace may change it. */
  replaceable: boolean;
}

const esc = (k: string) => k.replace(/~/g, "~0").replace(/\//g, "~1");
const PROTECTED = new Set(["/id", "/schemaVersion"]);

function matcher(query: string, o: SearchOptions): RegExp | null {
  if (!query) return null;
  const q = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(o.wholeWord ? `(?<![A-Za-z0-9_])${q}(?![A-Za-z0-9_])` : q, o.caseSensitive ? "g" : "gi");
}

/** Every match in document order. */
export function findInJson(value: unknown, query: string, o: SearchOptions = {}): SearchHit[] {
  const re = matcher(query, o);
  if (!re) return [];
  const out: SearchHit[] = [];
  const scan = (text: string, pointer: string, kind: "key" | "value", replaceable: boolean) => {
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      out.push({ pointer, kind, text, start: m.index, length: m[0].length, replaceable });
      if (m[0].length === 0) re.lastIndex++;
    }
  };
  const walk = (v: unknown, pointer: string) => {
    if (v === null || v === undefined) return;
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${pointer}/${i}`));
    if (typeof v === "object") {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        scan(k, `${pointer}/${esc(k)}`, "key", false);
        walk(x, `${pointer}/${esc(k)}`);
      }
      return;
    }
    const editable = !PROTECTED.has(pointer);
    if (typeof v === "string") scan(v, pointer, "value", editable);
    else if (typeof v === "number") scan(String(v), pointer, "value", editable);
    else scan(String(v), pointer, "value", false);
  };
  walk(value, "");
  return out;
}

/** Replaces the given hits (or all replaceable ones); returns the new value and what was skipped. */
export function replaceInJson(value: JsonValue, query: string, replacement: string, o: SearchOptions = {}, only?: SearchHit): { value: JsonValue; replaced: number; skipped: string[] } {
  const re = matcher(query, o);
  if (!re) return { value, replaced: 0, skipped: [] };
  let replaced = 0;
  const skipped: string[] = [];
  const walk = (v: JsonValue, pointer: string): JsonValue => {
    if (Array.isArray(v)) return v.map((x, i) => walk(x, `${pointer}/${i}`));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, `${pointer}/${esc(k)}`)]));
    if (only && only.pointer !== pointer) return v;
    if (typeof v === "string") {
      re.lastIndex = 0;
      if (!re.test(v)) return v;
      if (PROTECTED.has(pointer)) {
        skipped.push(`${pointer} (the identifier is changed with "Change id…")`);
        return v;
      }
      re.lastIndex = 0;
      if (only) {
        // Exactly the chosen occurrence.
        replaced++;
        return v.slice(0, only.start) + replacement + v.slice(only.start + only.length);
      }
      let n = 0;
      const next = v.replace(re, () => (n++, replacement));
      replaced += n;
      return next;
    }
    if (typeof v === "number") {
      re.lastIndex = 0;
      const m = re.exec(String(v));
      if (!m) return v;
      // A number stays a number: only a whole-value match by a numeric replacement.
      const text = String(v).slice(0, m.index) + replacement + String(v).slice(m.index + m[0].length);
      if (text.trim() === "" || !Number.isFinite(Number(text))) {
        skipped.push(`${pointer} (a number cannot become "${text}")`);
        return v;
      }
      replaced++;
      return Number(text);
    }
    return v;
  };
  return { value: walk(value, ""), replaced, skipped };
}
