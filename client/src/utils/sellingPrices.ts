import type { Card } from "../types";
import { availableInventoryVariants } from "./cardVariants";

export const SELLING_FINISHES = { normal: "Normal", coldFoil: "Cold Foil", holofoil: "Holofoil" } as const;
export type SellingFinish = keyof typeof SELLING_FINISHES;
export type SellingRule = {
  name: string;
  rarity: string | null;
  finish: SellingFinish | null;
  playable: boolean | null;
  multiplier: number;
  minimumSgd: number;
};
export type SellingRuleSettings = {
  currencyMode: "direct" | "fx";
  fxRate: number | null;
  rules: SellingRule[];
};
export type SellingPriceSettings = SellingRuleSettings & { show: boolean; playableCardIds: string[] };

const finishQuotes = { normal: ["normal"], coldFoil: ["cold foil", "foil"], holofoil: ["holofoil"] } as const;

function decimalParts(value: number | string) {
  const match = /^(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(String(value));
  if (!match || !(match[1] || match[2])) return null;
  const decimals = match[2] ?? "";
  const digits = (match[1] + decimals).replace(/^0+/, "");
  if (!digits) return { coefficient: 0n, scale: 0 };
  const significant = digits.replace(/0+$/, "");
  const scale = decimals.length - Number(match[3] ?? 0) - (digits.length - significant.length);
  return { coefficient: BigInt(significant), scale };
}

export function minimumSgdCents(value: number | string): bigint | null {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000) return null;
  const parts = decimalParts(value);
  return parts && parts.scale <= 2 ? parts.coefficient * (10n ** BigInt(2 - parts.scale)) : null;
}

function suggestedCents(usd: number, factor: number, multiplier: number, minimum: bigint): bigint | null {
  // Use each input's decimal representation, not the binary floating-point product.
  const quote = decimalParts(usd), fx = decimalParts(factor), rule = decimalParts(multiplier);
  if (!quote || !fx || !rule) return null;
  const product = quote.coefficient * fx.coefficient * rule.coefficient;
  const scale = quote.scale + fx.scale + rule.scale - 2;
  const divisor = 10n ** BigInt(Math.max(scale, 0));
  const rounded = scale <= 0 ? product * (10n ** BigInt(-scale)) : (product + divisor / 2n) / divisor;
  return rounded < minimum ? minimum : rounded;
}

export function sellingPriceRows(card: Pick<Card, "foilTypes" | "prices" | "rarity">, settings: SellingRuleSettings, playable: boolean) {
  return availableInventoryVariants(card).map(variant => {
    const finish: SellingFinish = variant === "foil" ? "coldFoil" : variant;
    const quote = finishQuotes[finish]
      .map(alias => card.prices?.find(price => price.variant.trim().toLowerCase() === alias))
      .find(price => price !== undefined);
    const amount = quote?.marketPrice;
    const marketUsd = typeof amount === "number" && Number.isFinite(amount) && amount >= 0 ? amount : null;
    const rule = settings.rules.find(rule =>
      (rule.rarity === null || rule.rarity.toLowerCase() === card.rarity.toLowerCase()) &&
      (rule.finish === null || rule.finish === finish) &&
      (rule.playable === null || rule.playable === playable));
    const factor = settings.currencyMode === "fx" ? settings.fxRate : 1;
    const floor = rule ? minimumSgdCents(rule.minimumSgd) : null;
    const cents = marketUsd !== null && rule && factor !== null && floor !== null
      ? suggestedCents(marketUsd, factor, rule.multiplier, floor) : null;
    const suggestedSgd = cents === null ? null : `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
    return { finish, marketUsd, suggestedSgd, ruleName: rule?.name ?? null, sourceVariant: quote?.variant ?? null,
      ...(rule && floor === null ? { invalidMinimum: true } : {}) };
  });
}

export function starterSellingRules(): SellingRule[] {
  // First match wins. Repeat the common floor in each more specific common rule.
  return [
    { name: "Playable common cold foil", rarity: "Common", finish: "coldFoil", playable: true, multiplier: 1.6, minimumSgd: 0.5 },
    { name: "Playable legendary", rarity: "Legendary", finish: null, playable: true, multiplier: 1.6, minimumSgd: 0 },
    { name: "Playable cold foil", rarity: null, finish: "coldFoil", playable: true, multiplier: 1.6, minimumSgd: 0 },
    { name: "Playable common", rarity: "Common", finish: null, playable: true, multiplier: 1.4, minimumSgd: 0.5 },
    { name: "Common cold foil", rarity: "Common", finish: "coldFoil", playable: null, multiplier: 1.5, minimumSgd: 0.5 },
    { name: "Legendary", rarity: "Legendary", finish: null, playable: null, multiplier: 1.5, minimumSgd: 0 },
    { name: "Cold foil", rarity: null, finish: "coldFoil", playable: null, multiplier: 1.5, minimumSgd: 0 },
    { name: "Playable", rarity: null, finish: null, playable: true, multiplier: 1.4, minimumSgd: 0 },
    { name: "Common floor", rarity: "Common", finish: null, playable: null, multiplier: 1, minimumSgd: 0.5 },
  ];
}
