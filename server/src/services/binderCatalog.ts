import type { Prisma } from "@prisma/client";
import type { BinderDetection } from "./binderVision.js";

export const binderCardSelect = {
  id: true, externalId: true, name: true, subtitle: true, cardNumber: true,
  setCode: true, setName: true, rarity: true, foilTypes: true, imageUrl: true,
  prices: { select: {
    variant: true, lowPrice: true, midPrice: true, highPrice: true, marketPrice: true, updatedAt: true,
  } },
} satisfies Prisma.CardSelect;

export type BinderCard = Prisma.CardGetPayload<{ select: typeof binderCardSelect }>;
type CatalogEntry = Pick<BinderCard, "id" | "externalId" | "name" | "subtitle" | "setCode" | "cardNumber">;

function key(value: string) {
  return value.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

// Keep letter suffixes and promo series. Some early promos put the collector
// number at the end of the identifier, e.g. "1 TFC • EN • 5/P1".
function collector(value: string) {
  const match = value.toLowerCase().match(/(\d+)([a-z]?)\s*\/\s*([a-z0-9]+)/)
    ?? value.toLowerCase().match(/^\s*#?\s*(\d+)([a-z]?)\s*$/);
  return match && { digits: Number(match[1]), suffix: match[2], series: match[3] };
}

// Only suggest a near title for review. Allow a single OCR substitution,
// insertion or deletion without comparing every substring in the catalog.
function nearTitle(a: string, b: string) {
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i);
  return a.slice(i) === b.slice(i + 1);
}

export function matchBinder<T extends CatalogEntry>(detections: BinderDetection[], cards: T[]) {
  const catalog = cards.map(card => ({
    card, name: key(card.name), title: key(card.name + card.subtitle),
    set: key(card.setCode), number: collector(card.cardNumber),
  }));

  return detections.map(detection => {
    const name = key(detection.name);
    if (!name) return { detection, candidates: [], confident: false };
    const title = name + key(detection.subtitle);
    const exact = catalog.filter(row => row.title === title);
    let matches = exact;
    if (!matches.length) matches = catalog.filter(row => nearTitle(title, row.title));
    if (!matches.length) matches = catalog.filter(row => row.name === name);

    const set = key(detection.setCode).replace(/^0+(?=\d)/, "");
    const number = collector(detection.number);
    const ranked = matches.map(({ card, set: cardSet, number: printed }) => {
      const sameSet = set === cardSet || (/^[a-z]/.test(set) && set === printed?.series);
      const digits = number && printed && number.digits === printed.digits;
      const sameNumber = digits && number.suffix === printed.suffix
        && (!number.series || number.series === printed.series);
      const score = (sameNumber ? 4 : digits ? 2 : 0) + (sameSet ? 1 : 0);
      const consistent = (!detection.setCode.trim() || sameSet) && (!detection.number.trim() || !!sameNumber);
      return { card, score, consistent };
    }).sort((a, b) => b.score - a.score
      || Number(a.card.externalId <= 0) - Number(b.card.externalId <= 0)
      || a.card.externalId - b.card.externalId);

    // Stable ordering makes duplicate pockets agree, but is never evidence
    // that distinguishes a reprint or a promo from its regular printing.
    const confident = !detection.uncertain && exact.length > 0 && ranked[0].consistent
      && (exact.length === 1 || (!!number && ranked[0].score > ranked[1].score));
    return { detection, candidates: ranked.slice(0, 8).map(row => row.card), confident };
  });
}
