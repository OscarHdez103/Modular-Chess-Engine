/**
 * Guards against silently dropped requirements (user instruction + spec §42):
 *  - every requirement in PROJECT_SPEC.md is indexed and has an assessed status;
 *  - statuses were assessed against the current text;
 *  - "tested" claims point at existing evidence;
 *  - PROGRESS.md is regenerated from the current status.
 */
import { existsSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { parseSpec, type StatusEntry } from "../../tools/requirements-lib.js";
import { renderProgress } from "../../tools/progress-lib.js";

const root = path.resolve(__dirname, "../..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");

describe("requirement tracking", () => {
  const parsed = parseSpec(read("PROJECT_SPEC.md"));
  const indexed = JSON.parse(read("docs/requirements/requirements.json")) as ReturnType<typeof parseSpec>;
  const status = JSON.parse(read("docs/requirements/status.json")) as Record<string, StatusEntry>;

  it("the index matches PROJECT_SPEC.md (run `npm run req:index` after spec changes)", () => {
    expect(indexed.map((r) => [r.id, r.hash])).toEqual(parsed.map((r) => [r.id, r.hash]));
    expect(parsed.length).toBeGreaterThan(1500);
  });

  it("every requirement has a status assessed against its current text", () => {
    const missing = parsed.filter((r) => !status[r.id]).map((r) => r.id);
    const stale = parsed.filter((r) => status[r.id] && status[r.id]!.hash !== r.hash).map((r) => r.id);
    expect(missing).toEqual([]);
    expect(stale).toEqual([]);
    const orphans = Object.keys(status).filter((id) => !parsed.some((r) => r.id === id));
    expect(orphans).toEqual([]);
  });

  it("tested claims reference evidence that exists", () => {
    const bad: string[] = [];
    for (const [id, s] of Object.entries(status)) {
      if (s.status === "tested" && !s.evidence?.length && !s.note) bad.push(`${id}: no evidence`);
      for (const e of s.evidence ?? []) if (!existsSync(path.join(root, e))) bad.push(`${id}: ${e} missing`);
    }
    expect(bad).toEqual([]);
  });

  it("PROGRESS.md is up to date (run `npm run progress`)", () => {
    const expected = renderProgress(indexed, status, read("docs/progress/notes.md")) + "\n";
    expect(read("PROGRESS.md")).toBe(expected);
  });
});
