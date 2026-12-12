import { expect, it } from "vitest";
import { sellingPriceRows, starterSellingRules } from "../utils/sellingPrices";
import type { CardPrice } from "../types";

const quote = (variant: string, marketPrice: number | null): CardPrice => ({ variant, marketPrice } as CardPrice);
const card = { rarity: "Common", foilTypes: ["None", "Silver", "Lava"], prices: [quote("Foil", 2), quote("Normal", 0.12), quote("Holofoil", null)] };
const settings = { currencyMode: "direct" as const, fxRate: null, rules: starterSellingRules() };

it("pairs a suggestion with the same finish's USD quote and never borrows one for a missing finish", () => {
  expect(sellingPriceRows(card, settings, true)).toEqual([
    { finish: "normal", marketUsd: 0.12, suggestedSgd: "0.50", ruleName: "Playable common", sourceVariant: "Normal" },
    { finish: "coldFoil", marketUsd: 2, suggestedSgd: "3.20", ruleName: "Playable common cold foil", sourceVariant: "Foil" },
    { finish: "holofoil", marketUsd: null, suggestedSgd: null, ruleName: "Playable common", sourceVariant: "Holofoil" },
  ]);
  expect(sellingPriceRows({ ...card, foilTypes: ["Lava"], prices: [quote("Foil", 25)] }, settings, false)).toEqual([
    { finish: "holofoil", marketUsd: null, suggestedSgd: null, ruleName: "Common floor", sourceVariant: null },
  ]);
});

it("uses the first matching rule, FX first only when requested, and leaves unconfigured cards unpriced", () => {
  const next = { ...card, rarity: "RARE", foilTypes: ["None"], prices: [quote("normal", 10)] };
  const exact = { name: "Rare", rarity: "Rare", finish: "normal" as const, playable: false, multiplier: 2, minimumSgd: 0 };
  const wildcard = { ...exact, name: "Any", rarity: null, finish: null, playable: null, multiplier: 4 };
  expect(sellingPriceRows(next, { currencyMode: "fx", fxRate: 1.23, rules: [exact, wildcard] }, false)[0]).toMatchObject({ marketUsd: 10, suggestedSgd: "24.60", ruleName: "Rare" });
  expect(sellingPriceRows(next, { ...settings, rules: [wildcard, exact] }, false)[0]).toMatchObject({ marketUsd: 10, suggestedSgd: "40.00", ruleName: "Any" });
  expect(sellingPriceRows(next, { ...settings, rules: [exact] }, true)[0]).toMatchObject({ marketUsd: 10, suggestedSgd: null, ruleName: null });
});

it("treats Legendary OR cold foil as one premium and applies no price to missing quotes even with a floor", () => {
  const legendary = { ...card, rarity: "Legendary", prices: [quote("Normal", 2), quote("Cold Foil", 2), quote("Holofoil", 0)] };
  expect(sellingPriceRows(legendary, settings, true).map(row => row.suggestedSgd)).toEqual(["3.20", "3.20", "0.00"]);
  expect(sellingPriceRows(legendary, settings, false).map(row => row.suggestedSgd)).toEqual(["3.00", "3.00", "0.00"]);
  expect(sellingPriceRows({ ...card, prices: [quote("Cold Foil", 0.12)] }, settings, false)[1].suggestedSgd).toBe("0.50");
  expect(sellingPriceRows({ ...card, prices: [] }, settings, false).map(row => row.suggestedSgd)).toEqual([null, null, null]);
});

it("prefers the explicit finish label over a generic alias even if the explicit quote is missing", () => {
  const prices = [quote("Foil", 8), quote("Cold Foil", null)];
  expect(sellingPriceRows({ ...card, prices }, settings, false)[1]).toMatchObject({ marketUsd: null, suggestedSgd: null });
});

it.each([
  { usd: 0.35, multiplier: 1.5, fxRate: null, expected: "0.53" },
  { usd: 0.1, multiplier: 1.5, fxRate: 1.7, expected: "0.26" },
  { usd: 0.21, multiplier: 1.25, fxRate: 1.333333, expected: "0.35" },
  { usd: 3.5e-7, multiplier: 1000, fxRate: 1000, expected: "0.35" },
])("rounds once to exact SGD cents for $usd × $multiplier at FX $fxRate", ({ usd, multiplier, fxRate, expected }) => {
  const priceCard = { ...card, prices: [quote("Normal", usd)] };
  const rule = { ...settings.rules.at(-1)!, minimumSgd: 0, multiplier };
  expect(sellingPriceRows(priceCard, { currencyMode: fxRate === null ? "direct" : "fx", fxRate, rules: [rule] }, false)[0].suggestedSgd).toBe(expected);
});

it("rejects a fractional minimum instead of rounding it or falling through", () => {
  const rule = { ...settings.rules.at(-1)!, minimumSgd: 1.005 };
  expect(sellingPriceRows(card, { ...settings, rules: [rule, ...settings.rules] }, false)[0]).toMatchObject({ suggestedSgd: null, invalidMinimum: true });
});
