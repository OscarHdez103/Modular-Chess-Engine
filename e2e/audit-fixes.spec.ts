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

test("advanced pass-through options are shown and editable in the movement editor", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-editor").click();
  await page.getByTestId("ed-search").fill("spectre");
  await page.getByTestId("ed-entry-examples:piece/spectre").locator(".ed-entry-main").click();
  const rule = page.getByTestId("rule-drift");
  await expect(rule).toContainText("passes ≥1 ≤computed chosen pieces");
  if (!(await rule.locator(".ed-rule-body").isVisible())) await rule.locator("header").click();
  const pass = rule.getByTestId("pass-through");
  await expect(pass).toBeVisible();
  await expect(pass).toContainText("must pass at least");
  const values = await pass.locator("input, select").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value).join(" "));
  expect(values).toMatch(/charges/);
  await expect(pass).toContainText(/royal/);
});

test("a movement rule can override the piece's animation (with a preview)", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-editor").click();
  await page.getByTestId("ed-search").fill("teleporter");
  await page.getByTestId("ed-entry-examples:piece/teleporter").locator(".ed-entry-main").click();
  const rule = page.getByTestId("rule-blink");
  if (!(await rule.locator(".ed-rule-body").isVisible())) await rule.locator("header").click();
  await expect(rule.getByLabel("Animation style")).toHaveValue("fade");
  await expect(rule.getByLabel("Animation duration")).toHaveValue("300");
  await rule.getByTestId("animation-preview").click();
  const step = page.getByTestId("rule-step");
  if (!(await step.locator(".ed-rule-body").isVisible())) await step.locator("header").click();
  await expect(step.getByLabel("Animation style")).toHaveValue("");
});
