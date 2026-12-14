import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { starredFamilies } from "./playableFamilies.js";
import { matchPlayableList, playableCatalog } from "./playableList.js";

type ImportMode = "add" | "remove" | "replace";
const select = { id: true, externalId: true, name: true, subtitle: true, playableFamily: true } as const;

export async function exportPlayables(db: Prisma.TransactionClient, userId: string) {
  const families = await starredFamilies(db, userId);
  const cards = await db.card.findMany({ where: { playableFamily: { in: families } }, select });
  const titles = [...playableCatalog(cards).values()].map(card => card.title);
  return titles.sort((a, b) => a.localeCompare(b, "en")).map(title => `1 ${title}\n`).join("");
}

// Preview and commit use the same catalog-wide match, independent of the visible Database page.
export async function planPlayableImport(db: Prisma.TransactionClient, userId: string, text: string, mode: ImportMode) {
  const catalog = playableCatalog(await db.card.findMany({ select }));
  const starred = new Set((await starredFamilies(db, userId)).sort());
  const { families, duplicates, issues } = matchPlayableList(text, catalog);
  const matched = new Set(families);
  const additions = mode === "remove" ? [] : families.filter(key => !starred.has(key));
  const removals = mode === "remove" ? families.filter(key => starred.has(key))
    : mode === "replace" ? [...starred].filter(key => !matched.has(key)) : [];
  const describe = (key: string) => {
    const { title, printings } = catalog.get(key)!;
    return { title, printings };
  };
  const matches = families.map(key => ({ ...describe(key), starred: starred.has(key) }));
  const removed = mode === "replace" ? removals.map(describe) : [];
  const addIds = additions.map(key => catalog.get(key)!.id);

  // Bind a preview to the requested operation and the stars it reviewed. A changed
  // selection in another tab must never be silently erased by a stale replacement.
  const revision = createHash("sha256")
    .update(JSON.stringify([userId, text, mode, [...starred], families, matches, removed, addIds]))
    .digest("hex");
  return { preview: { matches, duplicates, issues, removed, revision }, addIds, removals };
}
