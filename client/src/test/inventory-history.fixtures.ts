import type { Card } from "../types";
import type { InventoryOperation, InventoryOperationItem, InventoryPreview } from "../types/inventoryHistory";
export const before = { quantity: 8, foilQuantity: 3, holofoilQuantity: 2 };
export const after = { quantity: 4, foilQuantity: 1, holofoilQuantity: 1 };
export const delta = { quantity: -4, foilQuantity: -2, holofoilQuantity: -1 };
export const pagination = { page: 1, limit: 50, total: 2, totalPages: 2 };
export const historyCard: Card = {
  id: "history-card", name: "Elsa", subtitle: "Spirit", setName: "First Chapter", cardNumber: "1/204", imageUrl: "",
  externalId: 1, tcgPlayerId: null, cardTraderUrl: null, cardmarketUrl: null, character: "Elsa", types: [], cardType: "Character", color: "Amethyst", setCode: "1", rarity: "Rare", inkCost: 4, inkable: true, strength: 2, willpower: 3, lore: 1, abilities: "Freeze", foilTypes: ["None", "Silver", "Lava"], prices: [],
};
export const operation: InventoryOperation = {
  id: "operation-1", type: "TRIM", source: "MANUAL", actorLabel: "You", createdAt: "2026-11-29T12:00:00Z", transactionId: null, undoOfId: null, revision: 3, changedCards: 2,
  beforeTotals: before, afterTotals: after, deltaTotals: delta, undoable: true, undoBlockedReason: null,
};
export const item: InventoryOperationItem = { id: "item-1", cardId: historyCard.id, card: historyCard, before, after, delta };
export const preview: InventoryPreview = {
  id: "preview-1", action: "TRIM", expiresAt: "2099-01-01T00:00:00Z", inventoryRevision: 3, canExecute: true, blockedReason: null,
  changedCards: 200, removedCounts: { quantity: 90, foilQuantity: 40, holofoilQuantity: 20 }, beforeTotals: before, afterTotals: after,
  items: [item], pagination, committedOperationId: null, committed: false,
};
