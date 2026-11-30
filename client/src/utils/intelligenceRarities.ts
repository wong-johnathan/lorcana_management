// Keep this list in sync with server/src/services/intelligenceMetrics.ts.
export const INTELLIGENCE_RARITIES = ["Iconic", "Enchanted", "Special", "Promo", "Epic"] as const;
export function isIntelligenceRarity(rarity: string): boolean {
  return INTELLIGENCE_RARITIES.some(value => value.toLowerCase() === rarity.toLowerCase());
}
