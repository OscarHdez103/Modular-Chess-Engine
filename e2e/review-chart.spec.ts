/** Startup screen and the review's evaluation chart (2026-12-18). */
import { expect, test, type Page } from "@playwright/test";
import { newGame } from "./helpers.js";

const OPERA = "e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#".split(" ");

async function reviewOpera(page: Page, desktop = false) {
  if (desktop) {
    await page.getByTestId("menu-play").click();
    await page.getByTestId("setup-start").click();
    await expect(page.getByTestId("board")).toBeVisible();
  } else await newGame(page);
  for (const m of OPERA) {
    await page.getByTestId("move-input").fill(m);
    await page.getByTestId("move-input").press("Enter");
  }
  await expect(page.getByTestId("status")).toContainText(/checkmate/i);
  await page.getByRole("button", { name: "Review game" }).click();
}
const plotAt = async (page: Page, f: number) => {
  const b = (await page.getByTestId("eval-chart-plot").boundingBox())!;
  return { x: b.x + b.width * f, y: b.y + b.height / 2 };
};

test("startup screen: shown before the app's code runs, reports real stages, then gives way to the menu", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __st: string[] };
    w.__st = [];
    document.addEventListener("DOMContentLoaded", () => {
      const el = document.getElementById("splash-stage")!;
      w.__st.push(el.textContent ?? "");
      new MutationObserver(() => w.__st.push(el.textContent ?? "")).observe(el, { childList: true, characterData: true, subtree: true });
    });
  });
  // Without any script the screen is already there (it is plain HTML).
  const bare = await page.context().newPage();
  await bare.route(/\.js$/, (r) => r.abort());
  await bare.goto("/");
  await expect(bare.locator("#splash")).toBeVisible();
  await expect(bare.locator("#splash-stage")).toHaveText("Starting…");
  await bare.close();
  await page.goto("/");
  await expect(page.getByTestId("main-menu")).toBeVisible();
  await expect(page.locator("#splash")).toHaveCount(0);
  const stages = await page.evaluate(() => (window as unknown as { __st: string[] }).__st);
  for (const s of ["Loading settings", "Reading content packs", "Validating content", "Restoring your profile", "Preparing the main menu"]) expect(stages.some((x) => x.startsWith(s))).toBe(true);
  expect(stages.some((x) => /Validating content… \d+ \/ \d+/.test(x))).toBe(true); // a measured count, not a percentage
  expect(stages.some((x) => /%/.test(x))).toBe(false);
});

test("a start without custom packs (recovery) says so and can restart normally", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("modular-chess.safe-start", "1"));
  await page.goto("/");
  await expect(page.getByTestId("main-menu")).toBeVisible();
  await expect(page.getByTestId("safe-start")).toContainText("safe mode");
});

test("review chart: fills in as positions are analysed, few markers, click/hover/keys navigate, stays in sync, variations leave it unchanged, collapsible", async ({ page }) => {
  test.setTimeout(240_000);
  await reviewOpera(page);
  const chart = page.getByTestId("eval-chart");
  await expect(chart).toBeVisible();
  await expect(chart).toHaveAttribute("data-mode", "two");
  await expect(chart).toHaveAttribute("data-total", "34");
  await expect.poll(async () => Number(await chart.getAttribute("data-done")), { timeout: 200_000 }).toBe(34);
  const moments = page.getByTestId("eval-chart-moment");
  await expect.poll(() => moments.count()).toBeGreaterThan(0);
  expect(await moments.count()).toBeLessThanOrEqual(5); // 33 moves: only what matters
  // Click: the board, the move list and the cursor go to that position.
  const cursor = page.getByTestId("eval-chart-cursor");
  let p = await plotAt(page, 0.003);
  await page.mouse.click(p.x, p.y);
  await expect(cursor).toHaveAttribute("data-index", "0");
  p = await plotAt(page, 10 / 33);
  await page.mouse.click(p.x, p.y);
  await expect(cursor).toHaveAttribute("data-index", "10");
  await expect(page.getByTestId("move-list").locator("li.cur")).toContainText("dxe5");
  // Hover: move, evaluation and quality.
  p = await plotAt(page, 20 / 33);
  await page.mouse.move(p.x, p.y);
  const tip = page.getByTestId("eval-chart-tip");
  await expect(tip).toContainText("10… cxb5");
  await expect(tip).toContainText(/[+−]\d+\.\d\d|M\d/);
  const before = await tip.textContent();
  // Keys: step through positions; the move list follows.
  await page.getByTestId("eval-chart-plot").focus();
  await page.keyboard.press("ArrowRight");
  await expect(cursor).toHaveAttribute("data-index", "11");
  await page.keyboard.press("End");
  await expect(cursor).toHaveAttribute("data-index", "33");
  // The move list drives the chart too.
  await page.getByTestId("move-list").locator("li button").nth(4).click();
  await expect(cursor).toHaveAttribute("data-index", "5");
  // A variation from there: the game's curve is unchanged, the cursor marks where it branches.
  await page.getByTestId("move-input").fill("h6"); // black to move after 3. d4
  await page.getByTestId("move-input").press("Enter");
  await expect(page.getByTestId("variation")).toBeVisible();
  await expect(cursor).toHaveAttribute("data-index", "5");
  await expect(chart).toHaveAttribute("data-done", "34");
  p = await plotAt(page, 20 / 33);
  await page.mouse.move(p.x, p.y);
  await expect(tip).toHaveText(before!);
  // Clicking the chart returns to the game.
  await page.mouse.click(p.x, p.y);
  await expect(page.getByTestId("variation")).toHaveCount(0);
  // Collapsible, remembered.
  await page.getByTestId("eval-chart-toggle").click();
  await expect(page.getByTestId("eval-chart-plot")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("modular-chess.review-chart"))).toBe("collapsed");
  await page.getByTestId("eval-chart-toggle").click();
  await expect(page.getByTestId("eval-chart-plot")).toBeVisible();
});

test("desktop: the startup screen and the review chart", async () => {
  test.skip(!!process.env.SKIP_ELECTRON, "Electron not requested");
  test.setTimeout(240_000);
  const { _electron: electron } = await import("@playwright/test");
  const root = process.cwd();
  const app = await electron.launch({ args: [root, "--no-sandbox"], env: { ...process.env, MODULAR_CHESS_ROOT: root } });
  try {
    const win = await app.firstWindow();
    await win.waitForLoadState("domcontentloaded");
    await expect(win.getByTestId("main-menu")).toBeVisible({ timeout: 30_000 });
    await expect(win.locator("#splash")).toHaveCount(0);
    await win.setViewportSize({ width: 1280, height: 820 });
    await reviewOpera(win, true);
    const chart = win.getByTestId("eval-chart");
    await expect.poll(async () => Number(await chart.getAttribute("data-done")), { timeout: 200_000 }).toBe(34);
    const b = (await win.getByTestId("eval-chart-plot").boundingBox())!;
    await win.mouse.click(b.x + b.width * (12 / 33), b.y + b.height / 2);
    await expect(win.getByTestId("eval-chart-cursor")).toHaveAttribute("data-index", "12");
    const b2 = (await win.getByTestId("eval-chart-plot").boundingBox())!; // the panel may have moved (a notice went away)
    await win.mouse.move(b2.x + b2.width * (24 / 33), b2.y + b2.height / 2, { steps: 3 });
    await expect(win.getByTestId("eval-chart-tip")).toContainText("12… Rd8");
    await win.screenshot({ path: "test-results/desktop-review-chart.png" });
  } finally {
    await app.close();
  }
});
