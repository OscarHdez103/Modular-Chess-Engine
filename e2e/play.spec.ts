import { expect, test } from "@playwright/test";
import { cellPoint, clickCell, clickMove, dragMove, newGame, pieceOn } from "./helpers.js";

test("main menu → play setup → full local game to checkmate", async ({ page }) => {
  await newGame(page);
  await clickMove(page, "f2", "f3");
  await dragMove(page, "e7", "e5");
  await clickMove(page, "g2", "g4");
  await clickMove(page, "d8", "h4");
  const dialog = page.getByTestId("result-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Black won");
  await expect(dialog).toContainText("checkmate");
  await expect(page.getByTestId("move-list")).toContainText("Qh4#");
});

test("legal-move indicators, selection switching and illegal drop returning the piece", async ({ page }) => {
  await newGame(page);
  await clickCell(page, "e2");
  await expect(page.locator("[data-target]")).toHaveCount(2);
  await clickCell(page, "g1"); // switch selection to another friendly piece
  await expect(page.locator("[data-target]")).toHaveCount(2);
  await dragMove(page, "e2", "e5"); // illegal drop
  await expect(pieceOn(page, "e2")).toHaveCount(1);
  await expect(pieceOn(page, "e5")).toHaveCount(0);
  await clickCell(page, "a6"); // cancel by clicking elsewhere
  await expect(page.locator("[data-target]")).toHaveCount(0);
});

test("castling by moving the king two squares", async ({ page }) => {
  await newGame(page, { fen: "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1" });
  await clickMove(page, "e1", "g1");
  await expect(pieceOn(page, "g1")).toHaveCount(1);
  await expect(pieceOn(page, "f1")).toHaveCount(1);
  await expect(page.getByTestId("move-list")).toContainText("O-O");
});

test("promotion popup and underpromotion", async ({ page }) => {
  await newGame(page, { fen: "4k3/1P6/8/8/8/8/8/4K3 w - - 0 1" });
  await clickMove(page, "b7", "b8");
  await expect(page.getByTestId("choice-dialog")).toBeVisible();
  await page.getByTestId("choice-standard:piece/knight").click();
  await expect(page.getByTestId("move-list")).toContainText("b8=N");
});

test("right-click annotations: arrows and square highlights, cleared by a left click", async ({ page }) => {
  await newGame(page);
  await dragMove(page, "e2", "e4", "right");
  await expect(page.locator('[data-arrow="e2-e4"]')).toHaveCount(1);
  const p = await cellPoint(page, "d5");
  await page.mouse.click(p.x, p.y, { button: "right" });
  await expect(page.locator('[data-cell="d5"] rect[fill="none"]')).toHaveCount(1);
  await page.keyboard.down("Shift");
  await dragMove(page, "g1", "f3", "right");
  await page.keyboard.up("Shift");
  await expect(page.locator("[data-arrow]")).toHaveCount(2);
  await clickCell(page, "a4");
  await expect(page.locator("[data-arrow]")).toHaveCount(0);
  await expect(pieceOn(page, "e2")).toHaveCount(1); // annotations never move pieces
});

test("keyboard: typed moves; arrow keys browse moves, never a board cursor", async ({ page }) => {
  await newGame(page);
  await page.getByTestId("move-input").fill("e4");
  await page.getByTestId("move-input").press("Enter");
  await expect(pieceOn(page, "e4")).toHaveCount(1);
  await page.getByTestId("move-input").fill("Ke2e3");
  await page.getByTestId("move-input").press("Enter");
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByTestId("move-input").fill("Nc6");
  await page.getByTestId("move-input").press("Enter");
  await expect(page.getByTestId("move-list")).toContainText("Nc6");
  // With the board focused the arrow keys step through the moves (the user asked for no cell cursor).
  await page.getByTestId("board").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("move-list").locator("li.cur")).toContainText("e4");
  await expect(page.locator('rect[stroke-dasharray="12 6"]')).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("move-list").locator("li.cur")).toContainText("Nc6");
});

test("clocks count down for the player to move", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-play").click();
  await page.getByRole("tab", { name: "Bullet" }).click();
  await page.getByTestId("clock-standard:clock/bullet_1_0").click();
  await page.getByTestId("setup-start").click();
  await page.waitForTimeout(1300);
  await expect(page.getByTestId("clock-white")).toContainText("1:00"); // clocks wait for the first move
  await clickMove(page, "e2", "e4");
  await expect(page.getByTestId("clock-white")).toContainText("0:59"); // first move costs 1 s
  await page.waitForTimeout(1300);
  await expect(page.getByTestId("clock-black")).not.toContainText("1:00");
  await expect(page.getByTestId("clock-white")).toContainText("0:59");
});

test("King Capture is playable: capturing the king wins", async ({ page }) => {
  await newGame(page, { gamemode: "examples:gamemode/king_capture" });
  await clickMove(page, "e2", "e3");
  await clickMove(page, "f7", "f6");
  await clickMove(page, "d1", "h5"); // "check" — but Black may ignore it
  await clickMove(page, "a7", "a6");
  await clickMove(page, "h5", "e8");
  await expect(page.getByTestId("result-dialog")).toContainText("White won");
});

test("draw offer accepted, resignation, history browsing and board flip", async ({ page }) => {
  await newGame(page);
  await clickMove(page, "e2", "e4");
  await clickMove(page, "e7", "e5");
  await page.getByRole("button", { name: "Previous move" }).click();
  await expect(pieceOn(page, "e5")).toHaveCount(0);
  await page.getByRole("button", { name: "Live position" }).click();
  await expect(pieceOn(page, "e5")).toHaveCount(1);
  const before = await cellPoint(page, "a1");
  await page.getByTestId("flip").click();
  await page.waitForTimeout(700); // board rotation animation
  const after = await cellPoint(page, "a1");
  expect(after.y).toBeLessThan(before.y);
  await page.getByTestId("offer-draw").click();
  await page.getByTestId("accept-draw").click();
  await expect(page.getByTestId("result-dialog")).toContainText("Draw");
});

test("settings persist across reloads", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-settings").click();
  await page.getByTestId("theme-standard:theme/brown").click();
  await page.getByTestId("settings-back").click();
  await page.reload();
  await page.getByTestId("menu-settings").click();
  await expect(page.getByTestId("theme-standard:theme/brown")).toHaveAttribute("aria-pressed", "true");
});

test("content packs screen lists the protected built-in packs", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-packs").click();
  await expect(page.getByTestId("packs")).toContainText("Standard Chess (required)");
  await expect(page.getByTestId("packs")).toContainText("(built-in)");
});

test("reserves, drops, ability buttons with targeting, effects and custom variables", async ({ page }) => {
  await newGame(page, { gamemode: "examples:gamemode/reserve_freeze" });
  await expect(page.getByTestId("player-white")).toContainText("Mana: 2 ✦");
  await clickMove(page, "e2", "e4");
  await clickMove(page, "d7", "d5");
  await clickMove(page, "e4", "d5"); // capture → white reserve gets a pawn
  const reserve = page.getByTestId("reserve-white-standard:piece/pawn");
  await expect(reserve).toBeVisible();
  // Black uses Freeze on the white pawn on d5.
  await page.getByTestId("ability-examples:ability/freeze").click();
  await expect(page.getByTestId("targeting")).toBeVisible();
  await clickCell(page, "d5"); // pick the target on the board
  await expect(page.getByTestId("player-black")).toContainText("Mana: 1 ✦");
  // White drops the reserve pawn on e5.
  await clickMove(page, "d5", "d6"); // frozen: no move happens
  await expect(pieceOn(page, "d5")).toHaveCount(1);
  await reserve.click();
  await clickCell(page, "e5");
  await expect(pieceOn(page, "e5")).toHaveCount(1);
  await expect(reserve).toHaveCount(0);
});

test("Chess960 is playable: generated back rank, legal moves from it", async ({ page }) => {
  await newGame(page, { gamemode: "examples:gamemode/chess960" });
  const kings = page.locator('[data-piece-cell$="1"]');
  await expect(kings).toHaveCount(8); // back rank filled by the generator
  await clickMove(page, "e2", "e4");
  await expect(pieceOn(page, "e4")).toHaveCount(1);
  await expect(page.getByTestId("move-list")).toContainText("e4");
});

test("inspect a piece by clicking it on the board", async ({ page }) => {
  await newGame(page);
  await clickCell(page, "d8"); // an opponent piece
  await expect(page.getByTestId("inspector")).toContainText("Queen");
  await expect(page.getByTestId("inspector")).toContainText("d8");
  await clickCell(page, "e4"); // empty square closes it
  await expect(page.getByTestId("inspector")).toHaveCount(0);
});

test("normal play fits the window without page scrolling", async ({ page }) => {
  for (const size of [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }, { width: 1024, height: 768 }]) {
    await page.setViewportSize(size);
    await newGame(page);
    for (const m of ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "O-O", "Nf6", "d3", "d6", "c3", "O-O", "h3", "h6"]) {
      await page.getByTestId("move-input").fill(m);
      await page.getByTestId("move-input").press("Enter");
    }
    const overflow = await page.evaluate(() => ({ x: document.documentElement.scrollWidth - innerWidth, y: document.documentElement.scrollHeight - innerHeight, app: (() => { const a = document.querySelector(".app")!; return a.scrollHeight - a.clientHeight; })() }));
    expect(overflow).toEqual({ x: 0, y: 0, app: 0 });
  }
});

test("premoves are not offered in local pass-and-play", async ({ page }) => {
  await newGame(page);
  await clickMove(page, "e2", "e4");
  await clickCell(page, "d2"); // White piece while Black is to move
  await expect(page.locator("[data-target]")).toHaveCount(0);
  await expect(page.getByTestId("cancel-premoves")).toHaveCount(0);
});

test("settings open from the game without losing it; tabs need no scrolling", async ({ page }) => {
  await newGame(page);
  await clickMove(page, "e2", "e4");
  await page.getByTestId("game-settings").click();
  for (const t of ["appearance", "board", "moves", "sound", "access", "system"]) {
    await page.getByTestId(`tab-${t}`).click();
    const fits = await page.getByTestId("settings").evaluate((el) => el.scrollHeight <= el.clientHeight + 1);
    expect(fits, t).toBe(true);
  }
  await page.getByTestId("tab-appearance").click();
  await page.getByTestId("theme-standard:theme/brown").click();
  await page.getByTestId("settings-back").click();
  await expect(pieceOn(page, "e4")).toHaveCount(1);
  await expect(page.getByTestId("move-list")).toContainText("e4");
});

test("move history follows the latest move and the reviewed move stays visible", async ({ page }) => {
  await newGame(page);
  const moves = "Nf3 Nf6 Ng1 Ng8 ".repeat(4).trim().split(" ");
  for (const m of [...moves, "Nc3", "Nc6", "Nb1", "Nb8", "Nc3", "Nc6"]) {
    await page.getByTestId("move-input").fill(m);
    await page.getByTestId("move-input").press("Enter");
    if (await page.getByTestId("result-dialog").count()) break;
  }
  const visible = async () => page.getByTestId("move-list").evaluate((list) => {
    const cur = list.querySelector("li.cur button") as HTMLElement | null;
    if (!cur) return false;
    const a = cur.getBoundingClientRect();
    const b = list.getBoundingClientRect();
    return a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
  });
  expect(await visible()).toBe(true);
  await page.getByRole("button", { name: "Review game" }).click().catch(() => undefined);
  await page.getByRole("button", { name: "First position" }).click();
  await page.getByRole("button", { name: "Next move" }).click();
  expect(await visible()).toBe(true);
});

test("new content packs appear and play without code changes", async ({ page }) => {
  const meta = (id: string, name: string) => ({ schemaVersion: 1, id, name, description: `${name} from a user pack`, author: "e2e", tags: ["custom"] });
  const files: Record<string, unknown> = {
    "mypack/manifest.json": { schemaVersion: 1, id: "mypack", name: "My pack", version: "1.0.0", author: "e2e", description: "test pack", engineVersion: ">=0.1.0 <1.0.0", dependencies: { standard: "^1.0.0" } },
    "mypack/assets/star.json": { ...meta("mypack:asset/star", "Star"), type: "svg", data: "<polygon points='50,8 61,38 94,38 67,58 77,90 50,70 23,90 33,58 6,38 39,38' fill='currentColor' stroke='var(--outline)' stroke-width='4'/>" },
    "mypack/pieces/star.json": { ...meta("mypack:piece/star", "Star"), symbol: "S", materialValue: 4, appearance: { asset: "mypack:asset/star" }, movementRules: [{ id: "step", type: "leap", vectors: [[1, 1], [0, 2]], symmetry: "rotate4" }] },
    "mypack/boards/small.json": { ...meta("mypack:board/small", "Small board with a hole"), topology: "grid", dimensions: { width: 6, height: 6 }, shape: { excludedCells: [[2, 2]] }, coordinateSystem: { type: "algebraic" } },
    "mypack/starting_boards/start.json": { ...meta("mypack:starting_board/start", "Stars"), board: "mypack:board/small", players: ["standard:player/white", "standard:player/black"], pieces: [
      { type: "standard:piece/king", owner: "white", cell: "a1" }, { type: "mypack:piece/star", owner: "white", cell: "d2" }, { type: "standard:piece/rook", owner: "white", cell: "f1" },
      { type: "standard:piece/king", owner: "black", cell: "f6" }, { type: "mypack:piece/star", owner: "black", cell: "c5" }, { type: "standard:piece/rook", owner: "black", cell: "e6" } ] },
    "mypack/clocks/two.json": { ...meta("mypack:clock/two", "2 | 1 Stars"), type: "fischer", initialSeconds: 120, incrementSeconds: 1, startOn: "firstAction", firstActionChargeSeconds: 1 },
    "mypack/themes/rose.json": { ...meta("mypack:theme/rose", "Rose"), board: { light: "#f7e1e6", dark: "#c0607a" } },
    "mypack/rulesets/star_rules.json": { ...meta("mypack:ruleset/star_rules", "Star rules"), rules: [{ key: "pts", type: "variables", variables: [{ key: "stars", scope: "player", type: "integer", default: 0 }] }] },
    "mypack/gamemodes/stars.json": { ...meta("mypack:gamemode/stars", "Star Duel"), players: ["standard:player/white", "standard:player/black"], startingBoards: ["mypack:starting_board/start"],
      rulesets: ["standard:ruleset/core", "standard:ruleset/royal_safety", "standard:ruleset/victory", "mypack:ruleset/star_rules"], control: "standard:control/alternating_turns", clocks: ["mypack:clock/two", "standard:clock/unlimited"], defaultClock: "mypack:clock/two",
      notation: "standard:notation/san", parameters: [{ key: "bonus", label: "Star bonus", type: "integer", default: 2, min: 0, max: 5 }],
      display: { variables: [{ scope: "player", key: "stars", label: "Stars", location: "playerBar" }] } },
  };
  const text = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, JSON.stringify(v)]));
  await page.goto("/");
  await page.evaluate((t) => localStorage.setItem("modular-chess.custom-content", JSON.stringify(t)), text);
  await page.reload();
  await page.getByTestId("menu-play").click();
  await page.getByTestId("mode-mypack:gamemode/stars").click();
  await expect(page.getByTestId("clock-mypack:clock/two")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Star bonus")).toBeVisible();
  await page.getByTestId("setup-start").click();
  await expect(page.getByTestId("board")).toBeVisible();
  await expect(page.locator('[data-cell="c3"]')).toHaveCount(0); // the hole is not drawn
  await expect(page.getByTestId("player-white")).toContainText("Stars: 0");
  await expect(page.locator('[data-piece-cell="d2"] polygon')).toHaveCount(1); // asset-based piece art
  await page.getByTestId("game-settings").click();
  await expect(page.getByTestId("theme-mypack:theme/rose")).toBeVisible();
  await page.getByTestId("settings-back").click();
  await clickCell(page, "d2");
  await expect(page.locator("[data-target]").first()).toBeVisible();
  await clickCell(page, "e3");
  await expect(pieceOn(page, "e3")).toHaveCount(1);
});
