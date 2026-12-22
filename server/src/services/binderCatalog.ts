import type { Card, Prisma } from "@prisma/client";
import type { BinderDetection } from "./binderVision.js";

export const binderCardSelect = {
  id: true, externalId: true, name: true, subtitle: true, cardNumber: true,
  setCode: true, setName: true, rarity: true, foilTypes: true, imageUrl: true,
  prices: { select: {
    variant: true, lowPrice: true, midPrice: true, highPrice: true, marketPrice: true, updatedAt: true,
  } },
} satisfies Prisma.CardSelect;

export type BinderCard = Prisma.CardGetPayload<{ select: typeof binderCardSelect }>;
type CatalogEntry = Pick<Card, "id" | "externalId" | "name" | "subtitle" | "setCode" | "cardNumber">
  & Partial<Pick<Card, "inkCost" | "strength" | "willpower" | "abilities">>;

type MatchReason = "title" | "name" | "number" | "details" | "conflict" | "ambiguous" | "unmatched";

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
    const subtitle = key(detection.subtitle);
    const title = name + subtitle;
    const exact = catalog.filter(row => row.title === title);
    const named = catalog.filter(row => row.name === name);
    // Check uniqueness across the entire catalog, before ranking or truncating.
    let matches = exact;
    if (!matches.length) matches = named.filter(row => nearTitle(title, row.title));
    if (!matches.length) matches = named;
    if (!matches.length) matches = catalog.filter(row => nearTitle(title, row.title) || nearTitle(name, row.name));
    if (!name || !matches.length) {
      return { detection, candidates: [], confident: false, match: { reason: "unmatched", matched: [], conflicts: [] } };
    }

    const nameChoices = matches === named && named.length > 1;
    const set = key(detection.setCode).replace(/^0+(?=\d)/, "");
    const number = collector(detection.number);
    const ability = key(detection.ability ?? "");
    const ranked = matches.map(({ card, name: cardName, title: cardTitle, set: cardSet, number: printed }) => {
      const matched: string[] = [], conflicts: string[] = [];
      const record = (label: string, agrees: boolean) => (agrees ? matched : conflicts).push(label);
      if (title === cardTitle && name !== cardName) matched.push("Title");
      else {
        record("Name", name === cardName);
        if (subtitle) record("Subtitle", subtitle === key(card.subtitle));
      }

      const sameSet = !!set && (set === cardSet || (/^[a-z]/.test(set) && set === printed?.series));
      const digits = number && printed && number.digits === printed.digits;
      const sameNumber = !!digits && number.suffix === printed.suffix && (!number.series || number.series === printed.series);
      if (set) record("Set", sameSet);
      if (detection.number) record("Collector number", sameNumber);
      const footerConflict = (!!set && !sameSet) || (!!detection.number && !sameNumber);

      let details = 0, statConflict = false;
      for (const [field, label] of [["inkCost", "Ink cost"], ["strength", "Strength"], ["willpower", "Willpower"]] as const) {
        if (detection[field] == null || card[field] == null) continue;
        const agrees = detection[field] === card[field];
        record(label, agrees);
        if (agrees) details++;
        else statConflict = true;
      }
      // Short fragments of rules text are often incomplete. Only count a positive hit.
      const abilityMatch = ability.length >= 5 && key(card.abilities ?? "").includes(ability);
      if (abilityMatch) {
        matched.push("Ability");
        details++;
      }

      // Keep footer matches ahead of stats. Stats are shared across reprints.
      const footer = (sameNumber ? 4 : digits ? 2 : 0) + (sameSet ? 1 : 0);
      return { card, cardTitle, matched, conflicts, sameNumber, sameSet, footer, details, abilityMatch,
        conflict: footerConflict || statConflict };
    }).sort((a, b) => b.footer - a.footer || Number(a.conflict) - Number(b.conflict) || b.details - a.details
      || Number(a.card.externalId <= 0) - Number(b.card.externalId <= 0)
      // When only the character name matches, don't crowd out recent sets
      // with older versions. Recency breaks display ties, never confirms a card.
      || (nameChoices ? (Number(b.card.setCode) || 0) - (Number(a.card.setCode) || 0) : 0)
      || a.card.externalId - b.card.externalId);

    const [best, next] = ranked;
    let reason: MatchReason = "ambiguous";
    // A model uncertainty flag alone does not create a second printing.
    // Only override an incorrect subtitle when the name itself is unique
    // or independent details resolve the ambiguity.
    if (best.conflict) reason = "conflict";
    else if (exact.length === 1) reason = "title";
    else if (!exact.length && named.length === 1) reason = "name";
    else if (best.sameNumber && (!next || best.footer > next.footer)
      && (best.sameSet || (exact.length > 0 && !detection.uncertain))) reason = "number";
    else if (!exact.length && (best.abilityMatch || best.details >= 2)
      && (best.sameSet || best.sameNumber || best.details >= 3)
      // Incomplete promo metadata cannot prove that the regular printing won.
      && ranked.slice(1).every(other => other.cardTitle !== best.cardTitle
        && (other.conflict || other.details < best.details))) reason = "details";

    return {
      detection, candidates: ranked.slice(0, nameChoices ? 12 : 8).map(row => row.card),
      confident: reason !== "conflict" && reason !== "ambiguous",
      match: { reason, matched: best.matched, conflicts: best.conflicts },
    };
  });
}
