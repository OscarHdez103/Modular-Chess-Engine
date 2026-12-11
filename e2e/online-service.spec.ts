/**
 * The connection service (worker/, run locally with `wrangler dev` on port 8787): two copies of the
 * app (separate devices) join by lobby code through it; the game itself runs in the apps.
 * Runs when MC_ONLINE_TEST is set and the app was built with that service address.
 */
import { expect, test } from "@playwright/test";
import { clickMove } from "./helpers.js";

test.skip(!process.env.MC_ONLINE_TEST, "connection service not running");
test.use({ launchOptions: { ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: ["--no-sandbox", "--disable-features=WebRtcHideLocalIpsWithMdns"] } });

test("two apps join by code through the connection service and play", async ({ browser }) => {
  test.setTimeout(120_000);
  const a = await (await browser.newContext()).newPage();
  await a.goto("/");
  await a.getByTestId("menu-friends").click();
  await a.getByTestId("friends-host").click();
  const code = (await a.getByTestId("lobby-code").textContent({ timeout: 20_000 }))!.trim();
  const b = await (await browser.newContext()).newPage();
  await b.goto("/");
  await b.getByTestId("menu-friends").click();
  await b.getByTestId("join-lobby-code").fill(code);
  await b.getByTestId("join-go").click();
  await a.getByTestId("knock-admit").click({ timeout: 30_000 });
  await expect(b.getByTestId("lobby-chat")).toBeVisible({ timeout: 30_000 });
  await b.getByTestId("take-white").click();
  await a.getByTestId("take-black").click();
  await b.getByTestId("lobby-ready").click();
  await expect(a.getByTestId("lobby-start")).toBeEnabled({ timeout: 15_000 });
  await a.getByTestId("lobby-start").click();
  await clickMove(b, "e2", "e4");
  await expect(a.getByTestId("move-list")).toContainText("e4", { timeout: 10_000 });
});
