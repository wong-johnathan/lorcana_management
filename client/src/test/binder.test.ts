import { expect, it } from "vitest";
import { exportCsv, groupPhotos, priceRow, printingChoices, scanLabel, selectCard, type Photo } from "../pages/binder/review";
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
const promo: BinderCard = {
  ...card(2451, "Pegasus", "Gift for Hercules", "1/C2 • EN • 9"),
  foilTypes: ["Tempest"],
  prices: [{ ...pegasus.prices[0], variant: "Holofoil", marketPrice: 79.16 }],
};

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

const shepherd = card(2728, "Bo Peep", "Caring Shepherd", "13/204 • EN • 12");
const corrected: Pocket = {
  confident: true, candidates: [shepherd],
  detection: { name: "Bo Peep", subtitle: "Steel Shepherd", setCode: "", number: "", uncertain: true,
    inkCost: 3, strength: 2, willpower: 3, ability: "Somebody do something!" },
  match: { reason: "name", matched: ["Name", "Ink cost", "Strength", "Willpower", "Ability"], conflicts: ["Subtitle"] },
};

it("uses the catalog title for corrected matches, retaining original readings across photos", () => {
  const [row] = groupPhotos([page("one", corrected)]);
  expect(scanLabel(row)).toBe("Matched by name");
  expect(row).toMatchObject({ title: "Bo Peep – Caring Shepherd", card: shepherd, previews: [] });
  expect(exportCsv([row])).toContain('"Bo Peep – Caring Shepherd","13/204 • EN • 12"');
  const [exact] = copies(1, shepherd);
  exact.match = { reason: "title", matched: ["Name", "Subtitle"], conflicts: [] };
  const [group] = groupPhotos([page("one", corrected), page("two", exact)]);
  expect(group.scans.map(s => s.detection)).toEqual([corrected.detection, exact.detection]);
  expect(scanLabel(group)).toBe("How these matched");
  expect(priceRow(group).cents).toBe(70n);
  expect(scanLabel(selectCard([group], shepherd, group, "coldFoil")[0])).toBe("How these matched");
  expect(scanLabel(selectCard([group], pegasus, group)[0])).toBe("Original scan");
});

it("offers only a provisional quote for an exact name with conflicting stats", () => {
  const conflict: Pocket = {
    ...corrected, confident: false, detection: { ...corrected.detection, strength: 0 },
    match: { reason: "conflict", matched: ["Name"], conflicts: ["Strength", "Subtitle"] },
  };
  const [row] = groupPhotos([page("one", conflict)]);
  expect(scanLabel(row)).toBe("Conflicting details");
  expect(priceRow(row)).toMatchObject({ alternatives: [shepherd], min: 35n, cents: null });
  expect(exportCsv([row])).not.toContain(shepherd.cardNumber);
  for (const match of [undefined, { reason: "ambiguous" as const, matched: ["Name"], conflicts: [] }]) {
    const [unresolved] = groupPhotos([page("one", { ...conflict, match })]);
    expect(unresolved.card).toBeUndefined();
    expect(unresolved.previews).toEqual([]);
  }
  const rows = groupPhotos([page("one", conflict), page("two", corrected)]);
  const [merged] = selectCard(rows, shepherd, rows[0]);
  expect(merged.scans.map(s => s.detection.strength)).toEqual([0, 2]);
  expect(scanLabel(merged)).toBe("Original scan");
  expect(priceRow(merged).cents).toBe(70n);
});

it("keeps a mixed group uncertain even when artwork favors a single printing", () => {
  const [known] = copies(1, pegasus);
  known.match = { reason: "number", matched: ["Name", "Collector number"], conflicts: [] };
  const [pending] = copies(1, pegasus, reprint);
  pending.match = { reason: "ambiguous", matched: ["Name", "Subtitle"], conflicts: [] };
  const [row] = groupPhotos([page("one", known, { ...pending, visualIds: [pegasus.id] })]);
  expect(scanLabel(row)).toBe("Printing uncertain");
  expect(row.previews).toEqual([pegasus]);
  expect(priceRow(row).cents).toBeNull();
});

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
  expect(mixed[0].previews).toEqual([reprint]);
  expect(priceRow(mixed[0]).cents).toBeNull();

  const action = card(1, "A Whole New World", "", "195/204 • EN • 1");
  const [row] = groupPhotos([page("one", ...copies(2, action, { ...action, id: "2" }))]);
  expect(row.quantity).toBe("2");

  const [partial] = copies(1, pegasus, reprint);
  partial.detection.subtitle = "";
  expect(groupPhotos([page("two", partial, partial)])).toHaveLength(2);
});

it("prioritizes consistent artwork across photos without exporting a suggested printing or price", () => {
  const [pocket] = copies(1, pegasus, promo);
  const [row] = groupPhotos([
    page("one", { ...pocket, visualIds: [promo.id] }),
    page("two", ...copies(2, promo, pegasus).map(p => ({ ...p, visualIds: [promo.id] }))),
  ]);
  expect(row.card).toBeUndefined();
  expect(row).toMatchObject({ previews: [promo], candidates: [promo, pegasus], quantity: "3" });
  expect(priceRow(row)).toMatchObject({
    alternatives: [promo], finishes: ["Holofoil"], cents: null,
    estimate: { market: "$79.16", min: 23748n, max: 23748n },
  });
  expect(exportCsv([row]).split("\r\n")[1]).toBe('"Pegasus – Gift for Hercules","","","3","1","","","","1, 2"');

  const [chosen] = selectCard([row], pegasus, row);
  expect(chosen.previews).toEqual([]);
  expect(priceRow(chosen)).toMatchObject({
    estimate: undefined, alternatives: [], market: 0.35, unit: "0.35", cents: 105n, min: 105n, max: 105n,
  });
  expect(exportCsv([chosen])).toContain('"84/204 • EN • 4","Normal","3","1","0.35","0.35","1.05","1, 2"');
});

it("keeps a tied pair of promos in the estimate across photos while offering all printings", () => {
  const other = { ...promo, id: "2455", prices: [{ ...promo.prices[0], marketPrice: 21.13 }] };
  const [pocket] = copies(1, pegasus, promo, other);
  const [row] = groupPhotos([
    page("one", { ...pocket, visualIds: [promo.id, other.id] }),
    page("two", { ...pocket, visualIds: [other.id, promo.id] }),
  ]);
  expect(row.candidates).toEqual([promo, other, pegasus]);
  expect(priceRow(row)).toMatchObject({
    alternatives: [promo, other], estimate: { market: "$21.13 – $79.16", min: 4226n, max: 15832n },
  });
});

it("keeps conflicting artwork or printing hints unresolved and scales both bounds after unit rounding", () => {
  const [pocket] = copies(1, promo, pegasus);
  for (const other of [{ ...pocket, visualIds: [pegasus.id] }, copies(1, pegasus)[0]]) {
    const [row] = groupPhotos([page("one", { ...pocket, visualIds: [promo.id] }), page("two", other)]);
    expect(row.card).toBeUndefined();
    expect(priceRow({ ...row, multiplier: "1.5" })).toMatchObject({
      alternatives: [promo, pegasus], finishes: ["Holofoil", "Normal", "Cold Foil"],
      estimate: { market: "$0.35 – $79.16", min: 106n, max: 23748n },
      cents: null, min: 106n, max: 23748n,
    });
    expect(priceRow({ ...row, quantity: "" })).toMatchObject({
      estimate: { market: "$0.35 – $79.16", min: null, max: null }, min: null, max: null,
    });
  }
});

it("estimates only full title matches and ignores visual hints for incomplete or misspelled titles", () => {
  const [pocket] = copies(1, pegasus, { ...promo, subtitle: "Other version" });
  const [exact] = groupPhotos([page("one", pocket)]);
  expect(exact.card).toBeUndefined();
  expect(exact.previews).toEqual([pegasus]);
  expect(priceRow(exact).estimate).toEqual({ market: "$0.35", min: 35n, max: 35n });
  for (const subtitle of ["", "Gift for Herculess"]) {
    const [row] = groupPhotos([page("one", {
      ...pocket, visualIds: [pegasus.id], detection: { ...pocket.detection, subtitle },
    })]);
    expect(printingChoices(row)).toEqual(pocket.candidates);
    expect(priceRow(row)).toMatchObject({ alternatives: [], estimate: undefined, min: null, max: null });
    expect(exportCsv([row])).not.toContain(pegasus.cardNumber);
    const [chosen] = selectCard([row], pegasus, row);
    expect(printingChoices(chosen)).toEqual([]);
    expect(priceRow(chosen).cents).toBe(35n);
  }
});

it("excludes absent quotes from ranges while retaining a genuine zero market price", () => {
  const missing = { ...pegasus, prices: [] };
  const zero = { ...reprint, prices: [{ ...reprint.prices[0], marketPrice: 0 }] };
  const [row] = groupPhotos([page("one", ...copies(1, missing, zero, promo))]);
  expect(priceRow(row)).toMatchObject({
    estimate: { market: "$0.00 – $79.16", min: 0n, max: 7916n }, cents: null, min: 0n, max: 7916n,
  });
  const [unpriced] = groupPhotos([page("one", ...copies(1, missing, {
    ...reprint, prices: [{ ...reprint.prices[0], marketPrice: null }],
  }))]);
  expect(priceRow(unpriced)).toMatchObject({ estimate: undefined, min: null, max: null });
  const [chosen] = selectCard([row], zero, row);
  expect(priceRow(chosen)).toMatchObject({ market: 0, unit: "0.00", cents: 0n, min: 0n, max: 0n });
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
