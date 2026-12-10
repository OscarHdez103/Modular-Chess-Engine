import { expect, test } from "@playwright/test";

test("choosing the 'exactly' condition keeps the editor usable (no black screen)", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByTestId("menu-editor").click();
  await page.getByTestId("ed-new").click();
  await page.locator(".ed-kind-grid button", { hasText: /(^|\s|[^a-z])Condition$/ }).click();
  await page.getByTestId("ed-new-name").fill("Two of three");
  await page.getByTestId("ed-new-create").click();
  await page.getByTestId("condition-type").first().click();
  const list = page.getByRole("listbox", { name: "Condition type" });
  await list.getByPlaceholder("Search by name or what it does…").fill("exactly");
  await list.getByRole("option", { name: /^Exactly/ }).click();
  await expect(page.getByTestId("editor")).toBeVisible();
  await expect(page.getByTestId("ed-save")).toBeVisible();
  expect(errors).toEqual([]);
  // Configure: count 1 of two sub-conditions, save, reload, still there.
  const builder = page.locator(".ed-cond").first();
  await expect(builder).toContainText(/exactly/i);
  await expect(page.getByTestId("section-summary")).toContainText("exactly 1 of");
  await page.getByTestId("ed-save").click();
  // Reload: the saved definition is valid and opens again.
  await page.reload();
  await page.getByTestId("menu-editor").click();
  await page.getByTestId("ed-search").fill("Two of three");
  await page.getByTestId("ed-entry-my_content:condition/two_of_three").locator(".ed-entry-main").click();
  await expect(page.getByTestId("section-summary")).toContainText("exactly 1 of");
  await expect(page.getByTestId("ed-entry-my_content:condition/two_of_three")).not.toHaveClass(/invalid|error/);
  expect(errors).toEqual([]);
});
