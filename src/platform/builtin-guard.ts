/**
 * Built-in content protection (spec §4 R4.8, R40.64): the original built-in packs (standard chess
 * and the examples) are stored as a protected copy in `resources/protected/builtin-content.json`
 * (file → text + SHA-256). At start-up the content folder `content/builtin` is checked against it:
 * missing or modified files are restored, and anything that differs is first backed up to
 * `content/.recovered/<timestamp>/` so no edit is lost. Extra files inside the built-in folder are
 * moved to the backup too. User packs (`content/custom`) are never touched.
 *
 * The renderer always loads built-in content from the protected copy, so even a damaged folder
 * never changes what the app plays.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import * as path from "node:path";

export interface ProtectedCopy {
  format: 1;
  files: Record<string, string>;
  sha256: Record<string, string>;
}

export interface GuardReport {
  restored: string[];
  modified: string[];
  removedExtra: string[];
  backup: string | null;
}

export const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

export function walkFiles(dir: string, base = dir, out: Record<string, string> = {}): Record<string, string> {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith(".")) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walkFiles(full, base, out);
    else out[path.relative(base, full).split(path.sep).join("/")] = readFileSync(full, "utf8");
  }
  return out;
}

export function createProtectedCopy(builtinDir: string): ProtectedCopy {
  const files = walkFiles(builtinDir);
  return { format: 1, files, sha256: Object.fromEntries(Object.entries(files).map(([f, t]) => [f, sha256(t)])) };
}

export function loadProtectedCopy(file: string): ProtectedCopy {
  return JSON.parse(readFileSync(file, "utf8")) as ProtectedCopy;
}

/** Compares without changing anything. */
export function checkBuiltin(builtinDir: string, copy: ProtectedCopy): { missing: string[]; modified: string[]; extra: string[] } {
  const disk = walkFiles(builtinDir);
  const missing = Object.keys(copy.files).filter((f) => disk[f] === undefined);
  const modified = Object.keys(copy.files).filter((f) => disk[f] !== undefined && sha256(disk[f]!) !== copy.sha256[f]);
  const extra = Object.keys(disk).filter((f) => copy.files[f] === undefined);
  return { missing, modified, extra };
}

/** Restores the built-in folder from the protected copy (backing up anything it replaces). */
export function restoreBuiltin(builtinDir: string, copy: ProtectedCopy, backupRoot: string, now = new Date()): GuardReport {
  const { missing, modified, extra } = checkBuiltin(builtinDir, copy);
  const report: GuardReport = { restored: [...missing, ...modified], modified, removedExtra: extra, backup: null };
  if (!missing.length && !modified.length && !extra.length) return report;
  const backup = path.join(backupRoot, now.toISOString().replace(/[:.]/g, "-"));
  if (modified.length || extra.length) {
    report.backup = backup;
    for (const f of [...modified, ...extra]) {
      const dest = path.join(backup, ...f.split("/"));
      mkdirSync(path.dirname(dest), { recursive: true });
      if (modified.includes(f)) writeFileSync(dest, readFileSync(path.join(builtinDir, ...f.split("/"))));
      else renameSync(path.join(builtinDir, ...f.split("/")), dest);
    }
  }
  for (const f of [...missing, ...modified]) {
    const dest = path.join(builtinDir, ...f.split("/"));
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, copy.files[f]!, "utf8");
  }
  return report;
}

/** Standard locations under the application root. */
export function guardAppContent(root: string, log: (m: string) => void = () => {}): GuardReport | null {
  const file = path.join(root, "resources", "protected", "builtin-content.json");
  if (!existsSync(file)) return null;
  const report = restoreBuiltin(path.join(root, "content", "builtin"), loadProtectedCopy(file), path.join(root, "content", ".recovered"));
  if (report.restored.length || report.removedExtra.length) {
    log(`Built-in content restored from the protected copy: ${report.restored.length} file(s) restored${report.removedExtra.length ? `, ${report.removedExtra.length} unexpected file(s) moved` : ""}${report.backup ? `; previous versions saved in ${report.backup}` : ""}.`);
  }
  return report;
}

/** Reports differences without changing files (developer tools). */
export function reportBuiltinIntegrity(root: string, log: (m: string) => void): void {
  const file = path.join(root, "resources", "protected", "builtin-content.json");
  if (!existsSync(file)) return;
  const c = checkBuiltin(path.join(root, "content", "builtin"), loadProtectedCopy(file));
  const n = c.missing.length + c.modified.length + c.extra.length;
  if (n) log(`content/builtin differs from the protected copy (${c.modified.length} modified, ${c.missing.length} missing, ${c.extra.length} extra). The app will restore the originals on start; run "npm run content:protect" if the change is intentional.`);
}
