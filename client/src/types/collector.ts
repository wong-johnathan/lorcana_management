import type { Card, InventoryCountSet, InventoryPolicy, CardRetentionOverride } from "./index";
import type { InventoryVariant } from "../utils/cardVariants";
export type CollectorCard = Pick<Card, "id" | "name" | "subtitle" | "cardNumber" | "setName" | "setCode" | "rarity" | "foilTypes" | "imageUrl"> & {
  prices: Pick<Card["prices"][number], "variant" | "marketPrice">[];
  imageObjectKey: string | null;
};
export interface CollectorPlan {
  cardId: string; variant: InventoryVariant; goal: number | null; desired: number; targetUsd: number | null;
  priority: "Low" | "Normal" | "High"; averageCostUsd: number | null;
}
export interface CollectorLedger {
  id: string; cardId: string; variant: InventoryVariant; kind: "BUY" | "SELL"; quantity: number;
  unitUsd: number; unitCostUsd: number | null; occurredAt: string; note: string;
}
export interface CollectorData {
  isOperator: boolean;
  cards: CollectorCard[]; entries: (InventoryCountSet & { cardId: string })[];
  plans: CollectorPlan[]; ledger: CollectorLedger[]; policy: InventoryPolicy | null; overrides: CardRetentionOverride[];
}
export interface CollectorHistory {
  points: { date: string; value: number | null; missing: number; constantValue: number; constantMissing: number }[];
  movers: { cardId: string; variant: InventoryVariant; name: string; change: number; previous: number; current: number; count: number }[];
  comparison: { from: string; to: string } | null;
  changes: { days: number; from: string | null; to: string | null; impact: number; comparedCopies: number }[];
}
export interface CollectorRates { date: string | null; rates: Record<string, number>; stale: boolean }
