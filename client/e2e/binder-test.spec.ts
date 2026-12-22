import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test.use({ hasTouch: true });

const route = "/beta/binder-test";
const card = {
  id: "pegasus", externalId: 775, name: "Pegasus", subtitle: "Gift for Hercules",
  cardNumber: "84/204 • EN • 4", setCode: "4", setName: "Ursula’s Return", rarity: "Common",
  foilTypes: ["None", "Silver"], imageUrl: "/pegasus.jpg",
  prices: [{ variant: "Normal", marketPrice: 0.35 }, { variant: "Foil", marketPrice: 1.1 }],
};
const promo = {
  ...card, id: "promo", externalId: 2451, cardNumber: "1/C2 • EN • 9", setCode: "9", setName: "Fabled",
  foilTypes: ["Tempest"], prices: [{ variant: "Holofoil", marketPrice: 79.16 }],
};
const reprint = {
  ...card, id: "reprint", externalId: 2020, cardNumber: "84/204 • EN • 9", setCode: "9", setName: "Fabled",
  prices: [{ variant: "Normal", marketPrice: 0.60 }],
};
const pocket = {
  detection: { name: card.name, subtitle: card.subtitle, number: "", setCode: "", uncertain: true },
  candidates: [card, reprint, promo], confident: false,
};

test("phone uploads, partial retry, deduplication, correction and pricing stay in the beta", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let scans = 0;
  const requests: string[] = [];
  // The price and artwork previews must also work without the optional scanner data.
  await page.route("**/beta/artwork-test/index.json", route => route.fulfill({ status: 404 }));
  await page.route("**/api/**", async intercept => {
    const req = intercept.request();
    const path = new URL(req.url()).pathname;
    requests.push(path);
    if (path === "/api/auth/config") return intercept.fulfill({ json: {} });
    if (path === "/api/binder/access") return intercept.fulfill({ json: { publicScans: true } });
    if (path === "/api/cards") return intercept.fulfill({ json: { cards: [card] } });
    if (path.startsWith("/api/card-images/")) return intercept.fulfill({
      contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="140"/>',
    });
    expect(path).toBe("/api/binder/scan");
    expect(req.headers()["content-type"]).toBe("image/jpeg");
    expect(req.postDataBuffer()?.subarray(0, 3).toString("hex")).toBe("ffd8ff");
    scans++;
    if (scans === 2) return intercept.fulfill({ status: 502, json: { error: "Could not read photo" } });
    return intercept.fulfill({ json: { pockets: scans === 1 ? [pocket] : [pocket, pocket] } });
  });
  await page.goto(route);
  const png = await page.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]);
  const file = (name: string) => ({ name, mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  const input = page.getByLabel("Choose binder photos", { exact: true });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(button("Choose photos")).toBeEnabled();
  await expect(button("Choose photos")).toHaveCSS("font-family", /^"Inter Variable"/);
  await input.setInputFiles([file("one.png"), file("two.png"), file("extra.png")]);
  await button("Remove photo 3").click();
  expect(scans).toBe(0);
  await button("Scan 2 photos").click();
  await expect(page.getByText(/Could not read photo/)).toBeVisible();
  await button("Retry scan").click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByLabel(/Quantity for Pegasus/)).toHaveValue("3");
  expect(scans).toBe(3);
  const row = page.getByRole("article");
  const options = row.getByRole("group", { name: /Select a printing for Pegasus/ });
  await expect(options.getByRole("button")).toHaveCount(3);
  for (const printing of [card, reprint, promo]) {
    const option = options.getByRole("button", { name: printing.cardNumber });
    await expect(option).toContainText(printing.cardNumber.split(" • ")[0]);
    await expect(option).toContainText(printing.setName);
    await expect(option).toContainText("$" + printing.prices[0].marketPrice.toFixed(2));
    await expect(option.locator("img")).toHaveJSProperty("naturalWidth", 100);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(row.locator(".market")).toContainText("$0.35 – $79.16");
  await expect(row.locator(".row-total strong")).toHaveText("$1.05 – $237.48");
  await expect(page.locator(".binder-total strong")).toHaveText("$1.05 – $237.48");
  await button("Photo 2").click();
  await expect(page.getByRole("dialog").getByRole("img")).toBeVisible();
  await page.keyboard.press("Escape");

  // The third thumbnail selects the promo directly, preserving edits to the grouped row.
  const quantity = row.getByLabel(/Quantity for Pegasus/);
  const multiplier = row.getByLabel(/TCG multiplier for Pegasus/);
  await quantity.fill("4");
  await multiplier.fill("1.5");
  await options.getByRole("button", { name: promo.cardNumber }).locator("img").tap();
  await expect(options).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(row.getByText("Estimate", { exact: true })).toHaveCount(0);
  await expect(row.getByText(promo.cardNumber)).toBeVisible();
  await expect(quantity).toHaveValue("4");
  await expect(multiplier).toHaveValue("1.5");
  await expect(row.locator(".row-total strong")).toHaveText("$474.96");

  // The picker remains available to correct the choice.
  await page.getByRole("button", { name: /Choose printing for Pegasus/ }).click();
  await expect(page.getByRole("dialog").getByText("Holofoil $79.16")).toBeVisible();
  await expect(page.getByRole("dialog").getByText("Normal $0.35")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: card.cardNumber }).click();
  await expect(row.locator(".row-total strong")).toHaveText("$2.12");
  await page.getByLabel("TCG multiplier", { exact: true }).fill("2");
  await button("Apply to all").click();
  await expect(row.locator(".row-total strong")).toHaveText("$2.80");
  await page.getByLabel(/Finish for Pegasus/).selectOption("coldFoil");
  await page.getByLabel(/Quantity for Pegasus/).fill("0");
  await expect(button("Export CSV")).toBeDisabled();
  await page.getByLabel(/Quantity for Pegasus/).fill("5");
  await page.getByLabel(/TCG multiplier for Pegasus/).fill("2");
  await button("Back to photos").click();
  await button("Review cards").click();
  const download = page.waitForEvent("download");
  await button("Export CSV").click();
  expect(await readFile(await (await download).path(), "utf8")).toContain('"Cold Foil","5","2","1.1","2.20","11.00","1, 2"');
  await button("Add card").click();
  await page.getByRole("searchbox").fill("Pegasus");
  await page.getByRole("dialog").getByRole("button", { name: /84\/204/ }).click();
  await expect(page.getByRole("article")).toHaveCount(2);
  expect(scans).toBe(3);
  expect(requests.some(path => path.includes("inventory"))).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("name-only scans stay separate and unpriced until matching thumbnails are tapped", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const name = "Mother Gothel";
  const candidates = [
    { ...card, name, id: "evil", externalId: 3064, subtitle: "Evil as Ever", cardNumber: "93/207 • EN • 13",
      setCode: "13", setName: "Attack of the Vine!", prices: [{ variant: "Normal", marketPrice: 2 }] },
    { ...card, name, id: "epic", externalId: 3185, subtitle: "Evil as Ever", cardNumber: "214/207 • EN • 13",
      setCode: "13", setName: "Attack of the Vine!", rarity: "Epic", foilTypes: ["Satin"], prices: [{ variant: "Holofoil", marketPrice: 3 }] },
    { ...card, name, id: "withered", externalId: 332, subtitle: "Withered and Wicked", cardNumber: "116/204 • EN • 2",
      setCode: "2", setName: "Rise of the Floodborn", prices: [{ variant: "Normal", marketPrice: 0.5 }] },
    { ...card, name, id: "selfish", externalId: 90, subtitle: "Selfish Manipulator", cardNumber: "90/204 • EN • 1",
      setCode: "1", setName: "The First Chapter", rarity: "Super Rare", prices: [{ variant: "Normal", marketPrice: 0.75 }] },
  ];
  const partial = { ...pocket, candidates, detection: { ...pocket.detection, name, subtitle: "" },
    match: { reason: "ambiguous", matched: ["Name"], conflicts: [] } };
  let scans = 0;
  await page.route("**/api/auth/config", route => route.fulfill({ json: {} }));
  await page.route("**/api/binder/access", route => route.fulfill({ json: { publicScans: true } }));
  await page.route("**/api/card-images/*", route => route.fulfill({
    contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="140"/>',
  }));
  await page.route("**/api/binder/scan", route => {
    scans++;
    return route.fulfill({ json: { pockets: [partial, partial] } });
  });
  await page.goto(route);
  await expect(page.getByRole("button", { name: "Choose photos" })).toBeEnabled();
  const png = await page.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]);
  await page.getByLabel("Choose binder photos").setInputFiles({
    name: "binder.png", mimeType: "image/png", buffer: Buffer.from(png, "base64"),
  });
  await page.getByRole("button", { name: "Scan 1 photo" }).tap();
  const rows = page.getByRole("article");
  await expect(rows).toHaveCount(2);
  await expect(rows.locator(".row-total strong")).toHaveText(["—", "—"]);
  const choices = rows.getByRole("group", { name: "Select a printing for Mother Gothel" });
  await expect(choices).toHaveCount(2);
  for (const group of await choices.all()) {
    await expect(group.locator("img")).toHaveCount(3);
    await group.getByRole("button", { name: "Show 1 more" }).tap();
    for (const candidate of candidates) {
      const option = group.getByRole("button", { name: candidate.cardNumber });
      await expect(option.locator("img")).toHaveJSProperty("naturalWidth", 100);
      await expect(option.getByText(candidate.subtitle)).toBeVisible();
      await expect(option.getByText("$" + candidate.prices[0].marketPrice.toFixed(2))).toBeVisible();
    }
    await group.getByRole("button", { name: "Show fewer" }).tap();
    await expect(group.locator("img")).toHaveCount(3);
  }
  await rows.first().getByLabel(/Quantity for/).fill("3");
  await rows.first().getByLabel(/TCG multiplier for/).fill("1.5");
  const thumbnail = choices.getByRole("button", { name: candidates[0].cardNumber }).locator("img");
  await thumbnail.first().tap();
  await expect(rows.locator(".row-total strong")).toHaveText(["$9.00", "—"]);
  await thumbnail.tap();
  await expect(rows).toHaveCount(1);
  await expect(rows.getByLabel(/Quantity for Mother Gothel/)).toHaveValue("4");
  await expect(rows.getByLabel(/TCG multiplier for Mother Gothel/)).toHaveValue("1.5");
  await expect(rows.locator(".row-total strong")).toHaveText("$12.00");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(scans).toBe(1);
});

test("without live camera support, native captures and gallery uploads share the scan limit", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.addInitScript(() => Object.defineProperty(navigator, "mediaDevices", { value: undefined }));
  let scans = 0;
  const match = { ...pocket, confident: true, candidates: [{ ...card, imageUrl: "" }] };
  await page.route("**/api/auth/config", route => route.fulfill({ json: {} }));
  await page.route("**/api/binder/access", route => route.fulfill({ json: { publicScans: true } }));
  await page.route("**/api/binder/scan", route => {
    scans++;
    return route.fulfill({ json: { pockets: [match] } });
  });
  await page.goto(route);
  const jpeg = await page.evaluate(() => document.createElement("canvas").toDataURL("image/jpeg").split(",")[1]);
  const file = (name: string) => ({ name, mimeType: "image/jpeg", buffer: Buffer.from(jpeg, "base64") });
  const camera = page.getByRole("button", { name: "Take photo", exact: true });
  const photos = page.getByRole("button", { name: /^Remove photo \d+$/ });
  for (const count of [1, 2]) {
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), camera.tap()]);
    expect(chooser.isMultiple()).toBe(false);
    expect(await chooser.element().getAttribute("capture")).toBe("environment");
    expect(await chooser.element().getAttribute("accept")).toBe("image/*");
    await chooser.setFiles(file("image.jpg"));
    await expect(photos).toHaveCount(count);
  }
  const gallery = page.getByLabel("Choose binder photos", { exact: true });
  await expect(gallery).toHaveJSProperty("multiple", true);
  expect(await gallery.getAttribute("capture")).toBeNull();
  await gallery.setInputFiles(Array.from({ length: 11 }, (_, i) => file(`gallery-${i}.jpg`)));
  await expect(photos).toHaveCount(12);
  await expect(camera).toBeDisabled();
  await page.getByRole("button", { name: "Remove photo 2", exact: true }).tap();
  await expect(camera).toBeEnabled();
  expect(scans).toBe(0);
  await page.getByRole("button", { name: "Scan 11 photos" }).tap();
  await expect(page.getByLabel(/Quantity for Pegasus/)).toHaveValue("11");
  expect(scans).toBe(11);
});

test("private deployments show the access requirement before uploading", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.route("**/api/**", route => route.fulfill({ json: { publicScans: false } }));
  await page.goto(route);
  await expect(page.getByRole("link", { name: "Sign in as an operator" })).toHaveAttribute("href", "/login");
  await expect(page.getByRole("button", { name: "Choose photos" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Take photo" })).toBeDisabled();
  await expect(page.locator('input[capture="environment"]')).toBeDisabled();
});

test("corrected names show the source reading while conflicting stats keep a provisional price", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const shepherd = { ...card, id: "bo", externalId: 2728, name: "Bo Peep", subtitle: "Caring Shepherd",
    cardNumber: "13/204 • EN • 12", setCode: "12", setName: "Wilds Unknown", imageUrl: "" };
  const scan = {
    ...pocket.detection, name: shepherd.name, subtitle: "Steel Shepherd",
    inkCost: 3, strength: 2, willpower: 3, ability: "Somebody do something!",
  };
  const corrected = { detection: scan, candidates: [shepherd], confident: true,
    match: { reason: "name", matched: ["Name", "Strength", "Ability"], conflicts: ["Subtitle"] } };
  const conflict = { detection: { ...scan, strength: 0 }, candidates: [shepherd], confident: false,
    match: { reason: "conflict", matched: ["Name"], conflicts: ["Subtitle", "Strength"] } };
  await page.route("**/api/auth/config", route => route.fulfill({ json: {} }));
  await page.route("**/api/binder/access", route => route.fulfill({ json: { publicScans: true } }));
  await page.route("**/api/binder/scan", route => route.fulfill({ json: { pockets: [corrected, corrected, conflict] } }));
  await page.goto(route);
  await expect(page.getByRole("button", { name: "Choose photos" })).toBeEnabled();
  const png = await page.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]);
  await page.getByLabel("Choose binder photos", { exact: true }).setInputFiles({
    name: "binder.png", mimeType: "image/png", buffer: Buffer.from(png, "base64"),
  });
  await page.getByRole("button", { name: "Scan 1 photo" }).click();
  const matched = page.getByRole("article", { name: /Caring Shepherd/ });
  await expect(matched.getByRole("button", { name: /Confirm/ })).toHaveCount(0);
  await matched.getByRole("button", { name: "Matched by name" }).click();
  const details = page.getByRole("dialog", { name: "Scan details" });
  await expect(details.getByText("Photo 1 · 2 copies")).toBeVisible();
  await expect(details.getByText("Bo Peep – Steel Shepherd")).toBeVisible();
  await expect(details.getByText("Ability · Somebody do something!")).toBeVisible();
  await expect(details.getByText("Different · Subtitle")).toBeVisible();
  await page.keyboard.press("Escape");
  const pending = page.getByRole("article", { name: /Steel Shepherd/ });
  await expect(pending.getByText("Estimate", { exact: true })).toBeVisible();
  await pending.getByRole("button", { name: "Conflicting details" }).click();
  await expect(details.getByText(/Strength 0/)).toBeVisible();
  await page.keyboard.press("Escape");
  await pending.getByRole("button", { name: /Confirm 13\/204/ }).click();
  await expect(matched.getByLabel(/Quantity for Bo Peep/)).toHaveValue("3");
  await matched.getByRole("button", { name: "Original scan" }).click();
  await expect(details.getByText(/Different · Subtitle/)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
