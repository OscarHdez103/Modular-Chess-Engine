/**
 * The AI-authoring kit the app offers for download (Content packs → AI pack authoring): the
 * reference, the instructions and the standalone validator, generated from the running app —
 * so they always describe the installed version — optionally with chosen custom packs, which the
 * reference then lists and the validator embeds (so packs depending on them validate).
 */
import { strToU8, zipSync } from "fflate";
import type { ContentRegistry } from "../content/registry.js";
import type { ArchivedPack } from "../persistence/archive.js";
import type { Registries } from "../runtime/bootstrap.js";
import { buildKnowledge, type Knowledge } from "./knowledge.js";
import { INSTRUCTIONS_FILE, REFERENCE_FILE, renderInstructions, renderReference, VALIDATOR_FILE } from "./reference.js";

export interface KitOptions {
  /** Custom packs to include (reference listing + embedded in the validator). */
  customPacks?: ArchivedPack[];
}

/** Fills the validator's placeholders: included packs, app version and reference fingerprint. */
export function injectValidator(source: string, k: Knowledge, extra: ArchivedPack[] = []): string {
  if (!source.includes('"__MC_EXTRA_PACKS__"') || !source.includes('"__MC_INFO__"')) throw new Error("This validator build has no placeholders");
  return source.replace('"__MC_EXTRA_PACKS__"', () => JSON.stringify(JSON.stringify(extra))).replace('"__MC_INFO__"', () => JSON.stringify(JSON.stringify({ app: k.app.version, fingerprint: k.fingerprint })));
}

/** Knowledge for a kit: built-in packs plus the chosen custom packs. */
export function kitKnowledge(reg: Registries, content: ContentRegistry, o: KitOptions = {}): Knowledge {
  const chosen = new Set((o.customPacks ?? []).map((p) => p.id));
  return buildKnowledge(reg, content, { packs: (id, builtin) => builtin || chosen.has(id) });
}

/** The kit's files (name → text). */
export function makeKit(k: Knowledge, validatorSource: string, o: KitOptions = {}): Record<string, string> {
  const custom = (o.customPacks ?? []).map((p) => p.id);
  return {
    [REFERENCE_FILE]: renderReference(k),
    [INSTRUCTIONS_FILE]: renderInstructions(k, { customPacks: custom }),
    [VALIDATOR_FILE]: injectValidator(validatorSource, k, o.customPacks ?? []),
  };
}

/** The kit as one zip (folder "modular-chess-ai-kit/"). */
export function kitZip(files: Record<string, string>): Uint8Array {
  return zipSync(Object.fromEntries(Object.entries(files).map(([n, t]) => [`modular-chess-ai-kit/${n}`, strToU8(t)])), { level: 6 });
}
