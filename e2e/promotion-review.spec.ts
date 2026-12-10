import { expect, test, type Page } from "@playwright/test";
import { clickMove, newGame } from "./helpers.js";

/** Promotes through the real board + choice dialog, continues, resigns, then reviews. */
async function promoteAndReview(page: Page, piece: string, gamemode?: string) {
  await newGame(page, gamemode ? { gamemode } : {});
  for (const [a, b] of [["a2", "a4"], ["b7", "b5"], ["a4", "b5"], ["a7", "a6"], ["b5", "a6"], ["g8", "f6"], ["a6", "a7"], ["e7", "e6"]]) await clickMove(page, a!, b!);
  await clickMove(page, "a7", "b8");
  await expect(page.getByTestId("choice-dialog")).toBeVisible();
  await page.getByTestId(`choice-standard:piece/${piece}`).click();
  await expect(page.getByTestId("move-list")).toContainText(/axb8=/);
  for (const [a, b] of [["f8", "c5"], ["e2", "e3"], ["e8", "g8"]]) await clickMove(page, a!, b!);
  await page.getByTestId("resign").click();
  await page.getByRole("button", { name: "Resign" }).last().click();
  await page.keyboard.press("Escape");
  await page.getByTestId("analyse-game").click();
}

for (const [piece, gamemode] of [["queen", undefined], ["knight", undefined], ["queen", "examples:gamemode/explosive"]] as const) {
  test(`review after a ${piece} promotion${gamemode ? ` (${gamemode})` : ""}: every later position is analysed`, async ({ page }) => {
    await promoteAndReview(page, piece, gamemode);
    // Positions after the promotion (9 = after axb8, then 10, 11, 12).
    for (const i of [9, 10, 11, 12]) {
      await page.getByTestId("move-list").locator("li button").nth(i - 1).click();
      await expect(page.getByTestId("engine-line-1")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId("engine-lines")).not.toContainText("no evaluation");
    }
    await expect(page.getByTestId("evaluation")).toHaveAttribute("data-eval", /-?\d+/);
  });
}
