/**
 * Writes the AI-authoring kit for the built-in packs:
 *   docs/ai/modular-chess-pack-reference.md, docs/ai/AI-INSTRUCTIONS.md (committed; a test fails
 *   when they differ from a fresh generation) and dist/ai/mc-validate.mjs (built).
 *   npm run ai:kit
 * The app generates the same files at download time (always current, optionally with custom packs).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { defaultSources, PROJECT_ROOT } from "../src/cli/paths.js";
import { Runtime } from "../src/runtime/bootstrap.js";
import { buildKnowledge } from "../src/authoring/knowledge.js";
import { makeKit } from "../src/authoring/kit.js";
import { INSTRUCTIONS_FILE, REFERENCE_FILE, VALIDATOR_FILE } from "../src/authoring/reference.js";
// @ts-expect-error plain ESM build helper
import { buildValidatorSource } from "./validator-build.mjs";

const rt = new Runtime({ sources: defaultSources() });
const reg = await rt.content.reload();
const k = buildKnowledge(rt.registries, reg, { packs: (_id, builtin) => builtin });
const kit = makeKit(k, (await buildValidatorSource()) as string);
mkdirSync(path.join(PROJECT_ROOT, "docs/ai"), { recursive: true });
mkdirSync(path.join(PROJECT_ROOT, "dist/ai"), { recursive: true });
writeFileSync(path.join(PROJECT_ROOT, "docs/ai", REFERENCE_FILE), kit[REFERENCE_FILE]!);
writeFileSync(path.join(PROJECT_ROOT, "docs/ai", INSTRUCTIONS_FILE), kit[INSTRUCTIONS_FILE]!);
writeFileSync(path.join(PROJECT_ROOT, "dist/ai", VALIDATOR_FILE), kit[VALIDATOR_FILE]!);
console.log(`AI kit written (fingerprint ${k.fingerprint}): docs/ai/${REFERENCE_FILE} (${Math.round(kit[REFERENCE_FILE]!.length / 1024)} KB), docs/ai/${INSTRUCTIONS_FILE}, dist/ai/${VALIDATOR_FILE} (${Math.round(kit[VALIDATOR_FILE]!.length / 1024)} KB)`);
