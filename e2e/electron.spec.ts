import { _electron as electron, expect, test } from "@playwright/test";
import * as path from "node:path";

/** Desktop shell: the Electron window loads the bundled renderer and a game can be played. */
test("Electron app starts, shows the menu and plays a move against Stockfish", async () => {
  test.skip(process.env.SKIP_ELECTRON === "1", "Electron not available in this environment");
  const root = path.resolve(process.cwd());
  const app = await electron.launch({ args: [root, "--no-sandbox"], env: { ...process.env, MODULAR_CHESS_ROOT: root } });
  const win = await app.firstWindow();
  await expect(win.getByTestId("main-menu")).toBeVisible({ timeout: 30_000 });
  const desktop = await win.evaluate(() => typeof (globalThis as { modularChess?: unknown }).modularChess === "object");
  expect(desktop).toBe(true);
  await win.getByTestId("menu-play").click();
  await win.getByTestId("controller-black").selectOption("standard:bot_profile/stockfish");
  await win.getByTestId("setup-start").click();
  await win.getByTestId("move-input").fill("e4");
  await win.getByTestId("move-input").press("Enter");
  await expect(win.locator('[data-piece-cell="e4"]')).toHaveCount(1);
  // Stockfish (WebAssembly worker) answers inside the desktop shell too.
  await expect(win.getByTestId("move-list").locator("li button")).toHaveCount(2, { timeout: 30_000 });
  // Fairy-Stockfish (multi-threaded WebAssembly) in a translated custom variant.
  await win.getByTestId("game-exit").click();
  await win.getByTestId("menu-play").click();
  await win.getByTestId("mode-examples:gamemode/cannons_horses").click();
  await win.getByTestId("controller-black").selectOption("standard:bot_profile/fairy_stockfish");
  await win.getByTestId("setup-start").click();
  await win.getByTestId("move-input").fill("e4");
  await win.getByTestId("move-input").press("Enter");
  await expect(win.getByTestId("move-list").locator("li button")).toHaveCount(2, { timeout: 40_000 });
  await app.close();
});
