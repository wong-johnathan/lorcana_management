import { exportPlayables, planPlayableImport } from "../services/playableImport.js";
import { playableSummary } from "../services/playableFamilies.js";
import { Router, type Response } from "express";
import { PrismaClient } from "@prisma/client";
import { authenticateToken, type AuthRequest } from "../middleware/auth.js";

const db = new PrismaClient();
export const sellingPricesRouter = Router();
const rulesSelect = { currencyMode: true, currencyCode: true, fxRate: true, rules: true } as const;
const maxRules = 100;
const maxBulk = 200;

function badRequest(res: Response, error: string) {
  res.status(400).json({ error });
}

function numberIn(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function textIn(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max && value.trim().length > 0;
}

function parseRule(input: unknown) {
  if (!input || typeof input !== "object") return null;
  const { name, rarity, finish, playable, multiplier, minimumSgd } = input as Record<string, unknown>;
  if ((name !== undefined && !textIn(name, 80)) || !(rarity === null || textIn(rarity, 80)) ||
      !(finish === undefined || finish === null || finish === "normal" || finish === "coldFoil" || finish === "holofoil") ||
      !(playable === null || typeof playable === "boolean") ||
      !numberIn(multiplier, 0, 1000) || !numberIn(minimumSgd, 0, 1_000_000)) return null;
  return { rarity: rarity?.trim() ?? null, playable, multiplier, minimumSgd,
    ...(name !== undefined && { name: name.trim() }), ...(finish !== undefined && { finish }) };
}

sellingPricesRouter.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
sellingPricesRouter.use(authenticateToken, async (req: AuthRequest, res, next) => {
  const account = await db.user.findUnique({ where: { id: req.user!.userId }, select: { disabledAt: true } });
  if (!account || account.disabledAt) {
    res.status(403).json({ error: "Active account required" });
    return;
  }
  next();
});

sellingPricesRouter.get("/", async (req: AuthRequest, res) => {
  const userId = req.user!.userId;
  const [settings, summary] = await Promise.all([
    db.userSellingPriceSettings.findUnique({ where: { userId }, select: { show: true, ...rulesSelect } }),
    playableSummary(db, userId),
  ]);
  res.json({ ...(settings ?? { show: false, currencyMode: "direct", currencyCode: null, fxRate: null, rules: [] }), ...summary });
});

sellingPricesRouter.put("/visibility", async (req: AuthRequest, res) => {
  const userId = req.user!.userId;
  const { show } = req.body ?? {};
  if (typeof show !== "boolean") return badRequest(res, "Show must be true or false");
  const settings = await db.userSellingPriceSettings.upsert({
    where: { userId }, create: { userId, show }, update: { show }, select: { show: true },
  });
  res.json({ show: settings.show });
});

sellingPricesRouter.put("/rules", async (req: AuthRequest, res) => {
  const userId = req.user!.userId;
  const { currencyMode, fxRate, rules } = req.body ?? {};
  let currencyCode: string | null = null;
  if (currencyMode === "custom") {
    const code = req.body.currencyCode;
    if (typeof code !== "string" || !/^[A-Za-z]{3}$/.test(code.trim())) {
      return badRequest(res, "Enter a three-letter currency code, such as MYR");
    }
    currencyCode = code.trim().toUpperCase();
    if (!numberIn(fxRate, 0.000001, 1_000_000_000)) {
      return badRequest(res, "Enter the conversion rate in units per USD, from 0.000001 to 1,000,000,000");
    }
  } else if (!((currencyMode === "direct" && fxRate === null) || (currencyMode === "fx" && numberIn(fxRate, 0.000001, 1000)))) {
    return badRequest(res, "Choose a currency mode and supply the corresponding rate");
  }
  if (!Array.isArray(rules) || rules.length > maxRules) return badRequest(res, `Enter up to ${maxRules} ordered rules`);
  const parsed = rules.map(parseRule);
  if (parsed.some(rule => rule === null)) return badRequest(res, "Each rule requires valid filters, multiplier (0–1000), and minimum (0–1,000,000)");
  // Within the validated range a whole-cent value has a plain decimal representation.
  if (parsed.some(rule => rule && !/^\d+(?:\.\d{1,2})?$/.test(String(rule.minimumSgd)))) {
    return badRequest(res, "Each minimum must be in whole cents (e.g. 1.01)");
  }
  const data = { currencyMode, currencyCode, fxRate, rules: parsed };
  const settings = await db.userSellingPriceSettings.upsert({
    where: { userId }, create: { userId, ...data }, update: data, select: rulesSelect,
  });
  res.json({ currencyMode: settings.currencyMode, currencyCode: settings.currencyCode, fxRate: settings.fxRate, rules: settings.rules });
});

sellingPricesRouter.put("/playable", async (req: AuthRequest, res) => {
  const userId = req.user!.userId;
  const { cardIds: rawIds, playable } = req.body ?? {};
  if (typeof playable !== "boolean" || !Array.isArray(rawIds) || !rawIds.length || rawIds.length > maxBulk ||
      !rawIds.every((id: unknown) => textIn(id, 100) && id === id.trim())) {
    return badRequest(res, `Supply 1–${maxBulk} card IDs and a Playable state`);
  }
  const cardIds = [...new Set<string>(rawIds)];
  const summary = await db.$transaction(async tx => {
    // Serialize toggles and clears for this account, including across tabs.
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const cards = await tx.card.findMany({
      where: { id: { in: cardIds } }, select: { id: true, playableFamily: true },
    });
    if (cards.length !== cardIds.length) return null;
    if (playable) {
      await tx.userPlayableCard.createMany({ data: cardIds.map(cardId => ({ userId, cardId })), skipDuplicates: true });
    } else {
      const families = cards.map(card => card.playableFamily);
      await tx.userPlayableCard.deleteMany({ where: { userId, card: { playableFamily: { in: families } } } });
    }
    return playableSummary(tx, userId);
  });
  if (!summary) {
    res.status(404).json({ error: "One or more cards were not found" });
    return;
  }
  res.json({ cardIds, playable, ...summary });
});

sellingPricesRouter.delete("/playable", async (req: AuthRequest, res) => {
  const userId = req.user!.userId;
  await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    await tx.userPlayableCard.deleteMany({ where: { userId } });
  });
  res.json({ playableCardIds: [], playableFamilyCount: 0 });
});

sellingPricesRouter.get("/playable/export", async (req: AuthRequest, res) => {
  res.json({ text: await exportPlayables(db, req.user!.userId) });
});

sellingPricesRouter.route("/playable/import").post(importList).put(importList);

async function importList(req: AuthRequest, res: Response) {
  const userId = req.user!.userId;
  const { mode, text, revision, confirmReplace } = req.body ?? {};
  if (mode !== "add" && mode !== "remove" && mode !== "replace") {
    return badRequest(res, "Choose an import mode.");
  }
  if (typeof text !== "string" || Buffer.byteLength(text) > 256 * 1024 || !text.trim() || text.includes("\0")) {
    return badRequest(res, "Enter a plain text decklist up to 256 KB.");
  }
  const lines = text.split(/\r\n?|\n/).filter(line => line.trim());
  if (lines.length > 5000 || lines.some(line => line.length > 256)) {
    return badRequest(res, "Use up to 5,000 cards with at most 256 characters per line.");
  }
  if (req.method === "POST") {
    const { preview } = await planPlayableImport(db, userId, text, mode);
    res.json(preview);
    return;
  }
  if (!textIn(revision, 64) || (mode === "replace" && confirmReplace !== true)) {
    return badRequest(res, "Review the list and confirm the import first.");
  }
  const result = await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const { preview, addIds, removals } = await planPlayableImport(tx, userId, text, mode);
    if (!preview.matches.length || preview.issues.length) {
      return { status: 400, body: { error: "Resolve unmatched lines and preview at least one card." } };
    }
    if (revision !== preview.revision) {
      return { status: 409, body: { error: "Your stars or the list changed. Preview the list again." } };
    }
    if (removals.length) {
      await tx.userPlayableCard.deleteMany({ where: { userId, card: { playableFamily: { in: removals } } } });
    }
    if (addIds.length) {
      await tx.userPlayableCard.createMany({ data: addIds.map(cardId => ({ userId, cardId })), skipDuplicates: true });
    }
    return { status: 200, body: await playableSummary(tx, userId) };
  });
  res.status(result.status).json(result.body);
}

sellingPricesRouter.use((err: unknown, _req: AuthRequest, res: Response, _next: unknown) => {
  console.error("Private selling prices:", err);
  res.status(500).json({ error: "Selling prices request failed" });
});
