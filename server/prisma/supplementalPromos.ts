import { familyTitle } from "../src/services/playableFamilies.js";
import { PrismaClient } from "@prisma/client";
import { readFileSync } from "fs";
import { join } from "path";

const db = new PrismaClient();
/** TCGCSV product IDs are stable; negative external IDs reserve a namespace
 * separate from LorcanaJSON. Never overwrite an existing canonical match. */
export async function seedSupplementalPromos() {
  const rows = JSON.parse(readFileSync(join(__dirname, "../data/supplementalPromos.json"), "utf8")) as {
    productId: number; groupId: number; setName: string; name: string; subtitle: string; cardNumber: string;
    rarity: string; color: string; cardType: string; inkCost: number; inkable: boolean; strength: number;
    willpower: number; lore: number; types: string[]; foilTypes: string[]; imageUrl: string;
  }[];
  const existing = await db.card.findMany({ where: { tcgPlayerId: { in: rows.map(r => r.productId) } }, select: { tcgPlayerId: true, externalId: true } });
  const canonical = new Set(existing.filter(r => r.externalId > 0).map(r => r.tcgPlayerId));
  let added = 0;
  for (const { productId, groupId, ...row } of rows) {
    if (canonical.has(productId)) continue;
    const externalId = -productId;
    const data = { ...row, playableFamily: familyTitle(externalId, row.cardType, row.name, row.subtitle), tcgPlayerId: productId, setCode: "PROMO-" + groupId, collectorNumber: /^\d+$/.test(row.cardNumber) ? Number(row.cardNumber) : null };
    await db.card.upsert({ where: { externalId }, create: { externalId, ...data }, update: data });
    added++;
  }
  console.log(`Supplemental promo records processed: ${added}`);
}
