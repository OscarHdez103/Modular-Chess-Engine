import { expect, test } from "@playwright/test";
import { clickMove, newGame, pieceOn } from "./helpers.js";

test("challenges: portal chess carries a piece through a portal; four-player chess starts with four armies", async ({ page }) => {
  await newGame(page, { gamemode: "challenges:gamemode/portal_chess", fen: "4k3/7p/8/8/8/8/7P/R3K3 w - - 0 1" });
  await clickMove(page, "a1", "a4");
  await expect(pieceOn(page, "h5")).toHaveCount(1);
  await expect(pieceOn(page, "a4")).toHaveCount(0);
  await newGame(page, { gamemode: "challenges:gamemode/four_player" });
  await expect(page.locator("[data-piece-cell]")).toHaveCount(64);
  await clickMove(page, "e2", "e4");
  await expect(page.getByTestId("move-list")).toContainText("e4");
});

test("crazyhouse: a captured promoted pawn is dropped back as a pawn", async ({ page }) => {
  await newGame(page, { gamemode: "examples:gamemode/crazyhouse", fen: "4k3/1P1n3p/8/8/8/8/7P/4K3 w - - 0 1" });
  await clickMove(page, "b7", "b8"); // promotes (queen by default or from the dialog)
  await page.getByTestId("choice-standard:piece/queen").click();
  await clickMove(page, "d7", "b8");
  // Black's reserve holds a pawn, not a queen.
  await expect(page.getByTestId("reserve-black-standard:piece/pawn")).toHaveCount(1);
  await expect(page.getByTestId("reserve-black-standard:piece/queen")).toHaveCount(0);
});

test("editor: an invalid definition can be kept as a draft", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-editor").click();
  await page.getByTestId("ed-search").fill("kind:gamemode standard");
  await page.getByTestId("ed-entry-standard:gamemode/classic").click();
  await page.getByTestId("ed-duplicate-readonly").click();
  await page.getByTestId("ed-dup-create").click();
  await expect(page.locator(".ed-tab.on")).not.toContainText("●"); // the copy is saved
  // Break it in the raw editor: an unknown control definition.
  await page.getByTestId("ed-mode-json").click();
  await expect(page.getByTestId("raw-editor")).toContainText("Standard Chess (copy)", { timeout: 20_000 });
  await page.getByTestId("raw-editor").locator(".view-lines").click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText('{ "schemaVersion": 1, "name": "Broken", "extends": "standard:gamemode/classic", "control": "standard:control/missing" }');
  await page.getByTestId("ed-save").click();
  await expect(page.getByRole("dialog", { name: "This definition has errors" })).toBeVisible();
  await page.getByTestId("save-draft").click();
  await expect(page.getByText("Kept as a draft")).toBeVisible();
});
