export type InventoryTab = "collection" | "stats" | "profile" | "activity";

export function parseInventoryTab(value: string | null, allowActivity = false): InventoryTab {
  if (allowActivity && value === "activity") return "activity";
  return value === "stats" || value === "collection" || value === "profile" ? value : "collection";
}
