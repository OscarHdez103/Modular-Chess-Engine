import { expect, test } from "@playwright/test";
import { clickMove } from "./helpers.js";

test("Escape opens the settings; a pass-and-play game's clocks pause meanwhile; Escape closes it", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-play").click();
  await page.getByRole("tab", { name: "Bullet" }).click();
  await page.getByTestId("clock-standard:clock/bullet_1_0").click();
  await page.getByTestId("setup-start").click();
  await clickMove(page, "e2", "e4");
  await page.waitForTimeout(300);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  const before = await page.getByTestId("clock-black").textContent();
  await page.waitForTimeout(2200);
  expect(await page.getByTestId("clock-black").textContent()).toBe(before); // paused
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
  await page.waitForTimeout(1300);
  expect(await page.getByTestId("clock-black").textContent()).not.toBe(before); // running again
});

test("content packs can be switched off and on (remembered); Standard Chess stays on", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-packs").click();
  await expect(page.getByTestId("pack-toggle-standard")).toHaveCount(0);
  await expect(page.getByTestId("pack-required-standard")).toBeVisible();
  await page.getByTestId("pack-toggle-examples").evaluate((el) => (el as HTMLInputElement).click());
  // No other pack depends on Examples (Challenges is independent): no confirmation, Challenges stays on.
  await expect(page.getByTestId("pack-confirm-off")).toHaveCount(0);
  await expect(page.getByTestId("pack-row-examples")).toContainText("off");
  await expect(page.getByTestId("pack-row-challenges")).toContainText("on");
  await page.reload();
  await page.getByTestId("menu-packs").click();
  await expect(page.getByTestId("pack-toggle-examples")).not.toBeChecked();
  await page.getByTestId("pack-toggle-examples").evaluate((el) => (el as HTMLInputElement).click());
  await expect(page.getByTestId("pack-row-examples")).toContainText("on");
});

test("editor: Ctrl+F finds text inside collapsed sections; Ctrl+H replaces editable values only", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-editor").click();
  await page.getByTestId("ed-new").click();
  await page.locator(".ed-kind-grid button", { hasText: /(^|\s|[^a-z])Action$/ }).click();
  await page.getByTestId("ed-new-name").fill("Boom");
  await page.getByTestId("ed-new-from").selectOption("examples:action/explode");
  await page.getByTestId("ed-new-create").click();
  // Collapse the actions section, then search for text inside it.
  await page.getByTestId("section-actions").locator("header").click();
  await expect(page.getByTestId("section-actions").locator(".ed-card-body")).toHaveCount(0);
  await page.getByTestId("visual-editor").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+f");
  await page.getByTestId("ed-find").fill("Boom!");
  await expect(page.getByTestId("ed-find-count")).toHaveText("1 of 1");
  await expect(page.getByTestId("section-actions").locator(".ed-card-body")).toBeVisible(); // revealed
  await expect(page.locator(".ed-search-hit")).toBeVisible();
  // Replace.
  await page.keyboard.press("Control+h");
  await page.getByTestId("ed-replace").fill("Kaboom!");
  await page.getByTestId("ed-replace-all").click();
  await expect(page.getByTestId("ed-find-note")).toContainText("1 replaced");
  await expect(page.getByTestId("section-summary")).toContainText("Kaboom!");
  // Property names are found but never replaced.
  await page.getByTestId("ed-find").fill("diagonal");
  await expect(page.getByTestId("ed-find-count")).toHaveText("1 of 1");
  await expect(page.getByTestId("ed-replace-all")).toBeDisabled();
});

test("editor: Ctrl+F in JSON mode opens the code editor's find", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-editor").click();
  await page.getByTestId("ed-search").fill("kind:piece king");
  await page.getByTestId("ed-entry-standard:piece/king").locator(".ed-entry-main").click();
  await page.getByTestId("ed-mode-json").click();
  await expect(page.locator(".monaco-editor")).toBeVisible({ timeout: 20_000 }); // the code editor itself, not the fallback
  await page.getByTestId("ed-find-btn").click();
  await expect(page.locator(".monaco-editor .find-widget.visible")).toBeVisible();
});
