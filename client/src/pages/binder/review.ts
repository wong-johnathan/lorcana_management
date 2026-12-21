import type { BinderCard, Pocket } from "../../types/binder";
import { SELLING_FINISHES, sellingPriceRows, type SellingFinish } from "../../utils/sellingPrices";

export type Photo = { id: string; image: Blob; pockets?: Pocket[]; error?: string };
export type Row = {
  id: string;
  title: string;
  pages: number[];
  candidates: BinderCard[];
  card?: BinderCard;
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

export function groupPhotos(photos: Photo[]): Row[] {
  const groups = new Map<string, Row>();
  const titleKey = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const pockets = photos.flatMap((photo, page) => (photo.pockets ?? []).map(({ detection, confident, candidates }) => {
    const card = confident ? candidates[0] : undefined;
    const title = cardName(card ?? detection) || "Unidentified card";
    const key = titleKey(title);
    // Don't combine e.g. two unreadable Mickey Mouse subtitles on the name alone.
    const fullTitle = detection.name && (detection.subtitle || candidates.some(c => titleKey(cardName(c)) === key));
    return { page, card, title, candidates, key: fullTitle ? key : "" };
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
      row = { id, title, card, candidates: [], pages: [], quantity: "0", multiplier: "1",
        finish: card ? quotes(card)[0]?.finish ?? "normal" : "normal" };
      groups.set(id, row);
    }
    if (!row.pages.includes(page)) row.pages.push(page);
    for (const candidate of candidates) {
      if (!row.candidates.some(other => other.id === candidate.id)) row.candidates.push(candidate);
    }
    row.quantity = String(Number(row.quantity) + 1);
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
  const variants = row.card ? quotes(row.card, valid ? Number(row.multiplier) : 1) : [];
  const quote = variants.find(q => q.finish === row.finish);
  const unit = valid ? quote?.suggestedPrice : null;
  const cents = unit ? BigInt(unit.replace(".", "")) * BigInt(quantity) : null;
  return { variants, validQuantity, valid, market: quote?.marketUsd, unit, cents };
}

// When correcting a match, keep the existing price rule for an identical row.
export function selectCard(rows: Row[], card: BinderCard, row?: Row, finish = quotes(card)[0]?.finish ?? "normal"): Row[] {
  const other = rows.find(r => r !== row && r.card?.id === card.id && r.finish === finish);
  if (other) {
    const pages = [...new Set([...other.pages, ...(row?.pages ?? [])])].sort((a, b) => a - b);
    return rows.filter(r => r !== row).map(r => r === other
      ? { ...r, pages, quantity: String(Number(r.quantity) + Number(row?.quantity ?? 1)) } : r);
  }
  const next = {
    ...(row ?? { id: crypto.randomUUID(), pages: [], candidates: [], quantity: "1", multiplier: "1" }),
    card, finish, title: cardName(card),
  };
  return row ? rows.map(r => r === row ? next : r) : [...rows, next];
}

export const dollars = (cents: bigint) => `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;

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
