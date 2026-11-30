import { createHash, randomUUID } from "node:crypto";
import type { Card, InventoryOperation, InventoryOperationItem, InventoryPreview, Prisma, PrismaClient } from "@prisma/client";
import { lockInventoryCards, lockInventoryUsers } from "./inventoryLocks.js";
import { DEFAULT_INVENTORY_POLICY, resolveKeepCounts, type InventoryCounts as Counts } from "./inventoryPolicy.js";
import { parseCount, validateRequestedCounts, type InventoryCountsInput } from "./inventoryVariants.js";

export class InventoryError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}
export const OPERATION_TYPES = ["ADD", "UPDATE", "REMOVE", "TRIM", "WIPE", "SALE", "PURCHASE", "UNDO"] as const;
export const OPERATION_SOURCES = ["MANUAL", "MARKETPLACE", "SYSTEM"] as const;
type Tx = Prisma.TransactionClient;
type CardSummary = Pick<Card, "id" | "name" | "subtitle" | "setName" | "cardNumber" | "imageUrl">;
export type Change = { id: string; cardId: string; card: CardSummary; before: Counts; after: Counts; delta: Counts };
type Operation = InventoryOperation & { inverse?: InventoryOperation | null; items?: InventoryOperationItem[] };
type PreviewPayload = { items: Change[]; beforeTotals: Counts; afterTotals: Counts; removedCounts: Counts };
const keys = ["quantity", "foilQuantity", "holofoilQuantity"] as const;
export const zeroCounts = (): Counts => ({ quantity: 0, foilQuantity: 0, holofoilQuantity: 0 });
export const counts = (entry?: Counts | null): Counts => entry ? { quantity: entry.quantity, foilQuantity: entry.foilQuantity, holofoilQuantity: entry.holofoilQuantity } : zeroCounts();
export const difference = (after: Counts, before: Counts): Counts => ({ quantity: after.quantity - before.quantity, foilQuantity: after.foilQuantity - before.foilQuantity, holofoilQuantity: after.holofoilQuantity - before.holofoilQuantity });
const equal = (a: Counts, b: Counts) => keys.every((k) => a[k] === b[k]);
const totals = (items: Change[], side: "before" | "after") => items.reduce((sum, item) => {
  for (const k of keys) sum[k] += item[side][k];
  return sum;
}, zeroCounts());
export function changeFor(card: CardSummary, before: Counts, after: Counts, id: string = randomUUID()): Change {
  const snapshot = { id: card.id, name: card.name, subtitle: card.subtitle, setName: card.setName, cardNumber: card.cardNumber, imageUrl: card.imageUrl };
  return { id, cardId: card.id, card: snapshot, before: counts(before), after: counts(after), delta: difference(after, before) };
}
function itemDTO(item: InventoryOperationItem): Change {
  const before = { quantity: item.beforeQuantity, foilQuantity: item.beforeFoilQuantity, holofoilQuantity: item.beforeHolofoilQuantity };
  const after = { quantity: item.afterQuantity, foilQuantity: item.afterFoilQuantity, holofoilQuantity: item.afterHolofoilQuantity };
  return changeFor(item.card as CardSummary, before, after, item.id);
}
function itemData(item: Change) {
  return { cardId: item.cardId, card: item.card, cardName: item.card.name, cardSubtitle: item.card.subtitle, cardNumber: item.card.cardNumber,
    beforeQuantity: item.before.quantity, beforeFoilQuantity: item.before.foilQuantity, beforeHolofoilQuantity: item.before.holofoilQuantity,
    afterQuantity: item.after.quantity, afterFoilQuantity: item.after.foilQuantity, afterHolofoilQuantity: item.after.holofoilQuantity };
}
function validated(card: { foilTypes: string[] }, next: Counts, status = 400) {
  try {
    for (const k of keys) parseCount(next[k]);
    const message = validateRequestedCounts(card, next);
    if (message) throw new Error(message);
  } catch (err) { throw new InventoryError(status, err instanceof Error ? err.message : "Invalid quantity"); }
}
async function revision(tx: Tx, userId: string) {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { inventoryRevision: true } });
  if (!user) throw new InventoryError(404, "User not found");
  return user.inventoryRevision;
}
/** Call only inside the domain transaction, with every participant already locked. */
export async function recordInventoryOperation(tx: Tx, userId: string, type: string, source: string, items: Change[], metadata: { transactionId?: string; undoOfId?: string; actorLabel?: string } = {}) {
  const changed = items.filter((item) => !equal(item.before, item.after));
  if (!changed.length) return null;
  const owner = await tx.user.update({ where: { id: userId }, data: { inventoryRevision: { increment: 1 } }, select: { inventoryRevision: true } });
  return tx.inventoryOperation.create({ data: {
    userId, type, source, actorLabel: metadata.actorLabel ?? "You", revision: owner.inventoryRevision,
    transactionId: metadata.transactionId ?? null, undoOfId: metadata.undoOfId ?? null,
    changedCards: changed.length, beforeTotals: { ...totals(changed, "before") }, afterTotals: { ...totals(changed, "after") },
    items: { create: changed.map(itemData) },
  } });
}
async function commitments(tx: Tx, userId: string) {
  const listings = await tx.marketplaceListing.findMany({ where: { sellerId: userId, hiddenAt: null }, orderBy: { id: "asc" }, select: { id: true, cardId: true, variant: true, quantity: true } });
  const reservations = await tx.marketplaceTransaction.findMany({ where: { sellerId: userId, status: "PENDING_CONFIRMATION" }, orderBy: { id: "asc" }, select: { id: true, cardId: true, variant: true, quantity: true } });
  return { listings, reservations };
}
type Commitments = Awaited<ReturnType<typeof commitments>>;
function reductionReason(items: Change[], committed: Commitments): string | null {
  const variants = ["normal", "foil", "holofoil"];
  for (const item of items) {
    for (const [index, k] of keys.entries()) {
      if (item.after[k] >= item.before[k]) continue;
      const required = [...committed.listings, ...committed.reservations].filter((row) => row.cardId === item.cardId && row.variant === variants[index]).reduce((sum, row) => sum + row.quantity, 0);
      if (item.after[k] < required) return `${item.card.name}: ${variants[index]} quantity must remain at least ${required} for marketplace listings and reservations.`;
    }
  }
  return null;
}
async function safeChanges(tx: Tx, userId: string, items: Change[], status = 409) {
  await lockInventoryCards(tx, items.map((item) => item.cardId));
  for (const item of items) {
    const card = await tx.card.findUnique({ where: { id: item.cardId } });
    if (!card) throw new InventoryError(status, "An affected card no longer exists");
    validated(card, item.after, status);
  }
  const reason = reductionReason(items, await commitments(tx, userId));
  if (reason) throw new InventoryError(409, reason);
}
async function applyChanges(tx: Tx, userId: string, items: Change[]) {
  for (const item of items) {
    if (keys.every((k) => item.after[k] === 0)) {
      await tx.inventoryEntry.deleteMany({ where: { userId, cardId: item.cardId } });
    } else {
      await tx.inventoryEntry.upsert({ where: { userId_cardId: { userId, cardId: item.cardId } }, create: { userId, cardId: item.cardId, ...item.after }, update: item.after });
    }
  }
}
function eligibility(operation: Operation, currentRevision: number) {
  if (operation.source !== "MANUAL" || !["ADD", "UPDATE", "REMOVE", "TRIM", "WIPE"].includes(operation.type)) return "Only the latest manual inventory action can be undone.";
  if (operation.inverse) return "This action has already been undone.";
  if (operation.revision !== currentRevision) return "A newer inventory action has occurred. Only the latest action can be undone.";
  return null;
}
async function summary(tx: Tx, userId: string, operation: Operation, currentRevision: number) {
  let reason = eligibility(operation, currentRevision);
  if (!reason) {
    const rows = operation.items ?? await tx.inventoryOperationItem.findMany({ where: { operationId: operation.id }, orderBy: { id: "asc" } });
    const inverse = rows.map(itemDTO).map((i) => ({ ...i, before: i.after, after: i.before }));
    try { await safeChanges(tx, userId, inverse); }
    catch (err) { if (err instanceof InventoryError) reason = err.message; else throw err; }
  }
  const beforeTotals = operation.beforeTotals as unknown as Counts;
  const afterTotals = operation.afterTotals as unknown as Counts;
  return { id: operation.id, type: operation.type, source: operation.source, actorLabel: operation.actorLabel, createdAt: operation.createdAt.toISOString(), transactionId: operation.transactionId, undoOfId: operation.undoOfId, revision: operation.revision, changedCards: operation.changedCards, beforeTotals, afterTotals, deltaTotals: difference(afterTotals, beforeTotals), undoable: reason === null, undoBlockedReason: reason };
}
export function pageOptions(query: Record<string, unknown>, defaultLimit: number) {
  const integer = (v: unknown, fallback: number) => {
    if (v === undefined) return fallback;
    if (typeof v !== "string" || !/^[1-9]\d*$/.test(v) || !Number.isSafeInteger(Number(v))) throw new InventoryError(400, "Invalid pagination");
    return Number(v);
  };
  const page = integer(query.page, 1), limit = integer(query.limit, defaultLimit);
  if (limit > 100 || !Number.isSafeInteger((page - 1) * limit)) throw new InventoryError(400, "Invalid pagination");
  return { page, limit };
}
const pagination = (page: number, limit: number, total: number) => ({ page, limit, total, totalPages: Math.ceil(total / limit) });
export function activityWhere(userId: string, query: Record<string, unknown>): Prisma.InventoryOperationWhereInput {
  const where: Prisma.InventoryOperationWhereInput = { userId };
  for (const [key, values] of [["type", OPERATION_TYPES], ["source", OPERATION_SOURCES]] as const) {
    const value = query[key];
    if (value !== undefined) {
      if (typeof value !== "string" || !(values as readonly string[]).includes(value)) throw new InventoryError(400, `Invalid ${key}`);
      where[key] = value;
    }
  }
  const date = (value: unknown) => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new InventoryError(400, "Invalid date");
    const parsed = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new InventoryError(400, "Invalid date");
    return parsed;
  };
  const from = query.from === undefined ? null : date(query.from);
  const to = query.to === undefined ? null : date(query.to);
  if (from && to && from > to) throw new InventoryError(400, "Invalid date range");
  if (from || to) where.createdAt = { ...(from && { gte: from }), ...(to && { lt: new Date(to.getTime() + 86400000) }) };
  if (query.search !== undefined) {
    if (typeof query.search !== "string") throw new InventoryError(400, "Invalid search");
    const contains = { contains: query.search, mode: "insensitive" as const };
    where.items = { some: { OR: [{ cardName: contains }, { cardSubtitle: contains }, { cardNumber: contains }] } };
  }
  return where;
}
async function snapshot(tx: Tx, userId: string, action: "TRIM" | "WIPE") {
  const currentRevision = await revision(tx, userId);
  // Owner lock stabilizes membership; protect catalog finishes before reading them.
  await tx.$queryRaw`SELECT c.id FROM "Card" c JOIN "InventoryEntry" e ON e."cardId" = c.id WHERE e."userId" = ${userId} ORDER BY c.id FOR SHARE OF c`;
  const entries = await tx.inventoryEntry.findMany({ where: { userId }, include: { card: true }, orderBy: { cardId: "asc" } });
  const policy = await tx.userInventoryPolicy.findUnique({ where: { userId } }) ?? DEFAULT_INVENTORY_POLICY;
  const overrides = await tx.cardRetentionOverride.findMany({ where: { userId }, orderBy: { cardId: "asc" } });
  const committed = await commitments(tx, userId);
  const all = entries.map((entry) => {
    const keep = resolveKeepCounts(policy, overrides.find((o) => o.cardId === entry.cardId));
    const after = action === "WIPE" ? zeroCounts() : { quantity: Math.min(entry.quantity, keep.quantity), foilQuantity: Math.min(entry.foilQuantity, keep.foilQuantity), holofoilQuantity: Math.min(entry.holofoilQuantity, keep.holofoilQuantity) };
    return changeFor(entry.card, counts(entry), after);
  });
  const payload: PreviewPayload = { items: all.filter((i) => !equal(i.before, i.after)), beforeTotals: totals(all, "before"), afterTotals: totals(all, "after"), removedCounts: difference(totals(all, "before"), totals(all, "after")) };
  const fingerprint = createHash("sha256").update(JSON.stringify({ userId, action, currentRevision,
    entries: entries.map((e) => ({ id: e.id, cardId: e.cardId, counts: counts(e), foilTypes: [...e.card.foilTypes].sort() })),
    policy: { keepNormalQuantity: policy.keepNormalQuantity, keepFoilQuantity: policy.keepFoilQuantity, keepHolofoilQuantity: policy.keepHolofoilQuantity },
    overrides: overrides.map((o) => ({ cardId: o.cardId, keepNormalQuantity: o.keepNormalQuantity, keepFoilQuantity: o.keepFoilQuantity, keepHolofoilQuantity: o.keepHolofoilQuantity })), committed,
  })).digest("hex");
  let blockedReason = reductionReason(payload.items, committed);
  for (const [index, item] of all.entries()) {
    try { validated(entries[index].card, item.after, 409); }
    catch (err) {
      if (!(err instanceof InventoryError)) throw err;
      blockedReason ??= `${item.card.name}: ${err.message}`;
    }
  }
  return { currentRevision, payload, fingerprint, blockedReason };
}
async function editSnapshot(tx: Tx, userId: string, input: unknown) {
  if (!Array.isArray(input) || input.length > 500) throw new InventoryError(400, "Choose 1–500 cards per bulk edit");
  const seen = new Set<string>();
  const requested = input.map((row) => {
    if (!row || typeof row.cardId !== "string" || !row.cardId || seen.has(row.cardId)) throw new InventoryError(400, "Invalid or duplicate card ID");
    seen.add(row.cardId);
    const read = (value: unknown): Counts => {
      if (!value || typeof value !== "object") throw new InventoryError(400, "Missing quantities");
      try {
        const v = value as Record<string, unknown>;
        if (keys.some(k => v[k] === undefined)) throw new Error("All three quantities are required");
        return { quantity: parseCount(v.quantity), foilQuantity: parseCount(v.foilQuantity), holofoilQuantity: parseCount(v.holofoilQuantity) };
      } catch (err) { throw new InventoryError(400, (err as Error).message); }
    };
    return { cardId: row.cardId as string, before: read(row.before), after: read(row.after) };
  });
  await lockInventoryCards(tx, requested.map(row => row.cardId));
  const items: Change[] = [];
  for (const row of requested) {
    const card = await tx.card.findUnique({ where: { id: row.cardId } });
    if (!card) throw new InventoryError(404, "Card not found");
    const entry = await tx.inventoryEntry.findFirst({ where: { userId, cardId: row.cardId } });
    if (!equal(counts(entry), row.before)) throw new InventoryError(409, "Inventory changed. Reload the editor before reviewing again.");
    validated(card, row.after);
    if (!equal(row.before, row.after)) items.push(changeFor(card, row.before, row.after));
  }
  const currentRevision = await revision(tx, userId);
  const beforeTotals = totals(items, "before"), afterTotals = totals(items, "after");
  return { currentRevision, payload: { items, beforeTotals, afterTotals, removedCounts: difference(beforeTotals, afterTotals) },
    fingerprint: "EDIT", blockedReason: reductionReason(items, await commitments(tx, userId)) };
}
function previewDTO(preview: InventoryPreview, page: number, limit: number) {
  const payload = preview.payload as unknown as PreviewPayload;
  const expired = preview.expiresAt.getTime() <= Date.now();
  const blockedReason = preview.committedAt ? "This preview has already been committed." : expired ? "This preview has expired. Refresh and review again." : preview.blockedReason;
  return { id: preview.id, action: preview.action, expiresAt: preview.expiresAt.toISOString(), inventoryRevision: preview.inventoryRevision, canExecute: !blockedReason, blockedReason,
    changedCards: payload.items.length, removedCounts: payload.removedCounts, beforeTotals: payload.beforeTotals, afterTotals: payload.afterTotals,
    items: payload.items.slice((page - 1) * limit, page * limit), pagination: pagination(page, limit, payload.items.length), committedOperationId: preview.committedOperationId, committed: preview.committedAt !== null };
}

export function inventoryHistory(db: PrismaClient) {
  const locked = <T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> => db.$transaction(async (tx) => { await lockInventoryUsers(tx, [userId]); return fn(tx); }, { timeout: 30000 });
  return {
    async mutate(userId: string, type: "ADD" | "UPDATE" | "REMOVE", identity: string, input: InventoryCountsInput = {}) {
      // Parse before database work; normalize no client-supplied snapshots.
      const supplied: Partial<Counts> = {};
      try { for (const k of keys) if (input[k] !== undefined) supplied[k] = parseCount(input[k]); }
      catch (err) { throw new InventoryError(400, (err as Error).message); }
      return locked(userId, async (tx) => {
        const existing = await tx.inventoryEntry.findFirst({ where: type === "ADD" ? { userId, cardId: identity } : { userId, id: identity }, include: { card: { include: { prices: true } } } });
        if (type !== "ADD" && !existing) throw new InventoryError(404, "Inventory entry not found");
        const cardId = type === "ADD" ? identity : existing!.cardId;
        await lockInventoryCards(tx, [cardId]);
        const card = await tx.card.findUnique({ where: { id: cardId } });
        if (!card) throw new InventoryError(404, "Card not found");
        const before = counts(existing);
        const after = type === "REMOVE" ? zeroCounts() : type === "UPDATE" ? { ...before, ...supplied } : { quantity: before.quantity + (supplied.quantity ?? 1), foilQuantity: before.foilQuantity + (supplied.foilQuantity ?? 0), holofoilQuantity: before.holofoilQuantity + (supplied.holofoilQuantity ?? 0) };
        validated(card, after);
        const item = changeFor(card, before, after);
        const reason = reductionReason([item], await commitments(tx, userId));
        if (reason) throw new InventoryError(409, reason);
        const include = { card: { include: { prices: true } } };
        let result;
        if (type === "REMOVE") result = await tx.inventoryEntry.delete({ where: { id: existing!.id } });
        else if (type === "UPDATE") result = equal(before, after) ? existing : await tx.inventoryEntry.update({ where: { id: existing!.id }, data: after, include });
        else result = await tx.inventoryEntry.upsert({ where: { userId_cardId: { userId, cardId: card.id } }, create: { userId, cardId: card.id, ...after }, update: after, include });
        await recordInventoryOperation(tx, userId, type, "MANUAL", [item]);
        return result;
      });
    },
    async activity(userId: string, query: Record<string, unknown>) {
      const { page, limit } = pageOptions(query, 20), where = activityWhere(userId, query);
      return locked(userId, async (tx) => {
        const currentRevision = await revision(tx, userId);
        const total = await tx.inventoryOperation.count({ where });
        const rows = await tx.inventoryOperation.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * limit, take: limit, include: { inverse: true } });
        const first = await tx.inventoryOperation.findFirst({ where: { userId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { createdAt: true } });
        return { operations: await Promise.all(rows.map((op) => summary(tx, userId, op, currentRevision))), pagination: pagination(page, limit, total), recordingStartedAt: first?.createdAt.toISOString() ?? null, currentRevision };
      });
    },
    async detail(userId: string, id: string, query: Record<string, unknown>) {
      const { page, limit } = pageOptions(query, 50);
      return locked(userId, async (tx) => {
        const operation = await tx.inventoryOperation.findFirst({ where: { id, userId }, include: { inverse: true } });
        if (!operation) throw new InventoryError(404, "Operation not found");
        const items = await tx.inventoryOperationItem.findMany({ where: { operationId: id }, orderBy: { id: "asc" }, skip: (page - 1) * limit, take: limit });
        return { operation: await summary(tx, userId, operation, await revision(tx, userId)), items: items.map(itemDTO), pagination: pagination(page, limit, operation.changedCards) };
      });
    },
    async undo(userId: string, id: string) {
      return locked(userId, async (tx) => {
        const target = await tx.inventoryOperation.findFirst({ where: { id, userId }, include: { inverse: true, items: true } });
        if (!target) throw new InventoryError(404, "Operation not found");
        const currentRevision = await revision(tx, userId);
        if (target.inverse) return { operation: await summary(tx, userId, target.inverse, currentRevision), replayed: true };
        const reason = eligibility(target, currentRevision);
        if (reason) throw new InventoryError(409, reason);
        const inverse = target.items.map(itemDTO).map((item) => ({ ...item, before: item.after, after: item.before, delta: difference(item.before, item.after) }));
        for (const item of inverse) {
          const entry = await tx.inventoryEntry.findFirst({ where: { userId, cardId: item.cardId } });
          if (!equal(counts(entry), item.before)) throw new InventoryError(409, "Current quantities no longer match this action.");
        }
        await safeChanges(tx, userId, inverse);
        await applyChanges(tx, userId, inverse);
        const operation = (await recordInventoryOperation(tx, userId, "UNDO", "MANUAL", inverse, { undoOfId: id }))!;
        return { operation: await summary(tx, userId, operation, operation.revision), replayed: false };
      });
    },
    async createPreview(userId: string, action: unknown, edits?: unknown) {
      if (action !== "TRIM" && action !== "WIPE" && action !== "EDIT") throw new InventoryError(400, "Invalid preview action");
      return locked(userId, async (tx) => {
        const state = action === "EDIT" ? await editSnapshot(tx, userId, edits) : await snapshot(tx, userId, action);
        const preview = await tx.inventoryPreview.create({ data: { userId, action, inventoryRevision: state.currentRevision, fingerprint: state.fingerprint, payload: state.payload as unknown as Prisma.InputJsonValue, blockedReason: state.blockedReason, expiresAt: new Date(Date.now() + 600000), committedAt: null, committedOperationId: null } });
        return previewDTO(preview, 1, 50);
      });
    },
    async preview(userId: string, id: string, query: Record<string, unknown>) {
      const { page, limit } = pageOptions(query, 50);
      const preview = await db.inventoryPreview.findFirst({ where: { id, userId } });
      if (!preview) throw new InventoryError(404, "Preview not found");
      return previewDTO(preview, page, limit);
    },
    async commit(userId: string, id: string) {
      return locked(userId, async (tx) => {
        const preview = await tx.inventoryPreview.findFirst({ where: { id, userId }, include: { operation: true } });
        if (!preview) throw new InventoryError(404, "Preview not found");
        const payload = preview.payload as unknown as PreviewPayload;
        if (preview.committedAt) return { operation: preview.operation ? await summary(tx, userId, preview.operation, await revision(tx, userId)) : null, replayed: true, changedCards: payload.items.length, removedCounts: payload.removedCounts };
        const state = preview.action === "EDIT" ? await editSnapshot(tx, userId, payload.items) : await snapshot(tx, userId, preview.action as "TRIM" | "WIPE");
        if (preview.fingerprint !== state.fingerprint || preview.inventoryRevision !== state.currentRevision) throw new InventoryError(409, "Inventory, keep policy, or marketplace commitments changed. Refresh and review a new preview.");
        if (state.blockedReason || preview.blockedReason) throw new InventoryError(409, state.blockedReason ?? preview.blockedReason!);
        await safeChanges(tx, userId, payload.items);
        // Check after all awaited validation, at the mutation decision, not request start.
        if (preview.expiresAt.getTime() <= Date.now()) throw new InventoryError(409, "Preview expired. Refresh and review a new preview.");
        await applyChanges(tx, userId, payload.items);
        const operation = await recordInventoryOperation(tx, userId, preview.action === "EDIT" ? "UPDATE" : preview.action, "MANUAL", payload.items);
        await tx.inventoryPreview.update({ where: { id }, data: { committedAt: new Date(), committedOperationId: operation?.id ?? null } });
        return { operation: operation ? await summary(tx, userId, operation, operation.revision) : null, replayed: false, changedCards: payload.items.length, removedCounts: payload.removedCounts };
      });
    },
  };
}
