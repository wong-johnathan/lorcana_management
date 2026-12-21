import { expect, it } from "vitest";
import { exportCsv, groupPhotos, priceRow, selectCard, type Photo } from "../pages/binder/review";
import type { BinderCard, Pocket } from "../types/binder";

function card(externalId: number, name: string, subtitle: string, cardNumber: string): BinderCard {
  return {
    id: String(externalId), externalId, name, subtitle, cardNumber, setCode: cardNumber.split(" • ").at(-1)!,
    rarity: "Common", setName: "", imageUrl: "", foilTypes: ["None", "Silver"],
    prices: [{ variant: "Normal", marketPrice: 0.35, lowPrice: null, midPrice: null, highPrice: null, updatedAt: "" }],
  };
}

const pegasus = card(775, "Pegasus", "Gift for Hercules", "84/204 • EN • 4");
const reprint = card(2020, "Pegasus", "Gift for Hercules", "84/204 • EN • 9");

function copies(count: number, first: BinderCard, ...others: BinderCard[]): Pocket[] {
  const confident = !others.length;
  return Array.from({ length: count }, () => ({
    detection: { name: first.name, subtitle: first.subtitle, setCode: "", number: "", uncertain: !confident },
    candidates: [first, ...others], confident,
  }));
}

function page(id: string, ...pockets: Pocket[]): Photo {
  return { id, image: new Blob(), pockets };
}

it("groups 24 occupied pockets across three photos even when Pegasus candidates change order", () => {
  const rows = groupPhotos([
    page("one",
      ...copies(2, card(1892, "Jafar", "High Sultan of Lorcana", "32/P2 • EN • 8")),
      ...copies(4, card(2182, "Maleficent", "Monstrous Dragon", "4/P3 • EN • 9")),
      ...copies(1, pegasus, reprint)),
    page("two",
      ...copies(2, reprint, pegasus),
      ...copies(7, card(2444, "Daisy Duck", "Paranormal Investigator", "23/P3 • EN • 10"))),
    page("three", ...copies(8, card(1661, "Hiro Hamada", "Armor Designer", "24A/P2 • EN • 7"))),
  ]);
  expect(rows.map(row => row.quantity)).toEqual(["2", "4", "3", "7", "8"]);
  expect(rows[2]).toMatchObject({ pages: [0, 1], candidates: [pegasus, reprint] });
  expect(rows[2].card).toBeUndefined();
  expect(priceRow(rows[2]).cents).toBeNull();
  const chosen = selectCard(rows, reprint, rows[2]);
  expect(chosen[2]).toMatchObject({ card: reprint, quantity: "3", pages: [0, 1] });
  expect(priceRow(chosen[2]).cents).toBe(105n);
});

it("combines readable and unreadable copies of a single title and holds the price for review", () => {
  const mixed = groupPhotos([page("one", ...copies(1, pegasus, reprint)), page("two", ...copies(2, reprint))]);
  expect(mixed).toHaveLength(1);
  expect(mixed[0]).toMatchObject({ title: "Pegasus – Gift for Hercules", quantity: "3", pages: [0, 1] });
  expect(priceRow(mixed[0]).cents).toBeNull();

  const action = card(1, "A Whole New World", "", "195/204 • EN • 1");
  const [row] = groupPhotos([page("one", ...copies(2, action, { ...action, id: "2" }))]);
  expect(row.quantity).toBe("2");

  const [partial] = copies(1, pegasus, reprint);
  partial.detection.subtitle = "";
  expect(groupPhotos([page("two", partial, partial)])).toHaveLength(2);
});

it("merges an explicit choice only into the same printing and finish, keeping its multiplier", () => {
  const rows = groupPhotos([
    page("one", ...copies(2, pegasus, reprint)),
    page("two", ...copies(1, pegasus), ...copies(1, reprint)),
  ]);
  rows[1].multiplier = "1.5";
  const merged = selectCard(rows, pegasus, rows[0]);
  expect(merged).toMatchObject([
    { card: pegasus, pages: [0, 1], quantity: "3", multiplier: "1.5" },
    { card: reprint, pages: [1], quantity: "1" },
  ]);
  const withFoil = selectCard(merged, pegasus, undefined, "coldFoil");
  expect(withFoil).toHaveLength(3);
  expect(priceRow(withFoil[2])).toMatchObject({ market: null, unit: null, cents: null });
});

it("rounds each multiplied market price to cents before multiplying by the edited quantity", () => {
  const [row] = groupPhotos([page("one", ...copies(1, pegasus))]);
  const edited = { ...row, quantity: "3", multiplier: "1.5" };
  expect(priceRow(edited)).toMatchObject({ market: 0.35, unit: "0.53", cents: 159n });
  expect(priceRow({ ...edited, multiplier: "0" }).cents).toBe(0n);
  expect(exportCsv([edited])).toContain('"3","1.5","0.35","0.53","1.59","1"');
});

it("excludes invalid quantities and multipliers from totals", () => {
  const [row] = groupPhotos([page("one", ...copies(1, pegasus))]);
  for (const quantity of ["", "0", "1.1", "-1", "10000", "NaN"]) {
    expect(priceRow({ ...row, quantity })).toMatchObject({ valid: false, validQuantity: false, cents: null });
  }
  for (const multiplier of [" ", "-1", "1001", "Infinity", "bad"]) {
    expect(priceRow({ ...row, multiplier })).toMatchObject({ valid: false, unit: null, cents: null });
  }
});

it("escapes formula prefixes and embedded quotes from photo text in CSV", () => {
  const [row] = groupPhotos([page("one", ...copies(1, pegasus, reprint))]);
  for (const prefix of ["=", "+", "-", "@"]) {
    const csv = exportCsv([{ ...row, title: '  ' + prefix + 'SUM("x",1)' }]);
    expect(csv.split("\r\n")[1]).toBe(`"'  ${prefix}SUM(""x"",1)","","","1","1","","","","1"`);
  }
});
