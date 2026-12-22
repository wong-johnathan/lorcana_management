import request from "supertest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { signToken } from "../src/middleware/auth.js";
import { prismaMock as db, resetPrismaMock } from "./prismaMock.js";

const app = createApp();
const token = signToken({ userId: "user", username: "collector" });
// A one-pixel JPEG keeps the upload tests independent of user photos.
const jpeg = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/" +
  "wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
  "base64",
);
const scan = (image = jpeg) => request(app).post("/api/binder/scan").type("image/jpeg").send(image);
const provider = vi.fn<typeof fetch>();
const completion = (cards: unknown[]) => Response.json({
  choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ cards }) } }],
});

beforeEach(() => {
  resetPrismaMock();
  vi.stubGlobal("fetch", provider.mockReset());
  vi.stubEnv("DEEPSEEK_API_KEY", "fixture-only");
  vi.stubEnv("DEEPSEEK_MODEL", "");
  vi.stubEnv("AI_SEARCH_PROVIDER", "");
  vi.stubEnv("BINDER_PUBLIC_SCANS", "true");
  vi.stubEnv("OPERATOR_USERNAMES", "");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("defaults to operator-only uploads and verifies the current role before any paid call", async () => {
  vi.stubEnv("BINDER_PUBLIC_SCANS", undefined);
  await request(app).get("/api/binder/access").expect(200, { publicScans: false }).expect("Cache-Control", "private, no-store");
  await scan().expect(401);
  db.user.findUnique.mockResolvedValueOnce({ isOperator: false });
  await request(app).get("/api/binder/access").set("Authorization", "Bearer " + token).expect(403);
  db.user.findUnique.mockResolvedValueOnce({ isOperator: false }).mockResolvedValueOnce({ isOperator: true, disabledAt: new Date() });
  for (let i = 0; i < 2; i++) await scan().set("Authorization", "Bearer " + token).expect(403);
  expect(db.globalAiSettings.findUnique).not.toHaveBeenCalled();
  expect(provider).not.toHaveBeenCalled();
  db.user.findUnique.mockResolvedValueOnce({ isOperator: true, disabledAt: null });
  provider.mockResolvedValueOnce(completion([]));
  await scan().set("Authorization", "Bearer " + token).expect(200, { pockets: [] });
  expect(db.card.findMany).not.toHaveBeenCalled();
});

it("accepts an opted-in public upload, preserving duplicate pockets while fetching each printing's prices once", async () => {
  await request(app).get("/api/binder/access").expect(200, { publicScans: true });
  const detection = { name: "Pegasus", subtitle: "Gift for Hercules", setCode: "4", number: "84", uncertain: false };
  const entry = { id: "peg", externalId: 775, name: detection.name, subtitle: detection.subtitle, setCode: "4", cardNumber: "84/204 • EN • 4" };
  const priced = { ...entry, prices: [{ variant: "Normal", marketPrice: 1.25 }] };
  db.card.findMany.mockResolvedValueOnce([entry]).mockResolvedValueOnce([priced]);
  provider.mockResolvedValueOnce(completion([detection, detection]));
  const pocket = { detection, candidates: [priced], confident: true,
    match: { reason: "title", matched: ["Name", "Subtitle", "Set", "Collector number"], conflicts: [] } };
  await scan().expect(200, { pockets: [pocket, pocket] }).expect("Cache-Control", "private, no-store");
  expect(db.card.findMany.mock.calls[1][0]).toMatchObject({ where: { id: { in: ["peg"] } }, select: { prices: { select: { marketPrice: true } } } });
  expect(provider).toHaveBeenCalledOnce();
  expect(provider.mock.calls[0][1]?.body).toContain("data:image/jpeg;base64," + jpeg.toString("base64"));
  expect(db.inventoryEntry.upsert).not.toHaveBeenCalled();
});

it("rejects non-JPEG, malformed, truncated and oversized uploads before provider work", async () => {
  await request(app).post("/api/binder/scan").send({ url: "https://example.test" }).expect(400);
  await scan(Buffer.alloc(2)).expect(400);
  await scan(Buffer.alloc(12)).expect(400);
  await scan(jpeg.subarray(0, -1)).expect(400);
  await scan().set("Content-Encoding", "gzip").expect(400);
  await scan(Buffer.alloc(3 * 1024 * 1024 + 1)).expect(413);
  expect(provider).not.toHaveBeenCalled();
});

it("honors disabled shared AI even when an environment key exists", async () => {
  db.globalAiSettings.findUnique.mockResolvedValue({ mode: "disabled" });
  await scan().expect(503);
  expect(provider).not.toHaveBeenCalled();
});

it("sanitizes upstream and database failures", async () => {
  provider.mockResolvedValueOnce(new Response("sensitive details", { status: 402 }));
  const upstream = await scan().expect(502);
  expect(upstream.body).toMatchObject({ stop: true, error: expect.stringContaining("HTTP 402") });
  expect(upstream.text).not.toContain("sensitive details");
  db.globalAiSettings.findUnique.mockRejectedValueOnce(new Error("private connection details"));
  const internal = await scan().expect(500);
  expect(internal.text).not.toContain("private connection details");
});

it("blocks excess concurrent completions and releases slots when they finish", async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  provider.mockImplementation(async () => { await gate; return completion([]); });
  const pending = Promise.all([scan().expect(200), scan().expect(200), scan().expect(200)]);
  try {
    await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(3));
    provider.mockResolvedValueOnce(completion([]));
    await scan().expect(429);
    expect(provider).toHaveBeenCalledTimes(3);
  } finally {
    release();
    await pending;
  }
  await scan().expect(200);
});

it("caps paid starts per hour and allows another scan once the window passes", async () => {
  const hour = 3_600_000;
  const start = Date.now() + hour;
  const clock = vi.spyOn(Date, "now").mockReturnValue(start);
  provider.mockImplementation(async () => completion([]));
  for (let i = 0; i < 60; i++) await scan().expect(200);
  await scan().expect(429);
  expect(provider).toHaveBeenCalledTimes(60);
  clock.mockReturnValue(start + hour);
  await scan().expect(200);
});
