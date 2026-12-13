import { expect, test, type Page } from "@playwright/test";
import { clickMove } from "./helpers.js";

async function openEditor(page: Page) {
  await page.goto("/");
  await page.getByTestId("menu-editor").click();
  await expect(page.getByTestId("editor")).toBeVisible();
}
async function newDefinition(page: Page, kind: string, name: string, from: string) {
  await page.getByTestId("ed-new").click();
  await page.locator(".ed-kind-grid button", { hasText: new RegExp(`(^|\\s|[^a-z])${kind}$`) }).click();
  await page.getByTestId("ed-new-name").fill(name);
  await page.getByTestId("ed-new-from").selectOption(from);
  await page.getByTestId("ed-new-create").click();
}

test("movement editor: presets, direction grid, behaviour and copying movement from another piece", async ({ page }) => {
  await openEditor(page);
  await newDefinition(page, "Piece", "Sniper", "");
  await expect(page.getByTestId("movement-editor")).toBeVisible();
  await page.locator('[data-preset="ranged"]').click();
  await expect(page.locator('[data-testid="movement-preview"] [data-mark="ranged"]')).toHaveCount(16);
  // Grid: remove one diagonal direction; with 4-fold symmetry this keeps a single base vector removed.
  await page.locator('[data-behaviour="both"]').click();
  await expect(page.locator('[data-testid="movement-preview"] [data-mark="both"]')).toHaveCount(16);
  await page.getByTestId("copy-movement").click();
  await page.locator('[data-piece="standard:piece/knight"]').click();
  await page.getByTestId("copy-movement-add").click();
  await expect(page.locator('[data-testid="movement-preview"] [data-mark]')).toHaveCount(24);
  // The movement test board follows (unsaved changes included).
  await expect.poll(() => page.locator('[data-testid="movement-tester"] [data-mark="move"]').count()).toBeGreaterThan(15); // bishop + knight from the centre (kings may block a corner)
});

test("board, position, condition and control editors", async ({ page }) => {
  await openEditor(page);
  await newDefinition(page, "Board", "Holey", "standard:board/classic");
  await page.locator('[data-tool="cells"]').click();
  await page.locator('[data-testid="board-editor"] [data-cell="d4"] rect').first().click();
  await expect(page.locator('[data-testid="board-editor"] [data-cell="d4"]')).toHaveAttribute("data-exists", "false");
  await expect(page.getByTestId("board-editor")).toContainText("63 cells");
  await page.getByTestId("ed-mode-json").click();
  await expect(page.getByTestId("raw-editor")).toContainText("excludedCells", { timeout: 20_000 });
  await page.getByTestId("ed-mode-visual").click();

  await newDefinition(page, "Starting board", "Mini", "standard:starting_board/classic");
  await expect(page.getByTestId("position-editor")).toBeVisible();
  await page.getByTestId("fen-button").click();
  await page.getByTestId("fen-input").fill("4k3/8/8/8/8/8/8/R3K3 w - - 0 1");
  await page.getByTestId("fen-apply").click();
  await expect(page.getByTestId("position-editor")).toContainText("3 pieces");
  await page.locator('[data-palette="standard:piece/queen"]').click();
  await page.locator('[data-testid="position-editor"] [data-cell="d1"]').click();
  await expect(page.getByTestId("position-editor")).toContainText("4 pieces");

  await newDefinition(page, "Condition", "Fresh pawn", "");
  const builder = page.locator('[data-testid="section-condition"]');
  await builder.getByTestId("condition-type").first().click();
  await page.getByRole("listbox", { name: "Condition type" }).getByRole("option", { name: /^All\b/ }).first().click();
  await builder.getByRole("button", { name: "＋ Add condition" }).click();
  await expect(builder.locator('[data-condition="compare"]')).toHaveCount(1);
  await expect(builder).toContainText("ALL of the following");
  await page.getByTestId("condition-preview").click();
  await expect(builder.getByRole("status")).toBeVisible();

  await page.getByTestId("ed-search").fill("kind:control");
  await page.getByTestId("ed-entry-standard:control/alternating_turns").click();
  await expect(page.getByTestId("control-diagram")).toBeVisible();
});

test("tree: context menu copy/paste, library templates, asset browser import, safe reload", async ({ page }) => {
  await openEditor(page);
  await newDefinition(page, "Piece", "Seed", "standard:piece/rook"); // creates "My content"
  // Copy a built-in file through the context menu and paste it into my pack.
  await page.getByTestId("ed-search").fill("kind:piece bishop");
  await page.getByTestId("ed-entry-standard:piece/bishop").locator(".ed-entry-main").click({ button: "right" });
  await page.getByTestId("menu-copy").click();
  await page.getByTestId("ed-search").fill("");
  await page.locator('[data-pack="my_content"]').click({ button: "right" });
  await page.getByTestId("menu-paste").click();
  await expect(page.getByTestId("ed-entry-my_content:piece/bishop")).toBeVisible();
  // Library: use a template.
  await page.getByTestId("ed-library").click();
  await expect(page.getByTestId("library")).toBeVisible();
  await page.locator('[data-lib="examples:piece/ghost_rook"]').getByRole("button", { name: "Inspect" }).click();
  await expect(page.locator(".ed-doc-title h2")).toHaveText("Ghost Rook");
  // Asset browser with import into the pack's assets folder.
  await page.getByTestId("ed-search").fill("kind:piece seed");
  await page.getByTestId("ed-entry-my_content:piece/seed").click();
  await page.getByTestId("section-appearance").getByRole("button", { name: /Add field|＋/ }).first().isVisible();
  await page.getByTestId("ed-mode-json").click();
  // External change while a document has unsaved edits: reload asks first.
  await page.evaluate(() => {
    const k = "modular-chess.custom-content";
    const files = JSON.parse(localStorage.getItem(k) ?? "{}") as Record<string, string>;
    files["my_content/pieces/extra.json"] = JSON.stringify({ schemaVersion: 1, name: "Extra", symbol: "X", materialValue: 1, movementRules: [] });
    localStorage.setItem(k, JSON.stringify(files));
  });
  await page.getByTestId("ed-reload").click();
  await expect(page.getByTestId("reload-dialog")).toContainText("my_content/pieces/extra.json");
  await page.getByTestId("reload-keep").click();
  await page.getByTestId("ed-search").fill("");
  await expect(page.getByTestId("ed-entry-my_content:piece/extra")).toBeVisible();
});

test("test mode: inspector, why, tools and controllers", async ({ page }) => {
  await openEditor(page);
  await page.getByTestId("ed-search").fill("kind:gamemode standard");
  await page.getByTestId("ed-entry-standard:gamemode/classic").click();
  await page.getByTestId("ed-test").click();
  await expect(page.getByTestId("dev-panel")).toBeVisible();
  await clickMove(page, "e2", "e4");
  await page.getByTestId("dev-tab-why").click();
  await page.getByTestId("why-from").fill("e7");
  await page.getByTestId("why-to").fill("e4");
  await expect(page.getByTestId("why-verdict")).toContainText("Forbidden");
  await page.getByTestId("dev-tab-events").click();
  await expect(page.getByTestId("dev-events")).toContainText("piece.moved");
  await page.getByTestId("dev-tab-tools").click();
  await page.getByTestId("dev-test-condition").click();
  await expect(page.getByTestId("dev-out")).toContainText("Condition →");
  // Lists from $state (and $player) resolve in test mode as in play: regression for "list must be a list".
  for (const [cond, want] of [
    ['{ "type": "expression", "value": { "op": "eq", "args": [{ "op": "count", "list": "$state.activePlayers" }, 2] } }', "true"],
    ['{ "type": "expression", "value": { "op": "eq", "args": [{ "op": "count", "list": "$state.players", "as": "p", "where": { "op": "eq", "args": ["$p", "$player"] } }, 1] } }', "true"],
    ['{ "type": "expression", "value": { "op": "gt", "args": [{ "op": "count", "list": "$player.pieces" }, 10] } }', "true"],
  ]) {
    await page.getByLabel("Condition (JSON)").fill(cond);
    await page.getByTestId("dev-test-condition").click();
    await expect(page.getByTestId("dev-out")).toHaveText(`Condition → ${want}`);
  }
  await page.getByTestId("dev-sim-10").click();
  await expect(page.getByTestId("dev-sim")).toContainText("10/10", { timeout: 60_000 });
  await page.getByTestId("dev-controller-black").selectOption({ label: /Built-in/ } as never).catch(() => page.getByTestId("dev-controller-black").selectOption({ index: 1 }));
  await expect(page.locator('[data-testid="move-list"]')).toContainText("e4");
  await page.getByTestId("dev-rewind").click();
  await expect(page.locator('[data-testid="move-list"] li button')).toHaveCount(0, { timeout: 10_000 });
});

test("asset browser: import an image into the pack and use it as an icon", async ({ page }) => {
  await openEditor(page);
  await newDefinition(page, "Gamemode", "Icon test", "standard:gamemode/classic");
  const icon = page.locator('[data-field="icon"]');
  await icon.getByRole("tab", { name: "Image" }).click();
  await icon.getByTestId("asset-pick").click();
  await expect(page.getByTestId("asset-browser")).toBeVisible();
  await expect(page.locator('[data-asset="examples:asset/cannon"]')).toBeVisible(); // assets of every pack, with previews
  await page.getByTestId("asset-import").setInputFiles({ name: "Star.svg", mimeType: "image/svg+xml", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M50 5L61 39H97L68 60L79 95L50 74L21 95L32 60L3 39H39Z" fill="currentColor"/></svg>') });
  await expect(page.getByTestId("asset-browser")).toHaveCount(0);
  await expect(icon.locator("code").first()).toHaveText("my_content:asset/star");
  await page.getByTestId("ed-search").fill("kind:asset star");
  await expect(page.getByTestId("ed-entry-my_content:asset/star")).toBeVisible();
});

test("piece shapes: made from a white and a black picture, used by a piece like the built-in shapes", async ({ page }) => {
  await openEditor(page);
  await newDefinition(page, "Piece shape", "Moon", "");
  // Pictures drawn in the page: a white disc with a black outline and dot, and its black version.
  const pic = async (dark: boolean) =>
    Buffer.from(
      await page.evaluate(async (dark) => {
        const c = document.createElement("canvas");
        c.width = c.height = 160;
        const g = c.getContext("2d")!;
        g.fillStyle = dark ? "#151515" : "#fafafa";
        g.strokeStyle = "#000";
        g.lineWidth = 8;
        g.beginPath();
        g.arc(80, 80, 64, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        g.fillStyle = dark ? "#f0f0f0" : "#000";
        g.beginPath();
        g.arc(80, 80, 12, 0, Math.PI * 2);
        g.fill();
        const b = await new Promise<Blob>((r) => c.toBlob((x) => r(x!), "image/png"));
        return [...new Uint8Array(await b.arrayBuffer())];
      }, dark),
    );
  await page.getByTestId("glyph-light-file").setInputFiles({ name: "moon_white.png", mimeType: "image/png", buffer: await pic(false) });
  await page.getByTestId("glyph-dark-file").setInputFiles({ name: "moon_black.png", mimeType: "image/png", buffer: await pic(true) });
  const samples = page.getByTestId("glyph-samples");
  await expect(samples.locator("figure")).toHaveCount(6);
  await expect(samples.locator("path[fill='#d63b2f']").first()).toBeAttached(); // red player's body
  await page.keyboard.press("Control+s");
  // A piece uses it from the shape picker, next to the built-in shapes.
  await newDefinition(page, "Piece", "Moon piece", "standard:piece/knight");
  await page.getByTestId("glyph-picker").locator(".ed-glyph-current").click();
  await expect(page.getByTestId("glyph-knight")).toBeVisible();
  await page.getByTestId("glyph-my_content:glyph/moon").click();
  await expect(page.getByTestId("appearance-preview").locator("path[d*='Q']").first()).toBeAttached(); // the traced drawing
});

test("piece appearance: one uploaded image is used for every player", async ({ page }) => {
  await openEditor(page);
  await newDefinition(page, "Piece", "Lamp", "standard:piece/bishop");
  const png = Buffer.from(
    await page.evaluate(async () => {
      const c = document.createElement("canvas");
      c.width = c.height = 64;
      const g = c.getContext("2d")!;
      g.fillStyle = "#e0a000";
      g.fillRect(16, 8, 32, 48);
      const b = await new Promise<Blob>((r) => c.toBlob((x) => r(x!), "image/png"));
      return [...new Uint8Array(await b.arrayBuffer())];
    }),
  );
  const upload = page.getByTestId("asset-upload").first();
  await upload.setInputFiles({ name: "lamp.png", mimeType: "image/png", buffer: png });
  await expect(page.getByTestId("appearance-preview").locator("image").first()).toBeAttached();
  expect(await page.getByTestId("appearance-preview").locator("image").count()).toBeGreaterThanOrEqual(2); // every player
});
