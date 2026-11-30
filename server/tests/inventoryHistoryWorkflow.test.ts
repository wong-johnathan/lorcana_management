import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { inventoryRouter } from "../src/routes/inventory.js";
import { inventoryHistory, activityWhere, pageOptions, changeFor, recordInventoryOperation } from "../src/services/inventoryHistory.js";
import { signToken } from "../src/middleware/auth.js";
import { prismaMock as db, resetPrismaMock } from "./prismaMock";

const app = express().use(express.json()).use("/api/inventory", inventoryRouter);
const token = signToken({ userId: "owner", username: "owner" });
const other = signToken({ userId: "other", username: "other" });
const call = (method: "get" | "post" | "patch" | "delete", path: string, auth = token) => request(app)[method](`/api/inventory${path}`).set("Authorization", `Bearer ${auth}`);
const card = (id = "card") => ({ id, name: `Mickey ${id}`, subtitle: "Hero", setName: "Set", cardNumber: "1/204", imageUrl: "/img", foilTypes: ["None", "Silver", "Lava"], prices: [] });
const holding = (id = "card", quantity = 5, foilQuantity = 2, holofoilQuantity = 1) => ({ id: `entry-${id}`, userId: "owner", cardId: id, quantity, foilQuantity, holofoilQuantity, card: card(id) });
const zero = { quantity: 0, foilQuantity: 0, holofoilQuantity: 0 };

/** Stateful Prisma boundary double: exercises composition/rollback/retry, NOT
 * PostgreSQL locks, constraints or concurrency. Those are integration gates. */
function fixture(entries = [holding()]) {
  const state = { revision: 0, entries: structuredClone(entries) as any[], operations: [] as any[], previews: [] as any[], policy: null as any, overrides: [] as any[], listings: [] as any[], reservations: [] as any[], cards: entries.map((e) => structuredClone(e.card)) as any[] };
  db.$transaction.mockImplementation(async (callback: any) => {
    const before = structuredClone(state);
    try { return await callback(db); }
    catch (error) { Object.assign(state, before); throw error; }
  });
  db.user.findUnique.mockImplementation(async ({ where }: any) => where.id === "owner" ? { inventoryRevision: state.revision } : { inventoryRevision: 0 });
  db.user.update.mockImplementation(async () => ({ inventoryRevision: ++state.revision }));
  db.card.findUnique.mockImplementation(async ({ where }: any) => state.cards.find((c) => c.id === where.id) ?? null);
  db.inventoryEntry.findMany.mockImplementation(async ({ where }: any) => state.entries.filter((e) => e.userId === where.userId).sort((a, b) => a.cardId.localeCompare(b.cardId)));
  db.inventoryEntry.findFirst.mockImplementation(async ({ where }: any) => state.entries.find((e) => e.userId === where.userId && (!where.id || where.id === e.id) && (!where.cardId || where.cardId === e.cardId)) ?? null);
  db.inventoryEntry.upsert.mockImplementation(async ({ where, create, update }: any) => {
    let entry = state.entries.find((e) => e.userId === where.userId_cardId.userId && e.cardId === where.userId_cardId.cardId);
    if (entry) Object.assign(entry, update);
    else { entry = { ...create, id: `entry-${create.cardId}`, card: state.cards.find((c) => c.id === create.cardId) }; state.entries.push(entry); }
    return structuredClone(entry);
  });
  db.inventoryEntry.update.mockImplementation(async ({ where, data }: any) => {
    const entry = state.entries.find((e) => e.id === where.id); Object.assign(entry, data); return structuredClone(entry);
  });
  db.inventoryEntry.delete.mockImplementation(async ({ where }: any) => {
    const index = state.entries.findIndex((e) => e.id === where.id); return state.entries.splice(index, 1)[0];
  });
  db.inventoryEntry.deleteMany.mockImplementation(async ({ where }: any) => {
    const before = state.entries.length;
    state.entries = state.entries.filter((e) => !(e.userId === where.userId && (!where.cardId || e.cardId === where.cardId)));
    return { count: before - state.entries.length };
  });
  db.userInventoryPolicy.findUnique.mockImplementation(async () => state.policy);
  db.cardRetentionOverride.findMany.mockImplementation(async () => state.overrides);
  db.marketplaceListing.findMany.mockImplementation(async () => state.listings);
  db.marketplaceTransaction.findMany.mockImplementation(async () => state.reservations);
  db.inventoryOperation.create.mockImplementation(async ({ data }: any) => {
    const id = `operation-${state.operations.length + 1}`;
    const op = { ...data, id, createdAt: new Date(), items: data.items.create.map((i: any, n: number) => ({ ...i, id: `item-${id}-${n}`, operationId: id })) };
    state.operations.push(op); return op;
  });
  db.inventoryOperation.findFirst.mockImplementation(async ({ where, orderBy }: any) => {
    const op = state.operations.find((o) => o.userId === where.userId && (!where.id || o.id === where.id));
    return op ? { ...op, inverse: state.operations.find((o) => o.undoOfId === op.id) ?? null } : null;
  });
  db.inventoryOperation.findMany.mockImplementation(async ({ where, skip, take }: any) => state.operations.filter((o) => o.userId === where.userId).toReversed().slice(skip, skip + take).map((o) => ({ ...o, inverse: state.operations.find((i) => i.undoOfId === o.id) ?? null })));
  db.inventoryOperation.count.mockImplementation(async ({ where }: any) => state.operations.filter((o) => o.userId === where.userId).length);
  db.inventoryOperationItem.findMany.mockImplementation(async ({ where, skip = 0, take = 10000 }: any) => (state.operations.find((o) => o.id === where.operationId)?.items ?? []).slice(skip, skip + take));
  db.inventoryPreview.create.mockImplementation(async ({ data }: any) => {
    const preview = { ...structuredClone(data), id: `preview-${state.previews.length + 1}` };
    state.previews.push(preview); return preview;
  });
  db.inventoryPreview.findFirst.mockImplementation(async ({ where }: any) => {
    const preview = state.previews.find((p) => p.id === where.id && p.userId === where.userId);
    return preview ? { ...structuredClone(preview), operation: state.operations.find((o) => o.id === preview.committedOperationId) ?? null } : null;
  });
  db.inventoryPreview.update.mockImplementation(async ({ where, data }: any) => {
    const preview = state.previews.find((p) => p.id === where.id); Object.assign(preview, data); return preview;
  });
  return state;
}

beforeEach(() => { resetPrismaMock(); vi.spyOn(console, "error").mockImplementation(() => undefined); });

describe("persisted preview/undo API composition (Prisma boundary fixture)", () => {
  it("previews, commits and undoes multiple exact variant edits atomically", async () => {
    const state = fixture([holding(), holding("second", 2, 0, 0)]);
    const edits = [
      { cardId: "card", before: { quantity: 5, foilQuantity: 2, holofoilQuantity: 1 }, after: { quantity: 25, foilQuantity: 0, holofoilQuantity: 4 } },
      { cardId: "second", before: { quantity: 2, foilQuantity: 0, holofoilQuantity: 0 }, after: zero },
    ];
    const preview = (await call("post", "/previews").send({ action: "EDIT", edits }).expect(200)).body;
    expect(preview.changedCards).toBe(2);
    expect(state.entries).toHaveLength(2);
    const receipt = (await call("post", `/previews/${preview.id}/commit`).send({}).expect(200)).body;
    expect(receipt.operation).toMatchObject({ type: "UPDATE", changedCards: 2, undoable: true });
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0]).toMatchObject(edits[0].after);
    await call("post", `/activity/${receipt.operation.id}/undo`).send({}).expect(200);
    expect(state.entries).toHaveLength(2);
    expect(state.entries[0]).toMatchObject(edits[0].before);
  });
  it("refuses invalid, duplicate, stale, and reserved quantities before bulk mutation", async () => {
    const state = fixture();
    const edit = { cardId: "card", before: { quantity: 5, foilQuantity: 2, holofoilQuantity: 1 }, after: zero };
    for (const edits of [undefined, [null], [edit,edit], [{...edit,before:null}], [{...edit,after:{quantity:2}}], [{...edit,after:{...zero,quantity:-1}}]]) {
      await call("post", "/previews").send({ action: "EDIT", edits }).expect(400);
    }
    await call("post", "/previews").send({ action: "EDIT", edits: [{...edit, cardId:"missing"}] }).expect(404);
    await call("post", "/previews").send({ action: "EDIT", edits: [{...edit,before:zero}] }).expect(409);
    state.listings = [{cardId:"card",variant:"normal",quantity:1}];
    const preview = (await call("post", "/previews").send({action:"EDIT",edits:[edit]}).expect(200)).body;
    expect(preview.canExecute).toBe(false);
    await call("post", `/previews/${preview.id}/commit`).send({}).expect(409);
    expect(state.operations).toHaveLength(0);
  });
  it("marks TRIM blocked when current finishes cannot retain the proposed foil counts", async () => {
    const state = fixture();
    state.entries[0].card.foilTypes = ["None"];
    state.cards[0].foilTypes = ["None"];
    const preview = (await call("post", "/previews").send({ action: "TRIM" }).expect(200)).body;
    expect(preview.canExecute).toBe(false);
    expect(preview.blockedReason).toMatch(/foil.*not available/i);
    await call("post", `/previews/${preview.id}/commit`).send({}).expect(409);
    expect(state.entries[0]).toMatchObject({ quantity: 5, foilQuantity: 2, holofoilQuantity: 1 });
    expect(state.operations).toEqual([]);
  });
  it("reads owned-card finishes only after the preview's shared catalogue locks", async () => {
    const state = fixture();
    db.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) => {
      if (sql.join("?").includes("FOR SHARE")) {
        state.entries[0].card.foilTypes = ["None"];
        state.cards[0].foilTypes = ["None"];
      }
      return [];
    });
    const preview = (await call("post", "/previews").send({ action: "TRIM" }).expect(200)).body;
    expect(preview.canExecute).toBe(false);
    const share = db.$queryRaw.mock.calls.findIndex(([sql]: any) => sql.join("?").includes("FOR SHARE"));
    expect(share).toBeGreaterThan(-1);
    expect(db.$queryRaw.mock.invocationCallOrder[share]).toBeLessThan(db.inventoryEntry.findMany.mock.invocationCallOrder[0]);
  });
  it.each(["ADD", "UPDATE"] as const)("%s rereads catalogue metadata after acquiring the shared card lock", async (type) => {
    const state = fixture();
    db.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) => {
      if (sql.join("?").includes("FOR SHARE")) state.cards[0].foilTypes = ["None"];
      return [];
    });
    if (type === "ADD") await call("post", "/").send({ cardId: "card", quantity: 0, foilQuantity: 1 }).expect(400);
    else await call("patch", "/entry-card").send({ foilQuantity: 1 }).expect(400);
    expect(state.operations).toEqual([]);
    expect(state.revision).toBe(0);
  });
  it("previews the full collection with stable paginated server-owned snapshots and expires at ten minutes", async () => {
    const state = fixture(Array.from({ length: 55 }, (_, n) => holding(`card-${String(n).padStart(2, "0")}`)));
    const now = Date.now(); vi.spyOn(Date, "now").mockReturnValue(now);
    const res = await call("post", "/previews").send({ action: "WIPE", items: [] }).expect(200);
    expect(res.body).toMatchObject({ action: "WIPE", inventoryRevision: 0, canExecute: true, changedCards: 55, removedCounts: { quantity: 275, foilQuantity: 110, holofoilQuantity: 55 }, afterTotals: zero, committed: false });
    expect(res.body.expiresAt).toBe(new Date(now + 600000).toISOString());
    expect(res.body.items).toHaveLength(50);
    expect(state.entries).toHaveLength(55);
    expect(state.operations).toHaveLength(0);
    const page = await call("get", `/previews/${res.body.id}?page=2&limit=50`).expect(200);
    expect(page.body.items).toHaveLength(5);
    expect(page.body.pagination).toEqual({ page: 2, limit: 50, total: 55, totalPages: 2 });
    const outside = await call("get", `/previews/${res.body.id}?page=99`).expect(200);
    expect(outside.body.items).toEqual([]); expect(outside.body.pagination.total).toBe(55);
  });
  it("commits WIPE once, retains the ledger after entry deletion, and restores all variants exactly once via undo", async () => {
    const state = fixture([holding(), holding("second", 1, 3, 4)]);
    const preview = (await call("post", "/previews").send({ action: "WIPE" }).expect(200)).body;
    const first = (await call("post", `/previews/${preview.id}/commit`).send({ after: { quantity: 9000 } }).expect(200)).body;
    expect(first).toMatchObject({ replayed: false, changedCards: 2, removedCounts: { quantity: 6, foilQuantity: 5, holofoilQuantity: 5 }, operation: { type: "WIPE", revision: 1, changedCards: 2, undoable: true } });
    expect(state.entries).toEqual([]);
    expect(state.operations[0].items[0].card.id).toBe("card");
    const replay = (await call("post", `/previews/${preview.id}/commit`).send({}).expect(200)).body;
    expect(replay.operation.id).toBe(first.operation.id); expect(replay.replayed).toBe(true);
    expect(state.revision).toBe(1); expect(state.operations).toHaveLength(1);
    const inverse = (await call("post", `/activity/${first.operation.id}/undo`).send({}).expect(200)).body;
    expect(inverse).toMatchObject({ replayed: false, operation: { type: "UNDO", undoOfId: first.operation.id, revision: 2, undoable: false, deltaTotals: { quantity: 6, foilQuantity: 5, holofoilQuantity: 5 } } });
    expect(state.entries.map((e) => [e.cardId, e.quantity, e.foilQuantity, e.holofoilQuantity])).toEqual([["card", 5, 2, 1], ["second", 1, 3, 4]]);
    const undoReplay = (await call("post", `/activity/${first.operation.id}/undo`).send({}).expect(200)).body;
    expect(undoReplay.operation.id).toBe(inverse.operation.id); expect(undoReplay.replayed).toBe(true);
    expect(state.revision).toBe(2); expect(state.operations).toHaveLength(2);
    await call("post", `/activity/${inverse.operation.id}/undo`).send({}).expect(409);
    const detail = (await call("get", `/activity/${first.operation.id}?page=2&limit=1`).expect(200)).body;
    expect(detail.pagination).toEqual({ page: 2, limit: 1, total: 2, totalPages: 2 });
    expect(detail.operation.undoable).toBe(false); expect(detail.items[0].before).toEqual({ quantity: 1, foilQuantity: 3, holofoilQuantity: 4 });
    const list = (await call("get", "/activity?page=9&limit=1").expect(200)).body;
    expect(list.operations).toEqual([]); expect(list.pagination.total).toBe(2); expect(list.currentRevision).toBe(2); expect(list.recordingStartedAt).not.toBeNull();
  });
  it("applies TRIM policy and per-card null/zero overrides as one group and undoes exact before counts", async () => {
    const state = fixture([holding("card", 10, 4, 3), holding("unchanged", 1, 0, 0)]);
    state.overrides = [{ cardId: "card", keepNormalQuantity: null, keepFoilQuantity: 0, keepHolofoilQuantity: 2 }];
    const preview = (await call("post", "/previews").send({ action: "TRIM" }).expect(200)).body;
    expect(preview).toMatchObject({ changedCards: 1, beforeTotals: { quantity: 11, foilQuantity: 4, holofoilQuantity: 3 }, afterTotals: { quantity: 5, foilQuantity: 0, holofoilQuantity: 2 }, removedCounts: { quantity: 6, foilQuantity: 4, holofoilQuantity: 1 } });
    const commit = (await call("post", `/previews/${preview.id}/commit`).send({}).expect(200)).body;
    expect(commit.operation).toMatchObject({ type: "TRIM", changedCards: 1, beforeTotals: { quantity: 10, foilQuantity: 4, holofoilQuantity: 3 }, afterTotals: { quantity: 4, foilQuantity: 0, holofoilQuantity: 2 } });
    await call("post", `/activity/${commit.operation.id}/undo`).send({}).expect(200);
    expect(state.entries[0]).toMatchObject({ quantity: 10, foilQuantity: 4, holofoilQuantity: 3 });
  });
  it("persists a no-op commit receipt without an event or revision, even on an expired retry", async () => {
    const state = fixture([]);
    const preview = (await call("post", "/previews").send({ action: "WIPE" }).expect(200)).body;
    await call("post", `/previews/${preview.id}/commit`).send({}).expect(200, { operation: null, replayed: false, changedCards: 0, removedCounts: zero });
    state.previews[0].expiresAt = new Date(0);
    await call("post", `/previews/${preview.id}/commit`).send({}).expect(200, { operation: null, replayed: true, changedCards: 0, removedCounts: zero });
    expect(state.revision).toBe(0); expect(state.operations).toEqual([]);
    const result = (await call("get", `/previews/${preview.id}`).expect(200)).body;
    expect(result.committed).toBe(true); expect(result.canExecute).toBe(false); expect(result.committedOperationId).toBeNull();
  });
  it.each(["holdings", "policy", "override", "listing", "reservation", "foilTypes"])("refuses a preview after %s changed", async (kind) => {
    const state = fixture();
    const id = (await call("post", "/previews").send({ action: "TRIM" }).expect(200)).body.id;
    if (kind === "holdings") { state.entries[0].quantity += 1; state.revision += 1; }
    if (kind === "policy") state.policy = { keepNormalQuantity: 2, keepFoilQuantity: 1, keepHolofoilQuantity: 1 };
    if (kind === "override") state.overrides = [{ cardId: "card", keepNormalQuantity: 2, keepFoilQuantity: null, keepHolofoilQuantity: null }];
    if (kind === "listing") state.listings = [{ id: "listing", cardId: "card", quantity: 1, variant: "normal" }];
    if (kind === "reservation") state.reservations = [{ id: "deal", cardId: "card", quantity: 1, variant: "normal" }];
    if (kind === "foilTypes") state.entries[0].card.foilTypes = ["None"];
    await call("post", `/previews/${id}/commit`).send({}).expect(409);
    expect(state.operations).toEqual([]); expect(state.previews[0].committedAt).toBeNull();
  });
  it("blocks the entire bulk action rather than skipping or cancelling listed or reserved copies", async () => {
    const state = fixture([holding(), holding("other-card")]);
    state.listings = [{ id: "listing", cardId: "other-card", quantity: 1, variant: "foil" }];
    state.reservations = [{ id: "deal", cardId: "card", quantity: 1, variant: "normal" }];
    const preview = (await call("post", "/previews").send({ action: "WIPE" }).expect(200)).body;
    expect(preview.canExecute).toBe(false); expect(preview.blockedReason).toContain("marketplace");
    await call("post", `/previews/${preview.id}/commit`).send({}).expect(409);
    expect(state.entries).toHaveLength(2); expect(state.revision).toBe(0);
    expect(db.marketplaceListing.update).not.toHaveBeenCalled(); expect(db.marketplaceTransaction.updateMany).not.toHaveBeenCalled();
  });
  it("checks expiry after awaited validation, at the mutation decision", async () => {
    const state = fixture();
    const preview = (await call("post", "/previews").send({ action: "WIPE" }).expect(200)).body;
    db.card.findUnique.mockImplementation(async () => { vi.spyOn(Date, "now").mockReturnValue(Date.parse(preview.expiresAt)); return state.cards[0]; });
    await call("post", `/previews/${preview.id}/commit`).send({}).expect(409);
    expect(state.entries[0].quantity).toBe(5); expect(state.operations).toEqual([]);
    const expired = (await call("get", `/previews/${preview.id}`).expect(200)).body;
    expect(expired.canExecute).toBe(false); expect(expired.blockedReason).toContain("expired");
  });
  it("does not disclose operation, preview, detail, undo, or committed receipt to another owner", async () => {
    const state = fixture();
    const id = (await call("post", "/previews").send({ action: "WIPE" }).expect(200)).body.id;
    const commit = (await call("post", `/previews/${id}/commit`).send({}).expect(200)).body;
    await call("get", `/previews/${id}`, other).expect(404);
    await call("post", `/previews/${id}/commit`, other).send({}).expect(404);
    await call("get", `/activity/${commit.operation.id}`, other).expect(404);
    await call("post", `/activity/${commit.operation.id}/undo`, other).send({}).expect(404);
    expect(state.revision).toBe(1);
  });
  it("invalidates undo with monotonic revisions even when subsequent edits return to equal quantities", async () => {
    const state = fixture();
    await call("patch", "/entry-card").send({ quantity: 6 }).expect(200);
    const target = state.operations[0].id;
    await call("patch", "/entry-card").send({ quantity: 7 }).expect(200);
    await call("patch", "/entry-card").send({ quantity: 6 }).expect(200);
    await call("post", `/activity/${target}/undo`).send({}).expect(409);
    expect(state.revision).toBe(3); expect(state.entries[0].quantity).toBe(6);
  });
  it("rechecks current commitments and current foil availability when undoing, without another revision", async () => {
    const state = fixture();
    await call("post", "/").send({ cardId: "card", quantity: 1 }).expect(201);
    state.listings = [{ id: "listing", cardId: "card", quantity: 6, variant: "normal" }];
    const activity = (await call("get", "/activity").expect(200)).body;
    expect(activity.operations[0].undoable).toBe(false); expect(activity.operations[0].undoBlockedReason).toContain("at least 6");
    await call("post", "/activity/operation-1/undo").send({}).expect(409);
    state.listings = [];
    await call("delete", "/entry-card").expect(204);
    state.cards[0].foilTypes = ["None"];
    await call("post", "/activity/operation-2/undo").send({}).expect(409);
    expect(state.entries).toEqual([]); expect(state.operations).toHaveLength(2);
  });
  it("rejects undo if domain state drifted or the affected card disappeared", async () => {
    const state = fixture();
    await call("patch", "/entry-card").send({ quantity: 6 }).expect(200);
    state.entries[0].quantity = 8;
    await call("post", "/activity/operation-1/undo").send({}).expect(409);
    state.entries[0].quantity = 6; state.cards = [];
    await call("post", "/activity/operation-1/undo").send({}).expect(409);
    expect(state.revision).toBe(1);
  });
  it("propagates a ledger failure through the same transaction without leaving domain writes (double rollback semantics only)", async () => {
    const state = fixture();
    db.inventoryOperation.create.mockRejectedValueOnce(new Error("forced ledger failure"));
    await call("patch", "/entry-card").send({ quantity: 6 }).expect(500);
    expect(state.revision).toBe(0); expect(state.entries[0].quantity).toBe(5); expect(state.operations).toEqual([]);
  });
  it("preserves partial fields and makes no event/revision for no-op add/update", async () => {
    const state = fixture();
    await call("patch", "/entry-card").send({ quantity: 5 }).expect(200);
    await call("post", "/").send({ cardId: "card", quantity: 0, foilQuantity: 0 }).expect(201);
    expect(state.revision).toBe(0); expect(state.operations).toEqual([]);
    await call("patch", "/entry-card").send({ foilQuantity: 4 }).expect(200);
    expect(state.entries[0]).toMatchObject({ quantity: 5, foilQuantity: 4, holofoilQuantity: 1 });
    expect(state.operations[0].items[0]).toMatchObject({ beforeQuantity: 5, afterQuantity: 5, beforeFoilQuantity: 2, afterFoilQuantity: 4, beforeHolofoilQuantity: 1, afterHolofoilQuantity: 1 });
  });
  it.each([null, -1, 1.5, "2", 2147483648])("rejects malformed counts %s with 400", async (quantity) => {
    fixture(); await call("patch", "/entry-card").send({ quantity }).expect(400);
    expect(db.inventoryEntry.update).not.toHaveBeenCalled();
  });
  it("requires owner authentication and rejects missing resources and invalid actions", async () => {
    fixture();
    await request(app).get("/api/inventory/activity").expect(401);
    await call("post", "/previews").send({ action: "DELETE" }).expect(400);
    await call("get", "/previews/missing").expect(404);
    await call("post", "/previews/missing/commit").send({}).expect(404);
    await call("get", "/activity/missing").expect(404);
    await call("post", "/activity/missing/undo").send({}).expect(404);
    await call("patch", "/missing").send({ quantity: 1 }).expect(404);
    await call("delete", "/missing").expect(404);
    await call("post", "/").send({ cardId: "missing" }).expect(404);
    await call("post", "/").send({}).expect(400);
  });
  it("does not offer undo for marketplace groups, or after an intervening marketplace operation", async () => {
    const state = fixture();
    await call("patch", "/entry-card").send({ quantity: 6 }).expect(200);
    await recordInventoryOperation(db as any, "owner", "PURCHASE", "MARKETPLACE", [changeFor(card(), zero, { ...zero, quantity: 1 })], { transactionId: "deal", actorLabel: "Buyer confirmation" });
    await call("post", "/activity/operation-1/undo").send({}).expect(409);
    await call("post", "/activity/operation-2/undo").send({}).expect(409);
    expect(state.revision).toBe(2);
  });
});

describe("query and error boundaries", () => {
  it("uses owner-scoped card snapshot search, inclusive UTC date bounds, enum filters and stable order", async () => {
    fixture();
    const result = await call("get", "/activity?type=WIPE&source=MANUAL&search=1%2F204&from=2026-11-01&to=2026-11-02&page=9&limit=2").expect(200);
    expect(result.body.pagination).toEqual({ page: 9, limit: 2, total: 0, totalPages: 0 });
    expect(db.inventoryOperation.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "owner", type: "WIPE", source: "MANUAL", createdAt: { gte: new Date("2026-11-01T00:00:00Z"), lt: new Date("2026-11-03T00:00:00Z") }, items: { some: { OR: ["cardName", "cardSubtitle", "cardNumber"].map((key) => ({ [key]: { contains: "1/204", mode: "insensitive" } })) } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: 16, take: 2 }));
  });
  it.each(["type=bad", "source=bad", "from=2026-02-30", "to=foo", "from=2026-11-02&to=2026-11-01", "page=0", "limit=101", "page=1.5", "limit=-1", "page=99999999999999999999", "search=a&search=b"])("rejects invalid query %s", async (query) => {
    fixture(); await call("get", `/activity?${query}`).expect(400);
  });
  it("handles non-string direct query parameters and invalid item pagination", async () => {
    expect(() => activityWhere("owner", { type: [] })).toThrow("Invalid type");
    expect(() => activityWhere("owner", { search: {} })).toThrow("Invalid search");
    expect(() => pageOptions({ page: 2 }, 50)).toThrow("Invalid pagination");
    expect(() => pageOptions({ page: "9007199254740991", limit: "100" }, 50)).toThrow("Invalid pagination");
    fixture();
    await call("get", "/activity/id?limit=101").expect(400);
    await call("get", "/previews/id?page=0").expect(400);
  });
  it("maps unexpected API errors to 500 rather than exposing internals", async () => {
    fixture();
    db.inventoryPreview.findFirst.mockRejectedValue(new Error("private db failure"));
    await call("get", "/previews/id").expect(500, { error: "Internal server error" });
  });
});
