/** Editor audit fixes: values the simplified controls cannot show are never hidden. */
import { expect, test } from "@playwright/test";

test("a computed movement distance (expression) is shown and editable in the movement editor", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-editor").click();
  await page.getByTestId("ed-search").fill("leveling");
  await page.getByTestId("ed-entry-examples:piece/leveling_knight").locator(".ed-entry-main").click();
  const rule = page.getByTestId("rule-stride");
  await expect(rule).toContainText("computed");
  if (!(await rule.locator(".ed-rule-body").isVisible())) await rule.locator("header").click();
  await expect(rule.getByLabel("Maximum distance")).toHaveValue("computed");
  await expect(rule.getByTestId("max-steps")).toContainText(/range_with_level|range with level/i);
  await expect(rule.getByLabel("Minimum distance")).toHaveValue("fixed");
});
