import { expect, test, type Page } from "@playwright/test";
import { clickMove, newGame } from "./helpers.js";

/** Controls without an accessible name (text, aria-label, aria-labelledby, title or a label). */
async function unnamed(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("button, [role=button], input, select, textarea, a[href]")) {
      if (el.closest("[aria-hidden=true]") || el.offsetParent === null) continue;
      if ((el as HTMLInputElement).type === "hidden" || (el as HTMLInputElement).type === "file") continue;
      const label = el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("aria-labelledby") || (el as HTMLInputElement).labels?.[0]?.textContent || el.textContent || (el as HTMLInputElement).placeholder || "";
      if (!label.trim()) out.push(el.outerHTML.slice(0, 140));
    }
    return out;
  });
}
const overflowX = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test("every control on the main screens has an accessible name", async ({ page }) => {
  await page.goto("/");
  expect(await unnamed(page), "main menu").toEqual([]);
  await page.getByTestId("menu-play").click();
  expect(await unnamed(page), "game setup").toEqual([]);
  await page.getByTestId("setup-start").click();
  await clickMove(page, "e2", "e4");
  expect(await unnamed(page), "game").toEqual([]);
  await page.goto("/");
  await page.getByTestId("menu-settings").click();
  expect(await unnamed(page), "settings").toEqual([]);
  await page.goto("/");
  await page.getByTestId("menu-editor").click();
  await expect(page.getByTestId("editor")).toBeVisible();
  expect(await unnamed(page), "editor").toEqual([]);
});

test("phone-sized screens: no sideways scrolling on the menu, setup, game and settings", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  expect(await overflowX(page), "menu").toBeLessThanOrEqual(0);
  await page.getByTestId("menu-play").click();
  expect(await overflowX(page), "setup").toBeLessThanOrEqual(0);
  await page.getByTestId("setup-start").click();
  await expect(page.getByTestId("board")).toBeVisible();
  expect(await overflowX(page), "game").toBeLessThanOrEqual(0);
  // The board fits the width.
  const box = await page.getByTestId("board").boundingBox();
  expect(box!.width).toBeLessThanOrEqual(390);
  await page.goto("/");
  await page.getByTestId("menu-settings").click();
  expect(await overflowX(page), "settings").toBeLessThanOrEqual(0);
});

test("the board can be played with the keyboard alone", async ({ page }) => {
  await newGame(page);
  await page.getByTestId("move-input").fill("e4");
  await page.getByTestId("move-input").press("Enter");
  await expect(page.getByTestId("move-list")).toContainText("e4");
  // Board cells are announced with their contents.
  await expect(page.locator('[data-cell="e4"][role=gridcell]')).toHaveAttribute("aria-label", /e4 .*pawn/i);
});
