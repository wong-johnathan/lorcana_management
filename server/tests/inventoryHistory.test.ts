import { beforeEach, describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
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
});

describe("inventory history contract", () => {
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
});
