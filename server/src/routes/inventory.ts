import { Router, Response } from "express";
import { PrismaClient } from "@prisma/client";
import { authenticateToken, AuthRequest } from "../middleware/auth.js";
import {
  DEFAULT_INVENTORY_POLICY,
  type InventoryPolicyLike,
  type RetentionOverrideLike,
} from "../services/inventoryPolicy.js";
import {
  compareCardContainerByIndex,
  compareNullableNumber as compareNullableNumberByIndex,
} from "../utils/cardSort.js";

import { inventoryHistory, InventoryError } from "../services/inventoryHistory.js";
import { lockInventoryUsers } from "../services/inventoryLocks.js";
const prisma = new PrismaClient();
export const inventoryRouter = Router();

export type InventoryPrice = { variant: string; marketPrice: number | null };
export { parseCount, validateRequestedCounts, availableInventoryVariants } from "../services/inventoryVariants.js";
export type { InventoryVariant, InventoryCountsInput, CardFinishInfo } from "../services/inventoryVariants.js";
const FOIL_VARIANTS = ["Foil", "Cold Foil"];
const HOLOFOIL_VARIANTS = ["Holofoil", "Cold Foil", "Foil"];
export function marketPriceForVariant(
  prices: InventoryPrice[],
  variants: string[]
): number | null {
  const price = variants
    .map((variant) => prices.find((p) => p.variant.toLowerCase() === variant.toLowerCase()))
    .find((p): p is InventoryPrice => Boolean(p));
  return price?.marketPrice ?? null;
}

export const compareNullableNumber = compareNullableNumberByIndex;
export const compareInventoryEntryByCardIndex = compareCardContainerByIndex;

function serializePolicy(policy: InventoryPolicyLike) {
  return {
    keepNormalQuantity: policy.keepNormalQuantity,
    keepFoilQuantity: policy.keepFoilQuantity,
    keepHolofoilQuantity: policy.keepHolofoilQuantity,
  };
}

async function getOrCreateInventoryPolicy(userId: string, db: any = prisma) {
  return db.userInventoryPolicy.upsert({
    where: { userId },
    create: { userId, ...DEFAULT_INVENTORY_POLICY },
    update: {},
  });
}

function parseKeepQuantity(value: unknown, allowNull = false): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null && allowNull) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(allowNull ? "Keep quantities must be non-negative integers or null" : "Keep quantities must be non-negative integers");
  }
  return value;
}

function serializeRetentionOverride(override: RetentionOverrideLike & { cardId?: string }) {
  return {
    cardId: override.cardId,
    keepNormalQuantity: override.keepNormalQuantity ?? null,
    keepFoilQuantity: override.keepFoilQuantity ?? null,
    keepHolofoilQuantity: override.keepHolofoilQuantity ?? null,
  };
}

inventoryRouter.use(authenticateToken);

inventoryRouter.get("/policy", async (req: AuthRequest, res: Response) => {
  try {
    const policy = await prisma.$transaction(async (tx) => {
      await lockInventoryUsers(tx, [req.user!.userId]);
      return getOrCreateInventoryPolicy(req.user!.userId, tx);
    });
    res.json(serializePolicy(policy));
  } catch (error) {
    console.error("Inventory policy get error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

inventoryRouter.patch("/policy", async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.userId;
    let keepNormalQuantity: number | undefined;
    let keepFoilQuantity: number | undefined;
    let keepHolofoilQuantity: number | undefined;

    try {
      keepNormalQuantity = parseKeepQuantity(req.body.keepNormalQuantity) as number | undefined;
      keepFoilQuantity = parseKeepQuantity(req.body.keepFoilQuantity) as number | undefined;
      keepHolofoilQuantity = parseKeepQuantity(req.body.keepHolofoilQuantity) as number | undefined;
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Invalid keep quantity" });
      return;
    }



    const data = {
      ...(keepNormalQuantity !== undefined && { keepNormalQuantity }),
      ...(keepFoilQuantity !== undefined && { keepFoilQuantity }),
      ...(keepHolofoilQuantity !== undefined && { keepHolofoilQuantity }),
    };

    const policy = await prisma.$transaction(async (tx) => {
      await lockInventoryUsers(tx, [userId]);
      return tx.userInventoryPolicy.upsert({
        where: { userId }, create: { userId, ...DEFAULT_INVENTORY_POLICY, ...data }, update: data,
      });
    });

    res.json(serializePolicy(policy));
  } catch (error) {
    console.error("Inventory policy update error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

inventoryRouter.get("/retention", async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.userId;
    const overrides = await prisma.cardRetentionOverride.findMany({
      where: { userId },
      include: { card: true },
      orderBy: { card: { name: "asc" } },
    });
    res.json({
      overrides: overrides.map((override) => ({
        cardId: override.cardId,
        card: override.card,
        keepNormalQuantity: override.keepNormalQuantity ?? null,
        keepFoilQuantity: override.keepFoilQuantity ?? null,
        keepHolofoilQuantity: override.keepHolofoilQuantity ?? null,
      })),
    });
  } catch (error) {
    console.error("Retention override list error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

inventoryRouter.get("/retention/:cardId", async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.userId;
    const { cardId } = req.params as { cardId: string };
    const override = await prisma.cardRetentionOverride.findUnique({
      where: { userId_cardId: { userId, cardId } },
    });
    res.json({ override: override ? serializeRetentionOverride(override) : null });
  } catch (error) {
    console.error("Retention override get error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

inventoryRouter.put("/retention/:cardId", async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.userId;
    const { cardId } = req.params as { cardId: string };
    let keepNormalQuantity: number | null | undefined;
    let keepFoilQuantity: number | null | undefined;
    let keepHolofoilQuantity: number | null | undefined;

    try {
      keepNormalQuantity = parseKeepQuantity(req.body.keepNormalQuantity, true);
      keepFoilQuantity = parseKeepQuantity(req.body.keepFoilQuantity, true);
      keepHolofoilQuantity = parseKeepQuantity(req.body.keepHolofoilQuantity, true);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Invalid keep quantity" });
      return;
    }

    const card = await prisma.card.findUnique({ where: { id: cardId } });
    if (!card) {
      res.status(404).json({ error: "Card not found" });
      return;
    }


    const data = {
      ...(keepNormalQuantity !== undefined && { keepNormalQuantity }),
      ...(keepFoilQuantity !== undefined && { keepFoilQuantity }),
      ...(keepHolofoilQuantity !== undefined && { keepHolofoilQuantity }),
    };

    const override = await prisma.$transaction(async (tx) => {
      await lockInventoryUsers(tx, [userId]);
      return tx.cardRetentionOverride.upsert({ where: { userId_cardId: { userId, cardId } }, create: { userId, cardId, ...data }, update: data });
    });
    res.json({ override: serializeRetentionOverride(override) });
  } catch (error) {
    console.error("Retention override update error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

inventoryRouter.delete("/retention/:cardId", async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.userId;
    const { cardId } = req.params as { cardId: string };
    await prisma.$transaction(async (tx) => {
      await lockInventoryUsers(tx, [userId]);
      await tx.cardRetentionOverride.deleteMany({ where: { userId, cardId } });
    });
    res.status(204).send();
  } catch (error) {
    console.error("Retention override delete error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

const history = inventoryHistory(prisma);
function inventoryError(res: Response, error: unknown) {
  if (error instanceof InventoryError) { res.status(error.status).json({ error: error.message }); return; }
  console.error("Inventory history error:", error);
  res.status(500).json({ error: "Internal server error" });
}
function previewRequired(_req: AuthRequest, res: Response) {
  res.status(409).json({ error: "Preview required. Refresh and review the bulk action before confirming.", code: "PREVIEW_REQUIRED" });
}
inventoryRouter.post("/remove-extras", previewRequired);
inventoryRouter.get("/activity", async (req: AuthRequest, res: Response) => {
  try { res.json(await history.activity(req.user!.userId, req.query)); } catch (error) { inventoryError(res, error); }
});
inventoryRouter.get("/activity/:id", async (req: AuthRequest, res: Response) => {
  try { res.json(await history.detail(req.user!.userId, req.params.id as string, req.query)); } catch (error) { inventoryError(res, error); }
});
inventoryRouter.post("/activity/:id/undo", async (req: AuthRequest, res: Response) => {
  try { res.json(await history.undo(req.user!.userId, req.params.id as string)); } catch (error) { inventoryError(res, error); }
});
inventoryRouter.post("/previews", async (req: AuthRequest, res: Response) => {
  try { res.json(await history.createPreview(req.user!.userId, req.body?.action, req.body?.edits)); } catch (error) { inventoryError(res, error); }
});
inventoryRouter.get("/previews/:id", async (req: AuthRequest, res: Response) => {
  try { res.json(await history.preview(req.user!.userId, req.params.id as string, req.query)); } catch (error) { inventoryError(res, error); }
});
inventoryRouter.post("/previews/:id/commit", async (req: AuthRequest, res: Response) => {
  try { res.json(await history.commit(req.user!.userId, req.params.id as string)); } catch (error) { inventoryError(res, error); }
});

inventoryRouter.get("/", async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.userId;
    const { search, color, set, rarity, type, cardType, character } = req.query;

    const where: any = { userId };
    const cardWhere: any = {};

    if (search && typeof search === "string") {
      cardWhere.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { subtitle: { contains: search, mode: "insensitive" } },
      ];
    }
    if (color && typeof color === "string") cardWhere.color = { in: color.split(",") };
    if (set && typeof set === "string") cardWhere.setName = { in: set.split(",") };
    if (rarity && typeof rarity === "string") cardWhere.rarity = { in: rarity.split(",") };
    if (type && typeof type === "string") cardWhere.types = { hasSome: type.split(",") };
    if (cardType && typeof cardType === "string") cardWhere.cardType = cardType;
    if (character && typeof character === "string") {
      cardWhere.character = { contains: character, mode: "insensitive" };
    }

    if (Object.keys(cardWhere).length > 0) {
      where.card = cardWhere;
    }

    const entries = await prisma.inventoryEntry.findMany({
      where,
      include: { card: { include: { prices: true } } },
    });

    entries.sort(compareInventoryEntryByCardIndex);

    res.json(entries);
  } catch (error) {
    console.error("Inventory list error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

inventoryRouter.get("/stats", async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.userId;

    const entries = await prisma.inventoryEntry.findMany({
      where: { userId },
      include: {
        card: {
          select: {
            setName: true,
            prices: { select: { variant: true, marketPrice: true } },
          },
        },
      },
    });

    const totalUnique = entries.length;
    const totalCards = entries.reduce(
      (sum, e) => sum + e.quantity + e.foilQuantity + e.holofoilQuantity,
      0
    );

    const bySet: Record<string, number> = {};
    let totalValue = 0;
    let missingPriceCount = 0;
    for (const entry of entries) {
      const setName = entry.card.setName;
      bySet[setName] = (bySet[setName] || 0) + 1;

      const normalPrice = marketPriceForVariant(entry.card.prices, ["Normal"]);
      const foilPrice = marketPriceForVariant(entry.card.prices, FOIL_VARIANTS);
      const holofoilPrice = marketPriceForVariant(entry.card.prices, HOLOFOIL_VARIANTS);

      if (entry.quantity > 0) {
        if (normalPrice == null) missingPriceCount += entry.quantity;
        else totalValue += entry.quantity * normalPrice;
      }
      if (entry.foilQuantity > 0) {
        if (foilPrice == null) missingPriceCount += entry.foilQuantity;
        else totalValue += entry.foilQuantity * foilPrice;
      }
      if (entry.holofoilQuantity > 0) {
        if (holofoilPrice == null) missingPriceCount += entry.holofoilQuantity;
        else totalValue += entry.holofoilQuantity * holofoilPrice;
      }
    }

    const totalBySet = await prisma.card.groupBy({
      by: ["setName"],
      _count: true,
    });

    const setBreakdown = totalBySet.map((s) => ({
      setName: s.setName,
      owned: bySet[s.setName] || 0,
      total: s._count,
    }));

    res.json({
      totalUnique,
      totalCards,
      totalValue: Number(totalValue.toFixed(2)),
      missingPriceCount,
      setBreakdown,
    });
  } catch (error) {
    console.error("Stats error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

inventoryRouter.delete("/", previewRequired);

function csvCell(value: string | number): string {
  const raw = String(value);
  // CSV quotes alone do not prevent spreadsheets from evaluating formulas.
  const text = /^(?:\s*[=+@-]|[\t\r\n])/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const MAX_CSV_CARD_IDS = 10_000;

async function exportInventoryCsv(req: AuthRequest, res: Response) {
  try {
    const userId = req.user!.userId;
    let cardIds: string[] | undefined;
    if (req.method === "POST") {
      const ids: unknown = req.body?.cardIds;
      if (!Array.isArray(ids) || !ids.length || ids.length > MAX_CSV_CARD_IDS ||
          ids.some(id => typeof id !== "string" || !/^[\w-]{1,128}$/.test(id))) {
        res.status(400).json({ error: `Select between 1 and ${MAX_CSV_CARD_IDS} valid card IDs` });
        return;
      }
      cardIds = [...new Set(ids)];
    }
    const entries = await prisma.inventoryEntry.findMany({
      where: cardIds ? { userId, cardId: { in: cardIds } } : { userId },
      select: {
        quantity: true, foilQuantity: true, holofoilQuantity: true,
        card: { select: { setCode: true, cardNumber: true, name: true, subtitle: true, color: true, rarity: true } },
      },
      orderBy: { card: { name: "asc" } },
    });

    const lines = ["Set Number,Card Number,Variant,Count,Name,Color,Rarity"];
    for (const { card, quantity, foilQuantity, holofoilQuantity } of entries) {
      const cardNum = card.cardNumber.split(/[/•]/)[0].trim();
      const name = card.subtitle ? `${card.name} - ${card.subtitle}` : card.name;
      const variants = [["normal", quantity], ["foil", foilQuantity], ["holofoil", holofoilQuantity]] as const;
      for (const [variant, count] of variants) {
        if (count > 0) {
          lines.push([card.setCode, cardNum, variant, count, name, card.color, card.rarity].map(csvCell).join(","));
        }
      }
    }

    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename=${cardIds ? "lorcana_selection.csv" : "lorcana_collection.csv"}`);
    res.send(lines.join("\n"));
  } catch (error) {
    console.error("Export CSV error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
}

inventoryRouter.get("/export/csv", exportInventoryCsv);
inventoryRouter.post("/export/csv", exportInventoryCsv);

inventoryRouter.get("/export/decklist", async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.userId;
    const entries = await prisma.inventoryEntry.findMany({
      where: { userId },
      include: { card: true },
      orderBy: { card: { name: "asc" } },
    });

    const lines = entries.map((e) => {
      const total = e.quantity + e.foilQuantity + e.holofoilQuantity;
      const name = e.card.subtitle
        ? `${e.card.name} - ${e.card.subtitle}`
        : e.card.name;
      return `${total} ${name}`;
    });

    res.setHeader("Content-Type", "text/plain");
    res.setHeader("Content-Disposition", "attachment; filename=lorcana_decklist.txt");
    res.send(lines.join("\n"));
  } catch (error) {
    console.error("Export decklist error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

inventoryRouter.post("/", async (req: AuthRequest, res: Response) => {
  try {
    if (typeof req.body?.cardId !== "string" || !req.body.cardId) { res.status(400).json({ error: "cardId is required" }); return; }
    res.status(201).json(await history.mutate(req.user!.userId, "ADD", req.body.cardId, req.body));
  } catch (error) { inventoryError(res, error); }
});
inventoryRouter.patch("/:id", async (req: AuthRequest, res: Response) => {
  try { res.json(await history.mutate(req.user!.userId, "UPDATE", req.params.id as string, req.body ?? {})); } catch (error) { inventoryError(res, error); }
});
inventoryRouter.delete("/:id", async (req: AuthRequest, res: Response) => {
  try { await history.mutate(req.user!.userId, "REMOVE", req.params.id as string); res.status(204).send(); } catch (error) { inventoryError(res, error); }
});
