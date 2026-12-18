/** Phase 7B fixes, second round (2026-12-17). */
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import { expect, test, type Page } from "@playwright/test";
import { aiServer, fakeModelServer } from "./ai-helpers.js";

test("editor AI panel: hiding and showing it while the AI works keeps the request, its progress and the result (regression)", async ({ page }) => {
  const m = await fakeModelServer({ delayMs: 3000 });
  try {
    await page.goto("/");
    await page.getByTestId("menu-packs").click();
    await page.getByTestId("packs-ai").click();
    await aiServer(page, m.url);
    await page.getByTestId("ai-back").click();
    await page.getByTestId("packs-back").click();
    await page.getByTestId("menu-editor").click();
    await page.getByTestId("ed-ai-toggle").click();
    const panel = page.getByTestId("ed-ai");
    // A pack other than the panel's default.
    await panel.getByTestId("ed-ai-pack").selectOption("＋");
    await panel.getByLabel("New pack id").fill("wyverns");
    await panel.getByTestId("ai-prompt").fill("A dragon that jumps like a knight");
    await panel.getByTestId("ai-send").click();
    await expect(panel.getByTestId("ai-stage")).toBeVisible();
    // Hide the panel while the model works, then show it again.
    await page.getByTestId("ed-ai-toggle").click();
    await expect(panel).toBeHidden();
    await page.getByTestId("ed-ai-toggle").click();
    await expect(panel.getByText("A dragon that jumps like a knight")).toBeVisible();
    await expect(panel.getByTestId("ai-stage")).toBeVisible();
    await expect(panel.getByTestId("ai-cancel")).toBeVisible(); // still cancellable
    // The result arrives in the reopened panel; hiding again keeps it.
    await expect(panel.getByTestId("ai-proposal")).toHaveAttribute("data-valid", "1", { timeout: 30_000 });
    await page.getByTestId("ed-ai-toggle").click();
    await page.getByTestId("ed-ai-toggle").click();
    await expect(panel.getByTestId("ai-proposal")).toHaveCount(1);
    expect(m.requests.filter((r) => /jumps like a knight/.test(r)).length).toBeLessThanOrEqual(2); // plan + write, once
  } finally {
    m.server.close();
  }
});

/** Two custom packs in the browser's custom content (as if made earlier). */
async function seedPacks(page: Page) {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    const files: Record<string, string> = {};
    for (const id of ["alpha", "beta"]) {
      files[`${id}/manifest.json`] = JSON.stringify({ schemaVersion: 1, id, name: id === "alpha" ? "Alpha" : "Beta", version: "1.0.0", dependencies: { standard: "^1.0.0" } });
      files[`${id}/pieces/${id}_piece.json`] = JSON.stringify({ schemaVersion: 1, name: `${id} piece`, symbol: "Z", materialValue: 2, movementRules: [] });
    }
    localStorage.setItem("modular-chess.custom-content", JSON.stringify(files));
  });
}

test("editor panels hide and show again, keeping their contents and sizes; visibility persists; Reset layout restores everything", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-editor").click();
  const tree = page.locator(".ed-tree");
  await page.getByTestId("ed-search").fill("bishop");
  // Resize the tree, hide it (toolbar), show it again: same size, same search.
  const split = page.getByTestId("ed-split-tree");
  const b = (await split.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + 200);
  await page.mouse.down();
  await page.mouse.move(b.x + 90, b.y + 200, { steps: 5 });
  await page.mouse.up();
  const wide = (await tree.boundingBox())!.width;
  await page.getByTestId("ed-toggle-tree").click();
  await expect(tree).toBeHidden();
  await expect(page.getByTestId("ed-toggle-tree")).toHaveAttribute("aria-pressed", "false");
  await page.getByTestId("ed-toggle-tree").click();
  await expect(tree).toBeVisible();
  expect(Math.abs((await tree.boundingBox())!.width - wide)).toBeLessThan(3);
  await expect(page.getByTestId("ed-search")).toHaveValue("bishop");
  // Properties and the bottom panel hide from their own buttons; the document area takes the room.
  const mainBefore = (await page.locator(".ed-main").boundingBox())!.width;
  await page.getByTestId("ed-hide-side").click();
  await expect(page.locator(".ed-side")).toBeHidden();
  expect((await page.locator(".ed-main").boundingBox())!.width).toBeGreaterThan(mainBefore + 150);
  await page.getByTestId("ed-hide-bottom").click();
  await expect(page.locator(".ed-bottom")).toBeHidden();
  await page.getByTestId("ed-ai-toggle").click();
  await expect(page.getByTestId("ed-ai")).toBeVisible();
  // Kept between sessions.
  await page.reload();
  await page.getByTestId("menu-editor").click();
  await expect(page.locator(".ed-side")).toBeHidden();
  await expect(page.locator(".ed-bottom")).toBeHidden();
  await expect(page.getByTestId("ed-ai")).toBeVisible();
  expect(Math.abs((await page.locator(".ed-tree").boundingBox())!.width - wide)).toBeLessThan(3);
  // Validating shows the problems even when the bottom panel was hidden.
  await page.getByTestId("ed-validate").click();
  await expect(page.locator(".ed-bottom")).toBeVisible();
  // Reset layout: every panel back, automatic sizes, AI panel closed.
  await page.getByTestId("ed-reset-layout").click();
  await expect(page.locator(".ed-side")).toBeVisible();
  await expect(page.getByTestId("ed-ai")).toBeHidden();
  expect((await page.locator(".ed-tree").boundingBox())!.width).toBeLessThan(wide - 40);
  await expect(page.getByTestId("ed-reset-layout")).toBeDisabled();
});

test("pack exports live in the pack's context menu: shareable .mcpack, folder .zip and JSON bundle", async ({ page }) => {
  await seedPacks(page);
  await page.goto("/");
  await page.getByTestId("menu-editor").click();
  await expect(page.locator(".ed-tree-foot")).toHaveCount(0); // no permanent export buttons
  const menu = async (pack: string) => page.locator(`[data-pack="${pack}"]`).click({ button: "right" });
  await menu("alpha");
  await expect(page.getByTestId("tree-menu")).toContainText("For other players");
  let [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("menu-export-mcpack").click()]);
  expect(dl.suggestedFilename()).toBe("alpha.mcpack");
  expect(Object.keys(unzipSync(readFileSync(await dl.path())))).toContain("modular-chess-archive.json");
  await menu("alpha");
  [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("menu-export-zip").click()]);
  expect(dl.suggestedFilename()).toBe("alpha.zip");
  const zip = unzipSync(readFileSync(await dl.path()));
  expect(Object.keys(zip).sort()).toEqual(["alpha/manifest.json", "alpha/pieces/alpha_piece.json"]);
  await menu("alpha");
  [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("menu-export-json").click()]);
  expect(dl.suggestedFilename()).toBe("alpha.pack.json");
  expect(Object.keys(JSON.parse(readFileSync(await dl.path(), "utf8")) as object)).toContain("pieces/alpha_piece.json");
  // Built-in packs: copies (zip, JSON) yes; the shareable archive is not offered.
  await menu("standard");
  await expect(page.getByTestId("menu-export-mcpack")).toBeDisabled();
  await expect(page.getByTestId("menu-export-zip")).toBeEnabled();
  void strFromU8;
});

test("the editor AI panel's pack list leaves out packs hidden in the editor; hiding disables nothing", async ({ page }) => {
  const m = await fakeModelServer();
  try {
    await seedPacks(page);
    await page.goto("/");
    await page.getByTestId("menu-packs").click();
    await page.getByTestId("packs-ai").click();
    await aiServer(page, m.url);
    await page.getByTestId("ai-back").click();
    await page.getByTestId("packs-back").click();
    await page.getByTestId("menu-editor").click();
    await page.getByTestId("ed-ai-toggle").click();
    const select = page.getByTestId("ed-ai-pack");
    await expect(select.locator("option")).toContainText(["alpha", "beta"]);
    await page.getByTestId("ed-pack-hide-beta").click();
    await expect(select).not.toContainText("beta");
    await expect(select).toContainText("alpha");
    // Requests still work with a hidden pack around (it stays loaded: validation knows its definitions).
    await page.getByTestId("ed-ai").getByTestId("ai-prompt").fill("QUESTION: what is in beta?");
    await page.getByTestId("ed-ai").getByTestId("ai-send").click();
    await expect(page.getByTestId("ed-ai").getByTestId("ai-answer")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("ed-show-hidden").click();
    await page.getByTestId("ed-pack-hide-beta").click();
    await expect(select).toContainText("beta");
  } finally {
    m.server.close();
  }
});
