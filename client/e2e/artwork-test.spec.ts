import { expect, test } from "@playwright/test";
import { existsSync } from "node:fs";

const route = "/beta/artwork-test";

test("phone deep link and refresh stay on the standalone scanner without auth", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api: string[] = [];
  page.on("request", request => {
    if (new URL(request.url()).pathname.startsWith("/api/")) api.push(request.url());
  });

  await page.goto(route);
  await page.reload();
  await expect(page).toHaveURL(new RegExp(route + "$"));
  await expect(page.locator("#root")).toHaveCount(0);
  if (existsSync("public/beta/artwork-test/index.json")) {
    await expect(page.getByRole("button", { name: "Open camera" })).toBeEnabled({ timeout: 15000 });
    await expect(page.locator("#results .result")).toHaveCount(3);
    expect(await page.evaluate(() => new URL(document.baseURI).pathname)).toBe(route + "/");
  } else {
    // Lightweight CI builds omit the independently generated 89 MiB catalog.
    await expect(page.getByRole("heading", { name: "Artwork scanner setup" })).toBeVisible();
  }
  await expect(page.locator('a[href="/beta/binder-test"]')).toBeVisible();
  await expect(page.locator("body")).toHaveCSS("font-family", /^"Inter Variable"/);
  expect(await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].some(face => face.family.includes("Inter Variable") && face.status === "loaded");
  })).toBe(true);
  expect(api).toEqual([]);
});
