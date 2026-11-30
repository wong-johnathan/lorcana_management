import { Router, type Response } from "express";
import { PrismaClient } from "@prisma/client";
import { authenticateToken, authenticateOperator, getOperatorAccess, type AuthRequest } from "../middleware/auth.js";
import { availableInventoryVariants, parseCount } from "../services/inventoryVariants.js";
import { InventoryError } from "../services/inventoryHistory.js";
import { lockInventoryUsers } from "../services/inventoryLocks.js";

const db = new PrismaClient();
export const collectorRouter = Router();
collectorRouter.use(authenticateToken);
const fields = { normal: "quantity", foil: "foilQuantity", holofoil: "holofoilQuantity" } as const;
type Variant = keyof typeof fields;
const aliases = { normal: ["normal"], foil: ["foil", "cold foil"], holofoil: ["holofoil"] };
export function usd(value: unknown, optional = false): number | null {
  if (optional && value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1_000_000_000) throw new InventoryError(400, "Enter a valid USD amount");
  return value;
}
function handle(res: Response, err: unknown) {
  if (err instanceof InventoryError) res.status(err.status).json({ error: err.message });
  else { console.error("Collector workspace:", err); res.status(500).json({ error: "Collector workspace request failed" }); }
}
function quantity(value: unknown) {
  if (value === undefined) throw new InventoryError(400, "Quantity required");
  try { return parseCount(value); } catch { throw new InventoryError(400, "Invalid quantity"); }
}
function variantFrom(value: unknown): Variant {
  if (value !== "normal" && value !== "foil" && value !== "holofoil") throw new InventoryError(400, "Invalid variant");
  return value;
}
async function checkCard(cardId: string, variant: Variant) {
  const card = await db.card.findUnique({ where: { id: cardId }, select: { foilTypes: true } });
  if (!card) throw new InventoryError(404, "Card not found");
  if (!availableInventoryVariants(card).has(variant)) throw new InventoryError(400, "Variant unavailable");
}
collectorRouter.get("/", async (req: AuthRequest, res) => {
  try {
    const userId = req.user!.userId;
    const [cards, entries, plans, ledger, policy, overrides, isOperator] = await Promise.all([
      db.card.findMany({ select: { id: true, name: true, subtitle: true, cardNumber: true, setName: true, setCode: true, rarity: true, foilTypes: true, imageUrl: true, prices: { select: { variant: true, marketPrice: true } }, imageObjectKey: true }, orderBy: [{ setNumber: "asc" }, { collectorNumber: "asc" }, { id: "asc" }] }),
      db.inventoryEntry.findMany({ where: { userId }, select: { cardId: true, quantity: true, foilQuantity: true, holofoilQuantity: true } }),
      db.collectorPlan.findMany({ where: { userId } }),
      db.collectorLedger.findMany({ where: { userId }, orderBy: { occurredAt: "desc" } }),
      db.userInventoryPolicy.findUnique({ where: { userId } }),
      db.cardRetentionOverride.findMany({ where: { userId } }),
      getOperatorAccess(userId),
    ]);
    res.json({ cards, entries, plans, ledger, policy, overrides, isOperator });
  } catch (err) { handle(res, err); }
});
collectorRouter.put("/plans/:cardId/:variant", async (req: AuthRequest, res) => {
  try {
    const userId = req.user!.userId, cardId = String(req.params.cardId), variant = variantFrom(req.params.variant);
    const { goal, desired, targetUsd, priority, averageCostUsd } = req.body ?? {};
    if (!["Low", "Normal", "High"].includes(priority)) throw new InventoryError(400, "Invalid priority");
    const data = { goal: goal === null ? null : quantity(goal), desired: quantity(desired), targetUsd: usd(targetUsd, true), priority: String(priority), averageCostUsd: usd(averageCostUsd, true) };
    await checkCard(cardId, variant);
    res.json(await db.collectorPlan.upsert({ where: { userId_cardId_variant: { userId, cardId, variant } }, create: { userId, cardId, variant, ...data }, update: data }));
  } catch (err) { handle(res, err); }
});
collectorRouter.post("/ledger", async (req: AuthRequest, res) => {
  try {
    const { cardId, variant: rawVariant, kind, quantity: rawQuantity, unitUsd, unitCostUsd, occurredAt, note } = req.body ?? {};
    const variant = variantFrom(rawVariant), count = quantity(rawQuantity);
    if (typeof cardId !== "string" || !["BUY", "SELL"].includes(kind) || count === 0 || typeof note !== "string" || note.length > 500 || typeof occurredAt !== "string") throw new InventoryError(400, "Invalid ledger entry");
    const date = new Date(occurredAt);
    if (!Number.isFinite(date.getTime()) || date > new Date()) throw new InventoryError(400, "Invalid transaction date");
    await checkCard(cardId, variant);
    res.status(201).json(await db.collectorLedger.create({ data: { userId: req.user!.userId, cardId, variant, kind, quantity: count, unitUsd: usd(unitUsd)!, unitCostUsd: kind === "SELL" ? usd(unitCostUsd, true) : null, occurredAt: date, note } }));
  } catch (err) { handle(res, err); }
});
collectorRouter.delete("/ledger/:id", async (req: AuthRequest, res) => {
  try {
    const { count } = await db.collectorLedger.deleteMany({ where: { id: String(req.params.id), userId: req.user!.userId } });
    if (!count) throw new InventoryError(404, "Ledger entry not found");
    res.sendStatus(204);
  } catch (err) { handle(res, err); }
});

// Historical holdings are reconstructed by reversing recorded inventory operations.
// Before the first recorded operation, only a constant-current-holdings comparison is available.
collectorRouter.get("/history", async (req: AuthRequest, res) => {
  try {
    const userId = req.user!.userId;
    const start = new Date(Date.now() - 90 * 86400000);
    const { entries, operations, first } = await db.$transaction(async tx => {
      await lockInventoryUsers(tx, [userId]);
      return {
        entries: await tx.inventoryEntry.findMany({ where: { userId } }),
        operations: await tx.inventoryOperation.findMany({ where: { userId, createdAt: { gte: start } }, orderBy: { revision: "desc" }, include: { items: true } }),
        first: await tx.inventoryOperation.findFirst({ where: { userId }, orderBy: { revision: "asc" }, select: { createdAt: true } }),
      };
    }, { timeout: 30000 });
    const ids = [...new Set([...entries.map(e => e.cardId), ...operations.flatMap(o => o.items.map(i => i.cardId))])];
    const cards = await db.card.findMany({ where: { id: { in: ids } }, select: { id: true, tcgPlayerId: true, foilTypes: true, name: true, subtitle: true } });
    const runs = await db.tcgcsvPriceSnapshotRun.findMany({ where: { categoryId: 71, status: "COMPLETED", sourceUpdatedAt: { gte: start } }, orderBy: { sourceUpdatedAt: "desc" }, take: 92 });
    const current = new Map(entries.map(e => [e.cardId, e]));
    const held = new Map<string, { quantity: number; foilQuantity: number; holofoilQuantity: number }>(current);
    const products = cards.flatMap(c => c.tcgPlayerId === null ? [] : [c.tcgPlayerId]);
    const points = [];
    const latest = new Map<string, number>();
    const movers: { cardId: string; variant: Variant; name: string; change: number; previous: number; current: number; count: number }[] = [];
    const changes = [1,7,30].map(days => ({ days, from: null as Date|null, to: runs[0]?.sourceUpdatedAt ?? null, impact: 0, comparedCopies: 0, distance: Infinity }));
    const comparisonIndex = runs.length ? runs.reduce((best, run, i) => {
      const distance = Math.abs(runs[0].sourceUpdatedAt.getTime() - run.sourceUpdatedAt.getTime() - 7*86400000);
      const prev = Math.abs(runs[0].sourceUpdatedAt.getTime() - runs[best].sourceUpdatedAt.getTime() - 7*86400000);
      return i > 0 && distance < prev ? i : best;
    }, 0) : 0;
    const comparableIndex = comparisonIndex > 0 && Math.abs(runs[0].sourceUpdatedAt.getTime() - runs[comparisonIndex].sourceUpdatedAt.getTime() - 7*86400000) <= 86400000 ? comparisonIndex : -1;
    let index = 0;
    for (const [runIndex, run] of runs.entries()) {
      while (index < operations.length && operations[index].createdAt > run.sourceUpdatedAt) {
        for (const item of operations[index++].items) held.set(item.cardId, { quantity: item.beforeQuantity, foilQuantity: item.beforeFoilQuantity, holofoilQuantity: item.beforeHolofoilQuantity });
      }
      const rows = await db.tcgcsvPriceSnapshot.findMany({ where: { runId: run.id, productId: { in: products } }, select: { productId: true, variant: true, marketPrice: true } });
      const prices = new Map(rows.map(r => [r.productId + ":" + r.variant.toLowerCase(), r.marketPrice === null ? null : Number(r.marketPrice)]));
      const activeChanges = runIndex === 0 ? [] : changes.filter(c => {
        const distance = Math.abs(runs[0].sourceUpdatedAt.getTime() - run.sourceUpdatedAt.getTime() - c.days*86400000);
        if (distance > 86400000 || distance >= c.distance) return false;
        c.distance = distance; c.from = run.sourceUpdatedAt; c.impact = 0; c.comparedCopies = 0; return true;
      });
      let value = 0, missing = 0, constantValue = 0, constantMissing = 0;
      for (const card of cards) for (const variant of Object.keys(fields) as Variant[]) {
        const field = fields[variant], count = held.get(card.id)?.[field] ?? 0, today = current.get(card.id)?.[field] ?? 0;
        const names = variant === "holofoil" && !availableInventoryVariants(card).has("foil") ? ["holofoil", "cold foil", "foil"] : aliases[variant];
        const price = names.map(n => prices.get(card.tcgPlayerId + ":" + n)).find(p => p != null);
        if (price == null) { missing += count; constantMissing += today; }
        else {
          value += count * price; constantValue += today * price;
          const key = card.id + ":" + variant;
          if (runIndex === 0) latest.set(key, price);
          if (today > 0 && latest.has(key)) for (const c of activeChanges) { c.impact += (latest.get(key)! - price) * today; c.comparedCopies += today; }
          if (runIndex === comparableIndex && today > 0 && latest.has(key)) {
            const now = latest.get(key)!;
            movers.push({ cardId: card.id, variant, name: [card.name, card.subtitle].filter(Boolean).join(" – "), previous: price, current: now, change: (now - price) * today, count: today });
          }
        }
      }
      points.push({ date: run.sourceUpdatedAt, value: first && run.sourceUpdatedAt >= first.createdAt ? value : null, missing, constantValue, constantMissing });
    }
    res.json({ points: points.reverse(), movers: movers.sort((a,b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 100), comparison: comparableIndex > 0 ? { from: runs[comparableIndex].sourceUpdatedAt, to: runs[0].sourceUpdatedAt } : null, changes: changes.map(({ distance, ...c }) => c) });
  } catch (err) { handle(res, err); }
});
let cachedRates: { date: string; rates: Record<string, number>; cachedAt: number } | null = null;
collectorRouter.get("/rates", async (_req, res) => {
  try {
    if (!cachedRates || Date.now() - cachedRates.cachedAt > 3600000) {
      const response = await fetch("https://api.frankfurter.dev/v1/latest?base=USD&symbols=SGD,EUR,GBP", { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error("Rate provider unavailable");
      const data = await response.json() as { date: string; rates: Record<string, number> };
      if (typeof data.date !== "string" || !["SGD", "EUR", "GBP"].every(k => Number.isFinite(data.rates?.[k]) && data.rates[k] > 0)) throw new Error("Invalid rates");
      cachedRates = { date: data.date, rates: { USD: 1, ...data.rates }, cachedAt: Date.now() };
    }
    res.json({ ...cachedRates, stale: false });
  } catch {
    res.json(cachedRates ? { ...cachedRates, stale: true } : { date: null, rates: { USD: 1 }, stale: true });
  }
});

collectorRouter.get("/data-health", authenticateOperator, async (_req, res) => {
  try {
    const [missingImages, uncachedImages, missingPrices, promos] = await Promise.all([
      db.card.count({ where: { imageUrl: "" } }),
      db.card.count({ where: { imageUrl: { not: "" }, imageObjectKey: null } }),
      db.card.count({ where: { prices: { none: { marketPrice: { not: null } } } } }),
      db.card.count({ where: { externalId: { lt: 0 }, rarity: "Promo" } }),
    ]);
    res.json({ missingImages, uncachedImages, missingPrices, supplementalPromos: promos });
  } catch (err) { handle(res, err); }
});
