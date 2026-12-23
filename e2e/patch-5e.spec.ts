/** Phase 5 patch 2: new-game browser, disabled packs in the editor, player regions and piece styles, bindings, examples. */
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

test("new game: search, categories and the visual starting-board selector", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-play").click();
  await page.getByTestId("mode-search").fill("explosive");
  await expect(page.getByTestId("mode-examples:gamemode/explosive")).toBeVisible();
  await expect(page.getByTestId("mode-standard:gamemode/classic")).toHaveCount(0);
  await page.getByTestId("mode-search").fill("");
  await page.getByTestId("mode-cat-Mechanics showcase").click();
  await expect(page.getByTestId("mode-examples:gamemode/reserve_freeze")).toBeVisible();
  await expect(page.getByTestId("mode-examples:gamemode/explosive")).toHaveCount(0);
  await page.getByTestId("mode-examples:gamemode/reserve_freeze").click();
  const card = page.locator('[data-testid^="board-"]').first();
  await expect(card).toBeVisible();
  await expect(card.locator("svg").first()).toBeVisible();
  await page.getByTestId("setup-start").click();
  await expect(page.getByTestId("board")).toBeVisible();
});

test("editing a switched-off pack: identifier shown, banner with Enable pack; Standard has no switch", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-packs").click();
  await expect(page.getByTestId("pack-toggle-standard")).toHaveCount(0);
  await page.getByTestId("pack-toggle-examples").evaluate((el) => (el as HTMLInputElement).click());
  // No other pack depends on Examples (Challenges is independent): no confirmation, Challenges stays on.
  await expect(page.getByTestId("pack-confirm-off")).toHaveCount(0);
  await expect(page.getByTestId("pack-row-examples")).toContainText("off");
  await expect(page.getByTestId("pack-row-challenges")).toContainText("on");
  await page.getByRole("button", { name: /back/i }).first().click();
  await page.getByTestId("menu-editor").click();
  const file = page.locator('[data-testid="ed-file-examples/actions/explode.json"] .ed-entry-main');
  await page.locator(".ed-pack .ed-pack-head", { hasText: "Examples" }).first().click();
  await page.locator('[data-folder="examples/actions"]').click();
  await file.click();
  await expect(page.getByTestId("ed-pack-disabled")).toBeVisible();
  await expect(page.locator(".ed-inspector")).toContainText("examples:action/explode");
  await page.getByTestId("ed-enable-pack").click();
  await expect(page.getByTestId("ed-pack-disabled")).toHaveCount(0);
});

test("player: regions with roles, cells and users; piece drawing style with live preview", async ({ page }) => {
  await openEditor(page);
  await openEntry(page, "kind:player red", "examples:player/red");
  const role = page.getByTestId("region-role-promotion");
  await expect(role).toContainText("red_promotion");
  await expect(role).toContainText("pawns");
  await expect(page.getByTestId("player-regions").locator(".ed-region-map")).toBeVisible();
  await expect(page.getByTestId("player-pieces-preview")).toContainText("White-piece drawing");
  await expect(page.getByTestId("piece-style-light")).toHaveAttribute("aria-checked", "true"); // examples:player/red uses the white-piece drawing
});

test("forEach `as` names are available inside the loop (examples:action/explode)", async ({ page }) => {
  await openEditor(page);
  await openEntry(page, "kind:action explode", "examples:action/explode");
  await expect(page.locator(".ed-doc")).toBeVisible();
  await expect(page.getByText(/is not available here/)).toHaveCount(0);
});

test("operation picker shows per-parameter examples and an every-parameter example", async ({ page }) => {
  await openEditor(page);
  await openEntry(page, "kind:expression pieces left", "examples:expression/pieces_left");
  await page.locator('button.ed-type-btn[aria-label="Operation"]', { hasText: "pieces" }).first().click();
  const detail = page.getByLabel("Details");
  await expect(detail).toContainText("e.g.");
  await expect(detail).toContainText("One player's pawns");
  await expect(detail).toContainText("With every parameter");
});

test("starting-board editor draws pieces with the owner's piece drawing style", async ({ page }) => {
  await openEditor(page);
  // examples:player/red uses pieceColors.style "light": the player preview's king …
  await openEntry(page, "kind:player red", "examples:player/red");
  await expect(page.getByTestId("piece-style-light")).toHaveAttribute("aria-checked", "true");
  const preview = await page.getByTestId("player-pieces-preview").locator(".ed-ppv-row").first().locator("svg").first().innerHTML();
  // … is drawn identically on a starting board.
  await openEntry(page, "kind:starting_board four player", "examples:starting_board/four_player_demo");
  const onBoard = await page.locator('[data-testid="position-editor"] [data-cell="h1"] svg[viewBox]:not([viewBox="0 0 100 100"])').innerHTML();
  expect(onBoard).toBe(preview);
});

test("player regions: any board can be chosen", async ({ page }) => {
  await openEditor(page);
  await openEntry(page, "kind:player white", "standard:player/white");
  const sel = page.getByTestId("regions-board");
  await expect(sel.locator("option")).not.toHaveCount(1);
  await sel.selectOption("examples:board/four_player_cross");
  await expect(page.getByTestId("region-role-promotion")).toContainText("rank_8");
  await expect(page.getByTestId("player-regions").locator(".ed-region-map rect").first()).toBeVisible();
});

test("nested blocks and their explanations stay inside the editor (no clipped text on the right)", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  await openEditor(page);
  await openEntry(page, "kind:action explode", "examples:action/explode");
  await expect(page.locator(".ed-xp-op").first()).toBeVisible();
  const clipped = await page.evaluate(() => {
    const v = document.querySelector(".ed-visual")!;
    const right = v.getBoundingClientRect().right;
    const out: string[] = [];
    for (const e of v.querySelectorAll<HTMLElement>("*")) {
      const b = e.getBoundingClientRect();
      if (b.width > 0 && b.right > right + 1) out.push(`${e.className}: ${e.textContent?.slice(0, 40)}`);
      if (e.scrollWidth > e.clientWidth + 2 && e.clientWidth > 0 && getComputedStyle(e).overflowX === "hidden") out.push(`clipped ${e.className}`);
    }
    return out;
  });
  expect(clipped).toEqual([]);
});
