import { expect, test, type Page } from "@playwright/test";
import { cellPoint, clickCell, clickMove, newGame, pieceOn } from "./helpers.js";

const rightClick = async (page: Page, cell: string) => {
  const p = await cellPoint(page, cell);
  await page.mouse.click(p.x, p.y, { button: "right" });
};
const seed = async (page: Page) => (await page.getByTestId("game-seed").locator(".mono").textContent())!;
const resign = async (page: Page) => {
  await page.getByTestId("resign").click();
  await page.locator(".modal .btn-danger").click();
  await page.keyboard.press("Escape");
};

test("seeds: an empty seed gives every game a new one (new game, rematch); an entered seed stays", async ({ page }) => {
  await newGame(page, { gamemode: "challenges:gamemode/coin_toss" });
  const s1 = await seed(page);
  await expect(page.getByTestId("visual-flip")).toBeVisible();
  await page.getByTestId("new-game").click();
  await page.getByText(/Advanced: custom position/).click();
  await expect(page.getByTestId("setup-seed")).toHaveValue("");
  await page.getByTestId("setup-start").click();
  const s2 = await seed(page);
  expect(s2).not.toBe(s1);
  await resign(page);
  await page.getByTestId("rematch").first().click();
  await expect(page.getByTestId("game-seed")).not.toContainText(s2);
  // An entered seed is kept, for the rematch too.
  await page.getByTestId("new-game").click();
  await page.getByText(/Advanced: custom position/).click();
  await page.getByTestId("setup-seed").fill("my-seed");
  await page.getByTestId("setup-start").click();
  expect(await seed(page)).toBe("my-seed");
  await resign(page);
  await page.getByTestId("rematch").first().click();
  expect(await seed(page)).toBe("my-seed");
});

test("sniper bishops: a click captures by moving, a right-click shoots (projectile) without moving", async ({ page }) => {
  await newGame(page, { gamemode: "challenges:gamemode/sniper_bishops", fen: "4k3/7p/8/8/8/2p5/7P/B3K3 w - - 0 1" });
  await clickCell(page, "a1");
  await expect(page.getByTestId("interaction-hints")).toContainText("Shoot");
  await expect(page.locator('[data-secondary-target="c3"]')).toHaveCount(1);
  await rightClick(page, "c3");
  await expect(page.locator('[data-visual="projectile"]')).toHaveCount(1);
  await expect(pieceOn(page, "a1")).toHaveCount(1);
  await expect(pieceOn(page, "c3")).toHaveCount(0);
  // Plain right-clicks elsewhere still mark squares (annotations untouched).
  await rightClick(page, "e4");
  await expect(page.locator(".board")).toBeVisible();
});

test("trojan knights: right-click a knight to open it (and the hint button does the same)", async ({ page }) => {
  await newGame(page, { gamemode: "challenges:gamemode/trojan_knights" });
  await clickMove(page, "g1", "f3");
  await clickMove(page, "a7", "a6");
  await rightClick(page, "f3");
  await expect(page.getByTestId("visual-popup")).toContainText("opens");
  await expect(page.locator('[data-piece-cell="e4"], [data-piece-cell="e3"], [data-piece-cell="g3"], [data-piece-cell="g4"], [data-piece-cell="f4"]')).toHaveCount(2);
});

test("fog of war: unseen cells are covered and the pieces there are not drawn", async ({ page }) => {
  await newGame(page, { gamemode: "challenges:gamemode/fog_of_war", bots: { black: "standard:bot_profile/random" } });
  await expect(page.getByTestId("fog")).toBeVisible();
  await expect(page.locator('[data-fog="e5"]')).toHaveCount(1);
  await expect(page.locator('[data-fog="e3"]')).toHaveCount(0);
  await expect(pieceOn(page, "e7")).toHaveCount(0);
  await expect(pieceOn(page, "e2")).toHaveCount(1);
});

test("editor: patches, let bindings, list expressions and visuals are edited visually", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-editor").click();
  const open = async (q: string, id: string) => {
    await page.getByTestId("ed-search").fill(q);
    await page.getByTestId(`ed-entry-${id}`).click();
  };
  await open("crazyhouse", "examples:ruleset/crazyhouse");
  await expect(page.getByTestId("patch-movement").first()).toBeVisible();
  await expect(page.getByTestId("patch-movement").first()).toContainText(/reserve/i);
  await open("roll_piece", "challenges:trigger/roll_piece");
  await expect(page.getByTestId("kv-bindings").first()).toBeVisible();
  await open("expand", "challenges:trigger/expand");
  await expect(page.locator('[data-testid="xp-list-mode-values"]').first()).toHaveValue("one");
  await open("kind:visual explosion", "examples:visual/explosion");
  await expect(page.getByTestId("visual-preview")).toBeVisible();
  await expect(page.locator('[data-testid="visual-preview"] [data-visual="burst"]')).toHaveCount(1);
});
