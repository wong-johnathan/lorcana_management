import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { LorcanaCard } from "../src/services/cardSync.js";
import { catalogFamilies } from "../src/services/playableFamilies.js";
import { matchPlayableList, playableCatalog } from "../src/services/playableList.js";

const card = (externalId: number, playableFamily: string, name: string, subtitle = "") =>
  ({ id: String(externalId), externalId, playableFamily, name, subtitle });

const cards = [
  card(-200, "snow", "Elsa", "Snow Queen (Event)"),
  card(8, "snow", "Elsa", "Snow Queen"),
  card(4, "snow", "Elsa", "Snow Queen"),
  card(5, "ice", "Elsa", "Spirit of Winter"),
  card(6, "song", "Let It Go"),
  card(10, "teka", "Te Kā", "The Burning One"),
  card(11, "puppies", "99 Puppies"),
  card(12, "town", "4*Town", "Hottest Band of the Year"),
  card(13, "song2", "Can't Hold It Back Anymore"),
];
const catalog = playableCatalog(cards);

it("groups printings with stable representative titles and distinct aliases", () => {
  expect(playableCatalog([...cards].reverse())).toEqual(catalog);
  expect(catalog.get("snow")).toEqual({
    id: "4", title: "Elsa - Snow Queen", printings: 3, aliases: ["Elsa - Snow Queen", "Elsa - Snow Queen (Event)"],
  });
});

it("matches pasted lists with optional quantities, flexible punctuation and duplicate printings", () => {
  const text = [
    " 4x Elsa — Snow Queen  ", "2 X ELSA – snow queen (Event)", "", "1   let it go",
    "4×Te Ka - The Burning One", "Can’t Hold It Back Anymore!", "99 Puppies", "2 99 Puppies",
    "4*Town - Hottest Band Of The Year", "4x4*Town - Hottest Band of the Year",
  ].join("\r\n");
  expect(matchPlayableList(text, catalog)).toEqual({
    families: ["snow", "song", "teka", "song2", "puppies", "town"], duplicates: 3, issues: [],
  });
});

it("does not silently choose incomplete, misspelled, or zero-quantity titles", () => {
  const text = " \n 4 Elsa \n3 Elsa - Snow Quen\r\n\nTe Kā\rMissing Card\n0 Let It Go";
  expect(matchPlayableList(text, catalog)).toEqual({
    families: [], duplicates: 0,
    issues: [
      { line: 2, input: "4 Elsa", reason: "ambiguous", suggestions: ["Elsa - Snow Queen", "Elsa - Spirit of Winter"] },
      { line: 3, input: "3 Elsa - Snow Quen", reason: "unknown", suggestions: ["Elsa - Snow Queen"] },
      { line: 5, input: "Te Kā", reason: "unknown", suggestions: ["Te Kā - The Burning One"] },
      { line: 6, input: "Missing Card", reason: "unknown", suggestions: [] },
      { line: 7, input: "0 Let It Go", reason: "unknown", suggestions: [] },
    ],
  });
});

it("preserves ambiguity if normalized full titles map to distinct families", () => {
  const collision = playableCatalog([card(1, "a", "Go-Go"), card(2, "b", "Go Go")]);
  const result = matchPlayableList("4 go go", collision);
  expect(result.families).toEqual([]);
  expect(result.issues[0]).toMatchObject({ reason: "ambiguous", suggestions: ["Go-Go", "Go Go"] });
});

it("bounds suggestion work while still matching later rows and reporting all line numbers", () => {
  const text = Array.from({ length: 20 }, (_, i) => "missing" + i).join("\n");
  const result = matchPlayableList(text + "\nElsa - Snow Quen\nLet It Go", catalog);
  expect(result.issues).toHaveLength(21);
  expect(result.issues[20]).toMatchObject({ line: 21, suggestions: [] });
  expect(result.families).toEqual(["song"]);
  expect(matchPlayableList("x".repeat(256), catalog).issues[0].suggestions).toEqual([]);
});

it("round-trips every bundled printing in the inventory decklist export format", () => {
  const source: LorcanaCard[] = JSON.parse(readFileSync("data/allCards.json", "utf8")).cards;
  const families = catalogFamilies(source);
  const rows = source.map(c => card(c.id, families.get(c.id)!, c.name!, c.version));
  const text = rows.map(row => "1 " + [row.name, row.subtitle].filter(Boolean).join(" - ")).join("\n");
  const expected = [...new Set(rows.map(row => row.playableFamily))];
  expect(matchPlayableList(text, playableCatalog(rows))).toEqual({
    families: expected, duplicates: rows.length - expected.length, issues: [],
  });
});
