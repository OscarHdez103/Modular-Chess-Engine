/**
 * Every screen, at common computer window sizes: no overlapping controls or texts, nothing cut
 * off at the sides (2026-12-22). Add new screens here.
 */
import { test, type Page } from "@playwright/test";
import { expectCleanLayout } from "./layout-check.js";

const SIZES = [
  { width: 1920, height: 1080 },
  { width: 1366, height: 768 },
  { width: 1280, height: 800 },
];

const typeMove = async (page: Page, m: string) => {
  await page.getByTestId("move-input").fill(m);
  await page.getByTestId("move-input").press("Enter");
};

async function menu(page: Page) {
  await page.goto("/");
  await page.getByTestId("main-menu").waitFor();
  await page.waitForFunction(() => !document.getElementById("splash"));
}

const back = async (page: Page) => {
  const b = page.getByRole("button", { name: /^(Back|Menu|‹|←)/ }).first();
  await b.click();
};

for (const size of SIZES) {
  test.describe(`${size.width}×${size.height}`, () => {
    test.use({ viewport: size });

    test("menu and simple screens", async ({ page }) => {
      test.setTimeout(120_000);
      await menu(page);
      await expectCleanLayout(page, "main menu");
      for (const [id, name] of [["menu-play", "play setup"], ["menu-analysis", "analysis board setup"], ["menu-library", "saved games"], ["menu-settings", "settings"], ["menu-packs", "content packs"], ["menu-profile", "profile"], ["menu-matches", "engine matches"], ["menu-docs", "docs"], ["menu-friends", "play with friends"]] as const) {
        await menu(page);
        await page.getByTestId(id).click();
        await page.waitForTimeout(400);
        await expectCleanLayout(page, name);
      }
    });

    test("a game, its review, the analysis board", async ({ page }) => {
      test.setTimeout(240_000);
      await menu(page);
      await page.getByTestId("menu-play").click();
      await page.getByTestId("setup-start").click();
      await page.getByTestId("board").waitFor();
      for (const m of ["e4", "e5", "Qh5", "Nc6", "Bc4", "Nf6"]) await typeMove(page, m);
      await expectCleanLayout(page, "live game");
      await typeMove(page, "Qxf7#");
      await page.getByRole("button", { name: "Review game" }).click();
      await page.waitForTimeout(6000);
      await page.getByTestId("move-list").getByRole("button", { name: /^Nf6/ }).click();
      await page.waitForTimeout(4000);
      await expectCleanLayout(page, "review");
      const more = page.getByTestId("explain-more");
      if (await more.count()) {
        await more.click();
        await expectCleanLayout(page, "review with details");
      }
      await page.getByRole("button", { name: "Back to menu" }).click();
      await page.getByTestId("menu-analysis").click();
      await page.getByTestId("pg-start").click();
      for (const m of ["e4", "e5", "Nf3"]) await typeMove(page, m);
      await page.getByTestId("move-list").or(page.getByTestId("study-view")).first().waitFor();
      await page.waitForTimeout(3000);
      await expectCleanLayout(page, "analysis board");
    });

    test("main menu with a game to continue", async ({ page }) => {
      test.setTimeout(120_000);
      await menu(page);
      await page.getByTestId("menu-play").click();
      await page.getByTestId("setup-start").click();
      await page.getByTestId("board").waitFor();
      for (const m of ["e4", "e5"]) await typeMove(page, m);
      await page.waitForTimeout(900); // autosave
      await page.getByTestId("game-exit").click();
      await page.getByTestId("menu-continue").waitFor();
      await expectCleanLayout(page, "main menu with continue");
    });

    test("editor", async ({ page }) => {
      test.setTimeout(120_000);
      await menu(page);
      await page.getByTestId("menu-editor").click();
      await page.waitForTimeout(1500);
      await expectCleanLayout(page, "editor");
      await page.locator("[data-pack='standard']").click({ button: "right" });
      await page.getByTestId("menu-pack-settings").click();
      await page.getByTestId("manifest-editor").waitFor();
      await page.waitForTimeout(300);
      await expectCleanLayout(page, "editor: pack manifest");
    });
  });
}
void back;

test("the layout check itself finds overlapping controls", async ({ page }) => {
  await page.setContent(`<div style="position:relative;height:100px"><button style="position:absolute;left:0;top:0;width:120px">One</button><button style="position:absolute;left:40px;top:4px;width:120px">Two</button></div>`);
  const { findLayoutProblems } = await import("./layout-check.js");
  const p = await findLayoutProblems(page);
  if (!p.overlaps.length) throw new Error("the overlap was not found");
});
