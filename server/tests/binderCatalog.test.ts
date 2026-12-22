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
  expect(matchBinder([horse, unreadable, horse, unknown, uncertain], catalog)).toMatchObject([
    { detection: horse, candidates: [hero], confident: true },
    { detection: unreadable, candidates: [], confident: false },
    { detection: horse, candidates: [hero], confident: true },
    { detection: unknown, candidates: [], confident: false },
    { detection: uncertain, candidates: [hero], confident: true },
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
  expect(results[0]).toMatchObject({ detection: full, candidates: [dragon, earlyPromo, reprint], confident: false });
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

it("includes recent same-name variants without overriding evidence or confirming by recency", () => {
  const older = Array.from({ length: 8 }, (_, i) =>
    printing(i + 1, "Mother Gothel", "Version " + i, String(i + 1), "90/204"));
  const regular = printing(3064, "Mother Gothel", "Evil as Ever", "13", "93/207");
  const epic = printing(3185, "Mother Gothel", "Evil as Ever", "13", "214/207");
  const [bare, set, title] = matchBinder([
    pocket("Mother Gothel"), pocket("Mother Gothel", "", "1"), pocket("Mother Gothel", "Evil as Ever"),
  ], [...older, epic, regular]);
  expect(bare.candidates).toHaveLength(10);
  expect(bare.candidates.slice(0, 2)).toEqual([regular, epic]);
  expect(set.candidates[0]).toEqual(older[0]);
  expect(title.candidates).toEqual([regular, epic]);
  expect([bare, set, title].every(result => !result.confident)).toBe(true);
});

const bo = { ...printing(2728, "Bo Peep", "Caring Shepherd", "12", "13/204 • EN • 12"),
  inkCost: 3, strength: 2, willpower: 3, abilities: "SOMEBODY DO SOMETHING! Your characters named Woody gain Bodyguard." };
const bullseye = { ...printing(2732, "Bullseye", "Loyal Horse", "12", "17/204 • EN • 12"),
  inkCost: 3, strength: 4, willpower: 3, abilities: "LET’S RIDE" };

it("selects the only Bullseye and corrects Bo Peep’s subtitle even when the model flags uncertainty", () => {
  const [horse, shepherd, nameOnly] = matchBinder([
    { ...pocket("Bullseye", "Loyal Horse"), uncertain: true },
    { ...pocket("Bo Peep", "Steel Shepherd"), uncertain: true },
    pocket("Bo Peep"),
  ], [bo, bullseye]);
  expect(horse).toMatchObject({ candidates: [bullseye], confident: true,
    match: { reason: "title", matched: ["Name", "Subtitle"], conflicts: [] } });
  expect(shepherd).toMatchObject({ candidates: [bo], confident: true,
    match: { reason: "name", matched: ["Name"], conflicts: ["Subtitle"] } });
  expect(nameOnly).toMatchObject({ candidates: [bo], confident: true, match: { reason: "name" } });
});

it("holds a unique name or title for review when a visible identifier or stat contradicts it", () => {
  const results = matchBinder([
    pocket("Bo Peep", "Steel Shepherd", "11"),
    pocket("Bullseye", "Loyal Horse", "12", "13"),
    { ...pocket("Bullseye", "Loyal Horse"), inkCost: 4, strength: 3, willpower: 6 },
  ], [bo, bullseye]);
  expect(results.map(r => r.match.conflicts)).toEqual([
    ["Subtitle", "Set"], ["Collector number"], ["Ink cost", "Strength", "Willpower"],
  ]);
  expect(results.every(r => !r.confident && r.match.reason === "conflict")).toBe(true);
});

it("uses corroborating card details to resolve a misread name and subtitle, never a fuzzy name alone", () => {
  const child = { ...printing(1, "Gosalyn Mallard", "Curious Child", "11", "149/204 • EN • 11"),
    inkCost: 3, strength: 1, willpower: 3, abilities: "KEEN GEAR" };
  const quack = { ...printing(2, "Gosalyn Mallard", "The Quiverwing Quack", "12", "1/204 • EN • 12"),
    inkCost: 2, strength: 2, willpower: 3, abilities: "HEROIC INTERVENTION When you play this character" };
  const read = { ...pocket("Goslyn Mallard", "The Quarreling Duck"), uncertain: true };
  const [bare, footer, stats, ability, weak, clash] = matchBinder([
    read,
    { ...read, setCode: "12", number: "1" },
    { ...read, inkCost: 2, strength: 2, willpower: 3 },
    { ...read, setCode: "12", ability: "Heroic intervention!" },
    { ...read, inkCost: 2 },
    { ...read, setCode: "11", number: "1", strength: 2 },
  ], [child, quack]);
  expect(bare.candidates).toHaveLength(2);
  expect([bare, weak, clash].every(r => !r.confident)).toBe(true);
  expect(footer).toMatchObject({ confident: true, match: { reason: "number" } });
  expect(stats).toMatchObject({ confident: true, match: { reason: "details", matched: ["Ink cost", "Strength", "Willpower"] } });
  expect(ability).toMatchObject({ confident: true, match: { reason: "details", matched: ["Set", "Ability"] } });
  for (const result of [stats, ability, footer]) expect(result.candidates[0]).toEqual(quack);
});

it("does not treat shared Ariel stats as evidence of a particular printing", () => {
  const regular = { ...printing(2733, "Ariel", "Curious Traveler", "12", "18/204 • EN • 12"),
    inkCost: 4, strength: 3, willpower: 3, abilities: "FAMILIAR GROUND Whenever this character quests" };
  const promo = { ...regular, id: "other", externalId: 2958, cardNumber: "43/P3 • EN • 12" };
  const read = { ...pocket("Ariel", "Curious Traveler", "12"), uncertain: true,
    inkCost: 4, strength: 3, willpower: 3, ability: "Familiar Ground" };
  const [both, missing, numbered] = matchBinder([
    read, { ...read, subtitle: "" }, { ...read, number: "43" },
  ], [regular, promo]);
  for (const result of [both, missing]) expect(result).toMatchObject({ confident: false, match: { reason: "ambiguous" } });
  expect(numbered).toMatchObject({ confident: true, match: { reason: "number" } });
  expect(numbered.candidates[0]).toEqual(promo);
  const sparse = printing(2958, "Ariel", "Curious Traveler", "12", "43/P3 • EN • 12");
  const [incomplete] = matchBinder([{ ...read, subtitle: "Curious Travelar" }], [regular, sparse]);
  expect(incomplete.confident).toBe(false);
});
