/** Asset definitions (content kind "asset") → URLs usable by the interface. */
export interface AssetDef {
  type?: string;
  data?: string;
  file?: string;
  recolor?: boolean;
}

/** Data URL for an inline asset; null when missing or only available as a pack file. */
export function assetUrl(def: AssetDef | undefined | null, color?: { fill: string; outline: string; detail: string }): string | null {
  if (!def?.data) return null;
  if (def.data.startsWith("data:")) return def.data;
  if (def.type === "svg" || def.data.trimStart().startsWith("<")) {
    let svg = def.data;
    // Recolourable art (currentColor / var(--outline) / var(--detail)) gets the given colours.
    if (color && def.recolor !== false) svg = svg.replace(/currentColor/g, color.fill).replace(/var\(--outline\)/g, color.outline).replace(/var\(--detail\)/g, color.detail);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.includes("<svg") ? svg : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${svg}</svg>`)}`;
  }
  return null;
}

/** Looks an asset up by id (registry or snapshot definitions) and returns its URL. */
export function assetUrlById(lookup: (id: string) => unknown, id: string | undefined | null, color?: { fill: string; outline: string; detail: string }): string | null {
  if (!id || !id.includes(":")) return null;
  return assetUrl(lookup(id) as AssetDef | undefined, color);
}
