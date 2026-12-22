import type { BinderCard, Pocket } from "../../types/binder";
import { SELLING_FINISHES, sellingPriceRows, type SellingFinish } from "../../utils/sellingPrices";

export type Photo = { id: string; image: Blob; pockets?: Pocket[]; error?: string };
type Scan = { page: number; detection: Pocket["detection"]; match: NonNullable<Pocket["match"]> };
export type Row = {
  id: string;
  title: string;
  pages: number[];
  candidates: BinderCard[];
  card?: BinderCard;
  previews: BinderCard[];
  scans: Scan[];
  manual?: boolean;
  finish: SellingFinish;
  quantity: string;
  multiplier: string;
};

export const cardName = (card: Pick<BinderCard, "name" | "subtitle">) =>
  [card.name, card.subtitle].filter(Boolean).join(" – ");

export function quotes(card: BinderCard, multiplier = 1) {
  return sellingPriceRows(card, {
    currencyMode: "direct", fxRate: null,
    rules: [{ rarity: null, playable: null, multiplier, minimumSgd: 0 }],
  }, false);
}

export const titleKey = (title: string) => title.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

// A partial reading can offer choices even when it is too weak to estimate
// a price. A single title or artwork suggestion has its own Confirm button.
export function printingChoices(row: Row) {
  if (row.card || row.previews.length === 1) return [];
  return row.previews.length ? row.previews : row.candidates;
}

export function scanLabel(row: Row) {
  if (!row.scans.length) return "";
  if (row.manual) return "Original scan";
  const reasons = new Set(row.scans.map(scan => scan.match.reason));
  if (reasons.has("conflict")) return "Conflicting details";
  if (!row.card) {
    if (reasons.has("unmatched")) return "No clear match";
    return row.previews.length ? "Printing uncertain" : "Card uncertain";
  }
  if (reasons.size > 1) return "How these matched";
  switch (row.scans[0].match.reason) {
    case "name": return "Matched by name";
    case "title": return "Matched by title";
    case "number": return "Matched by number";
    default: return "Matched by details";
  }
}

export function groupPhotos(photos: Photo[]): Row[] {
  const groups = new Map<string, Row>();
  const suggestions = new Map<string, Set<string>>();
  const pockets = photos.flatMap((photo, page) => (photo.pockets ?? []).map(({ detection, confident, candidates, visualIds, match }) => {
    const card = confident ? candidates[0] : undefined;
    const title = cardName(card ?? detection) || "Unidentified card";
    const key = titleKey(title);
    // Don't combine e.g. two unreadable Mickey Mouse subtitles on the name alone.
    const fullTitle = detection.name && (detection.subtitle || candidates.some(c => titleKey(cardName(c)) === key));
    return { page, card, title, candidates, visualIds, detection, match, key: fullTitle ? key : "" };
  }));

  // An unreadable footer can give the same card a different candidate order
  // across photos. Keep copies together, but require confirmation before
  // pricing a mixed group. Always separate distinct confirmed printings.
  const known = new Map<string, Set<string>>();
  const unresolved = new Set<string>();
  for (const { card, key } of pockets) {
    if (!key) continue;
    if (!card) unresolved.add(key);
    else {
      if (!known.has(key)) known.set(key, new Set());
      known.get(key)!.add(card.id);
    }
  }
  for (const [index, pocket] of pockets.entries()) {
    const { title, candidates, page, key } = pocket;
    const needsReview = unresolved.has(key) && known.get(key)?.size === 1;
    const card = needsReview ? undefined : pocket.card;
    const id = card ? "card-" + card.id : key ? "check-" + key : "unknown-" + index;
    let row = groups.get(id);
    if (!row) {
      row = { id, title, card, candidates: [], previews: [], pages: [], scans: [], quantity: "0", multiplier: "1",
        finish: card ? quotes(card)[0]?.finish ?? "normal" : "normal" };
      groups.set(id, row);
    }
    // A readable copy or visual match can suggest a printing for the group.
    // Conflicting hints still need a choice, even if they share an illustration.
    const hints = pocket.card ? [pocket.card.id] : pocket.visualIds;
    if (!card && hints?.length) {
      if (!suggestions.has(id)) suggestions.set(id, new Set());
      for (const hint of hints) suggestions.get(id)!.add(hint);
    }
    if (!row.pages.includes(page)) row.pages.push(page);
    if (pocket.match) row.scans.push({ page, detection: pocket.detection, match: pocket.match });
    for (const candidate of candidates) {
      if (!row.candidates.some(other => other.id === candidate.id)) row.candidates.push(candidate);
    }
    row.quantity = String(Number(row.quantity) + 1);
  }
  for (const row of groups.values()) {
    if (row.card) continue;
    // Only preview a corrected title when the server reports an exact name
    // and a conflict with a visible field. It still needs confirmation.
    const key = titleKey(row.title);
    const nameConflict = row.candidates.length === 1 && row.scans.length > 0 &&
      row.scans.every(({ match }) => match.reason === "conflict" && match.matched.includes("Name"));
    const matches = row.candidates.filter(c => nameConflict || titleKey(cardName(c)) === key);
    const hints = suggestions.get(row.id);
    const likely = matches.filter(c => hints?.has(c.id));
    row.previews = likely.length ? likely : matches;
    row.candidates = [...row.previews, ...row.candidates.filter(c => !row.previews.includes(c))];
  }
  return [...groups.values()];
}

export function validMultiplier(value: string) {
  return value.trim() !== "" && Number(value) >= 0 && Number(value) <= 1000;
}

export function priceRow(row: Row) {
  const quantity = Number(row.quantity);
  const validQuantity = Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= 9999;
  const valid = validQuantity && validMultiplier(row.multiplier);
  const multiplier = valid ? Number(row.multiplier) : 1;
  const extended = (amount: string) => BigInt(amount.replace(".", "")) * BigInt(quantity);
  const variants = row.card ? quotes(row.card, multiplier) : [];
  const quote = variants.find(q => q.finish === row.finish);
  const unit = valid ? quote?.suggestedPrice : null;
  const cents = unit ? extended(unit) : null;
  // Keep estimates separate from confirmed fields used for merging and CSV.
  const alternatives = row.previews;
  const possible = alternatives.flatMap(card => quotes(card, multiplier));
  const priced = possible.flatMap(({ marketUsd, suggestedPrice }) =>
    marketUsd == null || suggestedPrice == null ? [] : [{ marketUsd, suggestedPrice }])
    .sort((a, b) => a.marketUsd - b.marketUsd);
  const low = priced[0], high = priced.at(-1);
  const estimate = low && high ? {
    market: priceRange(low.marketUsd.toFixed(2), high.marketUsd.toFixed(2)),
    min: valid ? extended(low.suggestedPrice) : null,
    max: valid ? extended(high.suggestedPrice) : null,
  } : undefined;
  const finishes = [...new Set(possible.map(v => SELLING_FINISHES[v.finish]))];
  return {
    variants, validQuantity, valid, market: quote?.marketUsd, unit, cents,
    alternatives, estimate, finishes,
    min: cents ?? estimate?.min ?? null, max: cents ?? estimate?.max ?? null,
  };
}

// When correcting a match, keep the existing price rule for an identical row.
export function selectCard(rows: Row[], card: BinderCard, row?: Row, finish = quotes(card)[0]?.finish ?? "normal"): Row[] {
  const other = rows.find(r => r !== row && r.card?.id === card.id && r.finish === finish);
  if (other) {
    const pages = [...new Set([...other.pages, ...(row?.pages ?? [])])].sort((a, b) => a - b);
    const scans = [...other.scans, ...(row?.scans ?? [])].sort((a, b) => a.page - b.page);
    return rows.filter(r => r !== row).map(r => r === other
      ? { ...r, pages, scans, manual: true, quantity: String(Number(r.quantity) + Number(row?.quantity ?? 1)) } : r);
  }
  const next = {
    ...(row ?? { id: crypto.randomUUID(), pages: [], candidates: [], scans: [], quantity: "1", multiplier: "1" }),
    manual: row?.manual || row?.card?.id !== card.id,
    card, finish, title: cardName(card), previews: [],
  };
  return row ? rows.map(r => r === row ? next : r) : [...rows, next];
}

export const dollars = (cents: bigint) => `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;

export function priceRange(low: string, high: string) {
  return low === high ? "$" + low : `$${low} – $${high}`;
}

export function exportCsv(rows: Row[]) {
  const cells = rows.map(row => {
    const { market, unit, cents } = priceRow(row);
    return [row.title, row.card?.cardNumber, row.card && SELLING_FINISHES[row.finish], row.quantity,
      row.multiplier, market, unit, cents === null ? "" : dollars(cents), row.pages.map(p => p + 1).join(", ")];
  });
  return [["Card", "Printing", "Finish", "Quantity", "TCG multiplier", "Market USD", "Unit USD", "Total USD", "Photos"], ...cells]
    .map(line => line.map(cell => {
      // A title may include text from an untrusted image.
      const value = String(cell ?? "").replace(/^(?=\s*[=+@-])/, "'");
      return '"' + value.replaceAll('"', '""') + '"';
    }).join(",")).join("\r\n");
}
