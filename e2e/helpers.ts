import { expect, type Page } from "@playwright/test";

export async function newGame(page: Page, opts: { gamemode?: string; fen?: string; bots?: Record<string, string> } = {}) {
  await page.goto("/");
  await page.getByTestId("menu-play").click();
  if (opts.gamemode) await page.getByTestId(`mode-${opts.gamemode}`).click();
  for (const [player, profile] of Object.entries(opts.bots ?? {})) await page.getByTestId(`controller-${player}`).selectOption(profile);
  if (opts.fen) {
    await page.getByText("Advanced: custom position (FEN), seed").click();
    await page.getByTestId("setup-fen").fill(opts.fen);
  }
  await page.getByTestId("setup-start").click();
  await expect(page.getByTestId("board")).toBeVisible();
}

/** Centre of a cell in page coordinates. */
export async function cellPoint(page: Page, cell: string): Promise<{ x: number; y: number }> {
  const box = await page.locator(`[data-cell="${cell}"] rect`).first().boundingBox();
  if (!box) throw new Error(`cell ${cell} not visible`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export async function clickCell(page: Page, cell: string) {
  const p = await cellPoint(page, cell);
  await page.mouse.click(p.x, p.y);
}

export async function clickMove(page: Page, from: string, to: string) {
  await clickCell(page, from);
  await clickCell(page, to);
}

export async function dragMove(page: Page, from: string, to: string, button: "left" | "right" = "left") {
  const a = await cellPoint(page, from);
  const b = await cellPoint(page, to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down({ button });
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up({ button });
}

export const pieceOn = (page: Page, cell: string) => page.locator(`[data-piece-cell="${cell}"]`);
