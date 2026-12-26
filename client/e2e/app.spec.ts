import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import type { SellingPriceSettings, SellingRuleSettings } from "../src/utils/sellingPrices";

const card = {
  id: "card_1",
  externalId: 1,
  tcgPlayerId: 12345,
  cardTraderUrl: null,
  cardmarketUrl: null,
  name: "Mickey Mouse",
  subtitle: "Brave Little Tailor",
  character: "Mickey Mouse",
  types: ["Hero"],
  cardType: "Character",
  color: "Amber",
  setCode: "SET1",
  setName: "The First Chapter",
  rarity: "Legendary",
  inkCost: 8,
  strength: 5,
  willpower: 5,
  lore: 4,
  abilities: "Evasive",
  cardNumber: "1/204 • EN • 1",
  foilTypes: ["None", "Silver", "Lava"],
  imageUrl: "",
  prices: [
    {
      variant: "Normal",
      lowPrice: 1,
      midPrice: 2,
      highPrice: 3,
      marketPrice: 4,
      updatedAt: new Date().toISOString(),
    },
  ],
};

const inventoryEntry = {
  id: "entry_1",
  cardId: "card_1",
  userId: "user_1",
  quantity: 1,
  foilQuantity: 0,
  holofoilQuantity: 0,
  card,
};

const validClientToken = "eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJleHAiOjQxMDI0NDQ4MDB9.signature";

async function mockApi(page: Page) {
  let savedProfile: any = {
    displayName: null,
    profileImageUrl: null,
    profileImageObjectKey: null,
    countryOfResidence: null,
    instagram: null,
    instagramVisible: false,
    telegram: null,
    telegramVisible: false,
    facebook: null,
    facebookVisible: false,
    email: null,
    emailVisible: false,
    phoneNumber: null,
    phoneNumberVisible: false,
  };

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;

    if (path === "/api/auth/config") {
      return route.fulfill({ json: { registrationEnabled: true, googleClientId: null } });
    }
    if (path === "/api/auth/login") {
      return route.fulfill({ json: { token: validClientToken, user: { id: "user_1", username: "jw", email: "jw@example.com", emailVerifiedAt: "2026-08-28T00:00:00.000Z", authProvider: "LOCAL" } } });
    }
    if (path === "/api/cards/filters") {
      return route.fulfill({
        json: {
          colors: ["Amber"],
          types: ["Hero"],
          sets: ["The First Chapter"],
          rarities: ["Legendary"],
          cardTypes: ["Character"],
        },
      });
    }
    if (path === "/api/cards/master-set/estimate") {
      return route.fulfill({
        json: {
          setName: "The First Chapter",
          setCode: "SET1",
          selectedRarities: ["Legendary"],
          selectedVariants: ["Normal"],
          priceField: "marketPrice",
          cardCount: 1,
          pricedVariantCount: 1,
          missingVariantCount: 0,
          total: 4,
          breakdownByRarity: [
            { rarity: "Legendary", cardCount: 1, pricedVariantCount: 1, missingVariantCount: 0, total: 4 },
          ],
          breakdownByVariant: [{ variant: "Normal", pricedCount: 1, missingCount: 0, total: 4 }],
          missing: [],
        },
      });
    }
    if (path === "/api/cards/price-movers") {
      return route.fulfill({
        json: {
          window: url.searchParams.get("window") || "24h",
          type: url.searchParams.get("type") || "gainers",
          variant: url.searchParams.get("variant") || "Normal",
          rarity: url.searchParams.get("rarity") || "all",
          field: url.searchParams.get("field") || "marketPrice",
          currency: "USD",
          currentSourceUpdatedAt: "2026-09-30T20:05:42.000Z",
          previousSourceUpdatedAt: "2026-09-29T20:05:42.000Z",
          filters: {
            minPrevPrice: Number(url.searchParams.get("minPrevPrice")) || null,
            minCurrentPrice: Number(url.searchParams.get("minCurrentPrice")) || null,
            minChangePercent: Number(url.searchParams.get("minChangePercent")) || null,
          },
          comparedCount: 10,
          unchangedCount: 6,
          movedCount: 4,
          gainersCount: 1,
          losersCount: 3,
          items: [{ card, variant: "Normal", currentPrice: 10, previousPrice: 5, changeAmount: 5, changePercent: 100 }],
        },
      });
    }
    if (path === "/api/cards/card_1/price-history") {
      return route.fulfill({
        json: {
          cardId: "card_1",
          tcgPlayerId: 12345,
          variant: url.searchParams.get("variant") || "Normal",
          field: url.searchParams.get("field") || "marketPrice",
          currency: "USD",
          rangeDays: Number(url.searchParams.get("days") || "90"),
          points: [
            { sourceUpdatedAt: "2026-01-01T00:00:00.000Z", price: 3.5, lowPrice: 1, midPrice: 2, highPrice: 3, marketPrice: 3.5, directLowPrice: null },
            { sourceUpdatedAt: "2026-01-02T00:00:00.000Z", price: 4, lowPrice: 1, midPrice: 2, highPrice: 3, marketPrice: 4, directLowPrice: null },
          ],
          summary: { current: 4, rangeStart: 3.5, low: 3.5, high: 4, changeAmount: 0.5, changePercent: 14.2857142857 },
          earliestSourceUpdatedAt: "2026-01-01T00:00:00.000Z",
          latestSourceUpdatedAt: "2026-01-02T00:00:00.000Z",
          availableDays: 200,
        },
      });
    }
    if (path === "/api/cards/card_1") {
      return route.fulfill({ json: card });
    }
    if (path === "/api/cards") {
      return route.fulfill({ json: { cards: [card], pagination: { page: 1, limit: 40, total: 1, totalPages: 1 } } });
    }
    if (path === "/api/inventory/stats") {
      return route.fulfill({
        json: {
          totalUnique: 1,
          totalCards: 1,
          totalValue: 4,
          missingPriceCount: 0,
          setBreakdown: [{ setName: "The First Chapter", owned: 1, total: 1 }],
        },
      });
    }
    if (path === "/api/inventory/policy") {
      return route.fulfill({ json: { keepNormalQuantity: 4, keepFoilQuantity: 1, keepHolofoilQuantity: 1 } });
    }
    if (path === "/api/inventory") {
      if (request.method() === "POST") return route.fulfill({ status: 201, json: inventoryEntry });
      return route.fulfill({ json: [inventoryEntry] });
    }
    if (path === "/api/settings/profile") {
      return route.fulfill({ json: { publicEnabled: true, publicUrl: "/collection/user_1" } });
    }
    if (path === "/api/profile/me") {
      if (request.method() === "PUT") {
        savedProfile = { ...savedProfile, ...(await request.postDataJSON()) };
      }
      return route.fulfill({ json: savedProfile });
    }
    if (path === "/api/profile/me/photo") {
      savedProfile = {
        ...savedProfile,
        profileImageUrl: "/api/profile-images/profile-images/user_1/avatar.png",
        profileImageObjectKey: "profile-images/user_1/avatar.png",
      };
      return route.fulfill({ json: savedProfile });
    }
    if (path === "/api/public/collection/user_1") {
      return route.fulfill({
        json: {
          user: { id: "user_1", username: "jw" },
          profile: {
            displayName: savedProfile.displayName || undefined,
            profileImageUrl: savedProfile.profileImageUrl || undefined,
            countryOfResidence: savedProfile.countryOfResidence || undefined,
            instagram: savedProfile.instagramVisible ? savedProfile.instagram : undefined,
            telegram: savedProfile.telegramVisible ? savedProfile.telegram : undefined,
            facebook: savedProfile.facebookVisible ? savedProfile.facebook : undefined,
            email: savedProfile.emailVisible ? savedProfile.email : undefined,
            phoneNumber: savedProfile.phoneNumberVisible ? savedProfile.phoneNumber : undefined,
          },
          cards: [{ card, quantity: 1, foilQuantity: 0, holofoilQuantity: 0 }],
          stats: {
            totalUnique: 1,
            totalCards: 1,
            totalValue: 4,
            missingPriceCount: 0,
            setBreakdown: [{ setName: "The First Chapter", owned: 1, total: 1 }],
          },
        },
      });
    }

    return route.fulfill({ status: 404, json: { error: `Unhandled mocked API route: ${path}` } });
  });
}

test.beforeEach(async ({ page }) => {
  await mockApi(page);
});

test("private selling prices preserve the USD quote and persist on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let saved: SellingPriceSettings = { show: false, currencyMode: "direct", fxRate: null, rules: [], playableFamilyCount: 0, playableCardIds: [] };
  const marketCard = { ...card, prices: [{ ...card.prices[0], marketPrice: 0.35 }] };
  await page.route("**/api/cards?**", route => route.fulfill({ json: { cards: [marketCard], pagination: { page: 1, limit: 40, total: 1, totalPages: 1 } } }));
  await page.route("**/api/cards/card_1", route => route.fulfill({ json: marketCard }));
  await page.route("**/api/selling-prices{,/**}", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    expect(request.headers().authorization).toBe(`Bearer ${validClientToken}`);
    if (path.endsWith("/selling-prices")) return route.fulfill({ json: saved });
    if (path.endsWith("/visibility")) {
      const { show } = request.postDataJSON();
      saved = { ...saved, show };
      return route.fulfill({ json: { show } });
    }
    const rules: SellingRuleSettings = request.postDataJSON();
    saved = { ...saved, ...rules };
    return route.fulfill({ json: rules });
  });
  await page.goto("/database");
  const toggle = page.getByLabel("Show my selling prices");
  await expect(toggle).toHaveCount(0);
  await page.addInitScript(token => {
    localStorage.setItem("token", token);
    localStorage.setItem("user", JSON.stringify({ id: "user_1", username: "jw" }));
    localStorage.setItem("collectorRateQuote", JSON.stringify({ currency: "EUR", usdRate: 2, date: new Date().toISOString() }));
  }, validClientToken);
  await page.reload();
  await expect(toggle).toBeVisible();
  await expect(toggle).not.toBeChecked();
  await expect(page.getByText("US$0.35")).toBeVisible();
  await expect(page.getByText(/EUR\s*0\.70/)).toBeVisible();
  await page.getByRole("button", { name: "Edit selling price rules" }).click();
  await page.getByRole("button", { name: "Load optional preset" }).click();
  const preview = page.getByRole("region", { name: "Draft price preview" });
  await expect(preview.getByText("S$0.53")).toBeVisible();
  const modal = page.getByRole("dialog", { name: "Selling price rules" });
  await expect(modal).toBeVisible();
  expect(await modal.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const floor = page.getByLabel(/Minimum cost/).first();
  await floor.fill("1.005");
  await expect(page.getByText("Use whole cents (e.g. 1.01).")).toBeVisible();
  await page.getByRole("button", { name: "Save rules" }).click();
  await expect(preview.getByText("S$0.53")).toHaveCount(0);
  expect(saved.rules).toHaveLength(0);
  await floor.fill("0.50");
  await page.getByRole("button", { name: "Save rules" }).click();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(page.getByText("US$0.35")).toBeVisible();
  await expect(page.getByText("S$0.53")).toBeVisible();
  await expect(page.getByText("Missing market quote")).toHaveCount(2);
  await page.reload();
  await expect(toggle).toBeChecked();
  await expect(page.getByText("S$0.53")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "Edit selling price rules" }).click();
  await modal.getByLabel("Currency mode").selectOption("custom");
  await modal.getByLabel("Currency code").fill("myr");
  await modal.getByLabel("Conversion rate").fill("4.5");
  await expect(preview.getByText("MYR 2.36")).toBeVisible();
  expect(await modal.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await modal.getByRole("button", { name: "Save rules" }).click();
  await expect(modal).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("MYR 2.36", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit selling price rules" }).click();
  await expect(modal.getByLabel("Currency code")).toHaveValue("MYR");
  await expect(modal.getByLabel("Minimum MYR").first()).toBeVisible();
  await expect(modal.getByLabel("Conversion rate")).toHaveValue("4.5");
  await page.keyboard.press("Escape");
  await page.getByText("Mickey Mouse").first().click();
  await expect(page.getByRole("heading", { name: "Mickey Mouse" })).toBeVisible();
  await expect(page.getByText("MYR 2.36", { exact: true })).toHaveCount(2);
});

test("legacy tab logout revokes the new private workspace live and on reload", async ({ page, context }) => {
  const legacyTab = await context.newPage();
  await legacyTab.route("**/legacy-tab", route => route.fulfill({ contentType: "text/html", body: "Legacy tab" }));
  await legacyTab.goto("/legacy-tab");

  const privateRequests: string[] = [];
  await page.route("**/api/selling-prices{,/**}", async route => {
    privateRequests.push(route.request().method());
    return route.fulfill({ json: { show: true, currencyMode: "direct", fxRate: null, playableFamilyCount: 0, playableCardIds: [], rules: [] } });
  });
  const configAuth: (string | undefined)[] = [];
  await page.route("**/api/auth/config", async route => {
    configAuth.push(route.request().headers().authorization);
    return route.fulfill({ json: { registrationEnabled: true, googleClientId: null } });
  });
  await page.goto("/login");
  await page.getByRole("button", { name: "Use password login" }).click();
  await page.getByLabel("Username").fill("jw");
  await page.getByLabel("Password", { exact: true }).fill("browser-fixture");
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await expect(page.getByRole("button", { name: "Logout" }).first()).toBeVisible();
  await page.goto("/database");
  const toggle = page.getByLabel("Show my selling prices");
  await expect(toggle).toBeChecked();
  expect(configAuth.at(-1)).toBe(`Bearer ${validClientToken}`);
  expect(await legacyTab.evaluate(() => localStorage.getItem("authSession"))).not.toBeNull();

  const requestCountBeforeLogout = privateRequests.length;
  // Keep the first removal observable before the second one, as legacy writes are not atomic.
  await legacyTab.evaluate(() => localStorage.removeItem("token"));
  await expect(toggle).toHaveCount(0);
  await legacyTab.evaluate(() => localStorage.removeItem("user"));
  await Promise.all([page.waitForResponse("**/api/auth/config"), page.reload()]);
  await expect(page.getByText("Mickey Mouse").first()).toBeVisible();
  await expect(toggle).toHaveCount(0);
  expect(configAuth.at(-1)).toBeUndefined();
  expect(privateRequests).toHaveLength(requestCountBeforeLogout);
});

test("two tabs never submit a stale selling toggle as the new account", async ({ page, context }) => {
  const bobTab = await context.newPage();
  await mockApi(bobTab);
  const accounts = { alice: { id: "a", username: "alice" }, bob: { id: "b", username: "bob" } };
  const bobToken = `bob.${validClientToken.split('.')[1]}.test`;
  for (const [tab, username, token] of [[page, "alice", validClientToken], [bobTab, "bob", bobToken]] as const) {
    await tab.route("**/api/auth/login", route => route.fulfill({ json: { user: accounts[username], token } }));
  }
  const reads: string[] = [];
  const writes: string[] = [];
  await page.route("**/api/selling-prices{,/**}", async route => {
    const request = route.request();
    const bearer = request.headers().authorization;
    const actor = bearer === `Bearer ${validClientToken}` ? "alice" : bearer === `Bearer ${bobToken}` ? "bob" : "unknown";
    expect(actor).not.toBe("unknown");
    if (request.method() === "PUT") {
      writes.push(actor);
      return route.fulfill({ json: { show: request.postDataJSON().show } });
    }
    reads.push(actor);
    return route.fulfill({ json: { show: actor === "alice", currencyMode: "direct", fxRate: null, playableFamilyCount: 0, playableCardIds: [], rules: [
      { rarity: null, playable: null, multiplier: actor === "alice" ? 2 : 3, minimumSgd: 0 },
    ] } });
  });
  const login = async (tab: Page, username: string) => {
    await tab.goto("/login");
    await tab.getByRole("button", { name: "Use password login" }).click();
    await tab.getByLabel("Username").fill(username);
    await tab.getByLabel("Password", { exact: true }).fill("browser-fixture");
    await tab.getByRole("button", { name: "Sign In", exact: true }).click();
    await expect(tab.getByRole("button", { name: "Logout" }).first()).toBeVisible();
  };
  // Hold real Chrome's storage notifications to exercise the gap before React updates.
  await page.addInitScript(() => {
    window.addEventListener("storage", event => {
      if (sessionStorage.getItem("holdStorage")) {
        event.stopImmediatePropagation();
        sessionStorage.setItem("receivedStorage", "yes");
      }
    }, true);
  });
  await login(page, "alice");
  await page.goto("/database");
  await expect(page.getByText("S$8.00").first()).toBeVisible();
  await page.getByRole("button", { name: "Edit selling price rules" }).click();
  await page.getByLabel("Multiplier").fill("5");
  await page.evaluate(() => sessionStorage.setItem("holdStorage", "yes"));
  await bobTab.goto("/database");
  await bobTab.getByRole("button", { name: "Logout" }).first().click();
  await login(bobTab, "bob");
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("receivedStorage"))).toBe("yes");
  const toggle = page.getByLabel("Show my selling prices");
  await expect(toggle).toBeChecked();
  await page.evaluate(() => (document.querySelector('section[aria-label="Private selling prices"] input[type="checkbox"]') as HTMLInputElement).click());
  // Same-origin endpoint barriers let a mistakenly sent browser PUT reach the interceptor.
  await page.evaluate(() => fetch("/api/auth/config"));
  expect(writes).toEqual([]);
  expect(new Set(reads)).toEqual(new Set(["alice"]));
  await page.evaluate(() => {
    sessionStorage.removeItem("holdStorage");
    window.dispatchEvent(new StorageEvent("storage", { storageArea: localStorage }));
  });
  await expect(toggle).not.toBeChecked();
  await expect(page.getByRole("form", { name: "Selling price rules" })).toHaveCount(0);
  await expect(page.getByText("S$8.00")).toHaveCount(0);
  expect(reads.at(-1)).toBe("bob");
  await page.getByRole("button", { name: "Edit selling price rules" }).click();
  await expect(page.getByLabel("Multiplier")).toHaveValue("3");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toBeChecked();
  expect(writes).toEqual(["bob"]);
  await bobTab.getByRole("button", { name: "Logout" }).first().click();
  await expect(toggle).toHaveCount(0);
});

test("private activity stays responsive with a long username and remains absent from public collections", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const username = "history_browser_mobile_long_username";
  await page.addInitScript(({ username }) => {
    const token = `header.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }))}.signature`;
    localStorage.setItem("token", token);
    localStorage.setItem("user", JSON.stringify({ id: "user_1", username }));
  }, { username });
  const zero = { quantity: 0, foilQuantity: 0, holofoilQuantity: 0 };
  const one = { quantity: 1, foilQuantity: 0, holofoilQuantity: 0 };
  const operation = { id: "history_1", type: "REMOVE", source: "MANUAL", actorLabel: username, createdAt: new Date().toISOString(), undoOfId: null, revision: 1, changedCards: 1, beforeTotals: one, afterTotals: zero, deltaTotals: { ...zero, quantity: -1 }, undoable: false, undoBlockedReason: "A newer inventory action has occurred." };
  await page.route("**/api/inventory/activity**", async route => {
    const detail = new URL(route.request().url()).pathname.endsWith("/history_1");
    await route.fulfill({ json: detail
      ? { operation, items: [{ id: "change_1", cardId: card.id, card, before: one, after: zero, delta: { ...zero, quantity: -1 } }], pagination: { page: 1, limit: 50, total: 1, totalPages: 1 } }
      : { operations: [operation], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 }, currentRevision: 1, recordingStartedAt: operation.createdAt } });
  });
  await page.route("**/api/cards/card_1", route => route.fulfill({ json: card }));
  await page.goto("/inventory?tab=activity");
  await expect(page.getByRole("heading", { name: "Activity", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
  await expect(page.getByText("A newer inventory action has occurred.")).toBeVisible();
  await page.getByRole("button", { name: "Show card changes" }).click();
  await page.getByRole("button", { name: /Mickey Mouse — Brave Little Tailor/ }).click();
  await expect(page.getByRole("heading", { name: "Price history", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "×", exact: true }).click();
  await expect(page).toHaveURL(/tab=activity/);
  const width = await page.evaluate(() => ({ content: document.documentElement.scrollWidth, viewport: innerWidth }));
  expect(width.content).toBeLessThanOrEqual(width.viewport);
  await page.goto("/collection/user_1?tab=activity");
  await expect(page.getByRole("tab", { name: "Collection", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Activity", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /wipe/i })).toHaveCount(0);
});

test("opens the PSA 10 shortcut with the original eBay SG auction filters", async ({ page, context }) => {
  // The new tab loads the shortcut outside the original page's API mocks.
  await context.route("**/api/auth/config", route => route.fulfill({ json: { registrationEnabled: true, googleClientId: null } }));
  await context.route("https://www.ebay.com.sg/**", route => route.fulfill({ body: "eBay" }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/market-movers?rarity=Iconic");
  const shortcut = page.getByRole("link", { name: "PSA 10 slabs" });
  await expect(shortcut).toHaveAttribute("href", "/psa10");
  const original = "https://www.ebay.com.sg/sch/i.html?_nkw=lorcana&_sacat=0&_from=R40&LH_Auction=1&_sop=1&LH_PrefLoc=2&rt=nc&_udlo=19&Grade=10&_dcat=183454";
  await expect(page.getByRole("link", { name: "All Grade 10" })).toHaveAttribute("href", original);
  const opened = page.waitForEvent("popup");
  await shortcut.click();
  const tab = await opened;
  await expect(tab).toHaveURL(original.replace("lorcana", "lorcana+%22PSA+10%22"));
  await expect(page).toHaveURL(/market-movers\?rarity=Iconic/);
});

test("anonymous user views phase-one price movers", async ({ page }) => {
  await page.goto("/market-movers");
  await expect(page.getByRole("heading", { name: "Price Movers" })).toBeVisible();
  await expect(page.getByText("Mickey Mouse")).toBeVisible();
  await expect(page.getByText("+$5.00 / +100.00%")).toBeVisible();
  // A short list reads as a quiet market rather than a broken page.
  await expect(page.getByText("1 of 10 comparable cards rose · 3 fell · 6 unchanged")).toBeVisible();

  await page.getByLabel("Min previous $").fill("5");
  await expect(page.getByText("Mickey Mouse")).toBeVisible();

  await page.getByLabel("Rarity").selectOption("Enchanted");
  await expect(page.getByText("Enchanted, Epic and Iconic cards are Holofoil-only printings")).toBeVisible();

  // Controls are mirrored into the URL so the view can be shared and reloaded.
  await expect(page).toHaveURL(/rarity=Enchanted/);
  await expect(page).toHaveURL(/minPrevPrice=5/);

  // A shared deep link restores the full view.
  await page.goto("/market-movers?window=7d&type=losers&variant=Holofoil&rarity=Enchanted&field=lowPrice");
  await expect(page.getByLabel("Window")).toHaveValue("7d");
  await expect(page.getByLabel("Variant")).toHaveValue("Holofoil");
  await expect(page.getByLabel("Rarity")).toHaveValue("Enchanted");
  await expect(page.getByLabel("Price field")).toHaveValue("lowPrice");
  await expect(page.getByRole("button", { name: "Top losers" })).toBeVisible();
});

for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
  test(`market movers reuses the database popup without navigation at ${viewport.width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    const path = "/market-movers?window=7d&type=losers&rarity=Iconic";
    await page.goto(path);
    const originalUrl = page.url();
    const title = page.getByRole("button", { name: "View Mickey Mouse", exact: true });
    await title.click();
    await expect(page.getByRole("heading", { name: "Mickey Mouse", level: 2 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Price history", level: 3 })).toBeVisible();
    await expect(page.getByRole("link", { name: /sold/i })).toBeVisible();
    await expect(page).toHaveURL(originalUrl);
    await testInfo.attach(`market-movers-popup-${viewport.width}`, { body: await page.screenshot(), contentType: "image/png" });

    await page.getByRole("button", { name: "×", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Mickey Mouse", level: 2 })).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: /^Window/ })).toHaveValue("7d");
    await expect(page.getByRole("combobox", { name: /^Rarity/ })).toHaveValue("Iconic");
    await expect(page).toHaveURL(originalUrl);

    await title.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Mickey Mouse", level: 2 })).toBeVisible();
    await page.mouse.click(4, viewport.height / 2); // Backdrop margin, clear of the sticky navigation.
    await expect(page.getByRole("heading", { name: "Mickey Mouse", level: 2 })).toHaveCount(0);

    await page.getByRole("button", { name: "View Mickey Mouse artwork and details", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Mickey Mouse", level: 2 })).toBeVisible();
    await expect(page).toHaveURL(originalUrl);
  });
}

test("anonymous user browses database, opens card detail, and runs master-set estimate", async ({ page }) => {
  await page.goto("/database");
  await expect(page.getByText("Mickey Mouse").first()).toBeVisible();

  await page.getByText("Mickey Mouse").first().click();
  await expect(page.getByRole("heading", { name: "Mickey Mouse" })).toBeVisible();
  await expect(page.getByRole("link", { name: /sold/i })).toBeVisible();

  // Price history only offers windows the card has data for: 200 days -> no 1Y.
  // Scope to the chart's own section: other filter bars also expose "All ..." buttons.
  const priceHistory = page.locator("section").filter({ has: page.getByRole("heading", { name: "Price history" }) }).last();
  await expect(priceHistory.getByRole("button", { name: "90D", exact: true })).toBeVisible();
  await expect(priceHistory.getByRole("button", { name: "All", exact: true })).toBeVisible();
  await expect(priceHistory.getByRole("button", { name: "1Y", exact: true })).toHaveCount(0);
  await expect(priceHistory.getByText("Change (90D)")).toBeVisible();

  await page.goto("/master-set");
  await page.selectOption("select", "The First Chapter");
  await page.getByRole("button", { name: /calculate master set/i }).click();
  await expect(page.getByText(/\$4\.00/).first()).toBeVisible();
});

test("authenticated user logs in, sees inventory, and public collection stays read-only", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Use password login" }).click();
  await page.locator('input[type="text"]').fill("jw");
  await page.locator('input[type="password"]').fill("secret1");
  await page.getByRole("button", { name: "Sign In" }).click();

  await expect(page.getByText("Inventory").first()).toBeVisible();
  await page.goto("/database");
  await page.getByRole("button", { name: /add normal card/i }).click();
  await expect(page.getByText("1x").first()).toBeVisible();

  await page.goto("/collection/user_1");
  await expect(page.getByText("Mickey Mouse").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /add normal card/i })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "CSV" })).toHaveCount(0);
});

test("exports all, filtered or hand-picked inventory cards on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(token => {
    localStorage.setItem("token", token);
    localStorage.setItem("user", JSON.stringify({ id: "user_1", username: "jw" }));
  }, validClientToken);
  const tiana = {
    ...card, id: "card_2", name: "Tiana", subtitle: "Party Hostess", setCode: "14",
    cardNumber: "239/204 • EN • 14", color: "Steel", rarity: "Enchanted", foilTypes: ["Tinsel"],
  };
  const entries = [inventoryEntry, {
    ...inventoryEntry, id: "entry_2", cardId: tiana.id, card: tiana, quantity: 0, holofoilQuantity: 2,
  }];
  await page.route(/\/api\/inventory(?:\?.*)?$/, route => {
    const search = new URL(route.request().url()).searchParams.get("search") ?? "";
    return route.fulfill({ json: entries.filter(entry => entry.card.name.includes(search)) });
  });
  const header = "Set Number,Card Number,Variant,Count,Name,Color,Rarity";
  const mickeyRow = "SET1,1,normal,1,Mickey Mouse - Brave Little Tailor,Amber,Legendary";
  const tianaRow = "14,239,holofoil,2,Tiana - Party Hostess,Steel,Enchanted";
  const endpoint = "**/api/inventory/export/csv";
  await page.route(endpoint, route => {
    const req = route.request();
    const ids = req.method() === "GET" ? [card.id, tiana.id] : req.postDataJSON().cardIds;
    const rows = [mickeyRow, tianaRow].filter((_, i) => ids.includes(entries[i].cardId));
    return route.fulfill({ contentType: "text/csv", body: [header, ...rows].join("\r\n") });
  });
  const downloadCsv = async (name: string, rows: string[], cardIds?: string[]) => {
    const [request, download] = await Promise.all([
      page.waitForRequest(endpoint), page.waitForEvent("download"),
      page.getByRole("button", { name, exact: true }).click(),
    ]);
    expect(request.method()).toBe(cardIds ? "POST" : "GET");
    expect(request.headers().authorization).toBe(`Bearer ${validClientToken}`);
    if (cardIds) expect(request.postDataJSON()).toEqual({ cardIds });
    expect(download.suggestedFilename()).toMatch(/\.csv$/);
    expect(await readFile(await download.path(), "utf8")).toBe([header, ...rows].join("\r\n"));
  };

  await page.goto("/inventory");
  await page.getByRole("button", { name: "CSV" }).click();
  const mickey = page.getByRole("checkbox", { name: /^Select Mickey Mouse/ });
  await mickey.check();
  await page.getByRole("button", { name: "Grid" }).click();
  await expect(mickey).toBeChecked();
  await page.getByPlaceholder("Search by name...").fill("Tiana");
  await expect(page.getByRole("checkbox", { name: /^Select Tiana/ })).toBeVisible();
  await expect(mickey).toHaveCount(0);
  await downloadCsv("Export filtered (1)", [tianaRow], [tiana.id]);
  await downloadCsv("Export selected (1)", [mickeyRow], [card.id]);
  await downloadCsv("Export all", [mickeyRow, tianaRow]);
  await page.getByPlaceholder("Search by name...").clear();
  await expect(mickey).toBeChecked();
  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect(page.getByRole("button", { name: "Export selected (0)" })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("user edits public profile and shared collection profile tab only shows visible fields", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Use password login" }).click();
  await page.locator('input[type="text"]').fill("jw");
  await page.locator('input[type="password"]').fill("secret1");
  await page.getByRole("button", { name: "Sign In" }).click();

  await page.getByRole("link", { name: "jw" }).first().click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByRole("heading", { name: "Profile Settings" })).toBeVisible();
  await page.getByLabel("Upload profile picture").setInputFiles("e2e/fixtures/avatar.png");
  await expect(page.getByText("Edit profile picture")).toBeVisible();
  await page.getByLabel("Rotate right").click();
  await page.getByRole("button", { name: "Save picture" }).click();

  await page.getByLabel("Country of residence").fill("Singapore");
  await page.getByRole("textbox", { name: "Instagram", exact: true }).fill("john.cards");
  await page.getByRole("textbox", { name: "Telegram", exact: true }).fill("johntelegram");
  await page.getByRole("textbox", { name: "Email", exact: true }).fill("john@example.com");
  await page.getByRole("textbox", { name: "HP number", exact: true }).fill("+659****9999");
  await page.getByLabel("Show Instagram publicly").check();
  await page.getByLabel("Show Telegram publicly").check();
  await page.getByRole("button", { name: "Save profile" }).click();

  await page.goto("/collection/user_1?tab=profile");
  await expect(page.getByRole("tab", { name: "Profile" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Singapore")).toBeVisible();
  await expect(page.getByRole("link", { name: "Instagram" })).toHaveAttribute("href", "https://instagram.com/john.cards");
  await expect(page.getByRole("link", { name: "Telegram" })).toHaveAttribute("href", "https://t.me/johntelegram");
  await expect(page.getByText("john@example.com")).toHaveCount(0);
  await expect(page.getByText("+6599999999")).toHaveCount(0);
});

test("collector workspace previews inventory edits and tracks completion on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    localStorage.setItem("token", "header." + btoa(JSON.stringify({ exp: Math.floor(Date.now()/1000)+3600 })) + ".signature");
    localStorage.setItem("user", JSON.stringify({ id: "user_1", username: "collector" }));
  });
  const zero = { quantity: 0, foilQuantity: 0, holofoilQuantity: 0 };
  const before = { ...zero, quantity: 1 };
  let counts = before;
  let staged = before;
  let commits = 0;
  await page.route("**/api/collector", route => route.fulfill({ json: {
    isOperator: false, cards: [{...card, imageObjectKey:null}], entries: [{ cardId: card.id, ...counts }], plans: [], ledger: [], policy: null, overrides: [],
  } }));
  await page.route("**/api/collector/history", route => route.fulfill({ json: { points: [], movers: [], comparison: null, changes: [] } }));
  await page.route("**/api/collector/rates", route => route.fulfill({ json: { date: new Date().toISOString().slice(0,10), rates: { USD:1, SGD:1.3 }, stale: false } }));
  await page.route("**/api/inventory/previews", async route => {
    const body = route.request().postDataJSON();
    expect(body.action).toBe("EDIT");
    expect(body.edits[0].before).toEqual(before);
    staged = body.edits[0].after;
    return route.fulfill({ json: { id:"p1", action:"EDIT", expiresAt:new Date(Date.now()+600000).toISOString(), inventoryRevision:0, canExecute:true, blockedReason:null, changedCards:1, removedCounts:zero, beforeTotals:before, afterTotals:staged, items:[{id:"item",cardId:card.id,card,before,after:staged,delta:{...zero,quantity:staged.quantity-1}}], pagination:{page:1,limit:50,total:1,totalPages:1},committed:false,committedOperationId:null } });
  });
  await page.route("**/api/inventory/previews/p1/commit", route => {
    commits++; counts=staged;
    return route.fulfill({json:{operation:null,replayed:false,changedCards:1,removedCounts:zero}});
  });
  await page.goto("/collector");
  await expect(page.getByRole("heading",{name:"Collector workspace"})).toBeVisible();
  await expect(page.getByText("Catalog health (operator)")).toHaveCount(0);
  await page.getByLabel("Display currency").selectOption("SGD");
  await expect(page.getByText(/SGD.*5.20/).first()).toBeVisible();
  await page.getByRole("button",{name:"Completion",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Missing cards"})).toBeVisible();
  await page.getByRole("button",{name:"Bulk edit",exact:true}).click();
  await page.getByRole("textbox",{name:"Mickey Mouse – Brave Little Tailor Normal"}).fill("25");
  await page.getByRole("button",{name:"Review changes"}).click();
  await expect(page.getByRole("button",{name:"Confirm inventory changes"})).toBeVisible();
  expect(commits).toBe(0);
  await page.getByRole("button",{name:"Confirm inventory changes"}).click();
  await expect(page.getByText(/Saved 1 cards/)).toBeVisible();
  expect(commits).toBe(1);
  expect(counts.quantity).toBe(25);
  const width = await page.evaluate(() => ({ content: document.documentElement.scrollWidth, viewport: innerWidth }));
  expect(width.content).toBeLessThanOrEqual(width.viewport);
});

test("market intelligence is members-only and all four sections work on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const dateNow = "2026-11-30T00:00:00Z";
  const changes = [1,7,30,90].map(days => ({days,from:"2026-11-01T00:00:00Z",change:days===90?null:5}));
  const technical = {price:20,sourceUpdatedAt:dateNow,observations:20,changes,low:15,high:25,average7:20,average30:21,median30:25,volatility:3,drawdown:-20,relative7:1};
  const report = {status:"NOT_CONFIGURED",updatedAt:null,payload:null};
  const premiumCard = {...card,rarity:"Enchanted",imageUrl:"https://example.test/card.jpg"};
  await page.route("**/api/card-images/card_1",route=>route.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" width="48" height="67"><rect width="48" height="67" fill="gold"/></svg>'}));
  const opportunity = {card:premiumCard,variant:"normal",technical,fundamentalScore:null,fundamentalCoverage:0,sentimentScore:null,confidence:"Insufficient",referencePrice:25,discount:20,signal:"Momentum watch",category:"momentum",reason:"Observed price movement",researchedAt:null,competitiveScore:null};
  let requests = 0, operator = false, bulkRequests = 0;
  let opportunityFilters=new URLSearchParams();
  let job: null | {generation:string;status:string;total:number;processed:number;completed:number;skipped:number;failed:number;unavailable:number;sourceUpdatedAt:string;startedAt:string;finishedAt:string|null;message:string|null;current:null|{cardId:string;variant:string;label:string}} = null;
  await page.route("**/api/intelligence/**", async route => {
    requests++;
    expect(route.request().headers()["authorization"]).toBe("Bearer "+validClientToken);
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith("/overview"))return route.fulfill({json:{asOf:dateNow,priced:1,catalogPrintings:3,regime:"Bullish",windows:changes.map(c=>({...c,to:dateNow,compared:1,rising:1,falling:0,unchanged:0})),index:[{date:"2026-11-01T00:00:00Z",index:100,compared:1},{date:dateNow,index:105,compared:1}],strongestSets:[],strongestRarities:[],report,previous:[],top:[opportunity],aiConfigured:operator,isOperator:operator}});
    if(path.includes("/bulk")) {
      bulkRequests++;
      expect(operator).toBe(true);
      if(path.endsWith("/check"))return route.fulfill({json:{ok:true,message:"API key accepted, account balance available, configured model listed."}});
      if(path.endsWith("/start")) job={generation:"bulk-1",status:"RUNNING",total:3,processed:1,completed:1,skipped:0,failed:0,unavailable:0,sourceUpdatedAt:dateNow,startedAt:dateNow,finishedAt:null,message:null,current:{cardId:"card_1",variant:"normal",label:"Mickey Mouse"}};
      if(job&&path.endsWith("/pause"))job={...job,status:"PAUSED",current:null};
      if(job&&path.endsWith("/resume"))job={...job,status:"RUNNING"};
      if(job&&path.endsWith("/cancel"))job={...job,status:"CANCELLED",finishedAt:dateNow};
      return route.fulfill({json:{configured:true,job,configuration:{configured:true,hasApiKey:true,model:"deepseek-v4-pro",searchProvider:"deepseek",error:null}}});
    }
    if(path.endsWith("/opportunities")){opportunityFilters=new URL(route.request().url()).searchParams;return route.fulfill({json:{asOf:dateNow,items:[opportunity],total:1,page:1,limit:40,rarities:["Iconic","Enchanted","Special","Promo","Epic"]}});}
    if(path.endsWith("/cards"))return route.fulfill({json:[premiumCard]});
    if(path.endsWith("/cards/card_1"))return route.fulfill({json:{card:premiumCard,variant:"normal",technical,points:[],asOf:dateNow,report,opportunity,aiConfigured:false}});
    if(path.endsWith("/advisor"))return route.fulfill({json:{asOf:dateNow,budget:500,objective:"collector",shortlist:[],spent:0,remaining:500,pricedCopies:1,unpricedCopies:0,concentration:[],wishlistAtTarget:[],surplus:[],risk:[]}});
    return route.fulfill({status:404,json:{error:"Unmocked intelligence route"}});
  });
  await page.goto("/database");
  await expect(page.getByRole("link",{name:"Market Intelligence",exact:true})).toHaveCount(0);
  await page.goto("/intelligence");
  await expect(page).toHaveURL(/\/login$/);
  expect(requests).toBe(0);
  await page.getByRole("button",{name:"Use password login"}).click();
  await page.locator('input[type="text"]').fill("jw");
  await page.locator('input[type="password"]').fill("secret1");
  await page.getByRole("button",{name:"Sign In"}).click();
  await page.getByRole("link",{name:"Market Intelligence",exact:true}).last().click();
  await expect(page.getByRole("heading",{name:"Lorcana market radar"})).toBeVisible();
  await expect(page.getByText("Bullish")).toBeVisible();
  await expect(page.getByRole("button",{name:/Analyse All Collectibles/})).toHaveCount(0);
  expect(bulkRequests).toBe(0);
  await page.getByRole("tab",{name:"Opportunities",exact:true}).click();
  await expect(page.getByText("Momentum watch")).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(page.getByText("Market price",{exact:true})).toBeVisible();
  const cardLink=page.getByRole("link",{name:/View card: Mickey Mouse/});
  await expect(cardLink).toHaveAttribute("href","/database/card_1");
  await expect(cardLink).toHaveAttribute("target","_blank");
  const thumbnail=cardLink.getByRole("img");
  await expect(thumbnail).toHaveAttribute("src","/api/card-images/card_1");
  await expect.poll(()=>thumbnail.evaluate((image:HTMLImageElement)=>image.complete&&image.naturalWidth>0)).toBe(true);
  await page.getByRole("button",{name:"Filters",exact:true}).click();
  const filterSheet=page.getByRole("dialog",{name:"Opportunity filters"});
  await expect(filterSheet).toBeVisible();
  await page.setViewportSize({width:320,height:700});
  const narrowWidth=await page.evaluate(()=>({content:document.documentElement.scrollWidth,viewport:innerWidth}));
  expect(narrowWidth.content).toBeLessThanOrEqual(narrowWidth.viewport);
  await page.setViewportSize({width:390,height:844});
  await filterSheet.getByText(/About research categories/).click();
  await expect(filterSheet.locator("details").getByText(/Competitive-demand factor assessed/)).toBeVisible();
  await filterSheet.getByRole("button",{name:/^Opportunity categories/}).click();
  await filterSheet.getByRole("checkbox",{name:"Buy candidates",exact:true}).check();
  await filterSheet.getByRole("checkbox",{name:"Momentum opportunities",exact:true}).check();
  await filterSheet.getByRole("button",{name:/^Rarity/}).click();
  await filterSheet.getByRole("checkbox",{name:"Iconic",exact:true}).check();
  await filterSheet.getByRole("checkbox",{name:"Promo",exact:true}).check();
  await expect.poll(()=>opportunityFilters.get("category")).toBe("buy,momentum");
  await expect.poll(()=>opportunityFilters.get("rarity")).toBe("Iconic,Promo");
  await filterSheet.getByRole("button",{name:/Show (?:\d+ )?results?/}).click();
  await expect(filterSheet).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Filters (4)"})).toBeVisible();
  await page.getByRole("searchbox",{name:"Search card / set"}).fill("Mickey");
  await expect.poll(()=>opportunityFilters.get("search")).toBe("Mickey");
  await expect(page.getByRole("button",{name:"Apply filters"})).toHaveCount(0);
  await page.setViewportSize({width:1280,height:844});
  await expect(page.getByRole("checkbox",{name:"Buy candidates",exact:true})).toHaveCount(0);
  const screener=page.getByRole("heading",{name:"Opportunity screener"}).locator("..");
  const compactHeight=(await screener.boundingBox())!.height;
  await page.getByRole("button",{name:"Opportunity categories 2 selected"}).click();
  await expect(page.getByRole("checkbox",{name:"Buy candidates",exact:true})).toBeChecked();
  expect((await screener.boundingBox())!.height).toBe(compactHeight);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("table")).toBeVisible();
  await expect(page.getByRole("table").getByRole("link",{name:/View card: Mickey Mouse/})).toHaveAttribute("href","/database/card_1");
  await expect(page.getByRole("table").getByRole("img",{name:"Mickey Mouse – Brave Little Tailor card"})).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  await page.getByRole("button",{name:"Research →"}).click();
  await expect(page.getByRole("heading",{name:"Mickey Mouse – Brave Little Tailor"})).toBeVisible();
  await expect(page.getByText(/AI provider is not configured/)).toBeVisible();
  await page.getByRole("tab",{name:"My collection advisor"}).click();
  await expect(page.getByRole("heading",{name:"Ranked acquisition shortlist"})).toBeVisible();
  const width=await page.evaluate(()=>({content:document.documentElement.scrollWidth,viewport:innerWidth}));
  expect(width.content).toBeLessThanOrEqual(width.viewport);
  operator=true;
  await page.goto("/intelligence");
  await expect(page.getByText(/Model: deepseek-v4-pro/)).toBeVisible();
  await page.getByRole("button",{name:"Check AI connection"}).click();
  await expect(page.getByText(/API key accepted, account balance available/)).toBeVisible();
  await page.getByRole("button",{name:/Analyse All Collectibles/}).click();
  await expect(page.getByText("1 / 3 printings processed")).toBeVisible();
  await page.getByRole("button",{name:"Pause",exact:true}).click();
  await expect(page.getByRole("button",{name:"Resume",exact:true})).toBeVisible();
  await page.reload();
  await page.getByRole("button",{name:"Resume",exact:true}).click();
  await page.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(page.getByText("Cancelled",{exact:true})).toBeVisible();
  const operatorWidth=await page.evaluate(()=>({content:document.documentElement.scrollWidth,viewport:innerWidth}));
  expect(operatorWidth.content).toBeLessThanOrEqual(operatorWidth.viewport);
});

test("adds Enchanted Tiana – Party Hostess as a Holofoil from the Database grid", async ({ page }) => {
  await page.addInitScript(token => {
    localStorage.setItem("token", token);
    localStorage.setItem("user", JSON.stringify({ id: "user_1", username: "jw" }));
  }, validClientToken);
  const tiana = {
    ...card, id: "tiana_239", externalId: 3504, name: "Tiana", subtitle: "Party Hostess", character: "Tiana",
    setCode: "14", setName: "Hyperia City", cardNumber: "239/204 • EN • 14", rarity: "Enchanted",
    foilTypes: ["Tinsel"], prices: [{ ...card.prices[0], variant: "Holofoil", marketPrice: 76.43 }],
  };
  await page.route("**/api/cards?**", route => route.fulfill({ json: {
    cards: [tiana], pagination: { page: 1, limit: 40, total: 1, totalPages: 1 },
  } }));
  await page.route("**/api/inventory", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: [] });
    const added = route.request().postDataJSON();
    expect(added).toEqual({ cardId: tiana.id, quantity: 0, foilQuantity: 0, holofoilQuantity: 1 });
    return route.fulfill({ status: 201, json: { ...inventoryEntry, ...added, card: tiana } });
  });
  await page.goto("/database");
  await expect(page.getByLabel("Holofoil quantity")).toHaveValue("0");
  await expect(page.getByRole("button", { name: /^Add (normal|foil) card$/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Add holofoil card" }).click();
  await expect(page.getByLabel("Holofoil quantity")).toHaveValue("1");
  await expect(page.getByText("1x", { exact: true })).toBeVisible();
});

test("stars whole families with prices hidden and clears only after confirmation on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(token => {
    localStorage.setItem("token", token);
    localStorage.setItem("user", JSON.stringify({ id: "user_1", username: "jw" }));
  }, validClientToken);
  const promo = { ...card, id: "promo", setName: "Promo", cardNumber: "P1" };
  const other = { ...card, id: "other", subtitle: "True Friend" };
  let starred = false;
  let clears = 0;
  const summary = () => ({ playableFamilyCount: starred ? 1 : 0, playableCardIds: starred ? [card.id, promo.id] : [] });
  await page.route("**/api/selling-prices", route => route.fulfill({ json: {
    show: false, currencyMode: "direct", fxRate: null, rules: [], ...summary(),
  } }));
  await page.route("**/api/selling-prices/playable", route => {
    if (route.request().method() === "DELETE") {
      starred = false;
      clears++;
    } else {
      starred = route.request().postDataJSON().playable;
    }
    return route.fulfill({ json: summary() });
  });
  await page.route("**/api/cards?**", route => {
    const filter = new URL(route.request().url()).searchParams.get("playable");
    const cards = [card, promo, other].filter(c => !filter || summary().playableCardIds.includes(c.id) === (filter === "yes"));
    return route.fulfill({ json: { cards, pagination: { page: 1, total: cards.length, totalPages: 1, limit: 40 } } });
  });
  await page.goto("/database");
  const star = page.getByRole("button", { name: /Star all printings of Mickey Mouse — Brave Little Tailor · The First Chapter/ });
  const filter = page.getByLabel("Playability");
  const tile = star.locator("..");
  const quantity = tile.getByText("1x", { exact: true });
  await expect(quantity).toBeVisible();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const bounds = (await tile.boundingBox())!;
    const button = (await star.boundingBox())!;
    const badge = (await quantity.boundingBox())!;
    expect(bounds.x + bounds.width - button.x - button.width).toBeLessThan(10);
    expect(button.y - bounds.y).toBeLessThan(10);
    expect(badge.y).toBeGreaterThan(button.y + button.height);
  }
  await star.click();
  await expect(page.getByText(/1 Playable · 2 printings/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Unstar all/ })).toHaveCount(2);
  await expect(page).toHaveURL(/\/database$/);
  await page.reload();
  await filter.selectOption("no");
  await expect(page.getByText("Brave Little Tailor", { exact: true })).toHaveCount(0);
  await expect(page.getByText("True Friend", { exact: true }).first()).toBeVisible();
  await filter.selectOption("yes");
  await page.getByRole("button", { name: /^Unstar all.*Promo/ }).click();
  await expect(page.getByText("No cards match your Playable filter.")).toBeVisible();
  await filter.selectOption("");
  await star.click();
  const clear = page.getByRole("button", { name: "Clear all Playables" });
  await clear.click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(clears).toBe(0);
  await clear.click();
  await page.getByRole("button", { name: "Clear all stars" }).click();
  await expect(clear).toBeDisabled();
  await expect(page.getByText(/0 Playables · 0 printings/)).toBeVisible();
  expect(clears).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("imports a Playables file, confirms replacement and exports one line per family on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(token => {
    localStorage.setItem("token", token);
    localStorage.setItem("user", JSON.stringify({ id: "user_1", username: "jw" }));
  }, validClientToken);
  const promo = { ...card, id: "promo", setName: "Promo", cardNumber: "P1" };
  const other = { ...card, id: "other", subtitle: "True Friend" };
  const title = "Mickey Mouse - Brave Little Tailor";
  const text = `4x ${title}`;
  const exported = `1 ${title}\n`;
  const writes: unknown[] = [];
  await page.route("**/api/cards?**", route => route.fulfill({ json: {
    cards: [card, promo, other], pagination: { page: 1, total: 3, totalPages: 1, limit: 40 },
  } }));
  await page.route("**/api/selling-prices", route => route.fulfill({ json: {
    show: false, currencyMode: "direct", fxRate: null, rules: [], playableFamilyCount: 1, playableCardIds: [other.id],
  } }));
  await page.route("**/api/selling-prices/playable/import", route => {
    const request = route.request();
    if (request.method() === "POST") {
      expect(request.postDataJSON()).toMatchObject({ text, mode: "replace" });
      return route.fulfill({ json: {
        matches: [{ title, printings: 2, starred: false }], duplicates: 0, issues: [],
        removed: [{ title: "Mickey Mouse - True Friend", printings: 1 }], revision: "token",
      } });
    }
    expect(request.method()).toBe("PUT");
    writes.push(request.postDataJSON());
    return route.fulfill({ json: { playableFamilyCount: 1, playableCardIds: [card.id, promo.id] } });
  });
  await page.route("**/api/selling-prices/playable/export", route => route.fulfill({ json: { text: exported } }));

  await page.goto("/database");
  await page.getByRole("button", { name: "Import Playables" }).click();
  const dialog = page.getByRole("dialog");
  const mode = dialog.getByLabel("Import mode");
  await expect(mode).toHaveValue("add");
  await dialog.getByLabel("Upload .txt").setInputFiles({
    name: "deck.txt", mimeType: "text/plain", buffer: Buffer.from(text),
  });
  await expect(dialog.getByLabel("Decklist")).toHaveValue(text);
  await expect(dialog.getByLabel("Decklist")).toHaveCSS("font-family", /^"Inter Variable"/);
  await mode.selectOption("replace");
  await dialog.getByRole("button", { name: "Preview list" }).click();
  await expect(dialog.getByText(title)).toBeVisible();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.getByRole("button", { name: "Replace all" }).click();
  const confirm = dialog.getByRole("button", { name: "Confirm replacement" });
  await expect(confirm).toBeVisible();
  expect(writes).toHaveLength(0);
  await confirm.click();
  await expect(dialog).not.toBeVisible();
  expect(writes).toEqual([expect.objectContaining({ text, mode: "replace", revision: "token", confirmReplace: true })]);
  await expect(page.getByRole("button", { name: /^Unstar all.*Brave Little Tailor/ })).toHaveCount(2);
  await expect(page.getByRole("button", { name: /^Star all.*True Friend/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export Playables" }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toMatch(/\.txt$/);
  expect(await readFile(await download.path(), "utf8")).toBe(exported);
});
