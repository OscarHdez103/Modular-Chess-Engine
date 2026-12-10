import { expect, test, type Page } from "@playwright/test";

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
async function newDefinition(page: Page, kind: string, name: string, from: string) {
  await page.getByTestId("ed-new").click();
  await page.locator(".ed-kind-grid button", { hasText: new RegExp(`(^|\\s|[^a-z])${kind}$`) }).click();
  await page.getByTestId("ed-new-name").fill(name);
  await page.getByTestId("ed-new-from").selectOption(from);
  await page.getByTestId("ed-new-create").click();
}

test("tabs: context menu, close others, drag to reorder, reveal in tree, scroll kept", async ({ page }) => {
  await openEditor(page);
  await openEntry(page, "kind:piece king", "standard:piece/king");
  await openEntry(page, "kind:gamemode classic", "standard:gamemode/classic");
  await openEntry(page, "kind:piece rook", "standard:piece/rook");
  const tabs = page.getByTestId("ed-tabs").locator(".ed-tab");
  await expect(tabs).toHaveCount(3);
  // Scroll the gamemode, switch away and back: the position is kept.
  await tabs.nth(1).locator("button").first().click();
  const visual = page.getByTestId("visual-editor");
  await visual.evaluate((el) => (el.scrollTop = 400));
  await tabs.nth(0).locator("button").first().click();
  await tabs.nth(1).locator("button").first().click();
  await expect.poll(() => visual.evaluate((el) => el.scrollTop)).toBeGreaterThan(300);
  // Drag the rook tab before the king tab.
  await tabs.nth(2).dragTo(tabs.nth(0));
  await expect(tabs.nth(0)).toHaveAttribute("data-key", "standard/pieces/rook.json");
  // Context menu.
  await tabs.nth(0).click({ button: "right" });
  await expect(page.getByTestId("tab-menu")).toBeVisible();
  await page.getByTestId("tab-reveal").click();
  await expect(page.locator('[data-tree-path="standard/pieces/rook.json"]')).toBeVisible();
  await tabs.nth(0).click({ button: "right" });
  await page.getByTestId("tab-close-others").click();
  await expect(tabs).toHaveCount(1);
  await tabs.nth(0).click({ button: "right" });
  await page.getByTestId("tab-close-all").click();
  await expect(tabs).toHaveCount(0);
});

test("logic: summaries, searchable type picker, expression builder with binding autocomplete, argument editor", async ({ page }) => {
  await openEditor(page);
  await newDefinition(page, "Trigger", "Victim watch", "examples:trigger/king_captured");
  await expect(page.getByTestId("section-summary")).toContainText("piece.captured");
  // The event payload is offered as bindings.
  await expect(page.getByTestId("trigger-flow")).toContainText("$capturedPiece");
  // Typing a name that does not exist suggests the right binding ($victim → $capturedPiece).
  const flow = page.getByTestId("trigger-flow");
  const input = flow.getByRole("textbox", { name: "Value or binding" }).first();
  await input.fill("$vic");
  await expect(page.getByRole("listbox", { name: "Bindings" })).toContainText("$capturedPiece");
  await page.getByRole("listbox", { name: "Bindings" }).getByRole("option").first().click();
  await expect(input).toHaveValue("$capturedPiece");
  await input.fill("$capturedPiece.");
  await expect(page.getByRole("listbox", { name: "Bindings" })).toContainText(".moveCount");
  await input.fill("$capturedPiece.royal");
  await page.keyboard.press("Escape");
  await expect(flow.locator(".ed-xp-type").first()).toHaveText("boolean");
  // Change the action with the searchable picker: search, see details, pick.
  await flow.getByTestId("type-picker-action").first().click();
  const picker = page.getByRole("listbox", { name: "action type" });
  await picker.getByPlaceholder("Search by name or what it does…").fill("extra turn");
  await expect(picker.getByLabel("Details")).toContainText("player");
  await picker.getByRole("option", { name: /Grant Extra Turn/ }).click();
  await expect(page.getByTestId("section-summary")).toContainText("extra turn");
  // Switch the action to call a reusable action: its parameters become argument rows.
  await flow.getByTestId("type-picker-action").first().click();
  await page.getByRole("listbox", { name: "action type" }).getByPlaceholder("Search by name or what it does…").fill("call");
  await page.getByRole("listbox", { name: "action type" }).getByRole("option", { name: /^Call/ }).click();
  await flow.locator(".ed-ref-btn").last().click();
  await page.getByRole("listbox", { name: "Choose action" }).getByPlaceholder(/Search/).fill("extra_turn");
  await page.getByRole("listbox", { name: "Choose action" }).getByRole("option").first().click();
  await expect(flow.getByTestId("args-editor")).toContainText("$player");
  // Popovers close when a dialog opens.
  await flow.getByTestId("type-picker-action").first().click();
  await expect(page.getByRole("listbox", { name: "action type" })).toBeVisible();
  await page.getByTestId("ed-new").click();
  await expect(page.getByRole("listbox", { name: "action type" })).toHaveCount(0);
});

test("expression operators and typed variables", async ({ page }) => {
  await openEditor(page);
  await newDefinition(page, "Expression", "Dice", "examples:expression/dice_roll");
  const body = page.locator('[data-op="randomInt"]').first();
  await expect(body).toBeVisible();
  await expect(body).toContainText("a random whole number from 1 to 6");
  await body.getByRole("button", { name: "Operation" }).click();
  const ops = page.getByRole("listbox", { name: "Operation" });
  await ops.getByRole("tab", { name: "Math" }).click();
  await ops.getByRole("option", { name: /^add/ }).click();
  await expect(page.locator('[data-op="add"]').first()).toBeVisible();
  await newDefinition(page, "Variable", "Mana", "");
  const decl = page.getByTestId("variable-decl");
  await decl.getByLabel("Variable key").fill("my mana");
  await expect(decl).toContainText("no spaces");
  await decl.getByLabel("Variable key").fill("mana");
  await decl.getByLabel("Variable type").selectOption("list");
  await expect(decl.getByLabel("List element type")).toBeVisible();
});

test("control: turn sequence editor; packs: rename from the tree", async ({ page }) => {
  await openEditor(page);
  await newDefinition(page, "Control", "Doubles", "standard:control/alternating_turns");
  const turns = page.getByTestId("turn-order");
  await turns.getByLabel("Add a player to the sequence").selectOption("white");
  await turns.getByLabel("Add a player to the sequence").selectOption("black");
  await turns.getByLabel("Add a player to the sequence").selectOption("black");
  await expect(page.getByTestId("turn-sequence").locator(".ed-chip")).toHaveCount(3);
  await expect(page.getByTestId("section-summary")).toContainText('["white", "black", "black"]'.replace(/"/g, '"'));
  await page.getByTestId("ed-save").click();
  await page.locator('[data-pack="my_content"]').click({ button: "right" });
  await page.getByTestId("menu-pack-rename").click();
  await page.getByTestId("pack-op-id").fill("doubles_pack");
  await page.getByTestId("pack-op-confirm").click();
  await expect(page.locator('[data-pack="doubles_pack"]')).toBeVisible();
  await page.getByTestId("ed-search").fill("Doubles");
  await expect(page.getByTestId("ed-entry-doubles_pack:control/doubles")).toBeVisible();
});

test("run last test: remembers the configuration and keeps unsaved edits", async ({ page }) => {
  await openEditor(page);
  await newDefinition(page, "Gamemode", "Edited chess", "standard:gamemode/classic");
  await page.locator('[data-testid="section-general"] [data-field="name"] input').fill("Edited chess 2");
  await page.getByTestId("ed-test").click();
  await expect(page.getByTestId("game-screen")).toBeVisible();
  await expect(page.getByTestId("game-screen")).toContainText("Edited chess 2");
  await page.getByRole("button", { name: "Back to editor" }).click();
  await expect(page.getByTestId("ed-test")).toContainText("Run last test");
  await expect(page.getByTestId("ed-test")).toContainText("Edited chess 2");
  await page.getByTestId("ed-test-menu").click();
  await expect(page.getByTestId("ed-test-recent")).toHaveCount(1);
  await page.getByTestId("ed-test-new").click();
  await page.getByTestId("ed-test-opponent").selectOption({ index: 1 });
  await page.getByTestId("ed-test-run").click();
  await expect(page.getByTestId("game-screen")).toBeVisible();
  await page.getByRole("button", { name: "Back to editor" }).click();
  // The new document is still unsaved (tests never save or discard edits).
  await expect(page.locator(".ed-tab .dot-dirty")).toHaveCount(1);
});
