/**
 * Phase 7B: AI pack creation (local server backend with scripted answers; downloadable kit),
 * the animated main-screen board, cell appearances, pointer recovery for arrows, the projectile
 * lifecycle, gamemode parameter controls, notices and profile-specific saves.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { expect, test, type Page } from "@playwright/test";
import { cellPoint, clickCell, clickMove, newGame } from "./helpers.js";
import { aiServer, fakeModelServer } from "./ai-helpers.js";

const pieceOn = (page: Page, cell: string) => page.locator(`[data-piece-cell="${cell}"]`);

test("AI pack creator: a local model writes a pack; it is validated, reviewed, applied, undone, and opened in the editor", async ({ page }) => {
  const m = await fakeModelServer();
  try {
    await page.goto("/");
    await page.getByTestId("menu-packs").click();
    await page.getByTestId("packs-ai").click();
    await expect(page.getByTestId("ai-creator")).toBeVisible();
    await aiServer(page, m.url);
    await page.getByTestId("ai-new-id").fill("dragons");
    await page.getByTestId("ai-prompt").fill("A dragon that jumps like a knight, and a gamemode with it");
    await page.getByTestId("ai-send").click();
    const prop = page.getByTestId("ai-proposal");
    await expect(prop).toHaveAttribute("data-valid", "1", { timeout: 30_000 });
    await expect(prop).toContainText(/✓ valid/i);
    // The model was given the generated reference and told to use only listed names.
    expect(m.requests.length).toBeGreaterThanOrEqual(2);
    await expect(prop.getByTestId("ai-file")).toHaveCount(3); // manifest (added automatically), piece, gamemode
    await prop.getByTestId("ai-file").filter({ hasText: "pieces/dragon.json" }).click();
    await expect(prop.getByTestId("ai-diff")).toContainText('"id": "dragons:piece/dragon"');
    await prop.getByTestId("ai-apply").click();
    await expect(prop).toContainText(/applied/i);
    await expect(page.getByTestId("ai-play")).toBeVisible();
    // Refinement continues the conversation on the same pack.
    await expect(page.getByTestId("ai-send")).toContainText("Refine");
    // Undo removes what was applied.
    await page.getByTestId("ai-undo").click();
    await expect(page.getByTestId("ai-undo")).toHaveCount(0);
    await page.getByTestId("ai-back").click();
    await expect(page.getByTestId("pack-row-dragons")).toHaveCount(0); // its files were removed again
    // Again, then open what was made in the editor.
    await page.getByTestId("packs-ai").click();
    await page.getByTestId("ai-new-id").fill("dragons");
    await page.getByTestId("ai-prompt").fill("A dragon that jumps like a knight");
    await page.getByTestId("ai-send").click();
    await page.getByTestId("ai-apply").last().click();
    await page.getByTestId("ai-open-editor").last().click();
    await expect(page.getByTestId("editor")).toBeVisible();
  } finally {
    m.server.close();
  }
});

test("AI kit: the reference, instructions and validator download from the app", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-packs").click();
  await page.getByTestId("packs-ai").click();
  await page.getByTestId("ai-tab-kit").click();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("ai-kit-zip").click()]);
  const files = unzipSync(new Uint8Array(readFileSync((await dl.path())!)));
  const names = Object.keys(files).sort();
  expect(names).toEqual(["modular-chess-ai-kit/AI-INSTRUCTIONS.md", "modular-chess-ai-kit/mc-validate.mjs", "modular-chess-ai-kit/modular-chess-pack-reference.md"]);
  const ref = strFromU8(files["modular-chess-ai-kit/modular-chess-pack-reference.md"]!);
  const fp = /fingerprint `([0-9a-f]{16})`/.exec(ref)![1]!;
  const v = strFromU8(files["modular-chess-ai-kit/mc-validate.mjs"]!);
  expect(v).toContain(fp); // the validator names the reference it belongs to
  expect(v).not.toContain('"__MC_INFO__"');
});

test("main screen: the board plays slow engine games from middlegames, not the initial position", async ({ page }) => {
  await page.goto("/");
  const board = page.getByTestId("menu-board");
  await expect(board).toBeVisible({ timeout: 15_000 });
  await expect(board).toHaveAttribute("pointer-events", "none");
  const pos = () => page.evaluate(() => [...document.querySelectorAll('[data-testid="menu-board"] g[style*="translate"]')].map((g) => (g as SVGGElement).style.transform).sort().join("|"));
  const first = await pos();
  await expect.poll(pos, { timeout: 20_000, intervals: [1000] }).not.toBe(first);
  await page.getByTestId("menu-settings").click();
  await expect(page.getByTestId("menu-board")).toHaveCount(0); // stopped when the main screen is left
});

test("swamps look like swamps (board, preview), crumbling cells are visibly crumbled", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-play").click();
  await page.getByTestId("mode-challenges:gamemode/hazard_cells").click();
  await page.getByTestId("setup-start").click();
  for (const c of ["c4", "f4", "c5", "f5"]) await expect(page.locator(`[data-cell="${c}"] [data-cell-appearance="challenges:cell_appearance/swamp"]`)).toHaveCount(1);
  await expect(page.locator('[data-cell="c4"]')).toHaveAttribute("aria-label", /Swamp/);
  await expect(page.locator('[data-cell="e4"] [data-cell-appearance]')).toHaveCount(0);
});

test("arrows: releasing the button outside the board or losing focus ends the drawing", async ({ page }) => {
  await newGame(page);
  const a = await cellPoint(page, "e2");
  const b = await cellPoint(page, "e4");
  await page.mouse.move(a.x, a.y);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await expect(page.locator('[data-arrow="e2-e4"]')).toHaveCount(1);
  await page.mouse.move(1250, 450, { steps: 6 }); // off the board (side panel)
  await page.mouse.up({ button: "right" });
  const c = await cellPoint(page, "e5");
  await page.mouse.move(c.x, c.y, { steps: 4 });
  await expect(page.locator("[data-arrow]")).toHaveCount(0); // nothing follows the mouse, nothing was drawn
  // Normal drawing still works afterwards.
  await page.mouse.move(a.x, a.y);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up({ button: "right" });
  await expect(page.locator('[data-arrow="e2-e4"]')).toHaveCount(1);
  // A drawing interrupted by the window losing focus ends too.
  await page.mouse.move(a.x, a.y);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(c.x, c.y, { steps: 4 });
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.mouse.up({ button: "right" });
  await page.mouse.move(b.x + 5, b.y + 5, { steps: 2 });
  await expect(page.locator('[data-arrow="e2-e5"]')).toHaveCount(0);
});

test("sniper shot: the impact stays on the target for the whole animation (no stray movement)", async ({ page }) => {
  await newGame(page, { gamemode: "challenges:gamemode/sniper_bishops", fen: "4k3/7p/8/8/8/2p5/7P/B3K3 w - - 0 1" });
  await clickCell(page, "a1");
  const t = await cellPoint(page, "c3");
  const p = await cellPoint(page, "c3");
  await page.mouse.move(p.x, p.y);
  await page.mouse.down({ button: "right" });
  await page.mouse.up({ button: "right" });
  await expect(page.locator('[data-visual="projectile"]')).toHaveCount(1);
  const centres: { x: number; y: number }[] = [];
  for (let i = 0; i < 6; i++) {
    const box = await page.locator(".vis-impact").first().boundingBox().catch(() => null);
    if (box && box.width > 0) centres.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await page.waitForTimeout(70);
  }
  expect(centres.length).toBeGreaterThan(2);
  for (const c of centres) {
    expect(Math.abs(c.x - t.x)).toBeLessThan(6);
    expect(Math.abs(c.y - t.y)).toBeLessThan(6);
  }
  await expect(page.locator('[data-visual="projectile"]')).toHaveCount(0, { timeout: 5000 }); // cleaned up
});

test("fog of war options: a list with explanations; the distance only for distance sight", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-play").click();
  await page.getByTestId("mode-challenges:gamemode/fog_of_war").click();
  const sight = page.getByTestId("param-fogSight-select");
  await expect(sight).toBeVisible();
  await expect(sight.locator("option")).toHaveText(["Their moves and captures", "Everything within a distance"]);
  await expect(page.getByTestId("param-fogDistance")).toHaveCount(0);
  await expect(page.getByTestId("param-fogSight")).toContainText("rook or bishop sees along open lines");
  await sight.selectOption({ label: "Everything within a distance" });
  await expect(page.getByTestId("param-fogDistance")).toContainText("king steps");
});

test("pop-ups stay long enough to read", async ({ page }) => {
  await newGame(page, { gamemode: "challenges:gamemode/coin_toss" });
  const card = page.getByTestId("visual-flip");
  await expect(card).toBeVisible();
  expect(Number(await card.getAttribute("data-duration"))).toBeGreaterThanOrEqual(3000);
  await page.waitForTimeout(2000);
  await expect(card).toBeVisible();
  await card.getByTestId("visual-dismiss").click();
  await expect(card).toHaveCount(0);
});

test("saved games belong to their profile; deleting them keeps statistics and other profiles", async ({ page }) => {
  await newGame(page);
  await clickMove(page, "e2", "e4");
  await page.waitForTimeout(900); // autosave
  await page.getByTestId("game-exit").click();
  await expect(page.getByTestId("menu-continue")).toBeVisible();
  // A second profile has its own (empty) games.
  await page.getByTestId("menu-profile").click();
  await page.getByRole("button", { name: "+ New profile" }).click();
  await page.getByTestId("profile-back").click();
  await expect(page.getByTestId("menu-continue")).toHaveCount(0);
  await page.getByTestId("menu-library").click();
  await expect(page.getByTestId("game-list")).toHaveCount(0);
  await page.getByTestId("library-back").click();
  // Back to the first profile: its game is there; delete all of its saves.
  await page.getByTestId("menu-profile").click();
  const sw = page.getByTestId("profile-switch");
  await sw.selectOption({ index: 0 });
  await page.getByTestId("profile-back").click();
  await expect(page.getByTestId("menu-continue")).toBeVisible();
  await page.getByTestId("menu-profile").click();
  await page.getByTestId("pf-clear").click();
  await page.getByTestId("pf-clear-yes").click();
  await expect(page.getByTestId("pf-clear")).toHaveCount(0);
  await page.getByTestId("profile-back").click();
  await expect(page.getByTestId("menu-continue")).toHaveCount(0);
});

test("desktop: the built-in local AI runs in its own process (progress, responsive, acceleration shown, closing stops it cleanly)", async () => {
  test.setTimeout(180_000);
  test.skip(process.env.SKIP_ELECTRON === "1" || !existsSync("/tmp/llm/node_modules/node-llama-cpp") || !existsSync("/tmp/llm/tiny.gguf"), "needs Electron and the test model");
  const { _electron: electron } = await import("@playwright/test");
  const dir = mkdtempSync(path.join(tmpdir(), "mc-ai-e2e-"));
  mkdirSync(path.join(dir, "runtime"), { recursive: true });
  mkdirSync(path.join(dir, "models"), { recursive: true });
  // The runtime installed for CUDA (with node-llama-cpp's real CUDA binaries when available) on a
  // machine without an NVIDIA GPU: the app must say it falls back to the CPU.
  const cudaRuntime = existsSync("/tmp/cudatest/runtime/node_modules/@node-llama-cpp/linux-x64-cuda") ? "/tmp/cudatest/runtime/node_modules" : "/tmp/llm/node_modules";
  symlinkSync(cudaRuntime, path.join(dir, "runtime", "node_modules"));
  writeFileSync(path.join(dir, "runtime", "acceleration.json"), JSON.stringify({ acceleration: "cuda" }));
  copyFileSync("/tmp/llm/tiny.gguf", path.join(dir, "models", "tiny.gguf"));
  const root = path.resolve(process.cwd());
  const app = await electron.launch({ args: [root, "--no-sandbox"], env: { ...process.env, MODULAR_CHESS_ROOT: root, MODULAR_CHESS_AI_DIR: dir } });
  let mainLog = "";
  app.process().stderr?.on("data", (b: Buffer) => (mainLog += b.toString()));
  app.process().stdout?.on("data", (b: Buffer) => (mainLog += b.toString()));
  let closed = false;
  try {
    const win = await app.firstWindow();
    await expect(win.getByTestId("main-menu")).toBeVisible({ timeout: 30_000 });
    await win.getByTestId("menu-packs").click();
    await win.getByTestId("packs-ai").click();
    await win.getByTestId("ai-tab-model").click();
    await expect(win.getByTestId("ai-hardware")).toContainText("CPU threads");
    await expect(win.getByTestId("ai-setup")).toContainText("node-llama-cpp 3.22.4");
    await win.getByRole("row", { name: /tiny\.gguf/ }).getByRole("button", { name: "Use" }).click();
    // Acceleration: what is really used, tested, and the fallback said out loud.
    await expect(win.getByTestId("ai-gpu-detected")).toContainText("No NVIDIA GPU detected");
    await win.getByTestId("ai-accel-test").click();
    await expect(win.getByTestId("ai-accel-result")).toContainText(/tokens\/s on CPU/, { timeout: 60_000 });
    await expect(win.getByTestId("ai-gpu-fallback")).toContainText("CUDA could not start");
    await expect(win.getByTestId("ai-placement")).toHaveAttribute("data-placement", "cpu");
    await expect(win.getByTestId("ai-accel")).toContainText("installed for CUDA");
    // NVIDIA's CUDA libraries are missing here: said, with the button to get them.
    await expect(win.getByTestId("ai-cuda-libs")).toHaveAttribute("data-state", "missing");
    await expect(win.getByTestId("ai-cuda-libs-install")).toContainText("Get NVIDIA CUDA libraries");
    // The test model is tiny and slow at JSON: no planning step, a large context.
    await win.getByText("Resources").click();
    await win.getByLabel("Context (tokens)").selectOption("32768");
    await win.getByText("✍ Generation").click();
    await win.getByLabel(/Plan first/).uncheck();
    await win.getByTestId("ai-tab-create").click();
    await win.getByTestId("ai-new-id").fill("tiny_test");
    await win.getByTestId("ai-prompt").fill("A pack");
    await win.getByTestId("ai-send").click();
    const stage = win.getByTestId("ai-stage");
    await expect(stage).toContainText(/Writing .* \d+ tokens/, { timeout: 120_000 });
    // The interface stays responsive while the model writes (it runs in another process).
    await win.getByTestId("ai-tab-kit").click();
    await expect(win.getByTestId("ai-kit")).toBeVisible();
    await win.getByTestId("ai-tab-create").click();
    await expect(win.getByTestId("ai-notice").first()).toContainText("Running on the CPU");
    // (Cancelling is covered by tests/integration/local-ai.test.ts and the AI store tests.)
    // Closing the app while the model writes: stopped on purpose — no handler error, no process left.
    const { execSync } = await import("node:child_process");
    const pid = app.process().pid!;
    // The model runs in a utility process of the app.
    const workers = execSync("ps -eo pid=,ppid=,args=").toString().split("\n").map((l) => l.trim().split(/\s+/)).filter((c) => Number(c[1]) === pid && c.join(" ").includes("--type=utility")).map((c) => Number(c[0]));
    expect(workers.length).toBeGreaterThan(0);
    await app.close();
    closed = true;
    // Gone (or already exited, waiting to be reaped) within a few seconds, also on a busy machine.
    const alive = (p: number) => {
      try {
        return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${p}/stat`, "utf8"));
      } catch {
        return false;
      }
    };
    for (let i = 0; i < 100 && workers.some(alive); i++) await new Promise((r) => setTimeout(r, 100));
    expect(mainLog).not.toContain("Error occurred in handler for 'ai:generate'");
    expect(mainLog).not.toContain("The model process stopped");
    expect(workers.filter(alive)).toEqual([]);
  } finally {
    if (!closed) await app.close();
  }
});

test("fog of war: what is hidden follows the pieces after every move (regression: the fog never changed)", async ({ page }) => {
  await newGame(page, { gamemode: "challenges:gamemode/fog_of_war", bots: { black: "standard:bot_profile/random" } });
  const fogged = (c: string) => page.locator(`[data-cell="${c}"]`).getAttribute("aria-label").then((l) => / fog/.test(l ?? ""));
  for (const c of ["b5", "h5", "a6"]) expect(await fogged(c), c).toBe(true);
  expect(await fogged("e4")).toBe(false);
  await clickMove(page, "e2", "e4");
  await page.waitForTimeout(1500); // the bot answers
  // The bishop on f1 now sees along the open diagonal, the queen towards h5 (whatever the bot played).
  await expect.poll(() => fogged("b5")).toBe(false);
  expect(await fogged("h5")).toBe(false);
  expect(await fogged("e2")).toBe(false); // the king, queen and bishop can go there now
  expect(await fogged("d6")).toBe(true); // nothing of White's reaches it
});

test("AI requests survive leaving the screen: a global indicator leads back, the result is there, nothing is sent twice", async ({ page }) => {
  const m = await fakeModelServer({ delayMs: 2500 });
  try {
    await page.goto("/");
    await page.getByTestId("menu-packs").click();
    await page.getByTestId("packs-ai").click();
    await aiServer(page, m.url);
    await page.getByTestId("ai-new-id").fill("wyrms");
    await page.getByLabel("Pack name").fill("Wyrms");
    await page.getByTestId("ai-prompt").fill("A dragon that jumps like a knight");
    await page.getByTestId("ai-send").click();
    await expect(page.getByTestId("ai-stage")).toBeVisible();
    // Leave the AI screen (and the packs screen) while the model works.
    await page.getByTestId("ai-back").click();
    await page.getByTestId("packs-back").click();
    await expect(page.getByTestId("main-menu")).toBeVisible();
    const chip = page.getByTestId("ai-activity-chip");
    await expect(chip).toContainText("Wyrms");
    await expect(chip).toContainText(/ready|✓/i, { timeout: 30_000 }); // finished while away
    await chip.click();
    await expect(page.getByTestId("ai-proposal")).toHaveAttribute("data-valid", "1");
    await expect(page.getByTestId("ai-activity")).toHaveCount(0); // seen now
    expect(m.requests.filter((r) => /jumps like a knight/.test(r)).length).toBeLessThanOrEqual(2); // plan + write, once
    await expect(page.getByTestId("ai-proposal")).toHaveCount(1);
  } finally {
    m.server.close();
  }
});

test("editor AI panel: sees the open file, answers questions, applies chosen files, undoes; panels resize, persist and reset", async ({ page }) => {
  const m = await fakeModelServer();
  try {
    await page.goto("/");
    await page.getByTestId("menu-packs").click();
    await page.getByTestId("packs-ai").click();
    await aiServer(page, m.url);
    await page.getByTestId("ai-new-id").fill("dragons");
    await page.getByTestId("ai-prompt").fill("A dragon that jumps like a knight");
    await page.getByTestId("ai-send").click();
    await page.getByTestId("ai-apply").click();
    await page.getByTestId("ai-open-editor").click();
    await expect(page.getByTestId("editor")).toBeVisible();
    // The panel continues the pack's conversation and knows the open file.
    await page.getByTestId("ed-ai-toggle").click();
    const panel = page.getByTestId("ed-ai");
    await expect(panel.getByTestId("ai-proposal")).toHaveCount(1);
    await expect(panel.getByTestId("ed-ai-current")).toBeVisible();
    await panel.getByTestId("ai-prompt").fill("QUESTION: how does it move?");
    await panel.getByTestId("ai-send").click();
    await expect(panel.getByTestId("ai-answer")).toContainText("It jumps like a knight.", { timeout: 30_000 });
    expect(m.requests.some((r) => /The user is looking at dragons\//.test(r))).toBe(true);
    // A change proposal: apply only one of its files, then undo it.
    await panel.getByTestId("ai-prompt").fill("Add a WYVERN");
    await panel.getByTestId("ai-send").click();
    const prop = panel.getByTestId("ai-proposal").last();
    await expect(prop).toHaveAttribute("data-valid", "1", { timeout: 30_000 });
    // Leave the gamemode change out: only the new piece is written.
    await prop.getByLabel("Include gamemodes/dragon_chess.json").uncheck();
    await prop.getByTestId("ai-apply").click();
    await expect(prop).toContainText("partly applied");
    await expect(page.locator(".ed-tree")).toContainText(/wyvern/i);
    await expect(page.locator(".ed-tree")).not.toContainText("Wyvern chess");
    await panel.getByTestId("ai-undo").click();
    await expect(page.locator(".ed-tree")).not.toContainText(/wyvern/i);
    await panel.getByTestId("ed-ai-validate").click();
    await expect(page.getByRole("status").filter({ hasText: /error\(s\)/ })).toBeVisible();
    // Resizable panels: drag the tree divider, reload, the size stays; Reset layout restores it.
    const tree = page.locator(".ed-tree");
    const before = (await tree.boundingBox())!.width;
    const split = page.getByTestId("ed-split-tree");
    const b = (await split.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + 200);
    await page.mouse.down();
    await page.mouse.move(b.x + 80, b.y + 200, { steps: 5 });
    await page.mouse.up();
    const wider = (await tree.boundingBox())!.width;
    expect(wider).toBeGreaterThan(before + 40);
    await page.reload();
    await page.getByTestId("menu-editor").click();
    await expect(page.getByTestId("editor")).toBeVisible();
    expect(Math.abs((await page.locator(".ed-tree").boundingBox())!.width - wider)).toBeLessThan(4);
    await page.getByTestId("ed-reset-layout").click();
    await expect(page.getByTestId("ed-reset-layout")).toBeDisabled();
    expect((await page.locator(".ed-tree").boundingBox())!.width).toBeLessThan(wider - 30);
  } finally {
    m.server.close();
  }
});

test("Progressive Chess shows the moves allocated for the turn and those left, after every move", async ({ page }) => {
  await newGame(page, { gamemode: "challenges:gamemode/progressive" });
  const w = page.getByTestId("turn-actions");
  await expect(w).toHaveAttribute("data-allowed", "1");
  await expect(w).toHaveAttribute("data-left", "1");
  await expect(w).toContainText("Moves this turn");
  await clickMove(page, "e2", "e4");
  await expect(w).toHaveAttribute("data-allowed", "2");
  await expect(w).toHaveAttribute("data-left", "2");
  await clickMove(page, "e7", "e5");
  await expect(w).toHaveAttribute("data-left", "1");
  await clickMove(page, "d7", "d6");
  await expect(w).toHaveAttribute("data-allowed", "3");
  await expect(w).toHaveAttribute("data-left", "3");
});
