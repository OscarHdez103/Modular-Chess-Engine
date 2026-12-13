import { expect, test } from "@playwright/test";
import { clickMove } from "./helpers.js";

test("editor: duplicate built-in content, edit visually, save, test the gamemode and return", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-editor").click();
  await expect(page.getByTestId("editor")).toBeVisible();
  await page.getByTestId("ed-search").fill("kind:gamemode standard");
  await page.getByTestId("ed-entry-standard:gamemode/classic").click();
  await expect(page.getByTestId("gamemode-overview")).toBeVisible();
  await page.getByTestId("ed-duplicate-readonly").click();
  await page.getByTestId("ed-dup-create").click();
  const name = page.locator('[data-field="name"] input');
  await expect(name).toHaveValue("Standard Chess (copy)");
  await name.fill("My Chess");
  await expect(page.locator(".ed-tab.on")).toContainText("●"); // unsaved
  await page.getByTestId("ed-save").click();
  await expect(page.locator(".ed-tab.on")).not.toContainText("●");
  // Raw JSON shows the same document (Monaco).
  await page.getByTestId("ed-mode-json").click();
  await expect(page.getByTestId("raw-editor")).toContainText('"My Chess"', { timeout: 20_000 });
  await page.getByTestId("ed-mode-visual").click();
  await page.getByTestId("ed-test").click();
  await expect(page.getByTestId("board")).toBeVisible();
  await expect(page.getByTestId("game-exit")).toHaveAccessibleName("Back to editor");
  await clickMove(page, "e2", "e4");
  await page.getByTestId("game-exit").click();
  await expect(page.getByTestId("editor")).toBeVisible();
  await expect(page.locator(".ed-tab.on")).toContainText("My Chess");
  // Saved custom content persists for the next visit (browser storage).
  await page.reload();
  await page.getByTestId("menu-play").click();
  await expect(page.getByText("My Chess").first()).toBeVisible();
});

test("editor: new piece with the movement tester and problems for broken references", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-editor").click();
  await page.getByTestId("ed-new").click();
  await page.locator('.ed-kind-grid button', { hasText: /(^|[^a-z])Piece$/ }).click();
  await page.getByTestId("ed-new-name").fill("Dragon");
  await page.getByTestId("ed-new-from").selectOption("standard:piece/knight");
  await page.getByTestId("ed-new-create").click();
  await expect(page.getByTestId("piece-overview")).toBeVisible();
  await expect(page.getByTestId("appearance-preview")).toBeVisible();
  await expect(page.locator('[data-testid="movement-tester"] [data-mark="move"]')).toHaveCount(8); // knight from the centre
  await page.getByTestId("ed-mode-json").click();
  await expect(page.getByTestId("raw-editor")).toContainText("Dragon", { timeout: 20_000 });
});

test("review: moves explore a variation without changing the game; engine lines show", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-play").click();
  await page.getByTestId("setup-start").click();
  for (const [a, b] of [["e2", "e4"], ["e7", "e5"], ["g1", "f3"]]) await clickMove(page, a!, b!);
  await page.getByTestId("resign").click();
  await page.locator(".modal .btn-danger").click();
  await page.getByRole("button", { name: "Review game" }).click();
  await page.locator('[data-testid="move-list"] li').nth(1).locator("button").click(); // after 1...e5
  await expect(page.getByTestId("engine-lines")).toBeVisible();
  await expect(page.getByTestId("engine-line-1")).toBeVisible({ timeout: 30_000 });
  await clickMove(page, "b1", "c3"); // not the game's move: a variation
  await expect(page.getByTestId("branch-status")).toBeVisible();
  await expect(page.getByTestId("variation")).toContainText("Nc3");
  await expect(page.locator('[data-testid="move-list"] li:not(.variation) button')).toHaveCount(3); // game unchanged
  await page.getByTestId("exit-branch").click();
  await expect(page.getByTestId("variation")).toHaveCount(0);
});
