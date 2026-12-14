import type { Prisma } from "@prisma/client";
import type { LorcanaCard } from "./cardSync.js";

export function familyTitle(id: number, type: string, name: string, subtitle: string) {
  if (!name.trim()) return `id:${id}`;
  const title = [name.trim(), subtitle.trim()].filter(Boolean).join(" - ");
  const full = id < 0 ? title.replace(/ \([^()]+\)$/, "").trim() : title;
  return `${type.trim()}:${full}`.toLowerCase();
}

// A reprint may have its own alternate art and promos. Combine all links in
// either direction, even when an intermediate printing is missing from the feed.
export function catalogFamilies(cards: LorcanaCard[]) {
  const parents = new Map<number, number>();
  function root(id: number): number {
    const parent = parents.get(id);
    if (parent === undefined) return id;
    const canonical = root(parent);
    parents.set(id, canonical);
    return canonical;
  }
  function join(a: number, b: number) {
    const left = root(a), right = root(b);
    if (left !== right) parents.set(Math.max(left, right), Math.min(left, right));
  }
  const byTitle = new Map<string, number>();
  const titles = new Map<number, string>();
  for (const card of cards) {
    if (!card.id) continue;
    const title = familyTitle(card.id, card.type ?? "", card.name ?? "", card.version ?? "");
    titles.set(card.id, title);
    const previous = byTitle.get(title);
    if (previous) join(card.id, previous);
    byTitle.set(title, card.id);
    for (const other of [
      card.baseId, card.reprintOfId, card.enchantedId, card.epicId, card.iconicId,
      ...(card.reprintedAsIds ?? []), ...(card.variantIds ?? []), ...(card.promoIds ?? []),
    ]) {
      if (other && Number.isSafeInteger(other)) join(card.id, other);
    }
  }
  const keys = new Map<number, string>();
  for (const [id, title] of titles) {
    const group = root(id);
    const current = keys.get(group);
    if (!current || title < current) keys.set(group, title);
  }
  return new Map([...titles.keys()].map(id => [id, keys.get(root(id))!]));
}

// Existing tags continue to point at actual printings. Resolve membership on
// read so new releases inherit stars without copying tags for every user.
export async function starredFamilies(db: Prisma.TransactionClient, userId: string) {
  const tags = await db.userPlayableCard.findMany({
    where: { userId }, select: { card: { select: { playableFamily: true } } },
  });
  return [...new Set(tags.map(tag => tag.card.playableFamily))];
}

export async function playableSummary(db: Prisma.TransactionClient, userId: string) {
  const families = await starredFamilies(db, userId);
  const cards = families.length ? await db.card.findMany({
    where: { playableFamily: { in: families } }, select: { id: true },
  }) : [];
  return { playableFamilyCount: families.length, playableCardIds: cards.map(card => card.id) };
}
