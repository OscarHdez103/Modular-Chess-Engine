/**
 * AI-authoring kit (Phase 7B): one generated knowledge for both AI systems. The shipped reference
 * cannot silently go stale (this test fails when it differs from a fresh generation: run
 * `npm run ai:kit`), new registry entries appear without editing anything, and the standalone
 * validator gives exactly the app's verdict (same code, bundled), including with custom packs.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { packFromBundle, readPackInput } from "../../src/authoring/bundle.js";
import { createArchive } from "../../src/persistence/archive.js";
import { injectValidator, kitKnowledge, kitZip, makeKit } from "../../src/authoring/kit.js";
import { APP_VERSION, buildKnowledge } from "../../src/authoring/knowledge.js";
import { INSTRUCTIONS_FILE, REFERENCE_FILE, renderReference, VALIDATOR_FILE } from "../../src/authoring/reference.js";
import { validatePacks } from "../../src/authoring/validate.js";
import { T } from "../../src/expressions/types.js";
import { createRegistries } from "../../src/runtime/bootstrap.js";
// @ts-expect-error plain ESM build helper
import { buildValidatorSource } from "../../tools/validator-build.mjs";
import { runtime } from "./chess-helpers.js";

const builtin = JSON.parse(readFileSync("resources/protected/builtin-content.json", "utf8")).files as Record<string, string>;
const M = { schemaVersion: 1, version: "1.0.0", engineVersion: ">=0.1.0 <1.0.0" };
const SAMPLES: Record<string, unknown> = {
  good: { files: { "manifest.json": { ...M, id: "dragons", name: "Dragons", dependencies: { standard: "^1.0.0" } }, "pieces/dragon.json": { schemaVersion: 1, id: "dragons:piece/dragon", name: "Dragon", symbol: "D", materialValue: 8, movementRules: [{ id: "j", type: "leap", vectors: [[1, 2]], symmetry: "rotate8", destination: { empty: true, enemy: true }, capture: "destination" }] }, "gamemodes/g.json": { schemaVersion: 1, id: "dragons:gamemode/g", name: "G", extends: "standard:gamemode/classic" } } },
  badSchema: { files: { "manifest.json": { ...M, id: "bad", name: "Bad", dependencies: { standard: "^1.0.0" } }, "pieces/x.json": { schemaVersion: 1, id: "bad:piece/x", name: "X", movementRules: [{ id: "j", type: "leap", vectors: [[1, 2]], symmetry: "all8" }] } } },
  badExpr: { files: { "manifest.json": { ...M, id: "bad2", name: "Bad", dependencies: { standard: "^1.0.0" } }, "triggers/t.json": { schemaVersion: 1, id: "bad2:trigger/t", name: "T", event: "piece.captured", actions: [{ type: "showMessage", text: { op: "concatenate", args: ["$nobody"] } }] } } },
  missingDep: { files: { "manifest.json": { ...M, id: "bad3", name: "Bad" }, "gamemodes/g.json": { schemaVersion: 1, id: "bad3:gamemode/g", name: "G", extends: "standard:gamemode/classic" } } },
  usesCustom: { files: { "manifest.json": { ...M, id: "fans", name: "Fans", dependencies: { standard: "^1.0.0", dragons: "^1.0.0" } }, "gamemodes/g.json": { schemaVersion: 1, id: "fans:gamemode/g", name: "G", extends: "dragons:gamemode/g" } } },
};

describe("AI-authoring kit", async () => {
  const rt = await runtime();
  const k = buildKnowledge(rt.registries, rt.content.registry!, { packs: (_id, b) => b });

  it("the shipped reference is the current generation (run `npm run ai:kit` after changes)", () => {
    expect(readFileSync(path.join("docs/ai", REFERENCE_FILE), "utf8")).toBe(renderReference(k));
    expect(readFileSync(path.join("docs/ai", INSTRUCTIONS_FILE), "utf8")).toBe(makeKit(k, '"__MC_EXTRA_PACKS__""__MC_INFO__"')[INSTRUCTIONS_FILE]);
    expect(APP_VERSION).toBe(JSON.parse(readFileSync("package.json", "utf8")).version);
  });

  it("describes every kind, primitive, condition, operator, binding context and event of the app", () => {
    const ref = renderReference(k);
    const reg = rt.registries;
    for (const kind of k.kinds) expect(ref).toContain(`\`${kind.kind}\` — `);
    for (const c of reg.extensions.categories()) for (const p of reg.extensions.primitiveTypes(c)) expect(ref, `${c} ${p.type}`).toContain(`#### \`${p.type}\``);
    for (const c of reg.conditions.list()) expect(ref).toContain(`#### \`${c.type}\``);
    for (const o of reg.operators.list().filter((x) => !x.deprecated)) expect(ref, o.op).toContain(`**\`${o.op}\`**`);
    for (const c of reg.extensions.contextList()) expect(ref).toContain(`| \`${c.name}\` |`);
    for (const e of reg.events.list()) expect(ref).toContain(`\`${e.type}\``);
    for (const p of rt.content.registry!.packs.values()) if (p.builtin) expect(ref).toContain(`### Pack \`${p.id}\``);
  });

  it("picks up new registry entries automatically (no hand-written list to update)", () => {
    const reg = createRegistries();
    reg.operators.register({ op: "zz_test_op", category: "math", purity: "pure", description: "A test operator.", params: { x: { kind: "expr", type: T.number, required: true, description: "X." } }, result: () => T.number, evaluate: () => 1 });
    reg.extensions.registerPrimitive("action", { type: "zzTestAction", description: "A test action.", schema: { type: "object", properties: { type: { const: "zzTestAction" } } } });
    const k2 = buildKnowledge(reg, rt.content.registry!, { packs: (_id, b) => b });
    expect(k2.operators.some((o) => o.op === "zz_test_op" && o.returns === "number")).toBe(true);
    expect(renderReference(k2)).toContain("#### `zzTestAction`");
    expect(k2.fingerprint).not.toBe(k.fingerprint);
  });

  it("reports misplaced definitions (the \"abilitys/\" case) in the app, the editor's registry and the validator alike", async () => {
    const ability = { schemaVersion: 1, id: "duck:ability/place", name: "Place", extends: "challenges:ability/open_horse" };
    const piece = { schemaVersion: 1, id: "duck:piece/duck", name: "Duck", extends: "standard:piece/rook" };
    const bundle = { files: { "manifest.json": { ...M, id: "duck", name: "Duck", dependencies: { standard: "^1.0.0", challenges: "^1.0.0" } }, "abilitys/place.json": ability, "pieces/sub/duck.json": piece, "abilities/fly.json": { ...piece, id: "duck:piece/flyer" }, "root.json": { ...piece, id: "duck:piece/root" }, "abilities/deep/ok.json": { ...ability, id: "duck:ability/ok" } } };
    const r = await validatePacks([packFromBundle(bundle)], { builtin });
    const w = (code: string) => r.problems.filter((p) => p.code === code).map((p) => `${p.file}: ${p.message}`);
    expect(w("content.folder-unknown")).toEqual(['abilitys/place.json: "abilitys/" is not a content folder (did you mean "abilities/"?). This ability belongs in "abilities/" (subfolders inside it are fine).']);
    expect(w("content.folder-kind")[0]).toMatch(/^abilities\/fly\.json: This piece is stored in "abilities\/"/);
    expect(w("content.folder-missing")[0]).toMatch(/^root\.json/);
    expect(r.problems.filter((p) => p.file === "pieces/sub/duck.json" || p.file === "abilities/deep/ok.json")).toEqual([]); // nested folders are fine
    expect(r.valid).toBe(true); // warnings: it loads, as before…
    expect((await validatePacks([packFromBundle(bundle)], { builtin, strict: true })).valid).toBe(false); // …but --strict fails
  });

  it("reads packs from JSON bundles, plain zips (root or folders) and .mcpack archives, safely", async () => {
    const good = packFromBundle(SAMPLES.good);
    const enc = (files: Record<string, string>, prefix = "") => zipSync(Object.fromEntries(Object.entries(files).map(([f, t]) => [`${prefix}${f}`, strToU8(t)])));
    expect(readPackInput("p.zip", enc(good.files)).map((p) => p.id)).toEqual(["dragons"]);
    expect(readPackInput("p.zip", enc(good.files, "dragons/"))[0]!.files["pieces/dragon.json"]).toBeDefined();
    expect(readPackInput("p.mcpack", createArchive([good]))[0]!.id).toBe("dragons");
    expect(readPackInput("p.json", strToU8(JSON.stringify(SAMPLES.good)))[0]!.files["manifest.json"]).toContain('"dragons"');
    expect(() => readPackInput("p.json", strToU8(JSON.stringify({ files: { "../x.json": {} } })))).toThrow(/Unsafe/);
    expect(() => readPackInput("p.zip", enc({ "x.json": "{}" }))).toThrow(/manifest/);
    // A pack may not take a built-in pack's id.
    const clash = await validatePacks([{ id: "standard", files: { "manifest.json": JSON.stringify({ ...M, id: "standard", name: "X" }) } }], { builtin });
    expect(clash.valid).toBe(false);
  });

  it("the standalone validator gives the app's own verdicts", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "mc-kit-"));
    const custom = packFromBundle(SAMPLES.good);
    // As in the app: the custom pack is installed (loaded) when its reference is exported.
    const installed = await validatePacks([custom], { builtin });
    const kc = kitKnowledge(installed.runtime.registries, installed.registry, { customPacks: [custom] });
    const kit = makeKit(kc, (await buildValidatorSource()) as string, { customPacks: [custom] });
    expect(kit[REFERENCE_FILE]).toContain("### Pack `dragons`");
    writeFileSync(path.join(dir, VALIDATOR_FILE), kit[VALIDATOR_FILE]!);
    const plain = injectValidator((await buildValidatorSource()) as string, k);
    writeFileSync(path.join(dir, "plain.mjs"), plain);
    expect(kitZip(kit).length).toBeGreaterThan(1000);
    const run = (script: string, file: string) => {
      try {
        return { code: 0, out: JSON.parse(execFileSync(process.execPath, [path.join(dir, script), file, "--json"], { encoding: "utf8" })) };
      } catch (e) {
        return { code: (e as { status: number }).status, out: JSON.parse(String((e as { stdout: string }).stdout)) };
      }
    };
    for (const [name, bundle] of Object.entries(SAMPLES)) {
      const file = path.join(dir, `${name}.json`);
      writeFileSync(file, JSON.stringify(bundle));
      const app = await validatePacks([packFromBundle(bundle)], { builtin, ...(name === "usesCustom" ? { extra: [custom] } : {}) });
      const cli = run(name === "usesCustom" ? VALIDATOR_FILE : "plain.mjs", file);
      expect(cli.out.valid, name).toBe(app.valid);
      expect(cli.code, name).toBe(app.valid ? 0 : 1);
      expect(cli.out.problems.map((p: { code: string; pointer?: string }) => `${p.code}${p.pointer ?? ""}`).sort(), name).toEqual(app.problems.map((p) => `${p.code}${p.pointer ?? ""}`).sort());
      expect(cli.out.validator.fingerprint, name).toBe(name === "usesCustom" ? kc.fingerprint : k.fingerprint);
    }
    expect(run("plain.mjs", path.join(dir, "badExpr.json")).out.problems.some((p: { message: string }) => p.message.includes('Unknown operator "concatenate"'))).toBe(true);
    const misfiled = path.join(dir, "misfiled.json");
    writeFileSync(misfiled, JSON.stringify({ files: { "manifest.json": { ...M, id: "duck", name: "Duck", dependencies: { standard: "^1.0.0" } }, "abilitys/duck.json": { schemaVersion: 1, id: "duck:piece/duck", name: "Duck", extends: "standard:piece/rook" } } }));
    expect(run("plain.mjs", misfiled).out.problems.map((p: { code: string }) => p.code)).toEqual(["content.folder-unknown"]);
    let strict: { status: number; stdout: string } | null = null;
    try {
      execFileSync(process.execPath, [path.join(dir, "plain.mjs"), misfiled, "--strict"], { encoding: "utf8" });
    } catch (e) {
      strict = e as { status: number; stdout: string };
    }
    expect(strict?.status).toBe(1);
    expect(strict?.stdout).toContain('did you mean "abilities/"');
    // Without the custom pack embedded, the pack depending on it is not valid.
    expect(run("plain.mjs", path.join(dir, "usesCustom.json")).out.valid).toBe(false);
    expect(run(VALIDATOR_FILE, path.join(dir, "good.json")).out.valid).toBe(true);
  }, 120_000);
});
