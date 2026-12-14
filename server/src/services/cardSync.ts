import { catalogFamilies } from "./playableFamilies.js";
import { PrismaClient } from "@prisma/client";
import { readFileSync, writeFileSync, renameSync, rmSync } from "fs";
import { join } from "path";

const prisma = new PrismaClient();
const DATA_PATH = join(__dirname, "../../data/allCards.json");

interface LorcanaAbility {
  fullText?: string;
}

export interface LorcanaCard {
  baseId?: number;
  reprintOfId?: number;
  enchantedId?: number;
  epicId?: number;
  iconicId?: number;
  reprintedAsIds?: number[];
  variantIds?: number[];
  promoIds?: number[];
  id: number;
  name: string;
  version?: string;
  story?: string;
  subtypes?: string[];
  type?: string;
  color?: string;
  setCode?: string;
  rarity?: string;
  cost?: number;
  inkwell?: boolean;
  strength?: number;
  willpower?: number;
  lore?: number;
  fullText?: string;
  abilities?: LorcanaAbility[];
  number?: number;
  fullIdentifier?: string;
  foilTypes?: string[];
  images?: { full?: string; thumbnail?: string };
  externalLinks?: { tcgPlayerId?: number; cardTraderUrl?: string; cardmarketUrl?: string };
}

interface LorcanaSet {
  name?: string;
}

export interface LorcanaData {
  cards: LorcanaCard[];
  sets: Record<string, LorcanaSet>;
}

export interface UpsertResult {
  seeded: number;
  failed: number;
}

export type UpsertProgressCallback = (
  card: LorcanaCard,
  index: number,
  total: number
) => void;

export function parseData(raw: string): LorcanaData {
  const data = JSON.parse(raw) as LorcanaData;
  if (!data || !Array.isArray(data.cards) || !data.cards.length || !data.sets || typeof data.sets !== "object" || Array.isArray(data.sets)) {
    throw new Error("Invalid LorcanaJSON catalog");
  }
  const ids = new Set<number>();
  for (const card of data.cards) {
    if (!card || !Number.isSafeInteger(card.id) || card.id <= 0 || ids.has(card.id) || typeof card.name !== "string" || !card.name || typeof card.setCode !== "string" || !data.sets[card.setCode]) {
      throw new Error("Invalid LorcanaJSON card");
    }
    ids.add(card.id);
  }
  return data;
}

export function parseSetNumber(setCode: string): number | null {
  const match = setCode.match(/\d+/);
  return match ? Number(match[0]) : null;
}

export function parseCollectorNumber(card: LorcanaCard): number | null {
  if (typeof card.number === "number") return card.number;
  const match = card.fullIdentifier?.match(/^(\d+)/);
  return match ? Number(match[1]) : null;
}

/**
 * Pure mapping from a LorcanaJSON card to the Prisma `Card` scalar fields.
 * Shared by the sync and seed backfill paths so `inkwell` → `inkable` is
 * written in exactly one place. `externalId` is intentionally omitted: the
 * caller sets it on create and uses it as the upsert key.
 */
export function toCardData(
  card: LorcanaCard,
  setMap: Record<string, LorcanaSet>
) {
  const setCode = card.setCode || "";
  const setNumber = parseSetNumber(setCode);
  const collectorNumber = parseCollectorNumber(card);
  const setName = setMap[setCode]?.name || `Set ${setCode}`;
  const abilitiesText =
    card.fullText ||
    card.abilities?.map((a) => a.fullText).join("\n") ||
    "";

  return {
    tcgPlayerId: card.externalLinks?.tcgPlayerId ?? null,
    cardTraderUrl: card.externalLinks?.cardTraderUrl ?? null,
    cardmarketUrl: card.externalLinks?.cardmarketUrl ?? null,
    name: card.name || "",
    subtitle: card.version || "",
    character: card.name || null,
    types: card.subtypes || [],
    cardType: card.type || "",
    color: card.color || "",
    setCode,
    setNumber,
    setName,
    rarity: card.rarity || "",
    inkCost: card.cost || 0,
    inkable: card.inkwell ?? false,
    strength: card.strength || 0,
    willpower: card.willpower || 0,
    lore: card.lore || 0,
    abilities: abilitiesText,
    cardNumber: card.fullIdentifier || String(card.number || ""),
    collectorNumber,
    foilTypes: card.foilTypes || [],
    imageUrl: card.images?.full || "",
  };
}

export async function upsertCards(
  data: LorcanaData,
  onProgress?: UpsertProgressCallback
): Promise<UpsertResult> {
  const { cards, sets: setMap } = data;
  const families = catalogFamilies(cards);
  let seeded = 0;
  let failed = 0;
  const linkedIds = cards.flatMap(card => card.externalLinks?.tcgPlayerId ? [card.externalLinks.tcgPlayerId] : []);
  const supplementalRows = linkedIds.length ? await prisma.card.findMany({
    where: { externalId: { lt: 0 }, tcgPlayerId: { in: linkedIds } },
    select: { id: true, externalId: true, tcgPlayerId: true },
  }) : [];
  const supplementalById = new Map((supplementalRows ?? []).map(row => [row.externalId, row]));

  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    if (!card.id) {
      onProgress?.(card, i, cards.length);
      continue;
    }

    try {
      const cardData = { ...toCardData(card, setMap), playableFamily: families.get(card.id)! };
      // Only check supplemental matches for catalog records with a linked
      // product. If a canonical row already exists, do not merge or delete
      // either printing automatically.
      const linkedId = cardData.tcgPlayerId;
      if (linkedId) {
        const supplemental = supplementalById.get(-linkedId);
        if (supplemental?.tcgPlayerId === linkedId) {
          const canonical = await prisma.card.findUnique({ where: { externalId: card.id }, select: { id: true } });
          if (!canonical) {
            await prisma.card.update({ where: { id: supplemental.id }, data: { externalId: card.id, ...cardData } });
            supplementalById.delete(-linkedId);
            seeded++;
            onProgress?.(card, i, cards.length);
            continue;
          }
        }
      }
      await prisma.card.upsert({
        where: { externalId: card.id },
        create: { externalId: card.id, ...cardData },
        update: { ...cardData, tcgPlayerId: cardData.tcgPlayerId ?? undefined },
      });
      seeded++;
    } catch (err) {
      failed++;
      console.error("Card upsert failed for externalId", card.id, err);
    }

    onProgress?.(card, i, cards.length);
  }

  return { seeded, failed };
}

export async function seedFromLocal(): Promise<UpsertResult> {
  const raw = readFileSync(DATA_PATH, "utf-8");
  const data = parseData(raw);
  return upsertCards(data);
}

export async function fetchAndSaveRemote(): Promise<LorcanaData> {
  const response = await fetch(
    "https://lorcanajson.org/files/current/en/allCards.json", { signal: AbortSignal.timeout(60_000) }
  );
  if (!response.ok) {
    throw new Error(`Failed to fetch LorcanaJSON: ${response.status}`);
  }

  const raw = await response.text();
  const data = parseData(raw);
  const temporary = `${DATA_PATH}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, raw, "utf-8");
    renameSync(temporary, DATA_PATH);
  } finally {
    rmSync(temporary, { force: true });
  }
  return data;
}
