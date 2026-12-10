/**
 * Portable content-pack archives (.mcpack, a zip): one or more packs with their files and assets,
 * plus an index. Import treats archives as untrusted (spec §36): entry count, sizes and compression
 * ratio are bounded before anything is decompressed, paths are normalised and confined to their
 * pack folder, only content file types are accepted, nothing is executed, and built-in packs can
 * never be written.
 */
import { strFromU8, strToU8, unzipSync, zipSync, type Unzipped } from "fflate";
import { safeRelativePath } from "../content/fs.js";

export const ARCHIVE_FORMAT = "modular-chess/packs";
export const ARCHIVE_INDEX = "modular-chess-archive.json";

export const ARCHIVE_LIMITS = { maxEntries: 5000, maxFileBytes: 16 * 1024 * 1024, maxTotalBytes: 96 * 1024 * 1024, maxRatio: 200, maxArchiveBytes: 64 * 1024 * 1024 };

/** File types a pack may contain (text: JSON/markdown/SVG; binary: images and sounds). */
const TEXT = /\.(json|md|txt|svg)$/i;
const BINARY = /\.(png|jpe?g|gif|webp|ogg|mp3|wav)$/i;

export interface ArchivedPack {
  id: string;
  /** path → text (binary files as base64, as content file systems store them). */
  files: Record<string, string>;
}

export interface ArchiveIndex {
  format: typeof ARCHIVE_FORMAT;
  version: 1;
  createdAt: number;
  packs: { id: string; name: string; version: string }[];
  /** The pack the archive was made for (the others are its dependencies). */
  main: string;
}

export class ArchiveError extends Error {}

const b64ToU8 = (b: string): Uint8Array => {
  const bin = atob(b);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const u8ToB64 = (u: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};

/** Builds an archive. `packs[0]` is the main pack; the rest are dependencies included with it. */
export function createArchive(packs: ArchivedPack[]): Uint8Array {
  if (!packs.length) throw new ArchiveError("Nothing to export");
  const files: Record<string, Uint8Array> = {};
  const index: ArchiveIndex = { format: ARCHIVE_FORMAT, version: 1, createdAt: Date.now(), main: packs[0]!.id, packs: [] };
  for (const p of packs) {
    let manifest: { name?: string; version?: string } = {};
    try {
      manifest = JSON.parse(p.files["manifest.json"] ?? "{}");
    } catch {
      /* reported on import */
    }
    index.packs.push({ id: p.id, name: String(manifest.name ?? p.id), version: String(manifest.version ?? "0.0.0") });
    for (const [path, text] of Object.entries(p.files)) {
      const rel = safeRelativePath(path);
      if (!TEXT.test(rel) && !BINARY.test(rel)) continue;
      files[`${p.id}/${rel}`] = BINARY.test(rel) ? b64ToU8(text) : strToU8(text);
    }
  }
  files[ARCHIVE_INDEX] = strToU8(JSON.stringify(index, null, 2));
  return zipSync(files, { level: 6 });
}

/** Reads an untrusted archive into packs (no writes; the caller decides what to install). */
export function readArchive(data: Uint8Array): { index: ArchiveIndex; packs: ArchivedPack[] } {
  if (data.length > ARCHIVE_LIMITS.maxArchiveBytes) throw new ArchiveError("The archive is too large");
  let count = 0;
  let total = 0;
  let unzipped: Unzipped;
  try {
    unzipped = unzipSync(data, {
      // Checked from the zip directory before any entry is decompressed.
      filter: (f) => {
        if (++count > ARCHIVE_LIMITS.maxEntries) throw new ArchiveError("The archive has too many files");
        if (f.name.endsWith("/")) return false;
        if (f.originalSize > ARCHIVE_LIMITS.maxFileBytes) throw new ArchiveError(`"${f.name}" is too large`);
        if (f.size > 0 && f.originalSize / f.size > ARCHIVE_LIMITS.maxRatio && f.originalSize > 1_000_000) throw new ArchiveError(`"${f.name}" is suspiciously compressed`);
        total += f.originalSize;
        if (total > ARCHIVE_LIMITS.maxTotalBytes) throw new ArchiveError("The archive expands to too much data");
        return true;
      },
    });
  } catch (e) {
    if (e instanceof ArchiveError) throw e;
    throw new ArchiveError(`Not a valid archive (${(e as Error).message})`);
  }
  // The directory's sizes are not trusted alone: the decompressed data is measured too.
  let actual = 0;
  for (const [name, bytes] of Object.entries(unzipped)) {
    if (bytes.length > ARCHIVE_LIMITS.maxFileBytes) throw new ArchiveError(`"${name}" is too large`);
    actual += bytes.length;
  }
  if (actual > ARCHIVE_LIMITS.maxTotalBytes) throw new ArchiveError("The archive expands to too much data");
  const rawIndex = unzipped[ARCHIVE_INDEX];
  if (!rawIndex) throw new ArchiveError("Not a content-pack archive (no index)");
  let index: ArchiveIndex;
  try {
    index = JSON.parse(strFromU8(rawIndex));
  } catch {
    throw new ArchiveError("The archive index is not valid JSON");
  }
  if (index.format !== ARCHIVE_FORMAT || !Array.isArray(index.packs)) throw new ArchiveError("Unknown archive format");
  const ids = new Set(index.packs.map((p) => String(p.id)));
  for (const id of ids) if (!/^[a-z][a-z0-9_]*$/.test(id)) throw new ArchiveError(`Invalid pack id "${id.slice(0, 40)}"`);
  const packs = new Map<string, ArchivedPack>();
  for (const [name, bytes] of Object.entries(unzipped)) {
    if (name === ARCHIVE_INDEX) continue;
    let rel: string;
    try {
      rel = safeRelativePath(name);
    } catch (e) {
      throw new ArchiveError(`Unsafe path in the archive: ${(e as Error).message}`);
    }
    const slash = rel.indexOf("/");
    const pack = rel.slice(0, slash);
    const path = rel.slice(slash + 1);
    if (slash <= 0 || !ids.has(pack)) throw new ArchiveError(`"${name}" is outside the archive's packs`);
    if (!TEXT.test(path) && !BINARY.test(path)) continue; // anything else (scripts, executables…) is ignored
    const p = packs.get(pack) ?? { id: pack, files: {} };
    p.files[path] = BINARY.test(path) ? u8ToB64(bytes) : strFromU8(bytes);
    packs.set(pack, p);
  }
  for (const p of packs.values()) {
    let m: { id?: unknown };
    try {
      m = JSON.parse(p.files["manifest.json"] ?? "");
    } catch {
      throw new ArchiveError(`Pack "${p.id}" has no valid manifest.json`);
    }
    if (m.id !== p.id) throw new ArchiveError(`Pack folder "${p.id}" does not match its manifest id "${String(m.id)}"`);
  }
  return { index, packs: [...packs.values()] };
}

/** What installing an archive would do, before anything is written. */
export interface InstallPlan {
  install: string[];
  update: string[];
  /** Packs that cannot be installed (built-in ids, or existing packs when updating is not allowed). */
  refused: { id: string; reason: string }[];
}

export function planInstall(packs: ArchivedPack[], existing: Map<string, { builtin: boolean; version?: string }>, opts: { allowUpdate: boolean }): InstallPlan {
  const plan: InstallPlan = { install: [], update: [], refused: [] };
  for (const p of packs) {
    const e = existing.get(p.id);
    if (!e) plan.install.push(p.id);
    else if (e.builtin) plan.refused.push({ id: p.id, reason: "built-in packs are protected" });
    else if (opts.allowUpdate) plan.update.push(p.id);
    else plan.refused.push({ id: p.id, reason: "a pack with this id is installed (choose Update to replace it)" });
  }
  return plan;
}
