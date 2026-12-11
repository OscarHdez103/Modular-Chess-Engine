/** Phase 6A: saves, autosave/continue, saved-games screen, undo/redo, comments, import/export. */
import { expect, test } from "@playwright/test";
import { clickMove, newGame, pieceOn } from "./helpers.js";

test("undo / redo and comments in a local game", async ({ page }) => {
  await newGame(page);
  await clickMove(page, "e2", "e4");
  await clickMove(page, "e7", "e5");
  await expect(page.getByTestId("undo")).toBeEnabled();
  await page.getByTestId("undo").click();
  await expect(pieceOn(page, "e7")).toHaveCount(1);
  await expect(page.getByTestId("move-list")).not.toContainText("e5");
  await page.getByTestId("redo").click();
  await expect(pieceOn(page, "e5")).toHaveCount(1);
  await expect(page.getByTestId("redo")).toBeDisabled();
  await page.getByTestId("annotate").click();
  await page.getByTestId("annotation-input").fill("Open game");
  await page.getByTestId("annotation-save").click();
  await expect(page.getByTestId("annotation")).toContainText("Open game");
});

test("named save, autosave → Continue, saved-games screen, export and delete", async ({ page }) => {
  await newGame(page);
  await clickMove(page, "d2", "d4");
  await clickMove(page, "d7", "d5");
  await page.getByTestId("save-game").click();
  await page.getByTestId("save-name").fill("My opening");
  await page.getByTestId("save-confirm").click();
  await expect(page.locator("body")).toContainText("Saved as");
  await clickMove(page, "c2", "c4");
  await page.waitForTimeout(900); // autosave debounce
  // Export downloads a game file.
  const dl = page.waitForEvent("download");
  await page.getByTestId("export-game").click();
  expect((await dl).suggestedFilename()).toMatch(/\.mcgame\.json$/);
  await page.getByTestId("game-exit").click();
  // The main menu offers to continue the autosaved game (after reloading the app, too).
  await page.reload();
  await expect(page.getByTestId("menu-continue")).toBeVisible();
  await page.getByTestId("menu-continue").click();
  await expect(pieceOn(page, "c4")).toHaveCount(1);
  await expect(page.getByTestId("move-list")).toContainText("c4");
  await clickMove(page, "e7", "e6");
  await expect(page.getByTestId("move-list")).toContainText("e6");
  await page.getByTestId("game-exit").click();
  // Saved games: the named save and the autosave.
  await page.getByTestId("menu-library").click();
  await expect(page.getByTestId("game-list")).toContainText("My opening");
  await page.getByTestId("library-filter-manual").click();
  await expect(page.getByTestId("game-list").locator("li")).toHaveCount(1);
  await page.getByTestId("game-open").click();
  await expect(pieceOn(page, "d5")).toHaveCount(1);
  await expect(pieceOn(page, "c4")).toHaveCount(0);
  await page.getByTestId("game-exit").click();
  await page.getByTestId("menu-library").click();
  await page.getByTestId("library-filter-manual").click();
  await page.locator("details.more summary").first().click();
  await page.getByTestId("game-delete").click();
  await page.getByTestId("game-delete-confirm").click();
  await expect(page.getByTestId("game-list")).toHaveCount(0);
});

test("importing a PGN with comments and replaying it", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-library").click();
  await expect(page.getByTestId("profile-card")).toBeVisible();
  await page.getByTestId("library-paste").click();
  await page.getByTestId("paste-text").fill('[White "Ann"]\n[Black "Bo"]\n\n1. f3 e5 2. g4 Qh4# {Fool\'s mate} 0-1');
  await page.getByTestId("paste-import").click();
  await expect(page.getByTestId("library-message")).toContainText("Imported");
  await page.getByTestId("library-filter-imported").click();
  await expect(page.getByTestId("game-list")).toContainText("Ann – Bo");
  await expect(page.getByTestId("game-result")).toContainText(/Black|0-1/);
  await page.getByTestId("game-open").click();
  await expect(page.getByTestId("move-list")).toContainText("Qh4#");
  await expect(page.getByTestId("annotation")).toContainText("Fool's mate");
  // Replaying does not add the game again.
  await page.waitForTimeout(800);
  await page.getByTestId("game-exit").click();
  await page.getByTestId("menu-library").click();
  await expect(page.getByTestId("game-list").locator("li")).toHaveCount(1);
  // The "⋯" menu opens above the other cards and closes when clicking elsewhere.
  await page.locator("details.more summary").first().click();
  await expect(page.getByTestId("game-delete")).toBeVisible();
  await page.getByTestId("library").click({ position: { x: 5, y: 5 } }).catch(() => page.mouse.click(5, 5));
  await expect(page.getByTestId("game-delete")).toBeHidden();
});
