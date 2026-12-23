/**
 * 2026-12-22 (third request): an AI proposal with errors can be applied anyway and fixed in the
 * editor; its download imports into the editor; the AI settings return to the editor they were
 * opened from; the manifest has a visual editor (licence suggestions, version bumps, dependencies).
 */
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { aiServer, fakeModelServer } from "./ai-helpers.js";

test("AI proposal with errors: apply anyway, fix in the editor; 🧠 returns to the editor; the download imports", async ({ page }) => {
  const m = await fakeModelServer();
  try {
    await page.goto("/");
    await page.getByTestId("menu-packs").click();
    await page.getByTestId("packs-ai").click();
    await aiServer(page, m.url);
    await page.getByTestId("ai-new-id").fill("blobs");
    await page.getByTestId("ai-prompt").fill("BROKEN piece please");
    await page.getByTestId("ai-send").click();
    const prop = page.getByTestId("ai-proposal");
    await expect(prop).toHaveAttribute("data-valid", "0", { timeout: 30_000 });
    await expect(prop.getByTestId("ai-apply")).toBeDisabled();
    // The download is an importable bundle.
    const dl = page.waitForEvent("download");
    await prop.getByTestId("ai-download").click();
    const bundle = readFileSync(await (await dl).path()!, "utf8");
    expect(JSON.parse(bundle).files["manifest.json"].id).toBe("blobs");
    await prop.getByTestId("ai-apply-anyway").click();
    await expect(prop).toContainText("with errors");
    await prop.getByTestId("ai-open-editor").click();
    await expect(page.getByTestId("editor")).toBeVisible();
    await expect(page.locator(".ed-doc-head")).toContainText("Blob");
    await expect(page.locator(".ed-doc-head .status.err")).toBeVisible();
    // The AI panel's 🧠 opens the model settings; Back returns to the editor.
    await page.getByTestId("ed-ai-toggle").click();
    await page.getByTestId("ed-ai").getByTitle(/^Model:/).click();
    await expect(page.getByTestId("ai-tab-model")).toHaveAttribute("aria-selected", "true");
    await page.getByTestId("ai-back").click();
    await expect(page.getByTestId("editor")).toBeVisible();
    await expect(page.locator(".ed-doc-head")).toContainText("Blob");
    // Importing the downloaded bundle as another pack (renamed) keeps its errors to fix.
    const renamed = bundle.replace('"id": "blobs"', '"id": "blobs2"');
    await page.getByTestId("ed-import").setInputFiles({ name: "blobs.pack.json", mimeType: "application/json", buffer: Buffer.from(renamed) });
    await expect(page.locator("[data-pack='blobs2']")).toBeVisible();
    await expect(page.getByText(/Imported pack "blobs2": \d+ files? with errors/)).toBeVisible();
  } finally {
    m.server.close();
  }
});

test("manifest: visual editor with licence suggestions, version bumps and dependencies", async ({ page }) => {
  const m = await fakeModelServer();
  try {
    await page.goto("/");
    await page.getByTestId("menu-packs").click();
    await page.getByTestId("packs-ai").click();
    await aiServer(page, m.url);
    await page.getByTestId("ai-new-id").fill("dragons");
    await page.getByTestId("ai-prompt").fill("A dragon that jumps like a knight");
    await page.getByTestId("ai-send").click();
    await page.getByTestId("ai-apply").click();
    await page.getByTestId("ai-open-editor").click();
    await expect(page.getByTestId("editor")).toBeVisible();
    await page.locator("[data-pack='dragons']").click({ button: "right" });
    await page.getByTestId("menu-pack-settings").click();
    const ed = page.getByTestId("manifest-editor");
    await expect(ed).toBeVisible();
    await ed.getByTestId("mf-name").fill("Dragon pack");
    await ed.getByTestId("mf-license").fill("My own terms");
    await expect(ed.getByTestId("mf-license-help")).toContainText("Your own terms");
    await ed.getByRole("button", { name: "CC-BY-4.0" }).click();
    await expect(ed.getByTestId("mf-license")).toHaveValue("CC-BY-4.0");
    await ed.getByTestId("mf-bump-minor").click();
    await expect(ed.getByTestId("mf-version")).toHaveValue("1.1.0");
    await expect(ed.getByTestId("mf-status-standard")).toContainText("✓");
    await ed.getByTestId("mf-range-standard").fill("^9.0.0");
    await expect(ed.getByTestId("mf-status-standard")).toContainText("not in the range");
    await ed.getByTestId("mf-range-preset-standard").selectOption({ index: 1 });
    await expect(ed.getByTestId("mf-status-standard")).toContainText("✓");
    await ed.getByTestId("mf-add-dep").selectOption("examples");
    await ed.getByTestId("mf-add-dep-btn").click();
    await expect(ed.getByTestId("mf-dep-examples")).toBeVisible();
    await page.getByTestId("ed-mode-json").click();
    const raw = page.locator(".ed-raw");
    await expect(raw).toContainText('"license": "CC-BY-4.0"');
    await expect(raw).toContainText('"version": "1.1.0"');
    await expect(raw).toContainText('"examples": "^1.0.0"');
  } finally {
    m.server.close();
  }
});
