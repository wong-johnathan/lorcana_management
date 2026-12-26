export type InventoryVariant = "normal" | "foil" | "holofoil";
export type InventoryCountsInput = { quantity?: unknown; foilQuantity?: unknown; holofoilQuantity?: unknown };
export type CardFinishInfo = { foilTypes: string[] };
const HOLOFOIL_FOIL_TYPES = new Set(["CalendarWave", "FreeForm1", "FreeForm2", "Glitter", "Lava", "Lore", "Magma", "RainbowPillars", "Satin", "SeaWave", "Tempest", "Tinsel", "VerticalWave"]);
export function availableInventoryVariants(card: CardFinishInfo): Set<InventoryVariant> {
  const foilTypes = card.foilTypes ?? [];
  const variants = new Set<InventoryVariant>();
  if (foilTypes.length === 0 || foilTypes.includes("None")) variants.add("normal");
  if (foilTypes.includes("Silver")) variants.add("foil");
  if (foilTypes.some((type) => HOLOFOIL_FOIL_TYPES.has(type))) variants.add("holofoil");
  return variants;
}
export function parseCount(value: unknown, defaultValue = 0): number {
  if (value === undefined) return defaultValue;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 2147483647) throw new Error("Quantities must be non-negative integers");
  return value;
}
export function validateRequestedCounts(card: CardFinishInfo, counts: InventoryCountsInput): string | null {
  const available = availableInventoryVariants(card);
  if (parseCount(counts.quantity) > 0 && !available.has("normal")) return "Normal is not available for this card";
  if (parseCount(counts.foilQuantity) > 0 && !available.has("foil")) return "Foil is not available for this card";
  if (parseCount(counts.holofoilQuantity) > 0 && !available.has("holofoil")) return "Holofoil is not available for this card";
  return null;
}
