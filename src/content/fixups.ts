/**
 * Settings merged into others or removed (docs/audit/README.md, 2026-12-10). Files that still use
 * them keep loading: they are rewritten on load, with an info diagnostic.
 */
import type { JsonObject, JsonValue } from "../core/json.js";
import type { MigrationRegistry } from "./migrations.js";

const isObj = (v: unknown): v is JsonObject => !!v && typeof v === "object" && !Array.isArray(v);

/** Variable declarations anywhere in a definition: objects with a `key` and a `type`. */
function dropPersistence(v: JsonValue): { v: JsonValue; changed: boolean } {
  if (Array.isArray(v)) {
    let changed = false;
    const out = v.map((x) => {
      const r = dropPersistence(x);
      changed ||= r.changed;
      return r.v;
    });
    return { v: changed ? out : v, changed };
  }
  if (!isObj(v)) return { v, changed: false };
  let changed = false;
  const out: JsonObject = {};
  for (const [k, x] of Object.entries(v)) {
    if (k === "persistence" && typeof v.key === "string" && v.type !== undefined) {
      changed = true;
      continue;
    }
    const r = dropPersistence(x);
    changed ||= r.changed;
    out[k] = r.v;
  }
  return { v: changed ? out : v, changed };
}

export function contentFixups(m: MigrationRegistry): MigrationRegistry {
  m.registerFixup({
    kind: "piece",
    description: 'appearance "badges" became image indicators',
    fix(def) {
      const app = def.appearance;
      if (!isObj(app) || !Array.isArray(app.badges)) return null;
      const { badges, ...rest } = app;
      const extra = (badges as JsonObject[]).map((b) => ({ asset: b.asset ?? null, position: "topRight", size: 0.4, ...(b.when !== undefined ? { when: b.when } : {}) }) as JsonObject);
      return { ...def, appearance: { ...rest, indicators: [...((rest.indicators as JsonValue[] | undefined) ?? []), ...extra] } };
    },
  });
  m.registerFixup({
    kind: "piece",
    description: 'removed unused piece settings "abbreviation", "appearance.colorSource" and "appearance.fixedColor" (use "symbol", "appearance.colors" or "appearance.tint")',
    fix(def) {
      const app = isObj(def.appearance) ? def.appearance : null;
      if (def.abbreviation === undefined && !(app && (app.colorSource !== undefined || app.fixedColor !== undefined))) return null;
      const { abbreviation: _a, ...rest } = def;
      if (app) {
        const { colorSource: _c, fixedColor: _f, ...a } = app;
        return { ...rest, appearance: a };
      }
      return rest;
    },
  });
  m.registerFixup({
    kind: "*",
    description: 'removed the unused variable setting "persistence"',
    fix(def) {
      const r = dropPersistence(def);
      return r.changed ? (r.v as JsonObject) : null;
    },
  });
  return m;
}
