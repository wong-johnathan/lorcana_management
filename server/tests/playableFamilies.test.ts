import { it, expect } from "vitest";
import { catalogFamilies, familyTitle } from "../src/services/playableFamilies.js";
import { readFileSync } from "node:fs";

it("combines reprints, art, premium editions and promos across linked titles", () => {
  const families = catalogFamilies([
    { id: 5, name: "Special", reprintOfId: 4, epicId: 6, iconicId: 7 },
    { id: 3, name: "Promo", baseId: 1, variantIds: [4] },
    { id: 1, name: "Elsa", version: "Snow Queen", enchantedId: 2 },
    { id: 2, name: "Enchanted" }, { id: 4, name: "Art" },
    { id: 6, name: "Epic" }, { id: 7, name: "Iconic" },
    { id: 8, name: "Elsa", version: "Other" },
    { id: 9, name: "Elsa", version: "Snow Queen" },
  ]);
  expect(new Set([1,2,3,4,5,6,7,9].map(id => families.get(id))).size).toBe(1);
  expect(families.get(8)).not.toBe(families.get(1));
});

it("matches bundled variants, cross-set reprints, renamed promos and supplemental event labels", () => {
  const families = catalogFamilies(JSON.parse(readFileSync("data/allCards.json", "utf8")).cards);
  for (const ids of [[436,437,438,439,440,1702], [115,659,1191], [1433,1589,1663]]) {
    expect(families.get(ids[0])).toBeTruthy();
    expect(new Set(ids.map(id => families.get(id))).size).toBe(1);
  }
  expect(familyTitle(-1,"Character","Mickey Mouse - True Friend (Puzzle Promo)",""))
    .toBe(familyTitle(1,"Character","Mickey Mouse","True Friend"));
});
