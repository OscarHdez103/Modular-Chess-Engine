/**
 * Multiplayer in real browsers (separate profiles = separate devices). One lobby code joins
 * several friends through a local signalling relay (WebRTC peer-to-peer afterwards); play, chat,
 * the lobby activity, a rematch, and a host change when the host's browser closes. Also the
 * manual invitation-code fallback without any relay.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import type { AddressInfo } from "node:net";
import { createRelay } from "../src/platform/relay.js";
import { clickMove } from "./helpers.js";

test.use({ launchOptions: { ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: ["--no-sandbox", "--disable-features=WebRtcHideLocalIpsWithMdns"] } });

async function device(browser: Browser, relay?: string): Promise<Page> {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await p.goto("/");
  if (relay) {
    await p.getByTestId("menu-settings").click();
    await p.getByRole("tab", { name: /Friends/ }).click().catch(async () => p.getByText("Friends", { exact: false }).first().click());
    await p.getByTestId("relay-url").fill(relay);
    await p.getByTestId("settings-back").click();
  }
  return p;
}

test("one lobby code for several friends through a relay; play, activity, rematch and a host change", async ({ browser }) => {
  test.setTimeout(240_000);
  const relay = createRelay();
  await new Promise<void>((r) => relay.listen(0, "127.0.0.1", () => r()));
  const url = `ws://127.0.0.1:${(relay.address() as AddressInfo).port}/relay`;
  try {
    const a = await device(browser, url);
    await a.getByTestId("menu-friends").click();
    await a.getByTestId("friends-host").click();
    await expect(a.getByTestId("lobby")).toBeVisible();
    const code = (await a.getByTestId("lobby-code").textContent({ timeout: 20_000 }))!.trim();
    expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);

    const join = async (p: Page) => {
      await p.getByTestId("menu-friends").click();
      await p.getByTestId("join-lobby-code").fill(code.toLowerCase());
      await p.getByTestId("join-go").click();
      await expect(p.getByTestId("lobby")).toBeVisible({ timeout: 30_000 });
      // New lobbies are locked and ask the host: let them in.
      await a.getByTestId("knock-admit").first().click({ timeout: 30_000 });
      await expect(p.getByTestId("lobby-chat")).toBeVisible({ timeout: 30_000 });
    };
    const b = await device(browser, url);
    const c = await device(browser, url);
    await join(b);
    await join(c);
    await expect(a.getByTestId("lobby").locator(".lb-player")).toHaveCount(3, { timeout: 30_000 });
    await expect(c.getByTestId("lobby-gamemode")).toContainText("Standard", { timeout: 20_000 });

    // Chat and the shared activity.
    await b.getByTestId("lobby-chat-input").fill("hello from b");
    await b.getByTestId("lobby-chat-input").press("Enter");
    await expect(c.getByTestId("lobby-chat")).toContainText("hello from b");
    await b.getByTestId("activity-toggle").click();
    await expect(a.getByTestId("lobby-activity").locator(".terr-scores li")).toHaveCount(1, { timeout: 10_000 });
    // Knight rush is the default: b's knight appears on everyone's board and moves.
    await expect(c.getByTestId("lobby-activity").locator(".kn-piece")).toHaveCount(1, { timeout: 10_000 });
    await b.getByTestId("activity-grid").locator(".kn-sq.can").first().click();
    await expect(b.getByTestId("lobby-activity").locator(".kn-sq.mine")).toHaveCount(1);
    // The host switches to Territory.
    await a.getByTestId("activity-territory").click();
    await expect(c.getByTestId("lobby-activity").locator(".terr-cell.owned")).toHaveCount(1, { timeout: 10_000 });
    await b.waitForTimeout(250); // the client paces its own moves (one per 200 ms)
    await b.getByTestId("activity-grid").locator(".terr-cell.can").first().click();
    await expect(c.getByTestId("lobby-activity").locator(".terr-cell.owned")).toHaveCount(2, { timeout: 10_000 });

    // Seats: b white, host black (the host claims like everyone), c watches.
    await b.getByTestId("take-white").click();
    await a.getByTestId("take-black").click();
    await b.getByTestId("lobby-ready").click();
    await expect(a.getByTestId("lobby-start")).toBeEnabled({ timeout: 15_000 });
    await a.getByTestId("lobby-start").click();
    await expect(b.locator(".board")).toBeVisible({ timeout: 20_000 });
    await clickMove(b, "e2", "e4");
    await expect(a.getByTestId("move-list")).toContainText("e4", { timeout: 10_000 });
    await clickMove(a, "e7", "e5");
    await expect(b.getByTestId("move-list")).toContainText("e5", { timeout: 10_000 });
    await expect(c.getByTestId("move-list")).toContainText("e5", { timeout: 10_000 });
    // A guest clears the chat on its own device from inside the game.
    await expect(c.getByTestId("net-chat")).toContainText("hello from b");
    await c.getByTestId("net-chat-clear").click();
    await expect(c.getByTestId("net-chat")).not.toContainText("hello from b");

    // The host's browser closes: the next host takes over and the game goes on.
    await a.context().close();
    await expect(b.getByTestId("net-chat")).toContainText(/taking over|now the host|continues/i, { timeout: 30_000 });
    await expect(c.getByTestId("move-list")).toContainText("e5", { timeout: 30_000 });
    await b.getByTestId("move-list").waitFor();
    // b is the host now: c sees b as host in the lobby.
    await c.getByRole("button", { name: "Lobby" }).click();
    const hostRow = c.getByTestId("lobby").locator(".lb-player", { has: c.locator(".chip.host") });
    await expect(hostRow).toHaveCount(1, { timeout: 30_000 });
    // The new host is a former guest (not the closed browser's player).
    await expect(hostRow).not.toHaveClass(/offline/);
    // A guest's browser closes too; the new host removes offline players through the ⋯ menu.
    await c.context().close();
    await b.getByTestId("game-exit").click();
    await expect(b.getByTestId("lobby")).toBeVisible();
    const gone = b.getByTestId("lobby").locator(".lb-player.offline");
    await expect(gone).toHaveCount(2, { timeout: 30_000 }); // the old host and c
    await gone.first().locator(".lb-more").click();
    await gone.first().locator('[data-testid^="kick-"]').click();
    await expect(gone).toHaveCount(1, { timeout: 10_000 });
  } finally {
    relay.close();
  }
});

test("manual invitation codes still work without any relay", async ({ browser }) => {
  test.setTimeout(120_000);
  const a = await device(browser);
  const b = await device(browser);
  await a.getByTestId("menu-friends").click();
  await a.getByTestId("friends-host").click();
  await expect(a.getByTestId("lobby")).toBeVisible();
  await a.locator(".lb-invite summary").click();
  await a.getByTestId("invite-create").click();
  const invite = await a.getByTestId("invite-code").inputValue({ timeout: 20_000 });
  expect(invite).toMatch(/^MCI1\./);
  await b.getByTestId("menu-friends").click();
  await b.locator(".lb-join details summary").click();
  await b.getByTestId("join-code").fill(invite);
  await b.getByTestId("join-answer").click();
  const reply = await b.getByTestId("join-reply").inputValue({ timeout: 20_000 });
  await a.getByTestId("invite-reply").fill(reply);
  await a.getByTestId("invite-connect").click();
  await expect(b.getByTestId("lobby")).toBeVisible({ timeout: 30_000 });
  await a.getByTestId("knock-admit").click({ timeout: 30_000 });
  await expect(a.getByTestId("lobby").locator(".lb-player")).toHaveCount(2, { timeout: 30_000 });
  // Setup through the same building blocks as local games; options reach the guest.
  await a.getByTestId("lobby-setup").click();
  await a.getByTestId("opt-premove-cost").fill("1200");
  // Spectator aids sit above the players' aids and change only the spectators' set.
  const spec = a.getByTestId("opt-spectator-card");
  const players = a.getByTestId("opt-aid-card");
  expect((await spec.boundingBox())!.y).toBeLessThan((await players.boundingBox())!.y);
  await expect(a.getByTestId("opt-spectators-custom")).toBeChecked();
  await a.getByTestId("opt-spectator-suggestions").click();
  await expect(a.getByTestId("opt-spectator-suggestions")).toHaveAttribute("aria-pressed", "false");
  await expect(a.getByTestId("opt-aids-custom")).not.toBeChecked();
  await expect(a.getByTestId("opt-aid-evaluation")).toHaveAttribute("aria-pressed", "false");
  await a.getByTestId("game-options").screenshot({ path: "test-results/lobby-options.png" });
  await a.getByTestId("lobby-setup-done").click();
  await expect(b.getByTestId("lobby-game")).toContainText("1.2 s", { timeout: 10_000 });
  await expect(b.getByTestId("lobby-game")).toContainText("👁 eval, marks");
  await b.getByTestId("take-white").click();
  await a.getByTestId("take-black").click();
  await b.getByTestId("lobby-ready").click();
  await a.getByTestId("lobby-start").click();
  await clickMove(b, "e2", "e4");
  await expect(a.getByTestId("move-list")).toContainText("e4", { timeout: 10_000 });
  await a.getByTestId("rematch").click();
  await expect(b.getByTestId("move-list")).not.toContainText("e4", { timeout: 10_000 });
});
