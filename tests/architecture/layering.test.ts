/**
 * Enforces docs/ARCHITECTURE.md §2: modules import only from their own or lower layers, and the
 * engine core never imports the DOM, React, Electron or Node built-ins.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../../src");

const LAYER: Record<string, number> = {
  core: 0,
  content: 1,
  expressions: 1,
  state: 2,
  board: 2,
  variables: 2,
  movement: 3,
  conditions: 3,
  actions: 3,
  triggers: 3,
  events: 3,
  rules: 4,
  control: 4,
  clocks: 4,
  abilities: 4,
  effects: 4,
  engines: 5,
  persistence: 5,
  networking: 5,
  session: 5,
  runtime: 5,
  ui: 6,
  editor: 6,
  authoring: 6, // AI pack authoring: knowledge, reference, validation, assistant (used by the UI and the validator)
  platform: 7, // adapters: may import anything below; nothing below may import them
  cli: 8,
};
const CORE_MAX_LAYER = 5;
const FORBIDDEN_IN_CORE = [/^node:/, /^fs$/, /^path$/, /^react/, /^electron/, /^child_process$/];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(p) ? [p] : [];
  });
}

describe("architecture layering", () => {
  const all = files(SRC);
  it("every source folder has a declared layer", () => {
    const folders = new Set(all.map((f) => path.relative(SRC, f).split(path.sep)[0]!));
    for (const f of folders) expect(LAYER[f], `folder src/${f} has no layer`).toBeDefined();
  });

  it("no module imports from a higher layer; core layers import no platform APIs", () => {
    const violations: string[] = [];
    for (const file of all) {
      const rel = path.relative(SRC, file);
      const folder = rel.split(path.sep)[0]!;
      const layer = LAYER[folder]!;
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/(?:import|export)[^"']*?from\s+["']([^"']+)["']/g)) {
        const spec = m[1]!;
        if (spec.startsWith(".")) {
          const target = path.relative(SRC, path.resolve(path.dirname(file), spec)).split(path.sep)[0]!;
          const tl = LAYER[target];
          if (tl !== undefined && tl > layer) violations.push(`${rel} (L${layer}) imports ${spec} (src/${target}, L${tl})`);
        } else if (layer <= CORE_MAX_LAYER && FORBIDDEN_IN_CORE.some((r) => r.test(spec))) {
          violations.push(`${rel} (L${layer}) imports platform module "${spec}"`);
        }
      }
      if (layer <= CORE_MAX_LAYER && /\b(window|document|localStorage)\./.test(text)) violations.push(`${rel} uses DOM globals`);
      if (layer <= CORE_MAX_LAYER && /Math\.random\(/.test(text) && !rel.endsWith("rng.ts")) violations.push(`${rel} uses Math.random (use the seedable RNG)`);
    }
    expect(violations).toEqual([]);
  });
});
