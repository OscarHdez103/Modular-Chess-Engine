/**
 * Validates all content packs and prints diagnostics.
 *   npm run validate-content [-- --safe-mode] [-- --verbose]
 * Exit code 1 if any BUILT-IN definition is invalid (custom content problems are reported only).
 */
import { formatDiagnostic } from "../core/diagnostics.js";
import { Runtime } from "../runtime/bootstrap.js";
import { defaultSources } from "./paths.js";

const args = new Set(process.argv.slice(2));
const runtime = new Runtime({ sources: defaultSources(), safeMode: args.has("--safe-mode") });
const registry = await runtime.content.reload();

for (const p of registry.packs.values()) {
  const n = registry.list().filter((e) => e.packId === p.id).length;
  const bad = registry.list(undefined, { includeInvalid: true }).filter((e) => e.packId === p.id && e.status === "invalid").length;
  console.log(`${p.builtin ? "[built-in]" : "[custom]  "} ${p.id} ${p.manifest?.version ?? "?"} — ${p.status}${p.reason ? ` (${p.reason})` : ""}: ${n} valid, ${bad} invalid`);
}
const shown = registry.diagnostics.filter((d) => args.has("--verbose") || d.severity !== "info");
if (shown.length) console.log("");
for (const d of shown) console.log(formatDiagnostic(d));
const builtinErrors = registry.list(undefined, { includeInvalid: true }).filter((e) => e.builtin && e.status === "invalid");
console.log(`\n${registry.errors().length} error(s), ${registry.diagnostics.filter((d) => d.severity === "warning").length} warning(s).`);
if (builtinErrors.length) {
  console.error(`Built-in content is invalid: ${builtinErrors.map((e) => e.id).join(", ")}`);
  process.exit(1);
}
