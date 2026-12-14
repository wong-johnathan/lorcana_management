import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Buffer } from "node:buffer";
import { PrismaClient } from "@prisma/client";
import { createAiSettings } from "../src/services/aiSettings.js";
import type { AiSettings } from "../src/services/intelligenceAI.js";
import { prismaMock as db, resetPrismaMock } from "./prismaMock";

const store = createAiSettings(new PrismaClient());
const owner = "owner";
const operator = "operator";
const firstKey = "fixture-first-provider-key";
const nextKey = "fixture-next-provider-key";
const sharedKey = "fixture-shared-environment-key";
const secret = Buffer.alloc(32, 1).toString("base64");
const deepseek = { provider: "deepseek", model: "deepseek-flash", effort: "off", search: "cached", depth: "standard" } satisfies AiSettings;
const openai = { ...deepseek, provider: "openai", model: "gpt-5.4-mini", effort: "medium" } satisfies AiSettings;
type Material = { settings: AiSettings; ciphertext: string | null };
let personal: Map<string, Material>;
let shared: { mode: string; settings: AiSettings | null; ciphertext: string | null } | null;

beforeEach(() => {
  resetPrismaMock();
  vi.stubEnv("AI_ENCRYPTION_SECRET", secret);
  vi.stubEnv("DEEPSEEK_API_KEY", sharedKey);
  vi.stubEnv("DEEPSEEK_MODEL", "deepseek-flash");
  vi.stubEnv("AI_SEARCH_PROVIDER", "deepseek");
  vi.stubEnv("SEARXNG_URL", "https://shared-search.test");
  vi.stubEnv("AI_PERSONAL_SEARXNG_URL", "");
  shared = null;
  personal = new Map();
  db.personalAiSettings.findUnique.mockImplementation(async ({ where }) => personal.get(where.userId) ?? null);
  db.personalAiSettings.upsert.mockImplementation(async ({ where, create, update }) => {
    const row = personal.has(where.userId) ? update : create;
    personal.set(where.userId, row);
    return row;
  });
  db.globalAiSettings.findUnique.mockImplementation(async () => shared);
  db.globalAiSettings.upsert.mockImplementation(async ({ create, update }) => (shared = shared ? update : create));
});
afterEach(() => vi.unstubAllEnvs());

const stored = (settings = deepseek as AiSettings, key?: string) => ({ mode: "stored", settings, ...(key === undefined ? {} : { key }) });
const currentPersonal = () => personal.get(owner)!;
const unavailable = { status: 503, message: "Stored AI credentials are unavailable. Ask an operator to check the deployment encryption configuration." };

describe("personal credential lifecycle", () => {
  it("starts with cached defaults and cannot borrow the environment key", async () => {
    await expect(store.personalView(owner)).resolves.toMatchObject({ settings: deepseek, hasKey: false, storageAvailable: true });
    await store.savePersonal(owner, {});
    expect(currentPersonal()).toMatchObject({ settings: deepseek, ciphertext: null });
    await expect(store.personalRun(owner, undefined)).rejects.toMatchObject({ status: 409 });
  });

  it("keeps encrypted material for a defaults-only edit and applies overrides for one run only", async () => {
    const view = await store.savePersonal(owner, { key: firstKey });
    const ciphertext = currentPersonal().ciphertext;
    expect(ciphertext).toMatch(/^v1\./);
    expect(ciphertext).not.toContain(firstKey);
    expect(view).not.toHaveProperty("ciphertext");
    expect(view).not.toHaveProperty("key");
    const defaults = { ...deepseek, effort: "high", search: "deepseek" };
    await store.savePersonal(owner, { settings: defaults });
    expect(currentPersonal().ciphertext).toBe(ciphertext);
    await expect(store.personalRun(owner, { model: "deepseek-v4-pro", depth: "deep", search: "cached" })).resolves.toEqual({
      settings: { ...defaults, model: "deepseek-v4-pro", depth: "deep", search: "cached" }, key: firstKey, private: true,
    });
    await expect(store.personalRun(owner, undefined)).resolves.toEqual({ settings: defaults, key: firstKey, private: true });
  });

  it("requires a replacement key on provider switch and uses only the replacement on success", async () => {
    await store.savePersonal(owner, { key: firstKey });
    const prior = currentPersonal();
    await expect(store.savePersonal(owner, { settings: openai })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("new key") });
    expect(currentPersonal()).toBe(prior);
    const view = await store.savePersonal(owner, { settings: openai, key: nextKey });
    expect(view).toMatchObject({ settings: openai, hasKey: true });
    expect(JSON.stringify(view)).not.toContain(nextKey);
    expect(currentPersonal().ciphertext).not.toBe(prior.ciphertext);
    expect(currentPersonal().ciphertext).not.toContain(nextKey);
    await expect(store.personalRun(owner, undefined)).resolves.toEqual({ settings: openai, key: nextKey, private: true });
  });

  it("deletes stored key material without discarding defaults and blocks subsequent paid runs", async () => {
    await store.savePersonal(owner, { settings: openai, key: firstKey });
    vi.stubEnv("AI_ENCRYPTION_SECRET", "");
    await expect(store.savePersonal(owner, { key: null })).resolves.toMatchObject({ settings: openai, hasKey: false, storageAvailable: false });
    expect(currentPersonal().ciphertext).toBeNull();
    await expect(store.personalRun(owner, {})).rejects.toMatchObject({ status: 409, message: "Save your personal AI key first." });
    await expect(store.savePersonal(owner, { settings: deepseek })).resolves.toMatchObject({ settings: deepseek, hasKey: false });
  });

  it.each([{ provider: "openai" }, { key: nextKey }, { endpoint: "https://custom.test" }, []])("rejects unsupported per-run overrides: %j", async overrides => {
    await store.savePersonal(owner, { key: firstKey });
    await expect(store.personalRun(owner, overrides)).rejects.toMatchObject({ status: 400 });
    expect(db.personalAiSettings.upsert).toHaveBeenCalledTimes(1);
  });

  it.each(["", "bad-base64", secret.replace(/E=$/, "F="), Buffer.alloc(32, 2).toString("base64")])("fails closed when deployment encryption material is missing, invalid or changed (%#)", async value => {
    await store.savePersonal(owner, { key: firstKey });
    vi.stubEnv("AI_ENCRYPTION_SECRET", value);
    await expect(store.personalRun(owner, {})).rejects.toMatchObject(unavailable);
    await expect(store.personalView(owner)).resolves.toMatchObject({ hasKey: true, settings: deepseek });
  });

  it("cannot decrypt ciphertext transplanted to another account, provider, or shared scope", async () => {
    await store.savePersonal(owner, { key: firstKey });
    const original = currentPersonal();
    personal.set("another-user", original);
    await expect(store.personalRun("another-user", {})).rejects.toMatchObject(unavailable);
    personal.set(owner, { ...original, settings: openai });
    await expect(store.personalRun(owner, {})).rejects.toMatchObject(unavailable);
    shared = { ...original, mode: "stored" };
    await expect(store.globalRun()).resolves.toBeNull();
  });

  it.each(["", "not a key", 12345678, "fixture-éééééééé"])("rejects malformed replacement keys without overwriting the working key (%#)", async key => {
    await store.savePersonal(owner, { key: firstKey });
    await expect(store.savePersonal(owner, { key })).rejects.toMatchObject({ status: 400, message: "Enter a valid provider key" });
    expect(db.personalAiSettings.upsert).toHaveBeenCalledTimes(1);
    await expect(store.personalRun(owner, {})).resolves.toMatchObject({ key: firstKey });
  });

  it.each(["", "not-a-url", "file:///search", "https://user@search.test", "https://user:pass@search.test", "https://:pass@search.test", "https://search.test/?key=value", "https://search.test/#fragment"])("requires an explicitly configured, valid personal SearXNG URL (%#)", async endpoint => {
    vi.stubEnv("AI_PERSONAL_SEARXNG_URL", endpoint);
    await store.savePersonal(owner, { key: firstKey });
    await expect(store.personalView(owner)).resolves.toMatchObject({ searxngConfigured: false });
    await expect(store.personalRun(owner, { search: "searxng" })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Personal SearXNG is not configured") });
  });

  it("allows a personal SearXNG override after separate deployment opt-in", async () => {
    vi.stubEnv("AI_PERSONAL_SEARXNG_URL", "https://personal-search.test");
    await store.savePersonal(owner, { key: firstKey });
    await expect(store.personalView(owner)).resolves.toMatchObject({ searxngConfigured: true });
    await expect(store.personalRun(owner, { search: "searxng" })).resolves.toMatchObject({ private: true, settings: { search: "searxng" } });
  });
});

describe("shared credential lifecycle", () => {
  it("retains rather than rotating the encrypted key when stored defaults change", async () => {
    await store.saveGlobal(operator, stored(deepseek, firstKey));
    const ciphertext = shared!.ciphertext;
    const defaults = { ...deepseek, depth: "deep" } as const;
    await expect(store.saveGlobal(operator, stored(defaults))).resolves.toMatchObject({ mode: "stored", hasKey: true, configured: true, settings: defaults, error: null });
    expect(shared!.ciphertext).toBe(ciphertext);
    await expect(store.globalRun()).resolves.toEqual({ key: firstKey, settings: defaults });
    expect(db.aiSettingsAudit.create).toHaveBeenLastCalledWith({ data: { actorId: operator, action: "UPDATE", mode: "stored", settings: defaults } });
  });

  it("rotates stored material without leaking keys into audits or configuration reads", async () => {
    await store.saveGlobal(operator, stored(deepseek, firstKey));
    const ciphertext = shared!.ciphertext;
    const view = await store.saveGlobal(operator, stored(openai, nextKey));
    expect(shared!.ciphertext).not.toBe(ciphertext);
    expect(shared!.ciphertext).not.toContain(nextKey);
    expect(view).not.toHaveProperty("ciphertext");
    expect(JSON.stringify(view)).not.toContain(nextKey);
    expect(db.aiSettingsAudit.create).toHaveBeenLastCalledWith({ data: { actorId: operator, action: "ROTATE", mode: "stored", settings: openai } });
    await expect(store.globalRun()).resolves.toEqual({ key: nextKey, settings: openai });
  });

  it.each(["disabled", "environment"])("clears the stored credential and audits an explicit switch to %s", async mode => {
    await store.saveGlobal(operator, stored(deepseek, firstKey));
    await expect(store.saveGlobal(operator, { mode })).resolves.toMatchObject({ mode, hasKey: mode === "environment", configured: mode === "environment" });
    expect(shared).toMatchObject({ mode, settings: null, ciphertext: null });
    expect(db.aiSettingsAudit.create).toHaveBeenLastCalledWith({ data: { actorId: operator, action: mode === "environment" ? "ENVIRONMENT" : "DISABLE", mode, settings: null } });
    if (mode === "environment") await expect(store.globalRun()).resolves.toMatchObject({ key: sharedKey });
    else await expect(store.globalRun()).resolves.toBeNull();
  });

  it.each([null, "v2.some.iv.data", "v1..tag.data", "v1.iv..data", "v1.iv.tag.", "v1.iv.tag.data.extra"])("keeps stored mode fail-closed with missing or invalid ciphertext (%#)", async ciphertext => {
    shared = { mode: "stored", settings: deepseek, ciphertext };
    await expect(store.globalRun()).resolves.toBeNull();
    await expect(store.globalView()).resolves.toMatchObject({ mode: "stored", configured: false, hasKey: !!ciphertext, error: "Stored shared AI credentials are unavailable." });
  });

  it("rejects retaining a key encrypted under an old deployment secret, but permits explicit recovery", async () => {
    await store.saveGlobal(operator, stored(deepseek, firstKey));
    vi.stubEnv("AI_ENCRYPTION_SECRET", Buffer.alloc(32, 3).toString("base64"));
    await expect(store.globalRun()).resolves.toBeNull();
    await expect(store.globalView()).resolves.toMatchObject({ mode: "stored", configured: false, hasKey: true });
    await expect(store.saveGlobal(operator, stored())).rejects.toMatchObject(unavailable);
    expect(db.aiSettingsAudit.create).toHaveBeenCalledTimes(1);
    expect(db.globalAiSettings.upsert).toHaveBeenCalledTimes(1);
    await store.saveGlobal(operator, stored(deepseek, nextKey));
    await expect(store.globalRun()).resolves.toEqual({ key: nextKey, settings: deepseek });
  });

  it.each([null, 1, [], { mode: "automatic" }, { mode: "disabled", settings: deepseek }, { mode: "environment", key: firstKey }, stored(openai), stored({ ...deepseek, provider: "other" } as unknown as AiSettings), stored({ ...deepseek, model: 1 } as unknown as AiSettings), stored({ ...deepseek, effort: null } as unknown as AiSettings), stored({ ...deepseek, depth: "extreme" } as unknown as AiSettings)])("rejects invalid settings before changing shared material or its audit log (%#)", async input => {
    await expect(store.saveGlobal(operator, input)).rejects.toMatchObject({ status: 400 });
    expect(db.globalAiSettings.upsert).not.toHaveBeenCalled();
    expect(db.aiSettingsAudit.create).not.toHaveBeenCalled();
  });
});
