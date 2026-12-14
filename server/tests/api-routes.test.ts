import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

const googleMocks = vi.hoisted(() => ({
  verifyIdToken: vi.fn(),
}));

vi.mock("google-auth-library", () => ({
  OAuth2Client: vi.fn(function OAuth2Client() {
    return { verifyIdToken: googleMocks.verifyIdToken };
  }),
}));

vi.mock("../src/services/objectStorage.js", () => ({
  deleteProfileImage: vi.fn().mockResolvedValue(undefined),
  cardImageExists: vi.fn().mockResolvedValue(false),
  cardImagePublicUrl: vi.fn((key: string) => `/api/profile-images/${key}`),
  makeCardImageObjectKey: vi.fn((cardId: string) => `card-images/${cardId}/mock.jpg`),
  uploadCardImage: vi.fn().mockResolvedValue({ objectKey: "card-images/card_1/mock.jpg", publicUrl: "/api/profile-images/card-images/card_1/mock.jpg", contentType: "image/jpeg" }),
  LOCAL_UPLOAD_ROOT: "/tmp/lorcana-profile-test-uploads",
}));

vi.mock("../src/services/analysis.js", () => ({
  analyzeCardMarket: vi.fn().mockResolvedValue('{"summary":"ok","fullAnalysis":"ok"}'),
}));

vi.mock("../src/services/cardSync.js", () => ({
  fetchAndSaveRemote: vi.fn(),
  seedFromLocal: vi.fn(),
  upsertCards: vi.fn(),
}));

vi.mock("../src/services/priceSync.js", () => ({
  fetchPriceGroups: vi.fn(),
  getLatestPriceSnapshotRun: vi.fn(),
  syncGroupPrices: vi.fn(),
}));

import { createApp } from "../src/app.js";
import { signToken } from "../src/middleware/auth.js";
import { prismaMock, resetPrismaMock } from "./prismaMock";
import { analyzeCardMarket } from "../src/services/analysis.js";
import { fetchAndSaveRemote, seedFromLocal, upsertCards } from "../src/services/cardSync.js";
import { fetchPriceGroups, getLatestPriceSnapshotRun, syncGroupPrices } from "../src/services/priceSync.js";
import { resetSyncStatuses } from "../src/routes/sync.js";
import { compareInventoryEntryByCardIndex, compareNullableNumber } from "../src/routes/inventory.js";
import { passesPriceMoverMinFilters, pickNearestSnapshotRun, priceHistoryAvailableDays, priceMoverSort, toMoverLimit, toMoverMin, toPriceMoverMinFilters, toPriceMoverType, toPriceMoverWindow } from "../src/routes/cards.js";
import { deleteProfileImage } from "../src/services/objectStorage.js";

const app = createApp();
describe("retired routes", () => {
  it.each(["/api/marketplace/listings", "/api/marketplace/enquiries", "/api/marketplace/admin/reports", "/api/marketplace/enquiries/unread-count"])("returns 404 for %s", async (path) => {
    await request(app).get(path).expect(404);
  });
});
const token = signToken({ userId: "user_1", username: "jw1005" });
const otherToken = signToken({ userId: "other", username: "alice" });

function auth(req: request.Test, value = token) {
  return req.set("Authorization", `Bearer ${value}`);
}

function card(overrides: Record<string, unknown> = {}) {
  return {
    id: "card_1",
    externalId: 1,
    name: "Mickey Mouse",
    subtitle: "Brave Little Tailor",
    character: "Mickey Mouse",
    types: ["Hero"],
    cardType: "Character",
    color: "Amber",
    setCode: "SET1",
    setNumber: 1,
    setName: "The First Chapter",
    rarity: "Legendary",
    inkCost: 8,
    strength: 5,
    willpower: 5,
    lore: 4,
    abilities: "Evasive",
    cardNumber: "1/204 • EN • 1",
    collectorNumber: 1,
    foilTypes: ["None", "Silver", "Lava"],
    imageUrl: "https://img",
    tcgPlayerId: 100,
    cardTraderUrl: null,
    cardmarketUrl: null,
    displayPrice: 4,
    prices: [
      { variant: "Normal", lowPrice: 1, midPrice: 2, highPrice: 3, marketPrice: 4 },
      { variant: "Cold Foil", lowPrice: 5, midPrice: 6, highPrice: 7, marketPrice: 8 },
    ],
    ...overrides,
  };
}

function entry(overrides: Record<string, unknown> = {}) {
  return {
    id: "entry_1",
    userId: "user_1",
    cardId: "card_1",
    quantity: 1,
    foilQuantity: 2,
    holofoilQuantity: 3,
    card: card(),
    ...overrides,
  };
}

beforeEach(() => {
  resetPrismaMock();
  resetSyncStatuses();
  process.env.GOOGLE_CLIENT_ID = "google-client-id";
  googleMocks.verifyIdToken.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(global, "setTimeout").mockImplementation((handler: TimerHandler) => {
    if (typeof handler === "function") handler();
    return 0 as any;
  });
});

afterEach(() => vi.unstubAllEnvs());

describe("health and auth routes", () => {
  it("returns health status", async () => {
    await request(app).get("/api/health").expect(200, { status: "ok" });
  });

  it("reports registration config from REGISTER env", async () => {
    const old = process.env.REGISTER;
    const oldGoogleClientId = process.env.GOOGLE_CLIENT_ID;
    process.env.REGISTER = "false";
    process.env.GOOGLE_CLIENT_ID = "google-client-id";
    await request(app).get("/api/auth/config").expect(200, { registrationEnabled: false, googleClientId: "google-client-id" });

    delete process.env.GOOGLE_CLIENT_ID;
    await request(app).get("/api/auth/config").expect(200, { registrationEnabled: false, googleClientId: null });

    process.env.REGISTER = old;
    process.env.GOOGLE_CLIENT_ID = oldGoogleClientId;
  });

  it("registers users, lowercases usernames, and rejects invalid registration states", async () => {
    let old = process.env.REGISTER;
    process.env.REGISTER = "false";
    await request(app).post("/api/auth/register").send({ username: "JW", password: "secret1" }).expect(403, { error: "Registration is disabled" });
    process.env.REGISTER = old;

    await request(app).post("/api/auth/register").send({ username: "JW" }).expect(400, { error: "Username and password required" });
    await request(app).post("/api/auth/register").send({ username: "JW", password: "123" }).expect(400, { error: "Password must be at least 6 characters" });
    prismaMock.user.findUnique.mockResolvedValueOnce({ id: "existing" });
    await request(app).post("/api/auth/register").send({ username: "JW", password: "secret1" }).expect(409, { error: "Username already taken" });

    prismaMock.user.findUnique.mockResolvedValueOnce(null);
    prismaMock.user.create.mockResolvedValueOnce({ id: "user_1", username: "jw" });
    const res = await request(app).post("/api/auth/register").send({ username: "JW", password: "secret1" }).expect(201);
    expect(res.body.user).toEqual({ id: "user_1", username: "jw", email: null, emailVerifiedAt: null, authProvider: "LOCAL" });
    expect(res.body.token).toEqual(expect.any(String));
    expect(prismaMock.user.create).toHaveBeenCalledWith({ data: { username: "jw", passwordHash: expect.any(String) } });
  });

  it("reserves configured operator usernames from public registration and Google auto-signup", async () => {
    vi.stubEnv("OPERATOR_USERNAMES", " JW , jw1 ");
    vi.stubEnv("REGISTER", "true");
    await request(app).post("/api/auth/register").send({ username: "JW", password: "secret1" }).expect(409, { error: "Username already taken" });
    expect(prismaMock.user.create).not.toHaveBeenCalled();
    googleMocks.verifyIdToken.mockResolvedValue({getPayload: () => ({ sub: "google-new", email: "JW@Example.com", email_verified: true, name: "John Wong" })});
    prismaMock.user.findUnique.mockResolvedValue(null);
    prismaMock.user.create.mockResolvedValue({id:"new-user",username:"jw2"});
    await request(app).post("/api/auth/google").send({ credential: "id-token" }).expect(201);
    expect(prismaMock.user.create).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({username:"jw2"})}));
  });

  it("logs in with valid credentials and rejects missing, unknown, and bad-password users", async () => {
    await request(app).post("/api/auth/login").send({ username: "jw" }).expect(400, { error: "Username and password required" });
    prismaMock.user.findUnique.mockResolvedValueOnce(null);
    await request(app).post("/api/auth/login").send({ username: "jw", password: "secret1" }).expect(401, { error: "Invalid username or password" });

    prismaMock.user.findUnique.mockResolvedValueOnce({ id: "u", username: "jw", passwordHash: "$2a$12$badbadbadbadbadbadbadeJdRNxHQSlgbdCJMo73BRRm2YU0OBK" });
    await request(app).post("/api/auth/login").send({ username: "jw", password: "wrong" }).expect(401, { error: "Invalid username or password" });

    const bcrypt = await import("bcryptjs");
    prismaMock.user.findUnique.mockResolvedValueOnce({ id: "google_user", username: "google", passwordHash: null });
    await request(app).post("/api/auth/login").send({ username: "google", password: "secret1" }).expect(401, { error: "Invalid username or password" });

    prismaMock.user.findUnique.mockResolvedValueOnce({ id: "u", username: "jw", passwordHash: await bcrypt.hash("secret1", 4) });
    const res = await request(app).post("/api/auth/login").send({ username: "JW", password: "secret1" }).expect(200);
    expect(res.body.user).toEqual({ id: "u", username: "jw", email: null, emailVerifiedAt: null, authProvider: "LOCAL" });
    expect(res.body.token).toEqual(expect.any(String));

    prismaMock.user.findUnique.mockRejectedValueOnce(new Error("db"));
    await request(app).post("/api/auth/login").send({ username: "jw", password: "secret1" }).expect(500, { error: "Internal server error" });
  });

  it("rejects login for disabled accounts (D6)", async () => {
    const bcrypt = await import("bcryptjs");
    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: "u",
      username: "jw",
      passwordHash: await bcrypt.hash("secret1", 4),
      disabledAt: new Date(),
    });
    await request(app).post("/api/auth/login").send({ username: "jw", password: "secret1" })
      .expect(403, { error: "Account is disabled" });
  });

  it("logs in with Google, links existing email users, and creates verified users", async () => {
    googleMocks.verifyIdToken.mockResolvedValue({
      getPayload: () => ({ sub: "google-sub", email: "JW@Example.com", email_verified: true, name: "John Wong" }),
    });

    await request(app).post("/api/auth/google").send({}).expect(400, { error: "Google credential is required" });

    const oldGoogleClientId = process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_ID;
    await request(app).post("/api/auth/google").send({ credential: "id-token" }).expect(503, { error: "Google login is not configured" });
    process.env.GOOGLE_CLIENT_ID = oldGoogleClientId;

    googleMocks.verifyIdToken.mockResolvedValueOnce({
      getPayload: () => ({ sub: "google-sub", email: "jw@example.com", email_verified: false }),
    });
    await request(app).post("/api/auth/google").send({ credential: "id-token" }).expect(403, { error: "Google email is not verified" });

    googleMocks.verifyIdToken.mockRejectedValueOnce(new Error("bad token"));
    await request(app).post("/api/auth/google").send({ credential: "bad-token" }).expect(401, { error: "Invalid Google credential" });

    prismaMock.user.findUnique.mockResolvedValueOnce({ id: "u1", username: "jw", email: "jw@example.com", emailNormalized: "jw@example.com", emailVerifiedAt: new Date("2026-08-28T00:00:00.000Z"), authProvider: "GOOGLE" });
    const existingRes = await request(app).post("/api/auth/google").send({ credential: "id-token" }).expect(200);
    expect(existingRes.body.user).toEqual(expect.objectContaining({ id: "u1", username: "jw", email: "jw@example.com", authProvider: "GOOGLE" }));
    expect(googleMocks.verifyIdToken).toHaveBeenLastCalledWith({ idToken: "id-token", audience: "google-client-id" });

    prismaMock.user.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "u2", username: "legacy", email: "jw@example.com", emailNormalized: "jw@example.com", emailVerifiedAt: null, authProvider: "LOCAL" });
    prismaMock.user.update.mockResolvedValueOnce({ id: "u2", username: "legacy", email: "JW@Example.com", emailNormalized: "jw@example.com", emailVerifiedAt: new Date("2026-08-28T00:00:00.000Z"), authProvider: "GOOGLE" });
    const linkedRes = await request(app).post("/api/auth/google").send({ credential: "id-token" }).expect(200);
    expect(linkedRes.body.user).toEqual(expect.objectContaining({ id: "u2", username: "legacy", email: "JW@Example.com", authProvider: "GOOGLE" }));
    expect(prismaMock.user.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "u2" },
      data: expect.objectContaining({ googleSub: "google-sub", emailVerifiedAt: expect.any(Date), authProvider: "GOOGLE" }),
    }));

    prismaMock.user.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "collision" })
      .mockResolvedValueOnce(null);
    prismaMock.user.create.mockResolvedValueOnce({ id: "u3", username: "jw1", email: "JW@Example.com", emailNormalized: "jw@example.com", emailVerifiedAt: new Date("2026-08-28T00:00:00.000Z"), authProvider: "GOOGLE" });
    const createdRes = await request(app).post("/api/auth/google").send({ credential: "id-token" }).expect(201);
    expect(createdRes.body.user).toEqual(expect.objectContaining({ id: "u3", username: "jw1", email: "JW@Example.com", authProvider: "GOOGLE" }));
    expect(prismaMock.user.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ username: "jw1", googleSub: "google-sub", emailNormalized: "jw@example.com", emailVerifiedAt: expect.any(Date), passwordHash: null }),
    }));

    prismaMock.user.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ id: "collision" });
    prismaMock.user.create.mockResolvedValueOnce({ id: "u4", username: "jw-fallback", email: "JW@Example.com", emailNormalized: "jw@example.com", emailVerifiedAt: new Date("2026-08-28T00:00:00.000Z"), authProvider: "GOOGLE" });
    await request(app).post("/api/auth/google").send({ credential: "id-token" }).expect(201);
    expect(prismaMock.user.create).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ username: expect.stringMatching(/^jw\d+$/) }),
    }));
  });

  it("links the authenticated username account to Google and rejects account conflicts", async () => {
    googleMocks.verifyIdToken.mockResolvedValue({
      getPayload: () => ({ sub: "google-sub", email: "JW@Example.com", email_verified: true, name: "John Wong" }),
    });

    await auth(request(app).post("/api/auth/link-google").send({})).expect(400, { error: "Google credential is required" });

    const oldGoogleClientId = process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_ID;
    await auth(request(app).post("/api/auth/link-google").send({ credential: "id-token" })).expect(503, { error: "Google login is not configured" });
    process.env.GOOGLE_CLIENT_ID = oldGoogleClientId;

    googleMocks.verifyIdToken.mockResolvedValueOnce({
      getPayload: () => ({ sub: "google-sub", email: "jw@example.com", email_verified: false }),
    });
    await auth(request(app).post("/api/auth/link-google").send({ credential: "id-token" })).expect(403, { error: "Google email is not verified" });

    prismaMock.user.findUnique
      .mockResolvedValueOnce({ id: "user_1", username: "jw", googleSub: null, emailVerifiedAt: null, authProvider: "LOCAL" })
      .mockResolvedValueOnce({ id: "other", username: "other" });
    await auth(request(app).post("/api/auth/link-google").send({ credential: "id-token" })).expect(409, { error: "Google account is already linked to another user" });

    prismaMock.user.findUnique
      .mockResolvedValueOnce({ id: "user_1", username: "jw", googleSub: null, emailVerifiedAt: null, authProvider: "LOCAL" })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "other", username: "other" });
    await auth(request(app).post("/api/auth/link-google").send({ credential: "id-token" })).expect(409, { error: "Google email is already used by another account" });

    prismaMock.user.findUnique
      .mockResolvedValueOnce({ id: "user_1", username: "jw", googleSub: null, emailVerifiedAt: null, authProvider: "LOCAL", passwordHash: "hash" })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    prismaMock.user.update.mockResolvedValueOnce({ id: "user_1", username: "jw", googleSub: "google-sub", email: "JW@Example.com", emailNormalized: "jw@example.com", emailVerifiedAt: new Date("2026-08-28T00:00:00.000Z"), authProvider: "GOOGLE", passwordHash: "hash" });
    const linked = await auth(request(app).post("/api/auth/link-google").send({ credential: "id-token" })).expect(200);
    expect(linked.body.user).toEqual(expect.objectContaining({ id: "user_1", username: "jw", email: "JW@Example.com", authProvider: "GOOGLE", googleLinked: true }));
    expect(prismaMock.user.update).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { id: "user_1" },
      data: expect.objectContaining({ googleSub: "google-sub", emailNormalized: "jw@example.com", emailVerifiedAt: expect.any(Date), authProvider: "GOOGLE" }),
    }));

    prismaMock.user.findUnique.mockResolvedValueOnce({ id: "user_1", username: "jw", googleSub: "google-sub", email: "JW@Example.com", emailNormalized: "jw@example.com", emailVerifiedAt: new Date("2026-08-28T00:00:00.000Z"), authProvider: "GOOGLE" });
    const alreadyLinked = await auth(request(app).post("/api/auth/link-google").send({ credential: "id-token" })).expect(200);
    expect(alreadyLinked.body.user).toEqual(expect.objectContaining({ id: "user_1", googleLinked: true }));
  });

  it("handles account deletion without a profile and rejects missing accounts", async () => {
    const remove = () => auth(request(app).delete("/api/auth/me").send({ confirmUsername: "jw1005", confirmText: "DELETE" }));
    await auth(request(app).delete("/api/auth/me")).expect(400);
    prismaMock.user.findUnique.mockResolvedValueOnce(null);
    await remove().expect(404);
    expect(prismaMock.user.delete).not.toHaveBeenCalled();
    prismaMock.user.findUnique.mockResolvedValueOnce({ id: "user_1", profile: null });
    await remove().expect(204);
    expect(deleteProfileImage).not.toHaveBeenCalled();
  });

  it("rejects missing credentials and disabled Google accounts", async () => {
    await request(app).post("/api/auth/google").expect(400);
    await auth(request(app).post("/api/auth/link-google")).expect(400);
    googleMocks.verifyIdToken.mockResolvedValueOnce({
      getPayload: () => ({ sub: "google-sub", email: "jw@example.com", email_verified: true }),
    });
    prismaMock.user.findUnique.mockResolvedValueOnce({ id: "user_1", disabledAt: new Date() });
    await request(app).post("/api/auth/google").send({ credential: "id-token" }).expect(403);
  });

  it("deletes the authenticated account only after double confirmation fields match", async () => {
    await request(app).delete("/api/auth/me").expect(401, { error: "Authentication required" });
    await auth(request(app).delete("/api/auth/me").send({ confirmUsername: "jw1005" })).expect(400, { error: "Type your username and DELETE to confirm account deletion" });

    prismaMock.user.findUnique.mockResolvedValueOnce({ id: "user_1", username: "jw1005", profile: { profileImageObjectKey: "profile-images/user_1/avatar.png" } });
    await auth(request(app).delete("/api/auth/me").send({ confirmUsername: "wrong", confirmText: "DELETE" })).expect(400, { error: "Confirmation does not match this account" });
    expect(prismaMock.user.delete).not.toHaveBeenCalled();

    prismaMock.user.findUnique.mockResolvedValueOnce({ id: "user_1", username: "jw1005", profile: { profileImageObjectKey: "profile-images/user_1/avatar.png" } });
    prismaMock.user.delete.mockResolvedValueOnce({ id: "user_1" });
    await auth(request(app).delete("/api/auth/me").send({ confirmUsername: "jw1005", confirmText: "DELETE" })).expect(204);

    expect(deleteProfileImage).toHaveBeenCalledWith("profile-images/user_1/avatar.png");
    expect(prismaMock.user.delete).toHaveBeenCalledWith({ where: { id: "user_1" } });
  });

});

describe("cards routes", () => {
  it("lists cards with filters, pagination, price filter, and ownership filter", async () => {
    prismaMock.inventoryEntry.findMany.mockResolvedValueOnce([{ cardId: "card_1" }]);
    prismaMock.card.findMany.mockResolvedValueOnce([card()]);
    prismaMock.card.count.mockResolvedValueOnce(1);

    const res = await auth(request(app).get("/api/cards")
      .query({ search: "Mickey", color: "Amber,Ruby", set: "The First Chapter", rarity: "Legendary", type: "Hero", character: "Mickey", cardType: "Character", ownership: "owned", analyzed: "yes", sort: "price_desc", priceVariant: "Foil", priceStatus: "priced", priceField: "lowPrice", page: "2", limit: "20" }))
      .expect(200);

    expect(res.body.pagination).toEqual({ page: 2, limit: 20, total: 1, totalPages: 1 });
    expect(prismaMock.card.findMany).toHaveBeenCalledWith(expect.objectContaining({
      skip: 20,
      take: 20,
      where: expect.objectContaining({
        color: { in: ["Amber", "Ruby"] },
        setName: { in: ["The First Chapter"] },
        rarity: { in: ["Legendary"] },
        types: { hasSome: ["Hero"] },
        character: { contains: "Mickey", mode: "insensitive" },
        cardType: "Character",
        analysis: { status: "completed" },
        id: { in: ["card_1"] },
      }),
    }));
  });

  it("handles alternate card list filters and database failures", async () => {
    prismaMock.inventoryEntry.findMany.mockResolvedValueOnce([{ cardId: "owned" }]);
    prismaMock.card.findMany.mockResolvedValueOnce([]);
    prismaMock.card.count.mockResolvedValueOnce(0);
    await auth(request(app).get("/api/cards").query({ ownership: "not_owned", analyzed: "no", priceVariant: "Foil", priceStatus: "missing", page: "0", limit: "999" }))
      .expect(200)
      .expect((res) => expect(res.body.pagination.limit).toBe(100));

    prismaMock.card.findMany.mockResolvedValueOnce([]);
    prismaMock.card.count.mockResolvedValueOnce(0);
    await request(app).get("/api/cards").set("Authorization", "Bearer bad-token").query({ ownership: "owned" }).expect(200);

    prismaMock.card.findMany.mockRejectedValueOnce(new Error("db"));
    await request(app).get("/api/cards").expect(500, { error: "Internal server error" });
  });

  it("returns filters sorted by set code and deduped subtypes, plus costs and inkable", async () => {
    prismaMock.card.findMany
      .mockResolvedValueOnce([{ color: "Amber" }, { color: "Ruby" }])
      .mockResolvedValueOnce([{ setName: "Second", setCode: "SET2" }, { setName: "First", setCode: "SET1" }])
      .mockResolvedValueOnce([{ rarity: "Common" }])
      .mockResolvedValueOnce([{ cardType: "Character" }])
      .mockResolvedValueOnce([{ types: ["Hero", "Dreamborn"] }, { types: ["Hero"] }])
      .mockResolvedValueOnce([{ inkCost: 0 }, { inkCost: 2 }, { inkCost: 8 }]);

    const res = await request(app).get("/api/cards/filters").expect(200);
    expect(res.body).toEqual({
      colors: ["Amber", "Ruby"],
      sets: ["First", "Second"],
      rarities: ["Common"],
      cardTypes: ["Character"],
      types: ["Dreamborn", "Hero"],
      costs: [0, 2, 8],
      inkable: ["inkable", "non-inkable"],
    });

    // AC-FILT-5.1: costs are distinct inkCost values ordered ascending in SQL.
    expect(prismaMock.card.findMany).toHaveBeenNthCalledWith(6, {
      select: { inkCost: true },
      distinct: ["inkCost"],
      orderBy: { inkCost: "asc" },
    });
  });

  it("returns filter failures as 500", async () => {
    prismaMock.card.findMany.mockRejectedValueOnce(new Error("db"));
    await request(app).get("/api/cards/filters").expect(500, { error: "Internal server error" });
  });

  it("returns rarities in canonical hierarchy order (AC-POL-7.1/7.2)", async () => {
    prismaMock.card.findMany
      .mockResolvedValueOnce([{ color: "Amber" }])
      .mockResolvedValueOnce([{ setName: "First", setCode: "1" }])
      .mockResolvedValueOnce([
        { rarity: "Special" },
        { rarity: "Common" },
        { rarity: "Legendary" },
        { rarity: "Mythic" },
      ])
      .mockResolvedValueOnce([{ cardType: "Character" }])
      .mockResolvedValueOnce([{ types: ["Hero"] }])
      .mockResolvedValueOnce([{ inkCost: 0 }]);

    const res = await request(app).get("/api/cards/filters").expect(200);

    // Known rarities in canonical order; unknown "Mythic" appended alphabetically.
    expect(res.body.rarities).toEqual(["Common", "Legendary", "Special", "Mythic"]);

    // The rarity query no longer relies on alphabetical orderBy.
    expect(prismaMock.card.findMany).toHaveBeenNthCalledWith(3, {
      select: { rarity: true },
      distinct: ["rarity"],
    });
  });

  it("calculates master-set estimates and missing price reasons", async () => {
    prismaMock.card.findMany.mockResolvedValueOnce([
      card({ id: "normal", prices: [{ variant: "Normal", lowPrice: 1, midPrice: 2, highPrice: 3, marketPrice: 4 }] }),
      card({ id: "foil", rarity: "Common", prices: [{ variant: "Cold Foil", lowPrice: 5, midPrice: 6, highPrice: 7, marketPrice: 8 }] }),
      card({ id: "missing", tcgPlayerId: null, prices: [] }),
    ]);

    const res = await request(app).get("/api/cards/master-set/estimate").query({ setName: "The First Chapter", rarities: "Common,Legendary", variants: "Normal,Foil", priceField: "marketPrice" }).expect(200);
    expect(res.body.total).toBe(12);
    expect(res.body.pricedVariantCount).toBe(2);
    expect(res.body.missingVariantCount).toBeGreaterThan(0);
    expect(res.body.missing.some((m: any) => m.reason === "no_tcgplayer_id")).toBe(true);
  });

  it("covers master-set no-result and database failure paths", async () => {
    prismaMock.card.findMany.mockResolvedValueOnce([]);
    await request(app).get("/api/cards/master-set/estimate").query({ setCode: "SET1" }).expect(404, { error: "No cards found for selected filters" });

    prismaMock.card.findMany.mockRejectedValueOnce(new Error("db"));
    await request(app).get("/api/cards/master-set/estimate").query({ setName: "The First Chapter" }).expect(500, { error: "Internal server error" });
  });

  it("rejects invalid master-set requests and returns card details/404", async () => {
    await request(app).get("/api/cards/master-set/estimate").expect(400, { error: "setName or setCode is required" });
    prismaMock.card.findUnique.mockResolvedValueOnce(card());
    await request(app).get("/api/cards/card_1").expect(200).expect((res) => expect(res.body.id).toBe("card_1"));
    prismaMock.card.findUnique.mockResolvedValueOnce(null);
    await request(app).get("/api/cards/missing").expect(404, { error: "Card not found" });
  });

  it("returns global price movers from completed TCGCSV snapshot runs", async () => {
    const latestRun = { id: 2, sourceUpdatedAt: new Date("2026-09-30T20:05:42Z") };
    const previousRun = { id: 1, sourceUpdatedAt: new Date("2026-08-31T20:05:42Z") };
    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce(latestRun);
    prismaMock.tcgcsvPriceSnapshotRun.findMany.mockResolvedValueOnce([previousRun]);
    prismaMock.tcgcsvPriceSnapshot.findMany
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", marketPrice: 10, lowPrice: 8, midPrice: 9, highPrice: 11, directLowPrice: null },
        { productId: 101, variant: "Normal", marketPrice: 4, lowPrice: 3, midPrice: 3.5, highPrice: 5, directLowPrice: null },
        { productId: 102, variant: "Normal", marketPrice: null, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ])
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", marketPrice: 5, lowPrice: 4, midPrice: 4.5, highPrice: 6, directLowPrice: null },
        { productId: 101, variant: "Normal", marketPrice: 8, lowPrice: 7, midPrice: 7.5, highPrice: 9, directLowPrice: null },
        { productId: 102, variant: "Normal", marketPrice: 2, lowPrice: 1, midPrice: 1.5, highPrice: 3, directLowPrice: null },
      ]);
    prismaMock.card.findMany.mockResolvedValueOnce([
      card({ id: "card_gain", name: "Gainer", tcgPlayerId: 100 }),
      card({ id: "card_loss", name: "Loser", tcgPlayerId: 101 }),
    ]);

    await request(app)
      .get("/api/cards/price-movers")
      .query({ window: "30d", type: "gainers", variant: "Normal", field: "marketPrice", limit: "10" })
      .expect(200)
      .expect((res) => {
        expect(res.body).toEqual(expect.objectContaining({
          window: "30d",
          type: "gainers",
          variant: "Normal",
          field: "marketPrice",
          currency: "USD",
          currentSourceUpdatedAt: "2026-09-30T20:05:42.000Z",
          previousSourceUpdatedAt: "2026-08-31T20:05:42.000Z",
        }));
        expect(res.body.items).toHaveLength(1);
        expect(res.body.items[0]).toEqual(expect.objectContaining({
          variant: "Normal",
          currentPrice: 10,
          previousPrice: 5,
          changeAmount: 5,
          changePercent: 100,
        }));
        expect(res.body.items[0].card.id).toBe("card_gain");
      });

    expect(prismaMock.tcgcsvPriceSnapshotRun.findFirst).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: { categoryId: 71, status: "COMPLETED" },
      orderBy: { sourceUpdatedAt: "desc" },
    }));
    expect(prismaMock.tcgcsvPriceSnapshot.findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: { runId: 2, variant: "Normal" },
    }));

    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce(latestRun);
    prismaMock.tcgcsvPriceSnapshotRun.findMany.mockResolvedValueOnce([previousRun]);
    prismaMock.tcgcsvPriceSnapshot.findMany
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", marketPrice: 10, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 101, variant: "Normal", marketPrice: 4, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ])
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", marketPrice: 5, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 101, variant: "Normal", marketPrice: 8, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ]);
    prismaMock.card.findMany.mockResolvedValueOnce([
      card({ id: "card_gain", tcgPlayerId: 100 }),
      card({ id: "card_loss", tcgPlayerId: 101 }),
    ]);

    await request(app).get("/api/cards/price-movers").query({ type: "losers" }).expect(200).expect((res) => {
      expect(res.body.items.map((item: { card: { id: string } }) => item.card.id)).toEqual(["card_loss"]);
      expect(res.body.items[0].changePercent).toBe(-50);
    });

    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce(null);
    await request(app).get("/api/cards/price-movers").expect(200).expect((res) => {
      expect(res.body.items).toEqual([]);
      expect(res.body.emptyReason).toBe("NO_COMPLETED_RUNS");
    });
  });

  it("compares against the snapshot run nearest the window target, not the day before", async () => {
    // TCGCSV build timestamps drift by seconds each day: the run ON the target day
    // can land a few seconds after the target instant and was previously skipped.
    const latestRun = { id: 9, sourceUpdatedAt: new Date("2026-10-09T20:05:19Z") };
    const targetDayRun = { id: 8, sourceUpdatedAt: new Date("2026-10-02T20:05:49Z") };
    const dayBeforeRun = { id: 7, sourceUpdatedAt: new Date("2026-10-01T20:05:57Z") };
    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce(latestRun);
    prismaMock.tcgcsvPriceSnapshotRun.findMany.mockResolvedValueOnce([targetDayRun, dayBeforeRun]);
    prismaMock.tcgcsvPriceSnapshot.findMany
      .mockResolvedValueOnce([{ productId: 100, variant: "Normal", marketPrice: 10, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null }])
      .mockResolvedValueOnce([{ productId: 100, variant: "Normal", marketPrice: 5, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null }]);
    prismaMock.card.findMany.mockResolvedValueOnce([card({ id: "card_gain", tcgPlayerId: 100 })]);

    await request(app)
      .get("/api/cards/price-movers")
      .query({ window: "7d", type: "gainers", variant: "Normal" })
      .expect(200)
      .expect((res) => {
        expect(res.body.previousSourceUpdatedAt).toBe("2026-10-02T20:05:49.000Z");
        expect(res.body.items[0].changePercent).toBe(100);
      });

    expect(prismaMock.tcgcsvPriceSnapshot.findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: { runId: 8, variant: "Normal" },
    }));
  });

  it("falls back to a card's nearest earlier snapshot when the comparison run lacks it", async () => {
    const latestRun = { id: 9, sourceUpdatedAt: new Date("2026-10-09T20:05:19Z") };
    const targetDayRun = { id: 8, sourceUpdatedAt: new Date("2026-10-02T20:05:49Z") };
    const dayBeforeRun = { id: 7, sourceUpdatedAt: new Date("2026-10-01T20:05:57Z") };
    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce(latestRun);
    prismaMock.tcgcsvPriceSnapshotRun.findMany.mockResolvedValueOnce([targetDayRun, dayBeforeRun]);
    prismaMock.tcgcsvPriceSnapshot.findMany
      // product 100 has no row in the comparison run (upstream gap)
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", marketPrice: 10, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 101, variant: "Normal", marketPrice: 4, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ])
      .mockResolvedValueOnce([
        { productId: 101, variant: "Normal", marketPrice: 8, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ])
      // fallback lookup for the missing product
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", marketPrice: 5, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null, run: { sourceUpdatedAt: new Date("2026-10-01T20:05:57Z") } },
      ]);
    prismaMock.card.findMany.mockResolvedValueOnce([
      card({ id: "card_gap", name: "Gappy", tcgPlayerId: 100 }),
      card({ id: "card_loss", name: "Loser", tcgPlayerId: 101 }),
    ]);

    await request(app)
      .get("/api/cards/price-movers")
      .query({ window: "7d", type: "gainers", variant: "Normal" })
      .expect(200)
      .expect((res) => {
        expect(res.body.items.map((item: { card: { id: string } }) => item.card.id)).toEqual(["card_gap"]);
        expect(res.body.items[0].previousPrice).toBe(5);
        expect(res.body.items[0].changePercent).toBe(100);
        // the fallen card is still counted, it is just not a gainer
        expect(res.body.gainersCount).toBe(1);
        expect(res.body.losersCount).toBe(1);
        expect(res.body.comparedCount).toBe(2);
      });

    // Only the run at/before the target within the grace band is eligible.
    expect(prismaMock.tcgcsvPriceSnapshot.findMany).toHaveBeenNthCalledWith(3, expect.objectContaining({
      where: expect.objectContaining({ productId: { in: [100] }, runId: { in: [7] } }),
    }));
  });

  it("reports how many comparable cards moved versus stayed unchanged", async () => {
    const latestRun = { id: 9, sourceUpdatedAt: new Date("2026-10-09T20:05:19Z") };
    const targetDayRun = { id: 8, sourceUpdatedAt: new Date("2026-10-02T20:05:49Z") };
    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce(latestRun);
    prismaMock.tcgcsvPriceSnapshotRun.findMany.mockResolvedValueOnce([targetDayRun]);
    prismaMock.tcgcsvPriceSnapshot.findMany
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", marketPrice: 10, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 101, variant: "Normal", marketPrice: 4, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 102, variant: "Normal", marketPrice: 7, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ])
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", marketPrice: 10, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 101, variant: "Normal", marketPrice: 8, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 102, variant: "Normal", marketPrice: 7, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ]);
    prismaMock.card.findMany.mockResolvedValueOnce([
      card({ id: "card_flat_a", tcgPlayerId: 100 }),
      card({ id: "card_loss", tcgPlayerId: 101 }),
      card({ id: "card_flat_b", tcgPlayerId: 102 }),
    ]);

    await request(app)
      .get("/api/cards/price-movers")
      .query({ window: "7d", type: "losers", variant: "Normal" })
      .expect(200)
      .expect((res) => {
        expect(res.body.comparedCount).toBe(3);
        expect(res.body.unchangedCount).toBe(2);
        expect(res.body.movedCount).toBe(1);
        // direction is reported too, so the UI can explain an empty gainers list
        expect(res.body.gainersCount).toBe(0);
        expect(res.body.losersCount).toBe(1);
        // unchanged cards stay out of the ranked list
        expect(res.body.items.map((item: { card: { id: string } }) => item.card.id)).toEqual(["card_loss"]);
      });
  });

  it("picks the run nearest the target and prefers the earlier run on a tie", async () => {
    const target = new Date("2026-10-02T20:05:19Z");
    expect(pickNearestSnapshotRun([], target)).toBeNull();
    expect(pickNearestSnapshotRun([
      { id: 7, sourceUpdatedAt: new Date("2026-10-01T20:05:57Z") },
      { id: 8, sourceUpdatedAt: new Date("2026-10-02T20:05:49Z") },
    ], target)?.id).toBe(8);
    expect(pickNearestSnapshotRun([
      { id: 8, sourceUpdatedAt: new Date("2026-10-02T20:05:49Z") },
      { id: 9, sourceUpdatedAt: new Date("2026-10-03T20:05:49Z") },
    ], target)?.id).toBe(8);
    // equidistant -> earlier run wins so the window is never shortened
    expect(pickNearestSnapshotRun([
      { id: 7, sourceUpdatedAt: new Date("2026-10-01T20:05:19Z") },
      { id: 8, sourceUpdatedAt: new Date("2026-10-03T20:05:19Z") },
    ], target)?.id).toBe(7);
    // history that never reaches the target must not be quietly used
    expect(pickNearestSnapshotRun([
      { id: 1, sourceUpdatedAt: new Date("2026-09-25T20:05:52Z") },
    ], target)).toBeNull();
  });

  it("reports no comparison run when the requested window reaches past all history", async () => {
    const latestRun = { id: 15, sourceUpdatedAt: new Date("2026-10-09T20:05:19Z") };
    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce(latestRun);
    // 30d targets 2026-09-09; the oldest run is 2026-09-25, so nothing is comparable.
    prismaMock.tcgcsvPriceSnapshotRun.findMany.mockResolvedValueOnce([
      { id: 1, sourceUpdatedAt: new Date("2026-09-25T20:05:52Z") },
    ]);
    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce({ sourceUpdatedAt: new Date("2026-09-25T20:05:52Z") });

    await request(app)
      .get("/api/cards/price-movers")
      .query({ window: "30d", rarity: "Iconic" })
      .expect(200)
      .expect((res) => {
        expect(res.body.emptyReason).toBe("NO_COMPARISON_RUN");
        expect(res.body.comparedCount).toBe(0);
        expect(res.body.items).toEqual([]);
        // the 30D window is understated as ~14D, which is exactly what we refuse to do
        expect(res.body.previousSourceUpdatedAt).toBeNull();
      });
  });

  it("filters price movers by set before counting and ranking with rarity and limit", async () => {
    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce({ id: 2, sourceUpdatedAt: new Date("2026-09-30") });
    prismaMock.tcgcsvPriceSnapshotRun.findMany.mockResolvedValueOnce([{ id: 1, sourceUpdatedAt: new Date("2026-09-29") }]);
    prismaMock.tcgcsvPriceSnapshot.findMany
      .mockResolvedValueOnce([100, 101, 102].map((productId, index) => ({ productId, variant: "Normal", marketPrice: [100, 20, 10][index] })))
      .mockResolvedValueOnce([100, 101, 102].map(productId => ({ productId, variant: "Normal", marketPrice: 10 })));
    const catalog = [
      card({ id: "outside", tcgPlayerId: 100, setName: "Hyperia City", rarity: "Rare" }),
      card({ id: "inside", tcgPlayerId: 101, setName: "Wilds Unknown", rarity: "Rare" }),
      card({ id: "unchanged", tcgPlayerId: 102, setName: "Wilds Unknown", rarity: "Rare" }),
    ];
    prismaMock.card.findMany.mockImplementationOnce(async ({ where }: any) => catalog.filter(c => (!where.setName || c.setName === where.setName) && (!where.rarity || c.rarity === where.rarity)));
    const res = await request(app).get("/api/cards/price-movers").query({ set: "Wilds Unknown", rarity: "Rare", limit: 1 }).expect(200);
    expect(res.body.items.map((item: any) => item.card.id)).toEqual(["inside"]);
    expect(res.body).toEqual(expect.objectContaining({ set: "Wilds Unknown", comparedCount: 2, movedCount: 1, unchangedCount: 1 }));
  });

  it("filters global price movers by card rarity", async () => {
    const latestRun = { id: 8, sourceUpdatedAt: new Date("2026-09-30T20:05:42Z") };
    const previousRun = { id: 7, sourceUpdatedAt: new Date("2026-09-29T20:05:42Z") };
    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce(latestRun);
    prismaMock.tcgcsvPriceSnapshotRun.findMany.mockResolvedValueOnce([previousRun]);
    prismaMock.tcgcsvPriceSnapshot.findMany
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", marketPrice: 10, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 101, variant: "Normal", marketPrice: 20, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ])
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", marketPrice: 5, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 101, variant: "Normal", marketPrice: 10, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ]);
    prismaMock.card.findMany.mockResolvedValueOnce([
      card({ id: "enchanted_gain", name: "Enchanted Gainer", rarity: "Enchanted", tcgPlayerId: 101 }),
    ]);

    await request(app)
      .get("/api/cards/price-movers")
      .query({ rarity: "Enchanted" })
      .expect(200)
      .expect((res) => {
        expect(res.body.rarity).toBe("Enchanted");
        expect(res.body.items.map((item: { card: { id: string } }) => item.card.id)).toEqual(["enchanted_gain"]);
      });

    expect(prismaMock.card.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { tcgPlayerId: { in: [100, 101] }, rarity: "Enchanted" },
      include: { prices: true },
    }));
  });

  it("applies min previous price, min current price, and min percent filters", async () => {
    const latestRun = { id: 10, sourceUpdatedAt: new Date("2026-10-08T20:05:18Z") };
    const previousRun = { id: 9, sourceUpdatedAt: new Date("2026-10-07T20:06:09Z") };
    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce(latestRun);
    prismaMock.tcgcsvPriceSnapshotRun.findMany.mockResolvedValueOnce([previousRun]);
    prismaMock.tcgcsvPriceSnapshot.findMany
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", marketPrice: 20, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 101, variant: "Normal", marketPrice: 0.07, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 102, variant: "Normal", marketPrice: 60, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ])
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", marketPrice: 10, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 101, variant: "Normal", marketPrice: 0.04, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 102, variant: "Normal", marketPrice: 55, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ]);
    prismaMock.card.findMany.mockResolvedValueOnce([
      card({ id: "cheap_fast", tcgPlayerId: 101 }),
      card({ id: "pricier_slow", tcgPlayerId: 102 }),
      card({ id: "pricier_fast", tcgPlayerId: 100 }),
    ]);

    await request(app)
      .get("/api/cards/price-movers")
      .query({ minPrevPrice: "5", minCurrentPrice: "5", minChangePercent: "50" })
      .expect(200)
      .expect((res) => {
        expect(res.body.filters).toEqual({ minPrevPrice: 5, minCurrentPrice: 5, minChangePercent: 50 });
        expect(res.body.items.map((item: { card: { id: string } }) => item.card.id)).toEqual(["pricier_fast"]);
      });

    // minPrevPrice excludes the cheap card even though it moved 75%
    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce(latestRun);
    prismaMock.tcgcsvPriceSnapshotRun.findMany.mockResolvedValueOnce([previousRun]);
    prismaMock.tcgcsvPriceSnapshot.findMany
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", marketPrice: 20, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 101, variant: "Normal", marketPrice: 0.07, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 102, variant: "Normal", marketPrice: 60, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ])
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", marketPrice: 10, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 101, variant: "Normal", marketPrice: 0.04, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 102, variant: "Normal", marketPrice: 55, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ]);
    prismaMock.card.findMany.mockResolvedValueOnce([
      card({ id: "cheap_fast", tcgPlayerId: 101 }),
      card({ id: "pricier_slow", tcgPlayerId: 102 }),
      card({ id: "pricier_fast", tcgPlayerId: 100 }),
    ]);
    await request(app)
      .get("/api/cards/price-movers")
      .query({ minPrevPrice: "5" })
      .expect(200)
      .expect((res) => {
        expect(res.body.items.map((item: { card: { id: string } }) => item.card.id)).toEqual(["pricier_fast", "pricier_slow"]);
      });

    // invalid/negative values are ignored rather than breaking the response
    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce(latestRun);
    prismaMock.tcgcsvPriceSnapshotRun.findMany.mockResolvedValueOnce([previousRun]);
    prismaMock.tcgcsvPriceSnapshot.findMany
      .mockResolvedValueOnce([
        { productId: 101, variant: "Normal", marketPrice: 0.07, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ])
      .mockResolvedValueOnce([
        { productId: 101, variant: "Normal", marketPrice: 0.04, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ]);
    prismaMock.card.findMany.mockResolvedValueOnce([card({ id: "cheap_fast", tcgPlayerId: 101 })]);
    await request(app)
      .get("/api/cards/price-movers")
      .query({ minPrevPrice: "abc", minCurrentPrice: "-3", minChangePercent: "" })
      .expect(200)
      .expect((res) => {
        expect(res.body.filters).toEqual({ minPrevPrice: null, minCurrentPrice: null, minChangePercent: null });
        expect(res.body.items.map((item: { card: { id: string } }) => item.card.id)).toEqual(["cheap_fast"]);
      });
  });

  it("reports the earliest available snapshot when no comparison run exists", async () => {
    const latestRun = { id: 12, sourceUpdatedAt: new Date("2026-10-08T20:05:18Z") };
    prismaMock.tcgcsvPriceSnapshotRun.findFirst
      .mockResolvedValueOnce(latestRun)
      .mockResolvedValueOnce({ sourceUpdatedAt: new Date("2026-09-30T20:05:12Z") });
    prismaMock.tcgcsvPriceSnapshotRun.findMany.mockResolvedValueOnce([]);

    await request(app)
      .get("/api/cards/price-movers")
      .query({ window: "30d" })
      .expect(200)
      .expect((res) => {
        expect(res.body.emptyReason).toBe("NO_COMPARISON_RUN");
        expect(res.body.earliestSourceUpdatedAt).toBe("2026-09-30T20:05:12.000Z");
      });
  });

  it("handles price mover all-variant, sort, empty, and error cases", async () => {
    const latestRun = { id: 4, sourceUpdatedAt: new Date("2026-09-30T20:05:42Z") };
    const previousRun = { id: 3, sourceUpdatedAt: new Date("2026-09-29T20:05:42Z") };

    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce(latestRun);
    prismaMock.tcgcsvPriceSnapshotRun.findMany.mockResolvedValueOnce([]);
    await request(app).get("/api/cards/price-movers").expect(200).expect((res) => {
      expect(res.body.emptyReason).toBe("NO_COMPARISON_RUN");
      expect(res.body.currentSourceUpdatedAt).toBe("2026-09-30T20:05:42.000Z");
    });

    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce(latestRun);
    prismaMock.tcgcsvPriceSnapshotRun.findMany.mockResolvedValueOnce([previousRun]);
    prismaMock.tcgcsvPriceSnapshot.findMany
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", directLowPrice: 2, marketPrice: 10, lowPrice: null, midPrice: null, highPrice: null },
        { productId: 101, variant: "Holofoil", directLowPrice: 3, marketPrice: 3, lowPrice: null, midPrice: null, highPrice: null },
        { productId: 102, variant: "Normal", directLowPrice: 8, marketPrice: 8, lowPrice: null, midPrice: null, highPrice: null },
        { productId: 103, variant: "Normal", directLowPrice: 5, marketPrice: 5, lowPrice: null, midPrice: null, highPrice: null },
        { productId: 104, variant: "Normal", directLowPrice: null, marketPrice: null, lowPrice: null, midPrice: null, highPrice: null },
        { productId: 105, variant: "Normal", directLowPrice: 1, marketPrice: 1, lowPrice: null, midPrice: null, highPrice: null },
        { productId: 106, variant: "Normal", directLowPrice: 1, marketPrice: 1, lowPrice: null, midPrice: null, highPrice: null },
      ])
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", directLowPrice: 0, marketPrice: 5, lowPrice: null, midPrice: null, highPrice: null },
        { productId: 101, variant: "Holofoil", directLowPrice: 1, marketPrice: 1, lowPrice: null, midPrice: null, highPrice: null },
        { productId: 104, variant: "Normal", directLowPrice: 1, marketPrice: 1, lowPrice: null, midPrice: null, highPrice: null },
        { productId: 105, variant: "Normal", directLowPrice: 1, marketPrice: 1, lowPrice: null, midPrice: null, highPrice: null },
        { productId: 106, variant: "Normal", directLowPrice: 4, marketPrice: 4, lowPrice: null, midPrice: null, highPrice: null },
      ]);
    prismaMock.card.findMany.mockResolvedValueOnce([
      card({ id: "zero_previous", tcgPlayerId: 100 }),
      card({ id: "volatile", tcgPlayerId: 101 }),
      card({ id: "null_price", tcgPlayerId: 104 }),
      card({ id: "flat", tcgPlayerId: 105 }),
      card({ id: "down", tcgPlayerId: 106 }),
    ]);

    await request(app).get("/api/cards/price-movers").query({ type: "volatile", variant: "all", field: "directLowPrice", limit: "2" }).expect(200).expect((res) => {
      expect(res.body.variant).toBe("all");
      expect(res.body.items.map((item: { card: { id: string } }) => item.card.id)).toEqual(["volatile", "down"]);
      expect(res.body.items[0].changePercent).toBe(200);
    });
    expect(prismaMock.tcgcsvPriceSnapshot.findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({ where: { runId: 4 } }));

    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce(latestRun);
    prismaMock.tcgcsvPriceSnapshotRun.findMany.mockResolvedValueOnce([previousRun]);
    prismaMock.tcgcsvPriceSnapshot.findMany
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", marketPrice: 14, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 101, variant: "Normal", marketPrice: 3, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ])
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", marketPrice: 4, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 101, variant: "Normal", marketPrice: 8, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ]);
    prismaMock.card.findMany.mockResolvedValueOnce([
      card({ id: "dollar_up", tcgPlayerId: 100 }),
      card({ id: "dollar_down", tcgPlayerId: 101 }),
    ]);
    await request(app).get("/api/cards/price-movers").query({ type: "dollars" }).expect(200).expect((res) => {
      expect(res.body.items.map((item: { card: { id: string } }) => item.card.id)).toEqual(["dollar_up", "dollar_down"]);
    });

    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce(latestRun);
    prismaMock.tcgcsvPriceSnapshotRun.findMany.mockResolvedValueOnce([previousRun]);
    prismaMock.tcgcsvPriceSnapshot.findMany
      .mockResolvedValueOnce([{ productId: 100, variant: "Normal", marketPrice: 1, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null }])
      .mockResolvedValueOnce([{ productId: 100, variant: "Normal", marketPrice: 2, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null }]);
    prismaMock.card.findMany.mockResolvedValueOnce([card({ id: "only_down", tcgPlayerId: 100 })]);
    await request(app).get("/api/cards/price-movers").query({ type: "unknown", window: "bad", field: "bad", limit: "999" }).expect(200).expect((res) => {
      expect(res.body.type).toBe("gainers");
      expect(res.body.window).toBe("24h");
      expect(res.body.field).toBe("marketPrice");
      expect(res.body.items).toEqual([]);
      expect(res.body.emptyReason).toBe("NO_MOVERS");
    });

    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockRejectedValueOnce(new Error("db"));
    await request(app).get("/api/cards/price-movers").expect(500, { error: "Internal server error" });
  });

  it("covers additional price mover filtering and fallback branches", async () => {
    const latestRun = { id: 6, sourceUpdatedAt: new Date("2026-09-30T20:05:42Z") };
    // 90d targets 2026-07-02, so the comparison run has to sit on that date.
    const previousRun = { id: 5, sourceUpdatedAt: new Date("2026-07-02T20:05:42Z") };

    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce(latestRun);
    prismaMock.tcgcsvPriceSnapshotRun.findMany.mockResolvedValueOnce([previousRun]);
    prismaMock.tcgcsvPriceSnapshot.findMany
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", marketPrice: 2, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 101, variant: "Normal", marketPrice: 3, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 102, variant: "Normal", marketPrice: null, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 103, variant: "Normal", marketPrice: 5, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ])
      .mockResolvedValueOnce([
        { productId: 100, variant: "Normal", marketPrice: 0, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 102, variant: "Normal", marketPrice: 1, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
        { productId: 103, variant: "Normal", marketPrice: 6, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null },
      ])
      // product 101 has no earlier snapshot in the grace band either, so it stays out
      .mockResolvedValueOnce([]);
    prismaMock.card.findMany.mockResolvedValueOnce([
      card({ id: "zero_base", tcgPlayerId: 100 }),
      card({ id: "missing_previous", tcgPlayerId: 101 }),
      card({ id: "null_current", tcgPlayerId: 102 }),
      card({ id: "down_card", tcgPlayerId: 103 }),
    ]);
    await request(app).get("/api/cards/price-movers").query({ window: "90d", variant: "   ", limit: "bad" }).expect(200).expect((res) => {
      expect(res.body.variant).toBe("Normal");
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toEqual(expect.objectContaining({ card: expect.objectContaining({ id: "zero_base" }), changeAmount: 2, changePercent: null }));
    });

    prismaMock.tcgcsvPriceSnapshotRun.findFirst.mockResolvedValueOnce(latestRun);
    prismaMock.tcgcsvPriceSnapshotRun.findMany.mockResolvedValueOnce([previousRun]);
    prismaMock.tcgcsvPriceSnapshot.findMany
      .mockResolvedValueOnce([{ productId: 100, variant: "Normal", marketPrice: 4, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null }])
      .mockResolvedValueOnce([{ productId: 100, variant: "Normal", marketPrice: 2, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null }]);
    prismaMock.card.findMany.mockResolvedValueOnce([card({ id: "positive_only", tcgPlayerId: 100 })]);
    await request(app).get("/api/cards/price-movers").query({ type: "losers" }).expect(200).expect((res) => {
      expect(res.body.items).toEqual([]);
      expect(res.body.emptyReason).toBe("NO_MOVERS");
    });
  });

  it("covers price mover control helpers and tie-break sorting", () => {
    expect(toPriceMoverWindow("7d")).toBe("7d");
    expect(toPriceMoverWindow("missing")).toBe("24h");
    expect(toPriceMoverWindow(7)).toBe("24h");
    expect(toPriceMoverType("losers")).toBe("losers");
    expect(toPriceMoverType("volatile")).toBe("volatile");
    expect(toPriceMoverType("dollars")).toBe("dollars");
    expect(toPriceMoverType("bad")).toBe("gainers");
    expect(toPriceMoverType(null)).toBe("gainers");
    expect(toMoverLimit("0")).toBe(1);
    expect(toMoverLimit("101")).toBe(100);
    expect(toMoverLimit("25")).toBe(25);
    expect(toMoverLimit("bad")).toBe(50);
    expect(toMoverLimit(undefined)).toBe(50);

    const upA = { changeAmount: 3, changePercent: 20 };
    const upB = { changeAmount: 4, changePercent: 20 };
    const downA = { changeAmount: -3, changePercent: -20 };
    const downB = { changeAmount: -4, changePercent: -20 };
    const flatPercent = { changeAmount: 5, changePercent: null };

    expect(priceMoverSort("gainers")(upA, upB)).toBeGreaterThan(0);
    expect(priceMoverSort("losers")(downA, downB)).toBeGreaterThan(0);
    expect(priceMoverSort("volatile")(flatPercent, upA)).toBeGreaterThan(0);
    expect(priceMoverSort("volatile")({ changeAmount: 1, changePercent: 10 }, { changeAmount: -3, changePercent: -10 })).toBeGreaterThan(0);
    expect(priceMoverSort("dollars")({ changeAmount: 2, changePercent: 30 }, { changeAmount: -2, changePercent: -50 })).toBeGreaterThan(0);

    expect(toMoverMin("12.5")).toBe(12.5);
    expect(toMoverMin("0")).toBeNull();
    expect(toMoverMin("-4")).toBeNull();
    expect(toMoverMin("")).toBeNull();
    expect(toMoverMin("   ")).toBeNull();
    expect(toMoverMin("abc")).toBeNull();
    expect(toMoverMin(5)).toBeNull();
    expect(toMoverMin(undefined)).toBeNull();

    expect(toPriceMoverMinFilters({ minPrevPrice: "3", minCurrentPrice: "bad", minChangePercent: "10" }))
      .toEqual({ minPrevPrice: 3, minCurrentPrice: null, minChangePercent: 10 });

    const none = { minPrevPrice: null, minCurrentPrice: null, minChangePercent: null };
    const mover = { currentPrice: 20, previousPrice: 10, changePercent: 100 };
    expect(passesPriceMoverMinFilters(mover, none)).toBe(true);
    expect(passesPriceMoverMinFilters(mover, { ...none, minPrevPrice: 10 })).toBe(true);
    expect(passesPriceMoverMinFilters(mover, { ...none, minPrevPrice: 11 })).toBe(false);
    expect(passesPriceMoverMinFilters(mover, { ...none, minCurrentPrice: 20 })).toBe(true);
    expect(passesPriceMoverMinFilters(mover, { ...none, minCurrentPrice: 21 })).toBe(false);
    expect(passesPriceMoverMinFilters(mover, { ...none, minChangePercent: 100 })).toBe(true);
    expect(passesPriceMoverMinFilters(mover, { ...none, minChangePercent: 101 })).toBe(false);
    expect(passesPriceMoverMinFilters({ currentPrice: 2, previousPrice: 1, changePercent: null }, { ...none, minChangePercent: 5 })).toBe(false);
    expect(passesPriceMoverMinFilters({ currentPrice: 2, previousPrice: 1, changePercent: -80 }, { ...none, minChangePercent: 50 })).toBe(true);

    expect(priceHistoryAvailableDays([])).toBe(0);
    expect(priceHistoryAvailableDays([{ sourceUpdatedAt: "2026-10-09T20:05:42.000Z", price: null }])).toBe(0);
    expect(priceHistoryAvailableDays([
      { sourceUpdatedAt: "2026-08-11T20:05:42.000Z", price: 1 },
      { sourceUpdatedAt: "2026-10-09T20:05:42.000Z", price: 2 },
    ])).toBe(59);
  });

  it("measures price history change across the selected range, not just the last day", async () => {
    // Keep the dated snapshots inside the requested window without freezing HTTP timers.
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-10T00:00:00Z"));
    prismaMock.card.findUnique.mockResolvedValueOnce({ id: "card_simba", tcgPlayerId: 555 });
    prismaMock.tcgcsvPriceSnapshot.findMany.mockResolvedValueOnce([
      { productId: 555, variant: "Normal", marketPrice: 71.57, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null, run: { sourceUpdatedAt: new Date("2026-08-11T20:05:42Z") } },
      { productId: 555, variant: "Normal", marketPrice: 70, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null, run: { sourceUpdatedAt: new Date("2026-09-11T20:05:42Z") } },
      { productId: 555, variant: "Normal", marketPrice: 66.81, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null, run: { sourceUpdatedAt: new Date("2026-10-08T20:05:42Z") } },
      { productId: 555, variant: "Normal", marketPrice: 66.81, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null, run: { sourceUpdatedAt: new Date("2026-10-09T20:05:42Z") } },
    ]);

    await request(app)
      .get("/api/cards/card_simba/price-history")
      .query({ variant: "Normal", field: "marketPrice", days: "90" })
      .expect(200)
      .expect((res) => {
        // Last two snapshots are flat, but the range fell 71.57 -> 66.81.
        expect(res.body.summary.rangeStart).toBe(71.57);
        expect(res.body.summary.current).toBe(66.81);
        expect(res.body.summary.changeAmount).toBe(-4.76);
        expect(res.body.summary.changePercent).toBe(-6.65);
        expect(res.body.earliestSourceUpdatedAt).toBe("2026-08-11T20:05:42.000Z");
        expect(res.body.latestSourceUpdatedAt).toBe("2026-10-09T20:05:42.000Z");
        expect(res.body.availableDays).toBe(59);
      });

    // A single priced snapshot has nothing to compare against.
    prismaMock.card.findUnique.mockResolvedValueOnce({ id: "card_solo", tcgPlayerId: 556 });
    prismaMock.tcgcsvPriceSnapshot.findMany.mockResolvedValueOnce([
      { productId: 556, variant: "Normal", marketPrice: 12, lowPrice: null, midPrice: null, highPrice: null, directLowPrice: null, run: { sourceUpdatedAt: new Date("2026-10-09T20:05:42Z") } },
    ]);
    await request(app)
      .get("/api/cards/card_solo/price-history")
      .query({ variant: "Normal", field: "marketPrice", days: "90" })
      .expect(200)
      .expect((res) => {
        expect(res.body.summary.current).toBe(12);
        expect(res.body.summary.rangeStart).toBeNull();
        expect(res.body.summary.changeAmount).toBeNull();
        expect(res.body.summary.changePercent).toBeNull();
        expect(res.body.availableDays).toBe(0);
      });
  });

  it("returns card price history by tcgPlayerId, variant, and day window", async () => {
    prismaMock.card.findUnique.mockResolvedValueOnce({ id: "card_1", tcgPlayerId: 100 });
    prismaMock.tcgcsvPriceSnapshot.findMany.mockResolvedValueOnce([
      {
        productId: 100,
        variant: "Normal",
        lowPrice: { toNumber: () => 1.5 },
        midPrice: "2.5",
        highPrice: 3.5,
        marketPrice: 2.75,
        directLowPrice: null,
        run: { sourceUpdatedAt: new Date("2026-09-24T20:05:42Z") },
      },
      {
        productId: 100,
        variant: "Normal",
        lowPrice: 2,
        midPrice: 3,
        highPrice: 4,
        marketPrice: 3.25,
        directLowPrice: "1.75",
        run: { sourceUpdatedAt: new Date("2026-09-25T20:05:42Z") },
      },
    ]);

    await request(app)
      .get("/api/cards/card_1/price-history")
      .query({ variant: "Normal", field: "marketPrice", days: "365" })
      .expect(200)
      .expect((res) => {
        expect(res.body).toEqual({
          cardId: "card_1",
          tcgPlayerId: 100,
          variant: "Normal",
          field: "marketPrice",
          currency: "USD",
          rangeDays: 365,
          points: [
            {
              sourceUpdatedAt: "2026-09-24T20:05:42.000Z",
              price: 2.75,
              lowPrice: 1.5,
              midPrice: 2.5,
              highPrice: 3.5,
              marketPrice: 2.75,
              directLowPrice: null,
            },
            {
              sourceUpdatedAt: "2026-09-25T20:05:42.000Z",
              price: 3.25,
              lowPrice: 2,
              midPrice: 3,
              highPrice: 4,
              marketPrice: 3.25,
              directLowPrice: 1.75,
            },
          ],
          summary: {
            current: 3.25,
            rangeStart: 2.75,
            low: 2.75,
            high: 3.25,
            changeAmount: 0.5,
            changePercent: 18.18,
          },
          earliestSourceUpdatedAt: "2026-09-24T20:05:42.000Z",
          latestSourceUpdatedAt: "2026-09-25T20:05:42.000Z",
          availableDays: 1,
        });
      });
    expect(prismaMock.tcgcsvPriceSnapshot.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { productId: 100, variant: "Normal" },
      orderBy: { run: { sourceUpdatedAt: "asc" } },
    }));

    prismaMock.card.findUnique.mockResolvedValueOnce({ id: "card_no_history", tcgPlayerId: 101 });
    prismaMock.tcgcsvPriceSnapshot.findMany.mockResolvedValueOnce([]);
    await request(app).get("/api/cards/card_no_history/price-history").expect(200).expect((res) => {
      expect(res.body.points).toEqual([]);
      expect(res.body.emptyReason).toBe("NO_HISTORY");
      expect(res.body.summary.current).toBeNull();
      expect(res.body.availableDays).toBe(0);
      expect(res.body.earliestSourceUpdatedAt).toBeNull();
    });

    prismaMock.card.findUnique.mockResolvedValueOnce({ id: "card_direct", tcgPlayerId: 102 });
    prismaMock.tcgcsvPriceSnapshot.findMany.mockResolvedValueOnce([
      { productId: 102, variant: "Cold Foil", lowPrice: null, midPrice: null, highPrice: null, marketPrice: null, directLowPrice: 0, run: { sourceUpdatedAt: new Date("2026-09-24T20:05:42Z") } },
      { productId: 102, variant: "Cold Foil", lowPrice: null, midPrice: null, highPrice: null, marketPrice: null, directLowPrice: 1, run: { sourceUpdatedAt: new Date("2026-09-25T20:05:42Z") } },
    ]);
    await request(app).get("/api/cards/card_direct/price-history").query({ variant: "Cold Foil", field: "directLowPrice", days: "9999" }).expect(200).expect((res) => {
      expect(res.body.rangeDays).toBe(730);
      expect(res.body.points.map((point: { price: number | null }) => point.price)).toEqual([0, 1]);
      expect(res.body.summary).toEqual(expect.objectContaining({ current: 1, rangeStart: 0, low: 0, high: 1, changeAmount: 1, changePercent: null }));
    });

    prismaMock.card.findUnique.mockResolvedValueOnce({ id: "card_2", tcgPlayerId: null });
    await request(app).get("/api/cards/card_2/price-history").expect(200).expect((res) => {
      expect(res.body.points).toEqual([]);
      expect(res.body.emptyReason).toBe("NO_TCGPLAYER_ID");
    });
  });

  it("serves analysis states and handles legacy markdown", async () => {
    prismaMock.cardAnalysis.findUnique.mockResolvedValueOnce(null);
    await request(app).get("/api/cards/card_1/analysis").expect(404, { error: "No analysis found" });

    prismaMock.cardAnalysis.findUnique.mockResolvedValueOnce({ status: "pending", createdAt: new Date("2026-01-01"), updatedAt: new Date("2026-01-02"), analysis: "{}" });
    await request(app).get("/api/cards/card_1/analysis").expect(200).expect((res) => expect(res.body.status).toBe("pending"));

    prismaMock.cardAnalysis.findUnique.mockResolvedValueOnce({ status: "completed", createdAt: new Date("2026-01-01"), updatedAt: new Date("2026-01-02"), analysis: "raw markdown" });
    await request(app).get("/api/cards/card_1/analysis").expect(200).expect((res) => expect(res.body.fullAnalysis).toBe("raw markdown"));
  });

  it("requires auth for analysis triggers and restricts batch analysis to admin", async () => {
    await request(app).post("/api/cards/card_1/analyze").expect(401);
    prismaMock.card.findUnique.mockResolvedValueOnce(null);
    await auth(request(app).post("/api/cards/missing/analyze")).expect(404, { error: "Card not found" });
    prismaMock.card.findUnique.mockResolvedValueOnce(card());
    prismaMock.cardAnalysis.upsert.mockResolvedValueOnce({});
    await auth(request(app).post("/api/cards/card_1/analyze")).expect(200).expect((res) => expect(res.body.status).toBe("pending"));

    await auth(request(app).post("/api/cards/analyze-batch"), otherToken).expect(403, { error: "Forbidden" });
  });

  it("handles analysis pending, batch status, admin batch, and failures", async () => {
    await request(app).get("/api/cards/analyze-batch/status").expect(200).expect((res) => expect(res.body.status).toBe("idle"));

    prismaMock.card.findMany.mockResolvedValueOnce([]);
    await auth(request(app).post("/api/cards/analyze-batch")).expect(200, { status: "completed", message: "All cards already analyzed", total: 0 });

    prismaMock.card.findMany.mockResolvedValueOnce([card()]);
    prismaMock.cardAnalysis.upsert.mockResolvedValue({});
    prismaMock.cardAnalysis.update.mockResolvedValue({});
    await auth(request(app).post("/api/cards/analyze-batch")).expect(200).expect((res) => expect(res.body.total).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(analyzeCardMarket).toHaveBeenCalled();

    prismaMock.card.findUnique.mockResolvedValueOnce(card());
    prismaMock.cardAnalysis.findUnique.mockResolvedValueOnce({ status: "pending" });
    await auth(request(app).post("/api/cards/card_1/analyze")).expect(409, { error: "Analysis already in progress" });

    prismaMock.cardAnalysis.findUnique.mockRejectedValueOnce(new Error("db"));
    await request(app).get("/api/cards/card_1/analysis").expect(500, { error: "Internal server error" });
  });
});

describe("inventory routes", () => {
  beforeEach(() => {
    prismaMock.user.findUnique.mockResolvedValue({ inventoryRevision: 0 });
    prismaMock.user.update.mockResolvedValue({ inventoryRevision: 1 });
    prismaMock.inventoryOperationItem.findMany.mockResolvedValue([]);
    prismaMock.inventoryOperation.create.mockImplementation(async ({ data }: any) => ({ ...data, id: "operation", createdAt: new Date(), items: undefined }));
  });
  it("requires auth for inventory routes", async () => {
    await request(app).get("/api/inventory").expect(401, { error: "Authentication required" });
  });

  it("sorts inventory comparator fallback cases", () => {
    expect(compareNullableNumber(null, null)).toBe(0);
    expect(compareNullableNumber(null, 1)).toBe(1);
    expect(compareNullableNumber(1, null)).toBe(-1);
    expect(compareNullableNumber(1, 2)).toBe(-1);

    const first = entry({ card: card({ id: "first", setNumber: 1, collectorNumber: 1, cardNumber: "1/204", name: "Alpha" }) });
    const second = entry({ card: card({ id: "second", setNumber: 1, collectorNumber: 1, cardNumber: "2/204", name: "Beta" }) });
    const alpha = entry({ card: card({ id: "alpha", setNumber: 1, collectorNumber: 1, cardNumber: "1/204", name: "Alpha" }) });
    const beta = entry({ card: card({ id: "beta", setNumber: 1, collectorNumber: 1, cardNumber: "1/204", name: "Beta" }) });

    expect(compareInventoryEntryByCardIndex(first, second)).toBeLessThan(0);
    expect(compareInventoryEntryByCardIndex(alpha, beta)).toBeLessThan(0);
  });

  it("lists filtered inventory entries sorted by set and collector index", async () => {
    prismaMock.inventoryEntry.findMany.mockResolvedValueOnce([
      entry({ id: "entry_b", card: card({ id: "b", setNumber: 2, collectorNumber: 1, cardNumber: "1/204", name: "Beta" }) }),
      entry({ id: "entry_a", card: card({ id: "a", setNumber: 1, collectorNumber: 2, cardNumber: "2/204", name: "Alpha" }) }),
    ]);
    const res = await auth(request(app).get("/api/inventory").query({ search: "Mickey", color: "Amber", set: "The First Chapter", rarity: "Legendary", type: "Hero", character: "Mickey" })).expect(200);
    expect(res.body.map((item: any) => item.card.id)).toEqual(["a", "b"]);
    expect(prismaMock.inventoryEntry.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: "user_1", card: expect.any(Object) }),
      include: { card: { include: { prices: true } } },
    }));
  });

  it("adds inventory with validation and variant availability checks", async () => {
    await auth(request(app).post("/api/inventory").send({})).expect(400, { error: "cardId is required" });
    await auth(request(app).post("/api/inventory").send({ cardId: "card_1", quantity: -1 })).expect(400, { error: "Quantities must be non-negative integers" });
    prismaMock.card.findUnique.mockResolvedValueOnce(null);
    await auth(request(app).post("/api/inventory").send({ cardId: "missing" })).expect(404, { error: "Card not found" });
    prismaMock.card.findUnique.mockResolvedValueOnce(card({ foilTypes: ["Lava"] }));
    await auth(request(app).post("/api/inventory").send({ cardId: "card_1", quantity: 1 })).expect(400, { error: "Normal is not available for this card" });

    prismaMock.card.findUnique.mockResolvedValueOnce(card());
    prismaMock.inventoryEntry.upsert.mockResolvedValueOnce(entry());
    await auth(request(app).post("/api/inventory").send({ cardId: "card_1", quantity: 1, foilQuantity: 2, holofoilQuantity: 3 })).expect(201).expect((res) => expect(res.body.id).toBe("entry_1"));
  });

  it("updates and deletes inventory entries with ownership checks", async () => {
    await auth(request(app).patch("/api/inventory/entry_1").send({ quantity: "1" })).expect(400, { error: "Quantities must be non-negative integers" });
    prismaMock.inventoryEntry.findFirst.mockResolvedValueOnce(null);
    await auth(request(app).patch("/api/inventory/missing").send({ quantity: 1 })).expect(404, { error: "Inventory entry not found" });
    prismaMock.card.findUnique.mockResolvedValueOnce(card({ foilTypes: ["None"] })).mockResolvedValue(card());
    prismaMock.inventoryEntry.findFirst.mockResolvedValueOnce(entry({ card: card({ foilTypes: ["None"] }) }));
    await auth(request(app).patch("/api/inventory/entry_1").send({ foilQuantity: 1 })).expect(400, { error: "Foil is not available for this card" });
    prismaMock.inventoryEntry.findFirst.mockResolvedValueOnce(entry());
    prismaMock.inventoryEntry.update.mockResolvedValueOnce(entry({ quantity: 5 }));
    await auth(request(app).patch("/api/inventory/entry_1").send({ quantity: 5 })).expect(200).expect((res) => expect(res.body.quantity).toBe(5));

    prismaMock.inventoryEntry.findFirst.mockResolvedValueOnce(null);
    await auth(request(app).delete("/api/inventory/missing")).expect(404, { error: "Inventory entry not found" });
    prismaMock.inventoryEntry.findFirst.mockResolvedValueOnce(entry());
    prismaMock.inventoryEntry.delete.mockResolvedValueOnce({});
    await auth(request(app).delete("/api/inventory/entry_1")).expect(204);
  });

  it("calculates inventory stats, wipe, CSV, and decklist outputs", async () => {
    prismaMock.inventoryEntry.findMany.mockResolvedValueOnce([
      entry({ quantity: 1, foilQuantity: 1, holofoilQuantity: 1, card: { setName: "Set A", prices: [{ variant: "Normal", marketPrice: 2 }, { variant: "Cold Foil", marketPrice: 3 }, { variant: "Holofoil", marketPrice: 4 }] } }),
      entry({ id: "entry_2", quantity: 2, foilQuantity: 0, holofoilQuantity: 0, card: { setName: "Set B", prices: [] } }),
    ]);
    prismaMock.card.groupBy.mockResolvedValueOnce([{ setName: "Set A", _count: 10 }, { setName: "Set B", _count: 20 }]);
    const stats = await auth(request(app).get("/api/inventory/stats")).expect(200);
    expect(stats.body).toEqual({ totalUnique: 2, totalCards: 5, totalValue: 9, missingPriceCount: 2, setBreakdown: [{ setName: "Set A", owned: 1, total: 10 }, { setName: "Set B", owned: 1, total: 20 }] });

    prismaMock.inventoryEntry.deleteMany.mockResolvedValueOnce({ count: 2 });
    await auth(request(app).delete("/api/inventory")).expect(409, { error: "Preview required. Refresh and review the bulk action before confirming.", code: "PREVIEW_REQUIRED" });
    expect(prismaMock.inventoryEntry.deleteMany).not.toHaveBeenCalled();

    prismaMock.inventoryEntry.findMany.mockResolvedValueOnce([entry()]);
    await auth(request(app).get("/api/inventory/export/csv")).expect(200).expect("Content-Type", /text\/csv/).expect((res) => {
      expect(res.text).toContain("SET1,1,normal,1");
      expect(res.text).toContain("SET1,1,foil,2");
      expect(res.text).toContain("SET1,1,holofoil,3");
    });

    prismaMock.inventoryEntry.findMany.mockResolvedValueOnce([entry()]);
    await auth(request(app).get("/api/inventory/export/decklist")).expect(200).expect("Content-Type", /text\/plain/).expect((res) => expect(res.text).toContain("6 Mickey Mouse - Brave Little Tailor"));
  });

  it("gets and updates the keep policy with safe defaults", async () => {
    prismaMock.userInventoryPolicy.upsert
      .mockResolvedValueOnce({ id: "policy_1", userId: "user_1", keepNormalQuantity: 4, keepFoilQuantity: 1, keepHolofoilQuantity: 1 })
      .mockResolvedValueOnce({ id: "policy_1", userId: "user_1", keepNormalQuantity: 8, keepFoilQuantity: 2, keepHolofoilQuantity: 0 });

    await auth(request(app).get("/api/inventory/policy"))
      .expect(200)
      .expect((res) => expect(res.body).toEqual({ keepNormalQuantity: 4, keepFoilQuantity: 1, keepHolofoilQuantity: 1 }));

    await auth(request(app).patch("/api/inventory/policy").send({ keepNormalQuantity: 8, keepFoilQuantity: 2, keepHolofoilQuantity: 0 }))
      .expect(200)
      .expect((res) => expect(res.body.keepNormalQuantity).toBe(8));

    await auth(request(app).patch("/api/inventory/policy").send({ keepNormalQuantity: -1 }))
      .expect(400, { error: "Keep quantities must be non-negative integers" });
  });

  it("bulk-trims only through a persisted preview, honouring per-card overrides", async () => {
    prismaMock.userInventoryPolicy.findUnique.mockResolvedValue({ keepNormalQuantity: 4, keepFoilQuantity: 1, keepHolofoilQuantity: 1 });
    prismaMock.cardRetentionOverride.findMany.mockResolvedValue([{ cardId: "card_2", keepNormalQuantity: 0, keepFoilQuantity: null, keepHolofoilQuantity: null }]);
    prismaMock.inventoryEntry.findMany.mockResolvedValue([
      entry({ cardId: "card_1", quantity: 6, foilQuantity: 3, holofoilQuantity: 0 }),
      entry({ id: "entry_2", cardId: "card_2", card: card({ id: "card_2" }), quantity: 5, foilQuantity: 0, holofoilQuantity: 0 }),
      entry({ id: "entry_3", cardId: "card_3", card: card({ id: "card_3" }), quantity: 4, foilQuantity: 1, holofoilQuantity: 1 }),
    ]);
    prismaMock.card.findUnique.mockImplementation(async ({ where }: any) => card({ id: where.id }));
    prismaMock.inventoryPreview.create.mockImplementation(async ({ data }: any) => ({ ...data, id: "preview" }));
    const res = await auth(request(app).post("/api/inventory/previews").send({ action: "TRIM" })).expect(200);
    expect(res.body).toMatchObject({ changedCards: 2, removedCounts: { quantity: 7, foilQuantity: 2, holofoilQuantity: 0 }, canExecute: true });
    expect(prismaMock.inventoryEntry.upsert).not.toHaveBeenCalled();
    const data = prismaMock.inventoryPreview.create.mock.calls[0][0].data;
    prismaMock.inventoryPreview.findFirst.mockResolvedValue({ ...data, id: "preview", operation: null });
    const committed = await auth(request(app).post("/api/inventory/previews/preview/commit").send({})).expect(200);
    expect(committed.body).toMatchObject({ changedCards: 2, removedCounts: { quantity: 7, foilQuantity: 2, holofoilQuantity: 0 }, operation: { type: "TRIM", changedCards: 2 } });
    expect(prismaMock.inventoryEntry.deleteMany).toHaveBeenCalledWith({ where: { userId: "user_1", cardId: "card_2" } });
    expect(prismaMock.inventoryEntry.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { quantity: 4, foilQuantity: 1, holofoilQuantity: 0 } }));
  });

  it("fails legacy bulk trim closed and reports new preview persistence failures", async () => {
    await auth(request(app).post("/api/inventory/remove-extras")).expect(409, { error: "Preview required. Refresh and review the bulk action before confirming.", code: "PREVIEW_REQUIRED" });
    expect(prismaMock.userInventoryPolicy.upsert).not.toHaveBeenCalled();
    prismaMock.inventoryEntry.findMany.mockRejectedValueOnce(new Error("db"));
    await auth(request(app).post("/api/inventory/previews").send({ action: "TRIM" })).expect(500, { error: "Internal server error" });
    expect(prismaMock.inventoryEntry.findMany).toHaveBeenCalled();
  });

  it("preserves inherited retention limits in detail and list responses", async () => {
    const override = { cardId: "card_1", keepNormalQuantity: null, keepFoilQuantity: null, keepHolofoilQuantity: null };
    prismaMock.cardRetentionOverride.findUnique.mockResolvedValueOnce(override);
    prismaMock.cardRetentionOverride.findMany.mockResolvedValueOnce([{ ...override, card: card() }]);
    await auth(request(app).get("/api/inventory/retention/card_1")).expect(200, { override });
    const list = await auth(request(app).get("/api/inventory/retention")).expect(200);
    expect(list.body.overrides).toEqual([expect.objectContaining(override)]);
  });

  it("exports holdings even with missing catalog numbers and subtitles", async () => {
    const item = entry({ card: card({ setCode: "", cardNumber: "", subtitle: "" }) });
    prismaMock.inventoryEntry.findMany.mockResolvedValueOnce([item]).mockResolvedValueOnce([item]);
    const csv = await auth(request(app).get("/api/inventory/export/csv")).expect(200);
    expect(csv.text).toContain(",,normal,1");
    const deck = await auth(request(app).get("/api/inventory/export/decklist")).expect(200);
    expect(deck.text.trim()).toBe("6 Mickey Mouse");
  });

  it("manages per-card retention overrides scoped to the owner", async () => {
    prismaMock.cardRetentionOverride.findUnique.mockResolvedValueOnce(null);
    await auth(request(app).get("/api/inventory/retention/card_1"))
      .expect(200, { override: null });

    prismaMock.card.findUnique.mockResolvedValueOnce(card());
    prismaMock.cardRetentionOverride.upsert.mockResolvedValueOnce({
      id: "override_1",
      userId: "user_1",
      cardId: "card_1",
      keepNormalQuantity: 8,
      keepFoilQuantity: 1,
      keepHolofoilQuantity: 0,
    });
    await auth(request(app).put("/api/inventory/retention/card_1").send({ keepNormalQuantity: 8, keepFoilQuantity: 1, keepHolofoilQuantity: 0 }))
      .expect(200)
      .expect((res) => expect(res.body.override.keepNormalQuantity).toBe(8));

    await auth(request(app).put("/api/inventory/retention/card_1").send({ keepNormalQuantity: "8" }))
      .expect(400, { error: "Keep quantities must be non-negative integers or null" });

    prismaMock.cardRetentionOverride.deleteMany.mockResolvedValueOnce({ count: 1 });
    await auth(request(app).delete("/api/inventory/retention/card_1")).expect(204);
  });

  it("lists per-card retention overrides with card details", async () => {
    prismaMock.cardRetentionOverride.findMany.mockResolvedValueOnce([
      { id: "ro_1", userId: "user_1", cardId: "card_1", card: card(), keepNormalQuantity: 8, keepFoilQuantity: null, keepHolofoilQuantity: 0 },
    ]);
    await auth(request(app).get("/api/inventory/retention"))
      .expect(200)
      .expect((res) => {
        expect(res.body.overrides).toHaveLength(1);
        expect(res.body.overrides[0].cardId).toBe("card_1");
        expect(res.body.overrides[0].card.name).toBe("Mickey Mouse");
        expect(res.body.overrides[0].keepNormalQuantity).toBe(8);
        expect(res.body.overrides[0].keepFoilQuantity).toBeNull();
        expect(res.body.overrides[0].keepHolofoilQuantity).toBe(0);
      });
  });

  it("returns 500 when listing retention overrides fails", async () => {
    prismaMock.cardRetentionOverride.findMany.mockRejectedValueOnce(new Error("db"));
    await auth(request(app).get("/api/inventory/retention")).expect(500, { error: "Internal server error" });
  });

  it("covers inventory policy and retention error cases", async () => {
    prismaMock.userInventoryPolicy.upsert.mockRejectedValueOnce(new Error("db"));
    await auth(request(app).get("/api/inventory/policy")).expect(500, { error: "Internal server error" });

    prismaMock.userInventoryPolicy.upsert.mockRejectedValueOnce(new Error("db"));
    await auth(request(app).patch("/api/inventory/policy").send({ keepFoilQuantity: 2 }))
      .expect(500, { error: "Internal server error" });

    prismaMock.cardRetentionOverride.findUnique.mockRejectedValueOnce(new Error("db"));
    await auth(request(app).get("/api/inventory/retention/card_1")).expect(500, { error: "Internal server error" });

    prismaMock.card.findUnique.mockResolvedValueOnce(null);
    await auth(request(app).put("/api/inventory/retention/missing").send({ keepNormalQuantity: null }))
      .expect(404, { error: "Card not found" });

    prismaMock.card.findUnique.mockResolvedValueOnce(card());
    prismaMock.cardRetentionOverride.upsert.mockRejectedValueOnce(new Error("db"));
    await auth(request(app).put("/api/inventory/retention/card_1").send({ keepNormalQuantity: 1 }))
      .expect(500, { error: "Internal server error" });

    prismaMock.cardRetentionOverride.deleteMany.mockRejectedValueOnce(new Error("db"));
    await auth(request(app).delete("/api/inventory/retention/card_1")).expect(500, { error: "Internal server error" });
  });

  it("returns 500 for inventory route persistence failures", async () => {
    prismaMock.card.findUnique.mockResolvedValue(card());
    prismaMock.inventoryEntry.findMany.mockRejectedValueOnce(new Error("db"));
    await auth(request(app).get("/api/inventory")).expect(500, { error: "Internal server error" });
    prismaMock.inventoryEntry.findMany.mockRejectedValueOnce(new Error("db"));
    await auth(request(app).get("/api/inventory/stats")).expect(500, { error: "Internal server error" });
    await auth(request(app).delete("/api/inventory")).expect(409, { error: "Preview required. Refresh and review the bulk action before confirming.", code: "PREVIEW_REQUIRED" });
    expect(prismaMock.inventoryEntry.deleteMany).not.toHaveBeenCalled();
    prismaMock.card.findUnique.mockResolvedValueOnce(card());
    prismaMock.inventoryEntry.upsert.mockRejectedValueOnce(new Error("db"));
    await auth(request(app).post("/api/inventory").send({ cardId: "card_1" })).expect(500, { error: "Internal server error" });
    prismaMock.inventoryEntry.findFirst.mockResolvedValueOnce(entry());
    prismaMock.inventoryEntry.update.mockRejectedValueOnce(new Error("db"));
    await auth(request(app).patch("/api/inventory/entry_1").send({ quantity: 2 })).expect(500, { error: "Internal server error" });
    expect(prismaMock.inventoryEntry.update).toHaveBeenCalled();
    prismaMock.inventoryEntry.findFirst.mockResolvedValueOnce(entry());
    prismaMock.inventoryEntry.delete.mockRejectedValueOnce(new Error("db"));
    await auth(request(app).delete("/api/inventory/entry_1")).expect(500, { error: "Internal server error" });
  });
});

describe("settings, public collection, and sync routes", () => {
  it("gets and updates public collection settings", async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({ id: "user_1", publicEnabled: true });
    const getRes = await auth(request(app).get("/api/settings/profile")).expect(200);
    expect(getRes.body.publicEnabled).toBe(true);
    expect(getRes.body.publicUrl).toContain("/collection/user_1");

    prismaMock.user.update.mockResolvedValueOnce({ id: "user_1", publicEnabled: false });
    await auth(request(app).patch("/api/settings/profile").send({ publicEnabled: false })).expect(200).expect((res) => expect(res.body.publicEnabled).toBe(false));
    prismaMock.user.findUnique.mockResolvedValueOnce({ id: "user_1", emailVerifiedAt: null });
    await auth(request(app).patch("/api/settings/profile").send({ publicEnabled: true })).expect(403, { error: "Verified email required" });
    await auth(request(app).patch("/api/settings/profile").send({ publicEnabled: "yes" })).expect(400, { error: "publicEnabled (boolean) is required" });

    prismaMock.user.findUnique.mockResolvedValueOnce(null);
    await auth(request(app).get("/api/settings/profile")).expect(404, { error: "User not found" });
    prismaMock.user.findUnique.mockRejectedValueOnce(new Error("db"));
    await auth(request(app).get("/api/settings/profile")).expect(500, { error: "Internal server error" });
    prismaMock.user.findUnique.mockResolvedValueOnce({ id: "user_1", emailVerifiedAt: new Date("2026-08-28T00:00:00.000Z") });
    prismaMock.user.update.mockRejectedValueOnce(new Error("db"));
    await auth(request(app).patch("/api/settings/profile").send({ publicEnabled: true })).expect(500, { error: "Internal server error" });
  });

  it("returns 404 for private collections and public read-only collection stats when enabled", async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({ id: "user_1", username: "jw", publicEnabled: false });
    await request(app).get("/api/public/collection/user_1").expect(404, { error: "Collection not found" });

    prismaMock.user.findUnique.mockResolvedValueOnce({ id: "user_1", username: "jw", publicEnabled: true });
    prismaMock.inventoryEntry.findMany
      .mockResolvedValueOnce([
        entry({ quantity: 1, foilQuantity: 0, holofoilQuantity: 0, card: card({ id: "b", setNumber: 2, collectorNumber: 1, prices: [{ variant: "Normal", marketPrice: 2 }] }) }),
        entry({ id: "entry_2", quantity: 1, foilQuantity: 1, holofoilQuantity: 0, card: card({ id: "a", setNumber: 1, collectorNumber: 2, prices: [{ variant: "Normal", marketPrice: 3 }, { variant: "Cold Foil", marketPrice: 4 }] }) }),
      ])
      .mockResolvedValueOnce([
        entry({ quantity: 1, foilQuantity: 0, holofoilQuantity: 0, card: card({ id: "b", setName: "Filtered Set", setNumber: 2, collectorNumber: 1, prices: [{ variant: "Normal", marketPrice: 2 }] }) }),
        entry({ id: "entry_2", quantity: 1, foilQuantity: 1, holofoilQuantity: 0, card: card({ id: "a", setName: "Filtered Set", setNumber: 1, collectorNumber: 2, prices: [{ variant: "Normal", marketPrice: 3 }, { variant: "Cold Foil", marketPrice: 4 }] }) }),
        entry({ id: "entry_3", quantity: 4, foilQuantity: 0, holofoilQuantity: 0, card: card({ id: "c", setName: "Unfiltered Set", setNumber: 3, collectorNumber: 1, prices: [{ variant: "Normal", marketPrice: 10 }] }) }),
      ]);
    prismaMock.card.groupBy.mockResolvedValueOnce([
      { setName: "Filtered Set", setNumber: 1, _count: 2 },
      { setName: "Unfiltered Set", setNumber: 3, _count: 1 },
    ]);
    const res = await request(app).get("/api/public/collection/user_1").query({ search: "Mickey", color: "Amber", set: "The First Chapter", rarity: "Legendary", type: "Hero", character: "Mickey" }).expect(200);
    expect(res.body.user).toEqual({ id: "user_1", username: "jw" });
    expect(res.body.cards.map((c: any) => c.card.id)).toEqual(["a", "b"]);
    expect(res.body.stats.totalValue).toBe(49);
    expect(res.body.stats.totalCards).toBe(7);
    expect(res.body.stats.setBreakdown).toEqual([
      { setName: "Filtered Set", owned: 2, total: 2 },
      { setName: "Unfiltered Set", owned: 1, total: 1 },
    ]);
    expect(prismaMock.inventoryEntry.findMany).toHaveBeenNthCalledWith(2, {
      where: { userId: "user_1" },
      include: { card: { include: { prices: true } } },
    });

    prismaMock.user.findUnique.mockResolvedValueOnce({ id: "user_1", username: "jw", publicEnabled: true });
    prismaMock.inventoryEntry.findMany.mockRejectedValueOnce(new Error("db"));
    await request(app).get("/api/public/collection/user_1").expect(500, { error: "Internal server error" });
  });



  it("sorts public cards by fallback keys and counts missing variant prices", async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({ id: "user_1", username: "jw", publicEnabled: true });
    const publicEntries = [
      entry({ id: "e1", quantity: 1, foilQuantity: 1, holofoilQuantity: 1, card: card({ id: "z", setNumber: 1, collectorNumber: 1, cardNumber: "2/204", name: "Zed", prices: [] }) }),
      entry({ id: "e2", quantity: 1, foilQuantity: 0, holofoilQuantity: 0, card: card({ id: "a", setNumber: 1, collectorNumber: 1, cardNumber: "1/204", name: "Alpha", prices: [{ variant: "Normal", marketPrice: 1 }] }) }),
      entry({ id: "e3", quantity: 1, foilQuantity: 0, holofoilQuantity: 0, card: card({ id: "b", setNumber: 1, collectorNumber: 1, cardNumber: "1/204", name: "Beta", prices: [{ variant: "Normal", marketPrice: 2 }] }) }),
    ];
    prismaMock.inventoryEntry.findMany
      .mockResolvedValueOnce(publicEntries)
      .mockResolvedValueOnce(publicEntries);
    prismaMock.card.groupBy.mockResolvedValueOnce([{ setName: "The First Chapter", setNumber: 1, _count: 3 }]);
    const res = await request(app).get("/api/public/collection/user_1").expect(200);
    expect(res.body.cards.map((c: any) => c.card.id)).toEqual(["a", "b", "z"]);
    expect(res.body.stats.missingPriceCount).toBe(3);
    expect(res.body.stats.totalValue).toBe(3);
  });

  it("exposes sync status and starts refresh/price sync with auth", async () => {
    await request(app).get("/api/sync/refresh/status").expect(401);
    await auth(request(app).get("/api/sync/refresh/status")).expect(200).expect((res) => expect(res.body.status).toMatch(/idle|running|completed|error/));
    vi.mocked(fetchAndSaveRemote).mockResolvedValueOnce({ cards: [card() as any], sets: {} });
    vi.mocked(upsertCards).mockResolvedValueOnce({ seeded: 1, failed: 0 });
    await auth(request(app).post("/api/sync/refresh")).expect(200).expect((res) => expect(res.body.total).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 0));

    vi.mocked(seedFromLocal).mockResolvedValueOnce({ seeded: 2, failed: 1 });
    await auth(request(app).post("/api/sync/seed")).expect(200).expect((res) => expect(res.body.seeded).toBe(2));

    vi.mocked(fetchPriceGroups).mockResolvedValueOnce([{ groupId: 7, name: "Set 7" }]);
    vi.mocked(syncGroupPrices).mockResolvedValueOnce({ groups: 1, matched: 1, unmatched: 0 });
    await auth(request(app).post("/api/sync/prices")).expect(200).expect((res) => expect(res.body.total).toBe(1));
    vi.mocked(getLatestPriceSnapshotRun).mockResolvedValueOnce({ id: 1, status: "COMPLETED", rowCount: 3 });
    await auth(request(app).get("/api/sync/prices/status")).expect(200).expect((res) => {
      expect(res.body.latestSnapshotRun).toEqual({ id: 1, status: "COMPLETED", rowCount: 3 });
    });
  });

  it("returns sync conflicts and fetch errors", async () => {
    vi.mocked(fetchAndSaveRemote).mockResolvedValueOnce({ cards: [card() as any], sets: {} });
    vi.mocked(upsertCards).mockImplementationOnce(() => new Promise(() => undefined));
    await auth(request(app).post("/api/sync/refresh")).expect(200);
    await auth(request(app).post("/api/sync/refresh")).expect(409);

    resetSyncStatuses();
    vi.mocked(fetchAndSaveRemote).mockRejectedValueOnce(new Error("remote"));
    await auth(request(app).post("/api/sync/refresh")).expect(500, { error: "Failed to fetch card database" });
    vi.mocked(seedFromLocal).mockRejectedValueOnce(new Error("disk"));
    await auth(request(app).post("/api/sync/seed")).expect(500, { error: "Failed to seed card database" });

    vi.mocked(fetchPriceGroups).mockRejectedValueOnce(new Error("remote"));
    await auth(request(app).post("/api/sync/prices")).expect(500, { error: "Failed to fetch price groups" });
  });
});
