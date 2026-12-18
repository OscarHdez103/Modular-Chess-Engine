/**
 * Pack inputs accepted by the validator and by the app's import: a content-pack archive
 * (.mcpack), a plain .zip with a manifest.json (at the top or in one folder per pack), or a JSON
 * bundle { "files": { "manifest.json": …, "pieces/x.json": … } } whose values are JSON objects or
 * file text. Paths are checked like every content path (no "..", no absolute paths).
 */
import { strFromU8, unzipSync } from "fflate";
import { safeRelativePath } from "../content/fs.js";
import { ARCHIVE_INDEX, ARCHIVE_LIMITS, readArchive, type ArchivedPack } from "../persistence/archive.js";

export class BundleError extends Error {}

const TEXT = /\.(json|md|txt|svg)$/i;

/** Files of one pack (path → text) from a JSON bundle object. */
export function packFromBundle(bundle: unknown): ArchivedPack {
  const files = (bundle && typeof bundle === "object" && "files" in bundle ? (bundle as { files: unknown }).files : bundle) as Record<string, unknown> | null;
  if (!files || typeof files !== "object" || Array.isArray(files)) throw new BundleError('A JSON bundle is { "files": { "manifest.json": { … }, "<folder>/<name>.json": { … } } }');
  const out: Record<string, string> = {};
  for (const [p, v] of Object.entries(files)) {
    let rel: string;
    try {
      rel = safeRelativePath(p);
    } catch (e) {
      throw new BundleError(`Unsafe file path "${p}": ${(e as Error).message}`);
    }
    if (!TEXT.test(rel)) throw new BundleError(`"${p}": only .json (and .md/.txt/.svg) files belong in a bundle`);
    out[rel] = typeof v === "string" ? v : JSON.stringify(v, null, 2);
  }
  return withId(out, "the bundle");
}

function withId(files: Record<string, string>, where: string): ArchivedPack {
  const m = files["manifest.json"];
  if (!m) throw new BundleError(`No manifest.json in ${where}`);
  let id: unknown;
  try {
    id = (JSON.parse(m) as { id?: unknown }).id;
  } catch (e) {
    throw new BundleError(`manifest.json in ${where} is not valid JSON: ${(e as Error).message}`);
  }
  if (typeof id !== "string" || !/^[a-z][a-z0-9_]*$/.test(id)) throw new BundleError(`manifest.json in ${where} needs an "id" of lower-case letters, digits and _ (starting with a letter)`);
  return { id, files };
}

/** Packs in a zip: an .mcpack archive, or plain folders/a root with manifest.json. */
export function packsFromZip(data: Uint8Array): ArchivedPack[] {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(data, { filter: (f) => !f.name.endsWith("/") && f.originalSize <= ARCHIVE_LIMITS.maxFileBytes });
  } catch (e) {
    throw new BundleError(`Not a valid zip file (${(e as Error).message})`);
  }
  if (entries[ARCHIVE_INDEX]) return readArchive(data).packs;
  const names = Object.keys(entries).map((n) => n.replace(/\\/g, "/"));
  const manifests = names.filter((n) => /(^|\/)manifest\.json$/.test(n) && n.split("/").length <= 2);
  if (!manifests.length) throw new BundleError("The zip has no manifest.json (at its top or in a folder)");
  return manifests.map((m) => {
    const root = m.slice(0, -"manifest.json".length);
    const files: Record<string, string> = {};
    for (const [n, bytes] of Object.entries(entries)) {
      const name = n.replace(/\\/g, "/");
      if (!name.startsWith(root) || !TEXT.test(name)) continue;
      const rest = name.slice(root.length);
      // A root pack does not take other packs' folders.
      if (!root && manifests.some((o) => o !== m && name.startsWith(o.slice(0, -"manifest.json".length)))) continue;
      files[safeRelativePath(rest)] = strFromU8(bytes);
    }
    return withId(files, root ? `folder "${root.slice(0, -1)}"` : "the zip");
  });
}

/** Any accepted input by file name and bytes. */
export function readPackInput(name: string, data: Uint8Array): ArchivedPack[] {
  const head = strFromU8(data.subarray(0, 64)).trimStart();
  if (/\.json$/i.test(name) || head.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(strFromU8(data));
    } catch (e) {
      throw new BundleError(`${name} is not valid JSON: ${(e as Error).message}`);
    }
    return [packFromBundle(parsed)];
  }
  return packsFromZip(data);
}
