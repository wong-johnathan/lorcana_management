import { expect, test } from "@playwright/test";

const detection = { name: "Hiro Hamada", subtitle: "Armor Designer", number: "", setCode: "", uncertain: true };
const candidates = ["24A/P2", "24B/P2"].map((cardNumber, i) => ({
  id: String(i), externalId: 1661 + i, name: detection.name, subtitle: detection.subtitle,
  cardNumber, setCode: "7", setName: "Archazia's Island", rarity: "Special", imageUrl: "",
  foilTypes: ["None"], prices: [{ variant: "Normal", marketPrice: i ? 12 : 1 }],
}));
const pocket = { detection, candidates, confident: false };

for (const mixed of [false, true]) {
  test(mixed ? "mixed card frames require a choice" : "a matching frame suggests the second printing without confirming it", async ({ page }) => {
    await page.route("**/api/auth/config", route => route.fulfill({ json: {} }));
    await page.route("**/api/binder/access", route => route.fulfill({ json: { publicScans: true } }));
    await page.route("**/api/binder/scan", route => route.fulfill({ json: { pockets: [pocket, pocket] } }));
    await page.goto("/beta/binder-test");
    const { sheet, photo } = await page.evaluate(mixed => {
      const sprite = document.createElement("canvas");
      sprite.width = 200;
      sprite.height = 140;
      const art = sprite.getContext("2d")!;
      // Identical illustration, contrasting lower frames. No printed identifiers.
      for (const x of [0, 100]) {
        art.fillStyle = "#37c";
        art.fillRect(x, 0, 100, 70);
        art.fillStyle = "#fa4";
        art.fillRect(x + 20, 10, 40, 50);
        art.fillStyle = x ? "#0de" : "#d21";
        art.fillRect(x, 70, 100, 70);
        art.fillStyle = x ? "#205" : "#fed";
        art.fillRect(x + 10, 90, 80, 40);
      }
      const binder = document.createElement("canvas");
      binder.width = 320;
      binder.height = 440;
      const ctx = binder.getContext("2d")!;
      ctx.fillStyle = "#222";
      ctx.fillRect(0, 0, 320, 440);
      ctx.drawImage(sprite, mixed ? 0 : 100, 0, 100, 140, 10, 10, 100, 140);
      ctx.drawImage(sprite, 100, 0, 100, 140, 210, 290, 100, 140);
      return { sheet: sprite.toDataURL("image/jpeg").split(",")[1], photo: binder.toDataURL().split(",")[1] };
    }, mixed);
    await page.route("**/beta/artwork-test/index.json", route => route.fulfill({
      json: { cards: candidates.map(c => ({ id: c.externalId })) },
    }));
    await page.route("**/beta/artwork-test/thumbs/0.jpg", route => route.fulfill({
      contentType: "image/jpeg", body: Buffer.from(sheet, "base64"),
    }));

    await expect(page.getByRole("button", { name: "Choose photos" })).toBeEnabled();
    await page.getByLabel("Choose binder photos", { exact: true }).setInputFiles({
      name: "binder.png", mimeType: "image/png", buffer: Buffer.from(photo, "base64"),
    });
    await page.getByRole("button", { name: "Scan 1 photo" }).click();
    const row = page.getByRole("article");
    await expect(row.getByLabel(/Quantity for Hiro/)).toHaveValue("2");
    await expect(row.getByText("Estimate", { exact: true })).toBeVisible();
    await expect(row.locator(".market")).toContainText(mixed ? "$1.00 – $12.00" : "$12.00");
    const confirm = row.getByRole("button", { name: /Confirm 24B/ });
    const options = row.getByRole("group", { name: /Select a printing for Hiro/ });
    if (mixed) {
      await expect(confirm).toHaveCount(0);
      // These catalog entries have no image. Both choices must still work via keyboard.
      await expect(options.getByRole("button")).toHaveCount(2);
      await options.getByRole("button", { name: /24A\/P2/ }).focus();
      await page.keyboard.press("Tab");
      await expect(options.getByRole("button", { name: /24B\/P2/ })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    } else {
      await expect(options).toHaveCount(0);
      await expect(row.getByRole("button", { name: /Choose printing for Hiro/ })).toHaveText("Suggested · 24B/P2");
      await confirm.click();
    }
    await expect(row.getByText("Estimate", { exact: true })).toHaveCount(0);
    await expect(row.locator(".row-total strong")).toHaveText("$24.00");
  });
}
