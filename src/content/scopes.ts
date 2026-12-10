/**
 * Lexical scopes of names that logic introduces itself (as the runtime binds them):
 *
 * * `forEach` binds its `as` (default `item`) and `index` inside `actions`;
 * * `repeat` binds `index` inside `actions`;
 * * `requestChoice` binds `storeAs` (default `choice`) inside `then`;
 * * conditions `anyPiece` / `everyPiece` bind `as` (default `item`) inside `condition`;
 * * `let`, `createPiece` and `duplicatePiece` (`as`, default `created`) bind names for the
 *   actions that follow them in the same list (and everything nested in those).
 *
 * Expression operators with bodies (`map`, `filter`, …) are scoped by the expression checker.
 * Used by content validation and by the editor's autocomplete, so both agree with the runtime.
 */
export type ScopeNames = Record<string, string>;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const name = (v: unknown, dflt: string) => (typeof v === "string" && v ? v : dflt);

/** Element type of a list expression when it is obvious (e.g. `{"op": "pieces"}` → piece). */
export function elementType(list: unknown): string {
  if (isObj(list) && typeof list.op === "string") {
    if (list.op === "pieces" || list.op === "attackers") return "piece";
    if (["regionCells", "neighbors", "cellsWithin", "cellsBetween", "adjacent"].includes(list.op)) return "cell";
  }
  if (list === "$state.activePlayers" || list === "$opponents") return "player";
  return "any";
}

/** Names a node introduces for one of its child fields. */
export function childScope(node: unknown, field: string): ScopeNames | null {
  if (!isObj(node) || typeof node.type !== "string") return null;
  switch (node.type) {
    case "forEach":
      return field === "actions" ? { [name(node.as, "item")]: elementType(node.list), index: "integer" } : null;
    case "repeat":
      return field === "actions" ? { index: "integer" } : null;
    case "requestChoice":
      return field === "then" ? { [name(node.storeAs, "choice")]: "any" } : null;
    case "anyPiece":
    case "everyPiece":
      return field === "condition" ? { [name(node.as, "item")]: "piece" } : null;
  }
  return null;
}

/** Names a node introduces for the actions that follow it in the same list. */
export function sequentialScope(node: unknown): ScopeNames | null {
  if (!isObj(node) || typeof node.type !== "string") return null;
  if (node.type === "let" && isObj(node.bindings)) return Object.fromEntries(Object.keys(node.bindings).map((k) => [k, "any"]));
  if (node.type === "createPiece" || node.type === "duplicatePiece") return { [name(node.as, "created")]: "piece" };
  return null;
}

/** Scope of every JSON pointer of a definition that has names of its own (longest prefix wins). */
export function scopesByPointer(data: unknown): Map<string, ScopeNames> {
  const out = new Map<string, ScopeNames>();
  const walk = (node: unknown, pointer: string, scope: ScopeNames) => {
    if (Array.isArray(node)) {
      let s = scope;
      node.forEach((x, i) => {
        const p = `${pointer}/${i}`;
        if (s !== scope || Object.keys(s).length) out.set(p, s);
        walk(x, p, s);
        const after = sequentialScope(x);
        if (after) s = { ...s, ...after };
      });
      return;
    }
    if (!isObj(node)) return;
    for (const [k, v] of Object.entries(node)) {
      if (!v || typeof v !== "object") continue;
      const add = childScope(node, k);
      const s = add ? { ...scope, ...add } : scope;
      const p = `${pointer}/${k.replace(/~/g, "~0").replace(/\//g, "~1")}`;
      if (add) out.set(p, s);
      walk(v, p, s);
    }
  };
  walk(data, "", {});
  return out;
}

/** The names in scope at a pointer (from scopesByPointer). */
export function scopeAt(scopes: Map<string, ScopeNames>, pointer: string): ScopeNames {
  let p = pointer;
  for (;;) {
    const s = scopes.get(p);
    if (s) return s;
    const i = p.lastIndexOf("/");
    if (i < 0) return {};
    p = p.slice(0, i);
  }
}
