import { expect, test } from "@playwright/test";

test("editor: deep search finds text inside definitions and opens the match; packs can be hidden and shown", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-editor").click();
  await expect(page.getByTestId("editor")).toBeVisible();

  // Deep search (Ctrl+Shift+F): a value nested inside rule entries, not a name or id.
  await page.keyboard.press("Control+Shift+F");
  await page.getByTestId("ed-deep-input").fill("promotion_target");
  await expect(page.getByTestId("ed-deep-count")).toContainText(/\d+ match/);
  await expect(page.getByTestId("ed-deep")).toContainText("special_moves");
  await page.getByTestId("ed-deep-hit").first().click();
  await expect(page.getByTestId("ed-search-bar")).toBeVisible();
  await expect(page.getByTestId("ed-search-bar").locator("input").first()).toHaveValue("promotion_target");
  await page.screenshot({ path: "test-results/deep.png" });

  // Hide the examples pack: gone from the tree and from deep search; show it again.
  await expect(page.locator('[data-pack="examples"]')).toBeVisible();
  await page.locator(".ed-pack-row", { has: page.locator('[data-pack="examples"]') }).hover();
  await page.getByTestId("ed-pack-hide-examples").click();
  await expect(page.locator('[data-pack="examples"]')).toHaveCount(0);
  await page.getByTestId("ed-deep-input").fill("teleport");
  await expect(page.getByTestId("ed-deep")).not.toContainText("examples/");
  await page.getByTestId("ed-show-hidden").click();
  await expect(page.locator('[data-pack="examples"]')).toBeVisible();
  await page.getByTestId("ed-pack-hide-examples").click();
  await expect(page.locator(".ed-pack.hidden-pack")).toHaveCount(0);
});
