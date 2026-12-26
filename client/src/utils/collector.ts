import type { CollectorCard, CollectorData, CollectorPlan } from "../types/collector";
import type { InventoryCountSet } from "../types";
import { availableInventoryVariants, type InventoryVariant } from "./cardVariants";

export const variantFields = { normal: "quantity", foil: "foilQuantity", holofoil: "holofoilQuantity" } as const;
export const variantLabels = { normal: "Normal", foil: "Cold Foil", holofoil: "Holofoil" } as const;
export const variants = Object.keys(variantFields) as InventoryVariant[];
export const zero = (): InventoryCountSet => ({ quantity: 0, foilQuantity: 0, holofoilQuantity: 0 });
export const planKey = (cardId: string, variant: InventoryVariant) => cardId + ":" + variant;
export const emptyPlan = (cardId: string, variant: InventoryVariant): CollectorPlan => ({ cardId, variant, goal: null, desired: 0, targetUsd: null, priority: "Normal", averageCostUsd: null });
export function market(card: CollectorCard, variant: InventoryVariant): number | null {
  const aliases = variant === "normal" ? ["normal"] : variant === "foil" ? ["foil", "cold foil"] :
    availableInventoryVariants(card).includes("foil") ? ["holofoil"] : ["holofoil", "cold foil", "foil"];
  return aliases.map(alias => card.prices.find(p => p.variant.toLowerCase() === alias)?.marketPrice).find(p => p != null) ?? null;
}
export function computeCollection(data: CollectorData, targets: InventoryCountSet) {
  const entries = new Map(data.entries.map(e => [e.cardId, e]));
  const plans = new Map(data.plans.map(p => [planKey(p.cardId, p.variant), p]));
  const overrides = new Map(data.overrides.map(o => [o.cardId, o]));
  const sets = new Map<string, { name: string; target: number; complete: number; missingCost: number; unpriced: number; value: number }>();
  const rows = data.cards.flatMap(card => {
    const owned = entries.get(card.id) ?? zero();
    const available = availableInventoryVariants(card);
    return variants.filter(v => available.includes(v) || owned[variantFields[v]] > 0).map(variant => {
      const field = variantFields[variant], count = owned[field], price = market(card, variant);
      const plan = plans.get(planKey(card.id, variant)) ?? emptyPlan(card.id, variant);
      const target = available.includes(variant) ? plan.goal ?? targets[field] : 0;
      const keepKey = variant === "normal" ? "keepNormalQuantity" : variant === "foil" ? "keepFoilQuantity" : "keepHolofoilQuantity";
      const keep = overrides.get(card.id)?.[keepKey] ?? data.policy?.[keepKey] ?? (variant === "normal" ? 4 : 1);
      const missing = Math.max(0, target - count), surplus = Math.max(0, count - keep);
      const row = { card, variant, count, price, plan, target, missing, surplus, value: count * (price ?? 0) };
      const set = sets.get(card.setName) ?? { name: card.setName, target: 0, complete: 0, missingCost: 0, unpriced: 0, value: 0 };
      set.target += target; set.complete += Math.min(count, target); set.missingCost += missing * (price ?? 0);
      if (price === null) set.unpriced += missing;
      set.value += row.value;
      sets.set(card.setName, set);
      return row;
    });
  });
  const total = rows.reduce((a, r) => {
    a.cards += r.count; a.value += r.value; a.surplusValue += r.surplus * (r.price ?? 0);
    if (r.price === null) a.unpriced += r.count;
    if (r.plan.averageCostUsd != null) {
      a.cost += r.plan.averageCostUsd * r.count; a.costKnown += r.count;
      if (r.price != null) a.profit += (r.price - r.plan.averageCostUsd) * r.count;
      else a.profitUnknown += r.count;
    }
    return a;
  }, { cards: 0, value: 0, surplusValue: 0, unpriced: 0, cost: 0, costKnown: 0, profit: 0, profitUnknown: 0 });
  return { rows, sets: [...sets.values()], total, unique: new Set(rows.filter(r => r.count > 0).map(r => r.card.id)).size };
}
export interface BulkEdit { cardId: string; before: InventoryCountSet; after: InventoryCountSet }
export function parseQuantity(value: string): number {
  if (!/^\d+$/.test(value.trim()) || Number(value) > 2147483647) throw new Error("Quantities must be whole non-negative numbers");
  return Number(value);
}
// A quoted CSV/TSV cell can contain delimiters, doubled quotes and line breaks.
function spreadsheetRows(text: string): string[][] {
  const input = text.trimStart() + "\n";
  const separator = input.split(/[\r\n]/, 1)[0].includes("\t") ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [], value = "";
  let state: "plain" | "quoted" | "closed" = "plain";
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (state === "quoted") {
      if (char !== '"') value += char;
      else if (input[i + 1] === '"') { value += '"'; i++; }
      else state = "closed";
    } else if (char === separator || char === "\r" || char === "\n") {
      row.push(value.trim());
      value = "";
      state = "plain";
      if (char !== separator) {
        rows.push(row);
        row = [];
        if (char === "\r" && input[i + 1] === "\n") i++;
      }
    } else if (char === '"' && state === "plain" && !value.trim()) {
      state = "quoted";
    } else if (char === '"' || (state === "closed" && char.trim())) {
      throw new Error(`Row ${rows.length + 1}: invalid quoted field`);
    } else {
      value += char;
    }
  }
  if (state === "quoted") throw new Error(`Row ${rows.length + 1}: unclosed quoted field`);
  return rows;
}

// Only the first four export fields identify the printing, variant and quantity.
// Reject ambiguous matches; never guess between printings or languages.
export function importInventory(text: string, data: CollectorData): BulkEdit[] {
  const [header, ...rows] = spreadsheetRows(text);
  const matches = (fields: string[]) => header.length === fields.length && header.every((cell, i) => cell.toLowerCase() === fields[i]);
  const byId = matches(["card id", "normal", "cold foil", "holofoil"]);
  const exportFields = ["set number", "card number", "variant", "count"];
  if (!byId && !matches(exportFields) && !matches([...exportFields, "name", "color", "rarity"])) {
    throw new Error("Use the provided spreadsheet template or existing inventory CSV export");
  }
  const entries = new Map(data.entries.map(e => [e.cardId, e]));
  const result = new Map<string, BulkEdit>(), seen = new Set<string>();
  for (const [index, cells] of rows.entries()) {
    if (cells.length === 1 && !cells[0]) continue;
    if (cells.length !== header.length) throw new Error(`Row ${index + 2}: expected ${header.length} columns`);
    const candidates = byId ? data.cards.filter(c => c.id === cells[0]) : data.cards.filter(c => c.setCode === cells[0] && c.cardNumber.split(/[/•]/)[0].trim() === cells[1]);
    if (candidates.length !== 1) throw new Error(`Row ${index + 2}: card not found or ambiguous — use exact Card ID template`);
    const card = candidates[0], before = entries.get(card.id) ?? zero();
    const edit = result.get(card.id) ?? { cardId: card.id, before: { quantity: before.quantity, foilQuantity: before.foilQuantity, holofoilQuantity: before.holofoilQuantity }, after: { quantity: before.quantity, foilQuantity: before.foilQuantity, holofoilQuantity: before.holofoilQuantity } };
    const changed = byId ? variants.map((variant, i) => ({ variant, value: cells[i + 1] })) : [{ variant: cells[2].toLowerCase() === "cold foil" ? "foil" : cells[2].toLowerCase() as InventoryVariant, value: cells[3] }];
    for (const { variant, value } of changed) {
      if (!variants.includes(variant as InventoryVariant)) throw new Error(`Row ${index + 2}: invalid variant`);
      const v = variant as InventoryVariant, key = planKey(card.id, v);
      if (seen.has(key)) throw new Error(`Row ${index + 2}: duplicate quantity`);
      seen.add(key);
      const count = parseQuantity(value);
      if (count > 0 && !availableInventoryVariants(card).includes(v)) throw new Error(`Row ${index + 2}: unavailable variant`);
      edit.after[variantFields[v]] = count;
    }
    result.set(card.id, edit);
  }
  return [...result.values()];
}
