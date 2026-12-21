import { expect, it } from "vitest";
import { matchBinder, type BinderCard } from "../src/services/binderCatalog.js";
import type { BinderDetection } from "../src/services/binderVision.js";

function printing(externalId: number, name: string, subtitle: string, setCode: string, cardNumber: string): BinderCard {
  return {
    id: String(externalId), externalId, name, subtitle, setCode, cardNumber,
    setName: "", rarity: "", foilTypes: [], imageUrl: "", prices: [],
  };
}

function pocket(name: string, subtitle = "", setCode = "", number = ""): BinderDetection {
  return { name, subtitle, setCode, number, uncertain: false };
}

const dragon = printing(113, "Maleficent", "Monstrous Dragon", "1", "113/204 • EN • 1");
const reprint = printing(2044, "Maleficent", "Monstrous Dragon", "9", "108/204 • EN • 9");
const earlyPromo = printing(663, "Maleficent", "Monstrous Dragon", "1", "1 TFC • EN • 5/P1");
const hiroA = printing(1661, "Hiro Hamada", "Armor Designer", "7", "24A/P2 • EN • 7");
const hiroB = printing(1662, "Hiro Hamada", "Armor Designer", "7", "24B/P2 • EN • 7");
const hero = printing(775, "Pegasus", "Gift for Hercules", "4", "84/204 • EN • 4");
const catalog = [reprint, hiroB, earlyPromo, hero, hiroA, dragon];

it("preserves duplicates, positions and unknown pockets for the review step", () => {
  const horse = pocket("PEGASUS — Gift for Hercules!");
  const unreadable = pocket("", "", "4", "84");
  const unknown = pocket("Not in the catalog");
  const uncertain = { ...horse, uncertain: true };
  expect(matchBinder([horse, unreadable, horse, unknown, uncertain], catalog)).toEqual([
    { detection: horse, candidates: [hero], confident: true },
    { detection: unreadable, candidates: [], confident: false },
    { detection: horse, candidates: [hero], confident: true },
    { detection: unknown, candidates: [], confident: false },
    { detection: uncertain, candidates: [hero], confident: false },
  ]);
});

it("orders tied printings consistently and uses readable identifiers to disambiguate reprints", () => {
  const full = pocket("Maleficent", "Monstrous Dragon");
  const results = matchBinder([
    full,
    { ...full, setCode: "09", number: "108" },
    { ...full, setCode: "P1", number: "05" },
    { ...full, setCode: "1", number: "108" },
  ], catalog);
  expect(results[0]).toEqual({ detection: full, candidates: [dragon, earlyPromo, reprint], confident: false });
  expect(results.map(row => row.candidates[0])).toEqual([dragon, reprint, earlyPromo, reprint]);
  expect(results.map(row => row.confident)).toEqual([false, true, true, false]);
  expect(matchBinder([full], [...catalog].reverse())[0]).toEqual(results[0]);
});

it("distinguishes promo suffixes and requires agreement with any visible series", () => {
  const results = matchBinder([
    pocket("Hiro Hamada", "Armor Designer", "P2", "24"),
    pocket("Hiro Hamada", "Armor Designer", "P2", "24B"),
    pocket("Hiro Hamada", "Armor Designer", "7", "24a/P2"),
    pocket("Hiro Hamada", "Armor Designer", "P3", "24B"),
  ], catalog);
  expect(results.map(row => row.candidates[0])).toEqual([hiroA, hiroB, hiroA, hiroB]);
  expect(results.map(row => row.confident)).toEqual([false, true, true, false]);
});

it("suggests minor OCR errors and partial names for manual review only", () => {
  const results = matchBinder([
    pocket("Pegasus"),
    pocket("Pegasus", "Gift for Hercu1es"),
    pocket("Pegasus", "Gift for Herculs"),
    pocket("Pegasus", "Gift for Herculles"),
    pocket("Pegasus", "Gift for Hercules", "4", "85"),
  ], [...catalog, printing(774, "Pegasus", "Cloud Racer", "4", "83/204 • EN • 4")]);
  expect(results[0].candidates).toHaveLength(2);
  for (const result of results.slice(1)) expect(result.candidates).toEqual([hero]);
  expect(results.every(row => !row.confident)).toBe(true);
});

it("limits suggestions, preferring canonical cards to supplemental promos when hints tie", () => {
  const many = Array.from({ length: 10 }, (_, id) => printing(id - 1, "A Whole New World", "", "1", ""));
  const [result] = matchBinder([pocket("A Whole New World")], many);
  expect(result.candidates.map(card => card.externalId)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(result.confident).toBe(false);
});
