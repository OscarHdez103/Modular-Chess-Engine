/**
 * Packs hidden in the content editor (an editor view preference, kept on this device): they are
 * left out of the content tree, editor search and suggestions (reference pickers, JSON
 * completion, palettes), so you do not pick content from them by mistake. Hiding never disables
 * a pack: games and validation still load it, and values that already reference it keep working.
 */
const KEY = "mc-editor-hidden-packs";
let hidden: Set<string> = load();
let version = 0;
const listeners = new Set<() => void>();

function load(): Set<string> {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function hiddenPacks(): ReadonlySet<string> {
  return hidden;
}

export function isPackHidden(packId: string): boolean {
  return hidden.has(packId);
}

/** Pack id of a definition id ("pack:kind/name"). */
export function packOfId(id: string): string {
  return id.slice(0, Math.max(0, id.indexOf(":")));
}

/** Whether a definition may be suggested (its pack is not hidden). */
export function suggestable(id: string): boolean {
  return !hidden.size || !hidden.has(packOfId(id));
}

export function setPackHidden(packId: string, hide: boolean): void {
  const next = new Set(hidden);
  if (hide) next.add(packId);
  else next.delete(packId);
  hidden = next;
  version++;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify([...hidden]));
  } catch {
    /* not persisted */
  }
  for (const l of listeners) l();
}

export function onHiddenPacks(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function hiddenPacksVersion(): number {
  return version;
}
