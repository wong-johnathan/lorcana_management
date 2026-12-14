import request from "supertest";
import { beforeEach, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { signToken } from "../src/middleware/auth.js";
import { prismaMock as db, resetPrismaMock } from "./prismaMock";

const app = createApp();
const base = "/api/selling-prices/playable";
const call = (method: "post" | "put" | "get", userId = "alice") =>
  request(app)[method](base + (method === "get" ? "/export" : "/import"))
    .set("Authorization", `Bearer ${signToken({ userId, username: userId })}`);
const cards = [
  { id: "original", externalId: 41, playableFamily: "snow", name: "Elsa", subtitle: "Snow Queen" },
  { id: "reprint", externalId: 1989, playableFamily: "snow", name: "Elsa", subtitle: "Snow Queen" },
  { id: "other", externalId: 42, playableFamily: "ice", name: "Elsa", subtitle: "Spirit of Winter" },
  { id: "song", externalId: 195, playableFamily: "song", name: "A Whole New World", subtitle: "" },
];
const title = "Elsa - Snow Queen";
const song = "A Whole New World";
const replace = { text: `4x ${song}\nElsa - Spirit of Winter`, mode: "replace" };

// Start with legacy tags on two printings of one family, plus an unrelated Elsa.
let tags: { userId: string; cardId: string }[];
beforeEach(() => {
  resetPrismaMock();
  tags = ["original", "reprint", "other"].map(cardId => ({ userId: "alice", cardId }));
  tags.push({ userId: "bob", cardId: "reprint" });
  const cardFor = (tag: { cardId: string }) => cards.find(card => card.id === tag.cardId)!;
  db.user.findUnique.mockResolvedValue({ disabledAt: null });
  db.card.findMany.mockImplementation(async ({ where }) =>
    cards.filter(card => !where?.playableFamily || where.playableFamily.in.includes(card.playableFamily)));
  db.userPlayableCard.findMany.mockImplementation(async ({ where }) =>
    tags.filter(tag => tag.userId === where.userId).map(tag => ({ card: cardFor(tag) })));
  db.userPlayableCard.createMany.mockImplementation(async ({ data }) => { tags.push(...data); });
  db.userPlayableCard.deleteMany.mockImplementation(async ({ where }) => {
    tags = tags.filter(tag => tag.userId !== where.userId || !where.card.playableFamily.in.includes(cardFor(tag).playableFamily));
  });
});

function expectNoChanges() {
  expect(db.userPlayableCard.createMany).not.toHaveBeenCalled();
  expect(db.userPlayableCard.deleteMany).not.toHaveBeenCalled();
}

it("restricts preview, apply and export to active members", async () => {
  db.user.findUnique.mockResolvedValue({ disabledAt: new Date() });
  for (const method of ["get", "post", "put"] as const) {
    await request(app)[method](base + (method === "get" ? "/export" : "/import")).expect(401);
    await call(method).expect(403);
  }
  expect(db.card.findMany).not.toHaveBeenCalled();
  expectNoChanges();
});

it("rejects invalid input and missing revisions before writing any stars", async () => {
  for (const text of [null, 1, " \n ", "a\0b", "a".repeat(257), "a\n".repeat(5001), ("é".repeat(200) + "\n").repeat(700)]) {
    await call("post").send({ text, mode: "add" }).expect(400);
  }
  await call("post").send({ text: title, mode: "clear" }).expect(400);
  await call("put").send({ text: song, mode: "add" }).expect(400);
  expectNoChanges();
});

it("previews duplicates and unclear names without guessing or applying partial changes", async () => {
  const list = { mode: "add", text: `4 ${title}\n${title}\n${song}\nElsa\nA Whole New Worl` };
  const { body } = await call("post").send(list).expect("Cache-Control", "private, no-store").expect(200);
  expect(body.duplicates).toBe(1);
  expect(body.matches).toEqual(expect.arrayContaining([
    { title, printings: 2, starred: true }, { title: song, printings: 1, starred: false },
  ]));
  expect(body.issues).toMatchObject([
    { line: 4, reason: "ambiguous", suggestions: expect.arrayContaining([title]) },
    { line: 5, reason: "unknown", suggestions: expect.arrayContaining([song]) },
  ]);
  await call("put").send({ ...list, revision: body.revision }).expect(400);
  expectNoChanges();
});

it("adds only new families, ignoring quantities and any userId supplied in the body", async () => {
  const list = { mode: "add", text: `4 ${title}\n2x ${song}\n${song}`, userId: "bob" };
  const { body } = await call("post").send(list).expect(200);
  expectNoChanges();
  const saved = await call("put").send({ ...list, revision: body.revision }).expect(200);
  expect(saved.body.playableFamilyCount).toBe(3);
  expect(saved.body.playableCardIds.sort()).toEqual(["original", "other", "reprint", "song"]);
  expect(db.userPlayableCard.createMany).toHaveBeenCalledWith(expect.objectContaining({
    data: [{ userId: "alice", cardId: "song" }],
  }));
  expect(db.userPlayableCard.deleteMany).not.toHaveBeenCalled();
});

it("removes all printings of listed families without affecting another user or version", async () => {
  const list = { mode: "remove", text: `${title}\n${song}` };
  const { body } = await call("post").send(list).expect(200);
  await call("put").send({ ...list, revision: body.revision })
    .expect(200, { playableFamilyCount: 1, playableCardIds: ["other"] });
  expect(tags).toContainEqual({ userId: "bob", cardId: "reprint" });
  expect(db.userPlayableCard.createMany).not.toHaveBeenCalled();
});

it("requires explicit replacement confirmation and applies the reviewed changes under a transaction", async () => {
  const { body } = await call("post").send(replace).expect(200);
  expect(body.removed).toEqual([{ title, printings: 2 }]);
  const apply = { ...replace, revision: body.revision };
  await call("put").send(apply).expect(400);
  expectNoChanges();
  db.$transaction.mockClear();
  await call("put").send({ ...apply, confirmReplace: true }).expect(200)
    .expect(res => expect(res.body.playableCardIds.sort()).toEqual(["other", "song"]));
  expect(db.$transaction).toHaveBeenCalledTimes(1);
  expect(db.$queryRaw).toHaveBeenCalled();
  expect(tags).toContainEqual({ userId: "bob", cardId: "reprint" });
  expect(db.userSellingPriceSettings.upsert).not.toHaveBeenCalled();
  expect(db.inventoryEntry.deleteMany).not.toHaveBeenCalled();
  expect(db.inventoryEntry.upsert).not.toHaveBeenCalled();
});

it("cannot replace everything with an unrecognized list, even with confirmation", async () => {
  const list = { mode: "replace", text: "Unknown title" };
  const { body } = await call("post").send(list).expect(200);
  expect(body.matches).toHaveLength(0);
  await call("put").send({ ...list, revision: body.revision, confirmReplace: true }).expect(400);
  expectNoChanges();
});

it("rejects stale replacements even if the number of stars is unchanged", async () => {
  const { body } = await call("post").send(replace).expect(200);
  tags = tags.filter(tag => tag.cardId !== "other");
  tags.push({ userId: "alice", cardId: "song" });
  await call("put").send({ ...replace, revision: body.revision, confirmReplace: true }).expect(409);
  expectNoChanges();
});

it("exports one copy per starred family for the caller and accepts the list back", async () => {
  const { body } = await call("get").query({ userId: "bob" }).expect("Cache-Control", "private, no-store").expect(200);
  expect(body.text.trim().split("\n").sort()).toEqual([`1 ${title}`, "1 Elsa - Spirit of Winter"]);
  const preview = await call("post").send({ text: body.text, mode: "replace" }).expect(200);
  expect(preview.body).toMatchObject({ duplicates: 0, issues: [], removed: [] });
  expect(preview.body.matches).toHaveLength(2);
  expectNoChanges();
});
