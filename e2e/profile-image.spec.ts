import { expect, test } from "@playwright/test";

test("profile picture: a large photo is cropped and reduced, then shown next to the player's name in a game", async ({ page }) => {
  await page.goto("/");
  // A big "phone photo" (3000×2000 JPEG, well over the profile size limit before resizing).
  const photo = await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 3000;
    c.height = 2000;
    const g = c.getContext("2d")!;
    for (let i = 0; i < 400; i++) {
      g.fillStyle = `hsl(${i * 37 % 360} 70% 50%)`;
      g.fillRect((i * 97) % 3000, (i * 53) % 2000, 300, 200);
    }
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/jpeg", 0.95));
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  expect(photo.length).toBeGreaterThan(150_000);
  await page.getByTestId("menu-profile").click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("pf-image").click();
  await (await chooser).setFiles({ name: "IMG_0001.jpg", mimeType: "image/jpeg", buffer: Buffer.from(photo) });
  const img = page.locator(".pf-avatar img").first();
  await expect(img).toHaveAttribute("src", /^data:image\/png;base64,/);
  expect(await img.evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight])).toEqual([128, 128]);
  // The picture is shown on the player's seat in a game.
  await page.getByTestId("profile-back").click();
  await page.getByTestId("menu-play").click();
  await page.getByTestId("controller-black").selectOption("standard:bot_profile/random");
  await page.getByTestId("setup-start").click();
  await expect(page.getByTestId("person-white").locator("img")).toHaveAttribute("src", /^data:image\/png/);
  await expect(page.getByTestId("person-white")).toContainText("Player");
});
