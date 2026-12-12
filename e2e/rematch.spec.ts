import { expect, test } from "@playwright/test";

test("rematch after a game; random sides stays on, also when going back to the setup", async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto("/");
  await page.getByTestId("menu-play").click();
  await page.getByTestId("controller-black").selectOption("standard:bot_profile/random");
  await page.getByTestId("random-sides").check();
  await page.getByTestId("setup-start").click();
  await expect(page.getByTestId("rematch")).toHaveCount(0); // not during the game
  await page.getByTestId("resign").click();
  await page.locator(".modal .btn-danger").click();
  const rematch = page.getByTestId("result-rematch");
  await expect(rematch).toHaveText("Rematch (random sides)");
  // Each rematch draws sides again: over several rematches the bot plays both colours.
  const seen = new Set<string>();
  for (let i = 0; i < 8 && seen.size < 2; i++) {
    await page.getByTestId("result-rematch").click();
    await expect(page.getByTestId("board")).toBeVisible();
    seen.add((await page.getByTestId("bot-white").count()) ? "bot white" : "bot black");
    await page.getByTestId("resign").click();
    await page.locator(".modal .btn-danger").click();
  }
  expect(seen.size).toBe(2);
  await page.getByTestId("result-new-game").click();
  await expect(page.getByTestId("random-sides")).toBeChecked();
});
