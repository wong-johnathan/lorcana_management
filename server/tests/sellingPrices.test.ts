import request from "supertest";
import { beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { signToken } from "../src/middleware/auth.js";
import { prismaMock as db, resetPrismaMock } from "./prismaMock";

const app = createApp();
const path = "/api/selling-prices";
const rule = { name: "Common floor", rarity: "Common", finish: null, playable: null, multiplier: 1, minimumSgd: 0.5 };
const rules = { currencyMode: "direct", currencyCode: null, fxRate: null, rules: [rule] };
const call = (method: "get" | "put", suffix = "", userId = "alice") =>
  request(app)[method](path + suffix).set("Authorization", `Bearer ${signToken({ userId, username: userId })}`);

beforeEach(() => {
  resetPrismaMock();
  db.user.findUnique.mockResolvedValue({ disabledAt: null });
  db.userSellingPriceSettings.findUnique.mockResolvedValue(null);
  db.userPlayableCard.findMany.mockResolvedValue([]);
  db.userSellingPriceSettings.upsert.mockImplementation(async ({ update }) => update);
});

it("rejects unauthenticated reads and writes and disabled accounts", async () => {
  await request(app).get(path).expect(401);
  for (const suffix of ["/visibility", "/rules", "/playable"]) await request(app).put(path + suffix).expect(401);
  await request(app).get(path).set("Authorization", "Bearer invalid").expect(401);
  db.user.findUnique.mockResolvedValue({ disabledAt: new Date() });
  await call("get").expect(403);
  expect(db.userSellingPriceSettings.findUnique).not.toHaveBeenCalled();
});

it("defaults to off without installing rules and isolates reads and writes by JWT account", async () => {
  const state = new Map();
  db.userSellingPriceSettings.findUnique.mockImplementation(async ({ where, select }) => {
    const row = state.get(where.userId);
    return row ? Object.fromEntries(Object.keys(select).map(key => [key, row[key]])) : null;
  });
  db.userSellingPriceSettings.upsert.mockImplementation(async ({ where, create, update }) => {
    state.set(where.userId, state.has(where.userId) ? { ...state.get(where.userId), ...update } : { show: false, currencyMode: "direct", currencyCode: null, fxRate: null, rules: [], ...create });
    return state.get(where.userId);
  });
  db.userPlayableCard.findMany.mockImplementation(async ({ where }) => where.userId === "alice" ? [{ cardId: "one" }] : []);
  const initial = await call("get", "?userId=alice", "bob").expect("Cache-Control", "private, no-store").expect(200);
  expect(initial.body).toEqual({ show: false, currencyMode: "direct", currencyCode: null, fxRate: null, rules: [], playableCardIds: [] });
  await call("put", "/rules").send({ ...rules, userId: "bob", show: true }).expect(200, rules);
  expect((await call("get").expect(200)).body).toMatchObject({ show: false, rules: [rule] });
  await call("put", "/visibility").send({ show: true, userId: "bob", rules: [] }).expect(200, { show: true });
  expect((await call("get").expect(200)).body).toEqual({ show: true, ...rules, playableCardIds: ["one"] });
  expect((await call("get", "?userId=alice", "bob").expect(200)).body).toEqual(initial.body);
});

it("validates explicit currency mode and ordered rule fields before saving", async () => {
  for (const payload of [
    { ...rules, currencyMode: "live" }, { ...rules, fxRate: 1.3 }, { ...rules, currencyMode: "fx" },
    { ...rules, currencyMode: "fx", fxRate: 0 }, { ...rules, rules: {} },
    ...[{ name: " " }, { rarity: "" }, { finish: "shiny" }, { playable: "true" }, { multiplier: "2" }, { minimumSgd: -1 }].map(fields => ({ ...rules, rules: [{ ...rule, ...fields }] })),
  ]) await call("put", "/rules").send(payload).expect(400);
  await call("put", "/visibility").send({ show: "true" }).expect(400);
  expect(db.userSellingPriceSettings.upsert).not.toHaveBeenCalled();
  const ordered = [rule, { ...rule, name: "Any", rarity: null, finish: "holofoil", playable: false }];
  await call("put", "/rules").send({ currencyMode: "fx", currencyCode: null, fxRate: 1.32, rules: ordered }).expect(200, { currencyMode: "fx", currencyCode: null, fxRate: 1.32, rules: ordered });
  expect(db.userSellingPriceSettings.upsert).toHaveBeenLastCalledWith(expect.objectContaining({ update: { currencyMode: "fx", currencyCode: null, fxRate: 1.32, rules: ordered } }));
});

it("rejects fractional cents before saving a floor and accepts exact cents", async () => {
  for (const minimumSgd of [1.005, 0.001, 0.30000000000000004]) {
    const response = await call("put", "/rules").send({ ...rules, rules: [{ ...rule, minimumSgd }] }).expect(400);
    expect(response.body.error).toMatch(/whole cents/i);
  }
  expect(db.userSellingPriceSettings.upsert).not.toHaveBeenCalled();
  for (const minimumSgd of [0, 0.29, 0.57, 999_999.99, 1_000_000]) {
    const input = { ...rules, rules: [{ ...rule, minimumSgd }] };
    await call("put", "/rules").send(input).expect(200, input);
  }
});

it("adds and removes only the caller's explicit bulk Playable tags", async () => {
  db.card.findMany.mockResolvedValue([{ id: "one" }, { id: "two" }]);
  await call("put", "/playable").send({ userId: "bob", cardIds: ["one", "one", "two"], playable: true }).expect(200, { cardIds: ["one", "two"], playable: true });
  expect(db.userPlayableCard.createMany).toHaveBeenCalledWith({ data: [{ userId: "alice", cardId: "one" }, { userId: "alice", cardId: "two" }], skipDuplicates: true });
  await call("put", "/playable", "bob").send({ userId: "alice", cardIds: ["one"], playable: false }).expect(200);
  expect(db.userPlayableCard.deleteMany).toHaveBeenCalledWith({ where: { userId: "bob", cardId: { in: ["one"] } } });
  await call("put", "/playable").send({ cardIds: ["one", "missing"], playable: true }).expect(404);
  await call("put", "/playable").send({ cardIds: [], playable: false }).expect(400);
  expect(db.userPlayableCard.createMany).toHaveBeenCalledTimes(1);
});

it("saves ordered rules without a name or finish in a custom currency", async () => {
  const draft = { currencyMode: "custom", currencyCode: "IDR", fxRate: 16000, rules: [
    { rarity: "Epic", playable: true, multiplier: 1.6, minimumSgd: 1 },
    { rarity: null, playable: null, multiplier: 1.5, minimumSgd: 0.5 },
  ] };
  for (const invalid of [{ currencyCode: null }, { currencyCode: "AB1" }, { currencyCode: "US" }, { fxRate: null }, { fxRate: 0 }, { fxRate: -1 }]) {
    await call("put", "/rules").send({ ...draft, ...invalid }).expect(400);
  }
  expect(db.userSellingPriceSettings.upsert).not.toHaveBeenCalled();
  await call("put", "/rules").send({ ...draft, currencyCode: " idr " }).expect(200, draft);
  expect(db.userSellingPriceSettings.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: draft }));
});
