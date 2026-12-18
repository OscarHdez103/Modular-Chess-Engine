/**
 * Pack validation for AI authoring — the app's own loader, not a copy: the packs are loaded with
 * the built-in packs (read-only) and any other packs given, exactly as the app loads content
 * (schemas, ids, references, dependencies, inheritance, expressions, conditions, primitives,
 * semantic checks); then every gamemode of the checked packs is started and played for a few
 * random legal actions to catch errors that only show at run time. Used by the in-app assistant,
 * the app's import and the standalone validator (mc-validate.mjs).
 */
import type { Diagnostic } from "../core/diagnostics.js";
import { formatDiagnostic } from "../core/diagnostics.js";
import { ReadOnlyFileSystem } from "../content/fs.js";
import type { ContentRegistry } from "../content/registry.js";
import type { ArchivedPack } from "../persistence/archive.js";
import { MemoryFileSystem } from "../content/memory-fs.js";
import { Runtime } from "../runtime/bootstrap.js";

export interface ValidationProblem {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  pack?: string;
  file?: string;
  pointer?: string;
  definition?: string;
}

export interface ValidationReport {
  valid: boolean;
  packs: { id: string; status: string; reason?: string; definitions: number; invalid: number }[];
  problems: ValidationProblem[];
  gamemodes: { id: string; ok: boolean; plies: number; error?: string }[];
  /** One line ("VALID: …" or "INVALID: …"). */
  summary: string;
}

export interface ValidationEnv {
  /** Built-in pack files ("standard/pieces/king.json" → text). */
  builtin: Record<string, string>;
  /** Other packs the checked ones may depend on (the user's custom packs), read-only. */
  extra?: ArchivedPack[];
  /** Random actions played per gamemode (default 12; 0 = only start it). */
  smokePlies?: number;
  /** Warnings make the pack invalid too (the validator's --strict; recommended before delivering). */
  strict?: boolean;
}

const toProblem = (d: Diagnostic): ValidationProblem => ({
  severity: d.severity === "error" ? "error" : d.severity === "warning" ? "warning" : "info",
  code: d.code,
  message: d.message,
  ...(d.packId ? { pack: d.packId } : {}),
  ...(d.file ? { file: d.file } : {}),
  ...(d.pointer ? { pointer: d.pointer } : {}),
  ...(d.definitionId ? { definition: d.definitionId } : {}),
});

/** Loads `packs` with the environment; returns the runtime, registry and report. */
export async function validatePacks(packs: ArchivedPack[], env: ValidationEnv): Promise<ValidationReport & { runtime: Runtime; registry: ContentRegistry }> {
  const ids = new Set(packs.map((p) => p.id));
  const custom: Record<string, string> = {};
  for (const p of [...(env.extra ?? []).filter((x) => !ids.has(x.id)), ...packs]) for (const [f, t] of Object.entries(p.files)) custom[`${p.id}/${f}`] = t;
  const runtime = new Runtime({
    sources: [
      { fs: new ReadOnlyFileSystem(new MemoryFileSystem("built-in packs", env.builtin)), builtin: true },
      { fs: new MemoryFileSystem("checked packs", custom), builtin: false },
    ],
  });
  const registry = await runtime.content.reload();
  const mine = (d: Diagnostic) => (d.packId ? ids.has(d.packId) : true);
  const problems = registry.diagnostics.filter((d) => mine(d) && d.severity !== "info").map(toProblem);
  // A checked pack must not collide with a built-in one (it would be refused).
  for (const id of ids) {
    const info = registry.packs.get(id);
    if (info?.builtin) problems.push({ severity: "error", code: "pack.builtin-id", message: `"${id}" is the id of a built-in pack: choose another pack id.`, pack: id });
  }
  const entries = registry.list(undefined, { includeInvalid: true }).filter((e) => ids.has(e.packId) && !e.builtin);
  const report: ValidationReport["packs"] = [...ids].map((id) => {
    const info = registry.packs.get(id);
    const own = entries.filter((e) => e.packId === id);
    return { id, status: info?.builtin ? "error" : (info?.status ?? "missing"), ...(info?.reason ? { reason: info.reason } : {}), definitions: own.length, invalid: own.filter((e) => e.status === "invalid").length };
  });
  for (const p of report) if (p.status !== "loaded") problems.push({ severity: "error", code: "pack.not-loaded", message: `Pack "${p.id}" was not loaded${p.reason ? `: ${p.reason}` : ""}.`, pack: p.id });

  // Run every valid gamemode briefly: start, then random legal actions (seeded, reproducible).
  const gamemodes: ValidationReport["gamemodes"] = [];
  const plies = env.smokePlies ?? 12;
  if (!problems.some((x) => x.severity === "error")) {
    for (const g of entries.filter((e) => e.kind === "gamemode" && e.status === "valid")) {
      let played = 0;
      try {
        const boards = ((g.resolved?.startingBoards ?? []) as string[]).slice(0, 2);
        for (const sb of boards.length ? boards : [undefined]) {
          const s = runtime.createSession(g.id, { seed: "validate", clock: null, ...(sb ? { startingBoard: sb } : {}) });
          let seed = 7;
          const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
          for (let i = 0; i < plies && !s.state.result; i++) {
            const legal = s.legalActions();
            if (!legal.length) break;
            const a = legal[Math.floor(rnd() * legal.length)]!;
            const r = s.submit(a.key);
            if (!r.ok) throw new Error(`action ${a.key} failed: ${r.error}`);
            played++;
          }
        }
        gamemodes.push({ id: g.id, ok: true, plies: played });
      } catch (e) {
        const msg = (e as Error).message;
        gamemodes.push({ id: g.id, ok: false, plies: played, error: msg });
        problems.push({ severity: "error", code: "gamemode.runtime", message: `Gamemode "${String(g.raw.name ?? g.id)}" fails when played: ${msg}`, pack: g.packId, file: g.file, definition: g.id });
      }
    }
  }
  const errors = problems.filter((x) => x.severity === "error").length;
  const warnings = problems.filter((x) => x.severity === "warning").length;
  const defs = report.reduce((n, p) => n + p.definitions, 0);
  const valid = errors === 0 && (!env.strict || warnings === 0) && report.every((p) => p.status === "loaded");
  const summary = valid
    ? `VALID: ${[...ids].join(", ")} — ${defs} definitions, ${gamemodes.length} gamemode(s) played${warnings ? `, ${warnings} warning(s): fix them too before delivering the pack` : ""}.`
    : `INVALID: ${errors} error(s)${warnings ? `, ${warnings} warning(s)` : ""} in ${[...ids].join(", ")}${env.strict && !errors ? " (--strict: warnings count)" : ""}. Fix every problem listed above and run the validator again.`;
  return { valid, packs: report, problems, gamemodes, summary, runtime, registry };
}

/** Human-readable report (the validator's default output). */
export function formatReport(r: ValidationReport): string {
  const lines = r.problems.map((p) => formatDiagnostic({ severity: p.severity, code: p.code, message: p.message, ...(p.pack ? { packId: p.pack } : {}), ...(p.file ? { file: p.file } : {}), ...(p.pointer ? { pointer: p.pointer } : {}) }));
  for (const g of r.gamemodes) if (g.ok) lines.push(`OK [gamemode] ${g.id} started and played ${g.plies} random action(s).`);
  lines.push(r.summary);
  return lines.join("\n");
}
