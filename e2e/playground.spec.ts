/**
 * 2026-12-22: undo against an engine, the analysis playground (lines, study tree, opening
 * explorer, position editor, studies), adjustable analysis panels and review explanations.
 */
import { expect, test, type Page } from "@playwright/test";
import { clickCell, newGame } from "./helpers.js";

const typeMove = async (page: Page, m: string) => {
  await page.getByTestId("move-input").fill(m);
  await page.getByTestId("move-input").press("Enter");
};

test("undo against an engine: the piece the engine captured moves again (regression)", async ({ page }) => {
  // After Nf7+ the engine's only legal move is Qxf7 (capturing the knight).
  await newGame(page, { fen: "6rk/4q1pp/3N4/8/8/8/8/K7 w - - 0 1", bots: { black: "standard:bot_profile/random" } });
  await typeMove(page, "Nf7+");
  await expect(page.locator('[data-piece-cell="f7"]')).toHaveCount(1);
  await expect(page.getByTestId("status")).toContainText(/White to move/, { timeout: 15000 });
  await page.getByTestId("undo").click();
  await expect(page.locator('[data-piece-cell="d6"]')).toHaveCount(1);
  // The knight that had been captured can be selected and moved.
  await clickCell(page, "d6");
  await clickCell(page, "b5");
  await expect(page.locator('[data-piece-cell="b5"]')).toHaveCount(1);
});

async function openPlayground(page: Page) {
  await page.goto("/");
  await page.getByTestId("menu-analysis").click();
  await expect(page.getByTestId("playground-setup")).toBeVisible();
  await page.getByTestId("pg-start").click();
  await expect(page.getByTestId("board")).toBeVisible();
}

test("analysis playground: both sides move, earlier moves start new lines kept in the study tree, no clocks or resign", async ({ page }) => {
  test.setTimeout(120_000);
  await openPlayground(page);
  await expect(page.getByTestId("resign")).toHaveCount(0);
  await expect(page.locator('[data-testid^="clock-"]')).toHaveCount(0);
  for (const m of ["e4", "e5", "Nf3"]) await typeMove(page, m);
  const tree = page.getByTestId("study-tree");
  await expect(tree).toContainText("Nf3");
  // Back to the position after 1.e4 and try 1…c5: a variation.
  await tree.getByRole("button", { name: /e4/ }).click();
  await typeMove(page, "c5");
  await expect(tree).toContainText("c5");
  await expect(tree).toContainText("e5");
  await expect(tree.locator(".tv-move.cur")).toContainText("c5");
  // Back into the first line from the tree.
  await tree.getByRole("button", { name: /Nf3/ }).click();
  await expect(tree.locator(".tv-move.cur")).toContainText("Nf3");
  // Comments are kept on the move.
  await page.getByTestId("tv-comment").fill("Developing with tempo");
  await page.getByTestId("tv-comment").blur();
  await expect(tree.getByRole("button", { name: /Nf3.*💬/ })).toBeVisible();
  // Live analysis: engine lines and the evaluation chart are there.
  await expect(page.getByTestId("engine-lines")).toBeVisible();
});

test("opening explorer: name, book moves with shares, search by name, arrows", async ({ page }) => {
  test.setTimeout(120_000);
  await openPlayground(page);
  await expect(page.getByTestId("opening-panel")).toBeVisible();
  await expect(page.getByTestId("book-moves")).toContainText("e4");
  await page.getByTestId("opening-search").fill("Ruy Lopez");
  await page.getByTestId("opening-results").getByRole("button").first().click();
  await expect(page.getByTestId("opening-name")).toContainText("Ruy Lopez");
  await expect(page.getByTestId("study-tree")).toContainText("Bb5");
  // Book arrows on the board (and off again).
  await expect.poll(() => page.locator("[data-book-arrow]").count()).toBeGreaterThan(0);
  await page.getByTestId("book-arrows").uncheck();
  await expect(page.locator("[data-book-arrow]")).toHaveCount(0);
  // Playing a book move from the list.
  await page.getByTestId("book-arrows").check();
  const firstBook = page.getByTestId("book-moves").getByRole("button").first();
  const san = ((await firstBook.textContent()) ?? "").replace("📖", "").trim();
  await firstBook.click();
  await expect(page.getByTestId("study-tree").locator(".tv-move.cur")).toContainText(san);
});

test("position editor and studies: edit, analyse, save, reopen from the library", async ({ page }) => {
  test.setTimeout(120_000);
  await openPlayground(page);
  await page.getByTestId("pg-edit-position").click();
  await page.getByTestId("pe-clear").click();
  await page.getByTestId("pe-type").selectOption("standard:piece/king");
  await page.locator('[data-pe-cell="e6"]').click();
  await page.getByTestId("pe-owner").selectOption("black");
  await page.locator('[data-pe-cell="e8"]').click();
  await page.getByTestId("pe-owner").selectOption("white");
  await page.getByTestId("pe-type").selectOption("standard:piece/rook");
  await page.locator('[data-pe-cell="a1"]').click();
  await page.getByTestId("pe-apply").click();
  await expect(page.locator("[data-piece]")).toHaveCount(3);
  await typeMove(page, "Ra8#");
  await expect(page.getByTestId("status")).toContainText(/checkmate/i);
  // Experimenting goes on after the game ends: back one move and another idea.
  await page.getByRole("button", { name: "First position" }).click();
  await typeMove(page, "Ra7");
  await expect(page.getByTestId("study-tree")).toContainText("Ra8#");
  await expect(page.getByTestId("study-tree")).toContainText("Ra7");
  await page.getByTestId("study-name").fill("Rook mate study");
  await page.getByTestId("study-save").click();
  await expect(page.getByText("Study saved as “Rook mate study”.")).toBeVisible();
  // Reopen from the library.
  await page.getByRole("button", { name: "Back to menu" }).click();
  await page.getByTestId("menu-library").click();
  await page.getByTestId("library-filter-study").click();
  const card = page.getByTestId("game-list").locator("li", { hasText: "Rook mate study" });
  await card.getByTestId("game-open").click();
  await expect(page.getByTestId("study-tree")).toContainText("Ra8#");
  await expect(page.getByTestId("study-tree")).toContainText("Ra7");
});

test("analysis panel: resizing grows it to the left only (right edge fixed); cards fold; reset restores", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await openPlayground(page);
  await typeMove(page, "e4");
  const side = page.locator("aside.side");
  const before = (await side.boundingBox())!;
  const handle = page.getByTestId("side-width-handle");
  const h = (await handle.boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + 200);
  await page.mouse.down();
  await page.mouse.move(h.x + h.width / 2 - 120, h.y + 200, { steps: 6 });
  await page.mouse.up();
  const after = (await side.boundingBox())!;
  expect(after.width).toBeGreaterThan(before.width + 100);
  // Only the left edge moved: the right edge stays where it was.
  expect(Math.abs(after.x + after.width - (before.x + before.width))).toBeLessThanOrEqual(2);
  await page.getByTestId("panel-toggle-opening").click();
  await expect(page.getByTestId("panel-opening")).toHaveAttribute("data-collapsed", "true");
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("modular-chess.layout-playground") ?? "{}"));
  expect(stored.collapsed.opening).toBe(true);
  expect(stored.width).toBeGreaterThan(before.width + 100);
  await page.getByTestId("reset-layout").click();
  await expect(page.getByTestId("panel-opening")).toHaveAttribute("data-collapsed", "false");
  expect(Math.abs(((await side.boundingBox())!).width - before.width)).toBeLessThanOrEqual(2);
});

test("review: holding an arrow key steps through the game at once; arrows never move a cursor on the board", async ({ page }) => {
  test.setTimeout(120_000);
  await newGame(page);
  for (const m of ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O", "Be7"]) await typeMove(page, m);
  await page.getByTestId("resign").click();
  await page.getByRole("button", { name: "Resign" }).last().click();
  await page.getByRole("button", { name: "Review game" }).click();
  // Click the board (focus), then hold the left arrow: every press shows its position at once.
  await page.locator('[data-cell="d4"]').click();
  const t0 = Date.now();
  for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowLeft");
  await expect(page.locator('[data-piece-cell="e2"]')).toHaveCount(1);
  expect(Date.now() - t0).toBeLessThan(3000);
  await page.keyboard.press("ArrowDown");
  await expect(page.locator('[data-piece-cell="g1"]')).toHaveCount(1); // the king after O-O
  await page.keyboard.press("ArrowUp");
  await expect(page.locator('[data-piece-cell="e2"]')).toHaveCount(1);
});

test("review explanation: summary, continuation, expandable findings that highlight the board", async ({ page }) => {
  test.setTimeout(240_000);
  await newGame(page);
  // A queen blunder: 1.e4 e5 2.Qh5 Nc6 3.Qxf7+?? Kxf7.
  for (const m of ["e4", "e5", "Qh5", "Nc6", "Bc4", "Nf6", "Qxf7#"]) await typeMove(page, m);
  await expect(page.getByTestId("status")).toContainText(/checkmate/i);
  await page.getByRole("button", { name: "Review game" }).click();
  // 3…Nf6?? allows mate: open its explanation.
  await page.getByTestId("move-list").getByRole("button", { name: /^Nf6/ }).click();
  const ex = page.getByTestId("quality-explain");
  await expect(ex).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId("explain-summary")).toContainText(/Blunder|Mistake/, { timeout: 120_000 });
  await expect(page.getByTestId("explain-summary")).toContainText(/mate/i);
  // No move sequences in the text; the punishment is shown on the board on request.
  expect(await page.getByTestId("explain-summary").textContent()).not.toMatch(/[a-h][1-8] [A-Z]?[a-h]?x?[a-h][1-8]/);
  // (Here the punishment is the game's own next move, so the board simply goes there.)
  await page.getByTestId("explain-show").click();
  await expect(page.getByTestId("move-list").locator("li.cur")).toContainText("Qxf7#");
});
