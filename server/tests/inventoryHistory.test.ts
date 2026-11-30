import { beforeEach, describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { confirmTransfer } from "../src/services/marketplaceTransitions.js";
import { inventoryRouter } from "../src/routes/inventory.js";
import { signToken } from "../src/middleware/auth.js";
import { prismaMock as db, resetPrismaMock } from "./prismaMock";

const app = express().use(express.json()).use("/api/inventory", inventoryRouter);
const token = signToken({ userId: "owner", username: "owner" });
const call = (method: "get" | "post" | "patch" | "delete", path: string) => request(app)[method](`/api/inventory${path}`).set("Authorization", `Bearer ${token}`);
const card = { id: "card", name: "Mickey", subtitle: "Hero", setName: "Set", cardNumber: "1", imageUrl: "", foilTypes: ["None", "Silver", "Lava"] };
const holding = { id: "entry", userId: "owner", cardId: "card", quantity: 5, foilQuantity: 2, holofoilQuantity: 1, card };

beforeEach(() => {
  resetPrismaMock();
  db.user.findUnique.mockResolvedValue({ inventoryRevision: 0 });
  db.user.update.mockResolvedValue({ inventoryRevision: 1 });
  db.inventoryOperation.create.mockImplementation(async ({ data }: any) => ({ ...data, id: "operation", createdAt: new Date(), inverse: null }));
  db.inventoryOperation.findMany.mockResolvedValue([]);
  db.inventoryOperation.count.mockResolvedValue(0);
  db.inventoryEntry.deleteMany.mockResolvedValue({ count: 0 });
  db.inventoryEntry.findMany.mockResolvedValue([]);
  db.cardRetentionOverride.findMany.mockResolvedValue([]);
  db.marketplaceListing.findMany.mockResolvedValue([]);
  db.marketplaceTransaction.findMany.mockResolvedValue([]);
});

describe("inventory history contract", () => {
  it("records paired SALE/PURCHASE only for the winning completion CAS, with sorted owner locks", async () => {
    db.marketplaceTransaction.findUnique.mockResolvedValue({ id: "deal", sellerId: "z-seller", buyerId: "a-buyer", cardId: "card", variant: "normal", quantity: 2, enquiryId: "enquiry", status: "PENDING_CONFIRMATION" });
    db.marketplaceTransaction.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    db.inventoryEntry.findFirst.mockImplementation(async ({ where }: any) => where.userId === "z-seller" ? holding : null);
    db.card.findUnique.mockResolvedValue(card);
    db.inventoryEntry.updateMany.mockResolvedValue({ count: 1 });
    await confirmTransfer("deal", "BUYER_CONFIRM");
    await confirmTransfer("deal", "BUYER_CONFIRM");
    expect(db.inventoryOperation.create).toHaveBeenCalledTimes(2);
    const events = db.inventoryOperation.create.mock.calls.map(([arg]: any) => arg.data);
    expect(events).toEqual([
      expect.objectContaining({ userId: "z-seller", type: "SALE", source: "MARKETPLACE", transactionId: "deal", items: { create: [expect.objectContaining({ beforeQuantity: 5, afterQuantity: 3 })] } }),
      expect.objectContaining({ userId: "a-buyer", type: "PURCHASE", source: "MARKETPLACE", transactionId: "deal", items: { create: [expect.objectContaining({ beforeQuantity: 0, afterQuantity: 2 })] } }),
    ]);
    expect(db.$queryRaw.mock.calls.slice(0, 2).map((args) => args[1])).toEqual(["a-buyer", "z-seller"]);
    expect(db.$queryRaw.mock.invocationCallOrder[1]).toBeLessThan(db.inventoryEntry.updateMany.mock.invocationCallOrder[0]);
  });
  it.each([['post', '/remove-extras'], ['delete', '/']] as const)("fails closed for legacy %s %s without touching stock", async (method, path) => {
    const res = await call(method, path).send({});
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "Preview required. Refresh and review the bulk action before confirming.", code: "PREVIEW_REQUIRED" });
    expect(db.inventoryEntry.deleteMany).not.toHaveBeenCalled();
    expect(db.inventoryEntry.update).not.toHaveBeenCalled();
  });
  it("records an exact grouped ADD and advances the owner's revision atomically", async () => {
    db.card.findUnique.mockResolvedValue(card);
    db.inventoryEntry.findFirst.mockResolvedValue(holding);
    db.inventoryEntry.upsert.mockResolvedValue({ ...holding, quantity: 7 });
    const res = await call("post", "/").send({ cardId: "card", quantity: 2 });
    expect(res.status).toBe(201);
    expect(db.$transaction).toHaveBeenCalled();
    expect((db as any).inventoryOperation.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ userId: "owner", type: "ADD", source: "MANUAL", items: { create: [expect.objectContaining({ cardId: "card", beforeQuantity: 5, afterQuantity: 7, beforeFoilQuantity: 2, afterFoilQuantity: 2 })] } }) }));
  });
  it("provides a forward-only empty private activity response", async () => {
    const res = await call("get", "/activity");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ operations: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 }, recordingStartedAt: null, currentRevision: 0 });
  });
  it("rejects reduction below current marketplace commitments", async () => {
    db.card.findUnique.mockResolvedValue(card);
    db.inventoryEntry.findFirst.mockResolvedValue(holding);
    db.marketplaceListing.findMany.mockResolvedValue([{ id: "listing", sellerId: "owner", cardId: "card", variant: "normal", quantity: 4, hiddenAt: null }]);
    const res = await call("patch", "/entry").send({ quantity: 3 });
    expect(res.status).toBe(409);
    expect(db.inventoryEntry.update).not.toHaveBeenCalled();
  });
});
