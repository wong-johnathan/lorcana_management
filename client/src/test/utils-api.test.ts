import { beforeEach, describe, expect, it, vi } from "vitest";
import { availableInventoryVariants, isInventoryVariantAvailable, totalInventoryCount } from "../utils/cardVariants";
import { formatTimeAgo } from "../utils/format";
import { auth, cards, inventory, sync, settings, publicCollection, sellingPrices, profile as profileApi } from "../services/api";
import { readSessionRecord, storeCredentials } from "../services/authSession";

describe("client utility helpers", () => {
  it("derives inventory variants from foilTypes and totals quantities", () => {
    expect(availableInventoryVariants({} as any)).toEqual(["normal"]);
    expect(availableInventoryVariants({ foilTypes: [] } as any)).toEqual(["normal"]);
    expect(availableInventoryVariants({ foilTypes: ["None"] } as any)).toEqual(["normal"]);
    expect(availableInventoryVariants({ foilTypes: ["Silver"] } as any)).toEqual(["foil"]);
    expect(availableInventoryVariants({ foilTypes: ["Lava"] } as any)).toEqual(["holofoil"]);
    expect(availableInventoryVariants({ foilTypes: ["Tinsel"] })).toEqual(["holofoil"]);
    expect(availableInventoryVariants({ foilTypes: ["None", "Silver", "Magma"] } as any)).toEqual(["normal", "foil", "holofoil"]);
    expect(isInventoryVariantAvailable({ foilTypes: ["Silver"] } as any, "foil")).toBe(true);
    expect(isInventoryVariantAvailable({ foilTypes: ["Silver"] } as any, "normal")).toBe(false);
    expect(totalInventoryCount({ quantity: 1, foilQuantity: 2, holofoilQuantity: 3 })).toBe(6);
    expect(totalInventoryCount({ quantity: 1 })).toBe(1);
    expect(totalInventoryCount({})).toBe(0);
  });

  it("formats relative times", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-02T00:00:00Z"));
    expect(formatTimeAgo("")).toBe("");
    expect(formatTimeAgo("2026-01-01T23:59:30Z")).toBe("just now");
    expect(formatTimeAgo("2026-01-01T23:30:00Z")).toBe("30m ago");
    expect(formatTimeAgo("2026-01-01T21:00:00Z")).toBe("3h ago");
    expect(formatTimeAgo("2025-12-30T00:00:00Z")).toBe("3d ago");
    vi.useRealTimers();
  });
});

describe("API client wrapper", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });

  it("requests an authenticated CSV for all cards or the exact IDs selected", async () => {
    localStorage.setItem("token", "abc");
    const file = new Blob(["csv"], { type: "text/csv" });
    fetchMock.mockResolvedValue({ ok: true, blob: async () => file });
    await expect(inventory.exportCsv()).resolves.toBe(file);
    expect(fetchMock).toHaveBeenCalledWith("/api/inventory/export/csv", expect.objectContaining({
      headers: expect.objectContaining({ Authorization: "Bearer abc" }),
    }));
    expect(fetchMock.mock.calls[0][1].body).toBeUndefined();
    await expect(inventory.exportCsv(["id_2"])).resolves.toBe(file);
    expect(fetchMock).toHaveBeenLastCalledWith("/api/inventory/export/csv", expect.objectContaining({
      method: "POST", body: JSON.stringify({ cardIds: ["id_2"] }),
    }));
  });

  it("rejects CSV errors and discards files when the account changes", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ error: "Invalid selection" }) });
    await expect(inventory.exportCsv([])).rejects.toThrow("Invalid selection");
    fetchMock.mockResolvedValueOnce({ ok: true, blob: async () => {
      localStorage.setItem("token", "another-account");
      return new Blob(["csv"]);
    } });
    await expect(inventory.exportCsv()).rejects.toThrow("Session changed");
  });

  it("sends JSON requests, auth headers, and parses responses", async () => {
    localStorage.setItem("token", "abc");
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ token: "new", user: { id: "u", username: "jw" } }) });
    await expect(auth.login("JW", "secret")).resolves.toEqual({ token: "new", user: { id: "u", username: "jw" } });
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/login", expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({ "Content-Type": "application/json", Authorization: "Bearer abc" }),
      body: JSON.stringify({ username: "JW", password: "secret" }),
    }));
  });

  it("dispatches auth:expired only for explicit expired-token 401s", async () => {
    const expired = vi.fn();
    window.addEventListener("auth:expired", expired);
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({ error: "Invalid or expired token" }) });
    await expect(cards.get("card_1")).rejects.toThrow("Invalid or expired token");
    expect(expired).toHaveBeenCalledOnce();

    fetchMock.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({ error: "Authentication required" }) });
    await expect(inventory.stats()).rejects.toThrow("Authentication required");
    expect(expired).toHaveBeenCalledOnce();
  });

  it("attaches status and body to thrown API errors", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: "Insufficient quantity", entryId: "entry_1" }) });
    const error = await inventory.update("entry_1", { quantity: 2 }).catch((err: any) => err);
    expect(error.message).toBe("Insufficient quantity");
    expect(error.status).toBe(409);
    expect(error.body).toEqual({ error: "Insufficient quantity", entryId: "entry_1" });
  });

  it("sends private decklist text only in the request body and scopes export to the active session", async () => {
    const signal = new AbortController().signal;
    const session = { token: "alice", user: { id: "a", username: "alice" }, id: 1, signal, isCurrent: () => true };
    const input = { mode: "add" as const, text: "4 Let It Go" };
    const draft = { ...input, revision: "reviewed", confirmReplace: false };
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    await sellingPrices.previewPlayables(input.text, input.mode, session, signal);
    await sellingPrices.importPlayables(draft, session, signal);
    await sellingPrices.exportPlayables(session, signal);
    const headers = expect.objectContaining({ Authorization: "Bearer alice" });
    expect(fetchMock.mock.calls).toEqual([
      ["/api/selling-prices/playable/import", expect.objectContaining({ method: "POST", headers, body: JSON.stringify({ text: input.text, mode: input.mode }) })],
      ["/api/selling-prices/playable/import", expect.objectContaining({ method: "PUT", headers, body: JSON.stringify(draft) })],
      ["/api/selling-prices/playable/export", expect.objectContaining({ cache: "no-store", headers })],
    ]);
  });

  it("discards an old pricing response even if the storage notification has not arrived", async () => {
    const credentials = { token: "alice-fixture", user: { id: "a", username: "alice" } };
    storeCredentials(credentials);
    const record = readSessionRecord();
    const controller = new AbortController();
    const session = { ...credentials, id: 1, signal: controller.signal, isCurrent: () => readSessionRecord() === record };
    let resolve!: (value: { show: boolean }) => void;
    const parse = vi.fn(() => new Promise(r => { resolve = r; }));
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: parse });
    const pending = sellingPrices.get(controller.signal, session);
    await Promise.resolve();
    expect(parse).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer alice-fixture");
    storeCredentials({ token: "bob-fixture", user: { id: "b", username: "bob" } });
    resolve({ show: true });
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await expect(sellingPrices.setVisibility(false, session, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).toHaveBeenCalledOnce();
  });



  it("surfaces fallback API errors and supports queryless endpoints", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
    await expect(cards.filters()).rejects.toThrow("Request failed");

    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ cards: [] }) });
    await expect(cards.list()).resolves.toEqual({ cards: [] });
    expect(fetchMock).toHaveBeenLastCalledWith("/api/cards", expect.any(Object));

    localStorage.removeItem("token");
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true }) });
    await inventory.stats();
    expect(fetchMock).toHaveBeenLastCalledWith("/api/inventory/stats", expect.objectContaining({ headers: { "Content-Type": "application/json" } }));
  });

  it("covers exported endpoint methods and 204 empty responses", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 204, json: async () => ({}) });
    await expect(inventory.remove("entry_1")).resolves.toBeUndefined();

    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) });
    await Promise.all([
      auth.register("a", "secret"),
      auth.googleLogin("google-id-token"),
      auth.linkGoogle("google-link-token"),
      auth.deleteAccount("jw", "DELETE"),
      auth.config(),
      cards.list({ search: "Mickey" }),
      cards.priceMovers({ window: "30d", type: "volatile", variant: "all", rarity: "Enchanted", set: "Attack of the Vine", field: "marketPrice", limit: 25, minPrevPrice: "5", minCurrentPrice: "7.5", minChangePercent: "25" }),
      cards.filters(),
      cards.masterSetEstimate({ setName: "Set" }),
      inventory.list({ color: "Amber" }),
      inventory.add("card_1", 1, 0, 0),
      inventory.update("entry_1", { quantity: 2 }),
      inventory.createPreview("WIPE"),
      inventory.preview("preview_1"),
      inventory.commitPreview("preview_1"),
      inventory.activity(),
      inventory.activity({ type: "UPDATE", source: "MANUAL", search: "Elsa", from: "2026-01-01", to: "2026-11-29", page: 2, limit: 20 }),
      inventory.activityDetail("operation_1"),
      inventory.undo("operation_1"),
      inventory.getPolicy(),
      inventory.updatePolicy({ keepNormalQuantity: 4, keepFoilQuantity: 1, keepHolofoilQuantity: 1 }),
      inventory.createPreview("TRIM"),
      inventory.getRetentionOverride("card_1"),
      inventory.updateRetentionOverride("card_1", { keepNormalQuantity: 8 }),
      inventory.deleteRetentionOverride("card_1"),
      sync.refresh(),
      sync.refreshStatus(),
      sync.prices(),
      sync.pricesStatus(),
      settings.get(),
      settings.update({ publicEnabled: true }),
      profileApi.get(),
      profileApi.update({
        displayName: "John",
        countryOfResidence: "Singapore",
        instagram: "john",
        instagramVisible: true,
        telegram: null,
        telegramVisible: false,
        facebook: null,
        facebookVisible: false,
        email: null,
        emailVisible: false,
        phoneNumber: null,
        phoneNumberVisible: false,
      }),
      profileApi.uploadPhoto({ dataUrl: "data:image/png;base64,AAAA", contentType: "image/png" }),
      profileApi.deletePhoto(),
      publicCollection.get("user_1", { rarity: "Common" }),
    ]);
    expect(fetchMock).toHaveBeenCalledWith("/api/cards?search=Mickey", expect.any(Object));
    expect(fetchMock).toHaveBeenCalledWith("/api/cards/price-movers?window=30d&type=volatile&variant=all&rarity=Enchanted&set=Attack+of+the+Vine&field=marketPrice&limit=25&minPrevPrice=5&minCurrentPrice=7.5&minChangePercent=25", expect.any(Object));
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/google", expect.objectContaining({ method: "POST" }));
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/link-google", expect.objectContaining({ method: "POST", body: JSON.stringify({ credential: "google-link-token" }) }));
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/me", expect.objectContaining({ method: "DELETE", body: JSON.stringify({ confirmUsername: "jw", confirmText: "DELETE" }) }));
    expect(fetchMock).toHaveBeenCalledWith("/api/public/collection/user_1?rarity=Common", expect.any(Object));
    expect(fetchMock).toHaveBeenCalledWith("/api/inventory/previews", expect.objectContaining({ method: "POST", body: JSON.stringify({ action: "TRIM" }) }));
    expect(fetchMock).toHaveBeenCalledWith("/api/inventory/previews", expect.objectContaining({ method: "POST", body: JSON.stringify({ action: "WIPE" }) }));
    expect(fetchMock).toHaveBeenCalledWith("/api/inventory/previews/preview_1?page=1&limit=50", expect.any(Object));
    expect(fetchMock).toHaveBeenCalledWith("/api/inventory/previews/preview_1/commit", expect.objectContaining({ method: "POST", body: "{}" }));
    expect(fetchMock).toHaveBeenCalledWith("/api/inventory/activity?type=UPDATE&source=MANUAL&search=Elsa&from=2026-01-01&to=2026-11-29&page=2&limit=20", expect.any(Object));
    expect(fetchMock).toHaveBeenCalledWith("/api/inventory/activity/operation_1?page=1&limit=50", expect.any(Object));
    expect(fetchMock).toHaveBeenCalledWith("/api/inventory/activity/operation_1/undo", expect.objectContaining({ method: "POST", body: "{}" }));
  });
});
