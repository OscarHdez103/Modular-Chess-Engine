import { expect, test } from "@playwright/test";
import { cellPoint, clickCell, clickMove, newGame, pieceOn } from "./helpers.js";

const moveCount = (page: import("@playwright/test").Page) => page.getByTestId("move-list").locator("li button");

test("reserve pieces: click or drag onto legal squares; reserve and board selections exclude each other", async ({ page }) => {
  await newGame(page, { gamemode: "examples:gamemode/reserve_freeze" });
  await clickMove(page, "e2", "e4");
  await clickMove(page, "d7", "d5");
  await clickMove(page, "e4", "d5"); // white gains a reserve pawn
  await clickMove(page, "a7", "a6");
  const reserve = page.getByTestId("reserve-white-standard:piece/pawn");
  await reserve.click();
  await expect(reserve).toHaveAttribute("aria-pressed", "true");
  const dropTargets = await page.locator("[data-target]").count();
  expect(dropTargets).toBeGreaterThan(10);
  await clickCell(page, "g1"); // selecting a board piece clears the reserve selection
  await expect(reserve).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("[data-target]")).toHaveCount(3); // Nf3, Nh3, Ne2
  await reserve.click(); // and selecting the reserve piece clears the board selection
  await expect(page.locator("[data-target]")).toHaveCount(dropTargets);
  await reserve.click(); // second click cancels
  await expect(page.locator("[data-target]")).toHaveCount(0);
  // Drag and drop from the reserve onto e5.
  const from = await reserve.boundingBox();
  const to = await cellPoint(page, "e5");
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y - 40, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 3 });
  await page.mouse.up();
  await expect(pieceOn(page, "e5")).toHaveCount(1);
  await expect(reserve).toHaveCount(0);
  await expect(page.getByTestId("move-list")).toContainText("@e5");
});

test("human versus the built-in engine", async ({ page }) => {
  await newGame(page, { bots: { black: "standard:bot_profile/builtin" } });
  await expect(page.getByTestId("bot-black")).toBeVisible();
  await clickMove(page, "e2", "e4");
  await expect(moveCount(page)).toHaveCount(2, { timeout: 40_000 });
  await clickCell(page, "d7"); // the bot's pieces cannot be moved by the human
  await expect(page.locator("[data-target]")).toHaveCount(0);
});

test("human versus Stockfish (WebAssembly)", async ({ page }) => {
  await newGame(page, { fen: "6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1", bots: { black: "standard:bot_profile/stockfish" } });
  // Stockfish (black) moves first from this position, then we mate.
  await expect(moveCount(page)).toHaveCount(1, { timeout: 20_000 });
  await expect(page.getByTestId("player-black")).toContainText("Stockfish");
});

test("engine versus engine plays on its own and can be paused", async ({ page }) => {
  await newGame(page, { bots: { white: "standard:bot_profile/random", black: "standard:bot_profile/builtin" } });
  await expect.poll(() => moveCount(page).count(), { timeout: 40_000 }).toBeGreaterThanOrEqual(4);
  await page.getByTestId("pause-bots").click();
  await page.waitForTimeout(500);
  const n = await moveCount(page).count();
  await page.waitForTimeout(1200);
  await expect(moveCount(page)).toHaveCount(n);
  await page.getByTestId("pause-bots").click();
  await expect.poll(() => moveCount(page).count(), { timeout: 40_000 }).toBeGreaterThan(n);
});

test("multiple premoves run against an engine", async ({ page }) => {
  await newGame(page, { bots: { black: "standard:bot_profile/stockfish" } });
  await clickMove(page, "e2", "e4");
  await clickMove(page, "d2", "d4"); // premove 1 (queued while the engine thinks)
  await clickMove(page, "g1", "f3"); // premove 2
  await expect.poll(() => moveCount(page).count(), { timeout: 40_000 }).toBeGreaterThanOrEqual(5);
  const sans = await moveCount(page).allTextContents();
  expect([sans[0], sans[2], sans[4]]).toEqual(["e4", "d4", "Nf3"]); // white's moves, in queue order
});

test("engines incompatible with a gamemode cannot be chosen", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-play").click();
  await page.getByTestId("mode-examples:gamemode/king_capture").click();
  const sel = page.getByTestId("controller-black");
  await expect(sel.locator('option[value="standard:bot_profile/stockfish"]')).toBeDisabled();
  await expect(sel.locator('option[value="standard:bot_profile/builtin"]')).toBeEnabled();
  await page.getByTestId("mode-standard:gamemode/classic").click();
  await expect(sel.locator('option[value="standard:bot_profile/stockfish"]')).toBeEnabled();
  // Abilities: Stockfish cannot play; Fairy-Stockfish only approximates (warned); the built-in engine knows every rule.
  await page.getByTestId("mode-examples:gamemode/reserve_freeze").click();
  await expect(sel.locator('option[value="standard:bot_profile/stockfish"]')).toBeDisabled();
  await expect(sel.locator('option[value="standard:bot_profile/fairy_stockfish"]')).toBeEnabled();
  await expect(sel.locator('option[value="standard:bot_profile/builtin"]')).toBeEnabled();
  await sel.selectOption("standard:bot_profile/fairy_stockfish");
  await expect(page.getByTestId("partial-black")).toContainText("Approximate");
});

test("bot strength: target Elo or maximum; generated names follow the controller, typed names stay", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-play").click();
  const name = page.getByTestId("name-black");
  await expect(name).toHaveValue("Black");
  await page.getByTestId("controller-black").selectOption("standard:bot_profile/stockfish");
  await expect(name).toHaveValue("Stockfish");
  await page.getByTestId("max-black").uncheck();
  await page.getByTestId("elo-black").fill("900");
  await expect(page.getByTestId("elo-kind-black")).toHaveText("estimated");
  await expect(name).toHaveValue("Stockfish"); // the Elo is shown next to the name in the game
  await page.getByTestId("elo-exact-black").fill("1837"); // exact values, beyond the 50-step slider
  await expect(page.getByTestId("elo-kind-black")).toHaveText("native");

  await page.getByTestId("elo-exact-black").fill("0");
  await expect(page.getByTestId("elo-black")).toHaveAttribute("step", "50");
  await page.getByTestId("controller-black").selectOption("standard:bot_profile/builtin");
  await expect(name).toHaveValue("Built-in engine");
  await page.getByTestId("controller-black").selectOption("human");
  await expect(name).toHaveValue("Black");
  await name.fill("Magnus");
  await page.getByTestId("controller-black").selectOption("standard:bot_profile/random");
  await expect(name).toHaveValue("Magnus");
  await page.getByTestId("controller-white").selectOption("standard:bot_profile/builtin");
  await page.getByTestId("max-white").uncheck();
  await page.getByTestId("elo-exact-white").fill("500");
  await expect(page.getByTestId("elo-kind-white")).toHaveText("estimated");
  await page.getByTestId("setup-start").click();
  await expect(page.getByTestId("player-black")).toContainText("Magnus");
  await expect(page.getByTestId("bot-strength-white")).toHaveText("(≈500)");
  await expect(page.getByTestId("bot-white")).toHaveAttribute("title", /≈ 500 Elo \(estimated\)/);
});

test("Fairy-Stockfish plays a custom-piece variant translated from JSON (Cannons & Horses)", async ({ page }) => {
  await newGame(page, { gamemode: "examples:gamemode/cannons_horses", bots: { black: "standard:bot_profile/fairy_stockfish" } });
  await clickMove(page, "e2", "e4");
  await expect(moveCount(page)).toHaveCount(2, { timeout: 40_000 });
});

test("assistance: hidden during live standard chess; analysis mode after the game follows the displayed position", async ({ page }) => {
  await newGame(page);
  await clickMove(page, "f2", "f3");
  await clickMove(page, "e7", "e5");
  await clickMove(page, "g2", "g4");
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("evaluation")).toHaveCount(0); // external assistance is off in live standard games
  await expect(page.locator("[data-quality]")).toHaveCount(0);
  await clickMove(page, "d8", "h4");
  await expect(page.getByTestId("status")).toContainText(/checkmate/i);
  await page.getByRole("button", { name: "Review game" }).click();
  // Analysis mode: always permitted. The bar sits left of the board; g4 is marked on the moved piece.
  await expect(page.getByTestId("evaluation")).toBeVisible();
  const bar = await page.getByTestId("evaluation").boundingBox();
  const board = await page.locator(".board-wrap svg").first().boundingBox();
  expect(bar!.x + bar!.width).toBeLessThanOrEqual(board!.x + 1);
  expect(bar!.height).toBeGreaterThan(board!.height * 0.9);
  await expect(page.locator('[data-quality="blunder"]')).toHaveCount(1, { timeout: 60_000 });
  await page.getByTestId("move-list").locator("li button").nth(2).click(); // position after g4
  await expect(page.locator('[data-quality-badge="blunder"][data-badge-cell="g4"]')).toHaveCount(1, { timeout: 30_000 });
  await expect(page.getByTestId("evaluation")).toHaveAttribute("data-eval", /-\d{3,}/, { timeout: 30_000 }); // black mates next
  // Display preferences still apply in analysis mode.
  await page.getByTestId("game-settings").click();
  await page.getByTestId("tab-moves").click();
  await page.locator("label.switch", { hasText: "Move-quality marks" }).click();
  await page.getByTestId("settings-back").click();
  await expect(page.locator("[data-quality]")).toHaveCount(0);
  await expect(page.locator("[data-quality-badge]")).toHaveCount(0);
});

test("a gamemode may permit live assistance (Cannons & Horses)", async ({ page }) => {
  await newGame(page, { gamemode: "examples:gamemode/cannons_horses" });
  await expect(page.getByTestId("evaluation")).toBeVisible();
  await expect(page.getByTestId("evaluation")).toHaveAttribute("data-eval", /-?\d+/, { timeout: 30_000 });
  // Best-move suggestions are permitted too: one arrow by default (Settings → Moves → Best-move arrows).
  await expect(page.locator('[data-suggestion][data-rank="1"]')).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator("[data-suggestion]")).toHaveCount(1);
});

test("challenge bots (second-best move) and engine-versus-engine playback controls", async ({ page }) => {
  await newGame(page, { bots: { white: "examples:bot_profile/second_best", black: "standard:bot_profile/random" } });
  await expect.poll(() => moveCount(page).count(), { timeout: 40_000 }).toBeGreaterThanOrEqual(2);
  await page.getByTestId("bot-speed").selectOption("2000");
  await page.getByTestId("pause-bots").click();
  await page.waitForTimeout(600);
  const n = await moveCount(page).count();
  await page.getByTestId("step-bots").click();
  await expect(moveCount(page)).toHaveCount(n + 1, { timeout: 30_000 });
  await page.waitForTimeout(2500);
  await expect(moveCount(page)).toHaveCount(n + 1); // still paused after one step
});

test("engine matches: a short batch with statistics", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-matches").click();
  await page.getByTestId("match-bot-0").selectOption("standard:bot_profile/random");
  await page.getByTestId("match-bot-1").selectOption("standard:bot_profile/random");
  await page.getByTestId("match-games").fill("2");
  await page.getByTestId("match-start").click();
  await expect(page.getByTestId("match-stats")).toContainText("Random mover", { timeout: 60_000 });
  await expect(page.locator(".match-log li")).toHaveCount(2, { timeout: 120_000 });
});

test("engine matches: watch the game being played, then review finished games", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-matches").click();
  await page.getByTestId("match-bot-0").selectOption("standard:bot_profile/random");
  await page.getByTestId("match-bot-1").selectOption("standard:bot_profile/random");
  await page.getByTestId("match-games").fill("2");
  await page.getByTestId("match-pace").selectOption("300"); // slow enough to follow
  await page.getByTestId("match-start").click();
  await page.getByTestId("match-watch").click();
  await expect(page.getByTestId("match-nav")).toContainText("live");
  await expect(page.getByTestId("board")).toBeVisible();
  const moves = page.getByTestId("move-list");
  await expect(moves).toContainText("1.", { timeout: 10_000 }); // moves appear while watching
  await page.getByTestId("match-pace").selectOption("0"); // speed up the rest
  await page.getByTestId("game-exit").click(); // back to the results view
  await expect(page.locator(".match-log li")).toHaveCount(2, { timeout: 120_000 });
  await page.getByTestId("match-review-0").click();
  await expect(page.getByTestId("match-nav")).toContainText("Game 1");
  await expect(page.getByTestId("match-nav")).not.toContainText("live");
  // Review uses the analysis engine; it can be switched from the automatic choice.
  const pick = page.getByTestId("analysis-engine");
  await expect(pick).toBeVisible({ timeout: 20_000 });
  await expect(pick.locator("option").first()).toContainText("Auto (");
  await pick.selectOption("standard:engine/generic");
  await expect(pick).toHaveValue("standard:engine/generic");
  await expect(page.getByTestId("engine-depth")).toBeVisible();
  await pick.selectOption("");
  await page.getByTestId("match-next").click();
  await expect(page.getByTestId("match-nav")).toContainText("Game 2");
  await page.getByTestId("game-exit").click();
  await expect(page.getByTestId("match-stats")).toBeVisible();
});
