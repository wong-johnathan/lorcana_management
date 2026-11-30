import type { Prisma } from "@prisma/client";

/** All writers acquire owner locks BEFORE inventory/listing/user row locks.
 * Advisory keys cover absent/deleted holdings. Multi-owner callers must pass
 * the complete participant set in one call, never accumulate unordered locks.
 */
/** SHARE conflicts with the non-key row updates used by catalog upsert.
 * Acquire after owner locks, in card-id order, and reread metadata afterwards.
 * KEY SHARE is insufficient: it allows concurrent foilTypes updates.
 */
export async function lockInventoryCards(tx: Prisma.TransactionClient, cardIds: string[]): Promise<void> {
  for (const id of [...new Set(cardIds)].sort()) {
    await tx.$queryRaw`SELECT id FROM "Card" WHERE id = ${id} FOR SHARE`;
  }
}

export async function lockInventoryUsers(tx: Prisma.TransactionClient, userIds: string[]): Promise<void> {
  for (const id of [...new Set(userIds)].sort()) {
    // PostgreSQL's lock function returns void, which Prisma cannot deserialize.
    // Casting its result preserves the transaction-scoped lock and returns a supported column type.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 183627401))::text`;
  }
}
