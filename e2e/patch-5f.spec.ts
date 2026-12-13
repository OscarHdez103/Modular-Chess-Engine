/** Phase 5 patch 4: inheritance overrides, effect modifier options, test board choice, test-mode inspector, failure notices. */
import { expect, test, type Page } from "@playwright/test";

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

async function openEditor(page: Page) {
  await page.goto("/");
  await page.getByTestId("menu-editor").click();
  await expect(page.getByTestId("editor")).toBeVisible();
}
async function openEntry(page: Page, search: string, id: string) {
  await page.getByTestId("ed-search").fill(search);
  await page.getByTestId(`ed-entry-${id}`).locator(".ed-entry-main").click();
  await page.getByTestId("ed-search").fill("");
}
async function newInheriting(page: Page, kind: string, name: string, from: string) {
  await page.getByTestId("ed-new").click();
  await page.locator(".ed-kind-grid button", { hasText: new RegExp(`(^|\\s|[^a-z])${kind}$`) }).click();
  await page.getByTestId("ed-new-name").fill(name);
  await page.getByTestId("ed-new-from").selectOption(from);
  await page.getByTestId("ed-new-extend").check();
  await page.getByTestId("ed-new-create").click();
}
async function setJson(page: Page, json: unknown) {
  await page.getByTestId("ed-mode-json").click();
  const ed = page.locator(".monaco-editor").first();
  await expect(ed).toBeVisible({ timeout: 20_000 });
  await ed.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Delete");
  // Pasted (typing would trigger the editor's bracket auto-closing).
  await page.evaluate((t) => navigator.clipboard.writeText(t), JSON.stringify(json, null, 1));
  await page.keyboard.press("ControlOrMeta+V");
  // The paste is asynchronous: save only once the text is in (saving an empty document asks first).
  await expect(ed).toContainText('"schemaVersion"');
  await page.keyboard.press("ControlOrMeta+S");
  await page.getByTestId("ed-mode-visual").click();
}

test("inheriting a gamemode: inherited fields listed, tags removed; Test uses the chosen starting board", async ({ page }) => {
  await openEditor(page);
  await newInheriting(page, "Gamemode", "Holes test", "standard:gamemode/classic");
  const inh = page.getByTestId("inheritance");
  await expect(inh).toBeVisible();
  await expect(inh.getByTestId("inherit-tags")).toContainText("standard");
  await inh.getByTestId("inherit-remove-tags").click();
  await expect(inh.getByTestId("inherit-tags")).toContainText("removed");
  // Two starting boards: the second one is picked in the overview and tested.
  await setJson(page, { schemaVersion: 1, name: "Holes test", description: "", extends: "standard:gamemode/classic", tags: { $delete: true }, startingBoards: ["standard:starting_board/classic", "examples:starting_board/holes_demo"] });
  await expect(page.getByTestId("ed-test-board")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("ed-test-board").selectOption({ index: 1 });
  await expect(page.getByTestId("ed-test-overview")).toContainText("(");
  await page.getByTestId("ed-test-overview").click();
  await expect(page.getByTestId("board")).toBeVisible();
  await expect(page.locator('[data-piece-cell="e1"]')).toHaveCount(1);
  await expect(page.locator('[data-piece-cell="a2"]')).toHaveCount(0); // not the classic position
});

test("effect modifiers: each type's options are offered (materialValue: set, multiplier, delta)", async ({ page }) => {
  await openEditor(page);
  await openEntry(page, "kind:effect frozen", "examples:effect/frozen");
  const picker = page.locator('button.ed-type-btn[aria-label="modifier type"]').first();
  await expect(picker).toBeVisible();
  await picker.click();
  await page.getByRole("textbox", { name: /search/i }).last().fill("materialValue");
  await page.locator(".ed-pop-list [role=option]", { hasText: "materialValue" }).first().hover();
  const detail = page.getByLabel("Details");
  for (const k of ["set", "multiplier", "delta", "pieces"]) await expect(detail).toContainText(k);
});

test("test mode: a piece's value, modifiers, moves and every variable are shown", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-editor").click();
  await openEntry(page, "kind:gamemode classic", "standard:gamemode/classic");
  await page.getByTestId("ed-test-overview").click();
  await expect(page.getByTestId("dev-panel")).toBeVisible();
  await page.locator(".dev-list button", { hasText: "Queen" }).first().click();
  const value = page.getByTestId("dev-piece-value");
  await expect(value).toContainText("Material value");
  await expect(value).toContainText("9");
  await expect(page.getByTestId("dev-piece")).toContainText("All data (JSON)");
  await page.locator(".dev-sec summary", { hasText: "All variables" }).click();
  await expect(page.getByTestId("dev-all-vars")).toBeVisible();
});
