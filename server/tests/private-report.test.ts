import { beforeEach, describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { signToken } from "../src/middleware/auth.js";
import { profileRouter } from "../src/routes/profile.js";
import { prismaMock, resetPrismaMock } from "./prismaMock";

const app = express().use("/api/profile", profileRouter);
const route = "/api/profile/me/private-report";
const original = { username: "jw1005", disabledAt: null, createdAt: new Date("2026-01-01") };
const bearer = (id: string, username = original.username) =>
  "Bearer " + signToken({ userId: id, username });

beforeEach(resetPrismaMock);
describe("private report authorization", () => {
  it("requires a signed session for discovery and access", async () => {
    await request(app).get(route).expect(401);
    await request(app).head(route).set("Authorization", "Bearer invalid").expect(401);
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
  });

  it("ignores operator status and user-supplied identity", async () => {
    prismaMock.user.findUnique.mockResolvedValue({ ...original, username: "other", isOperator: true });
    await request(app).get(route + "?userId=owner").set("Authorization", bearer("other", "other")).expect(404);
    await request(app).head(route).set("Authorization", bearer("other", "other")).expect(404);
    await request(app).get(route).set("Authorization", bearer("other")).expect(404);
    expect(prismaMock.user.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "other" } }));
    const me = await request(app).get("/api/profile/me").set("Authorization", bearer("other", "other")).expect(200);
    expect(me.body).not.toHaveProperty("hasPrivateReport");
  });

  it.each([null, { ...original, disabledAt: new Date() },
    { ...original, createdAt: new Date("2030-01-01") }])("rejects deleted, disabled and replacement accounts", async account => {
    prismaMock.user.findUnique.mockResolvedValue(account);
    await request(app).get(route).set("Authorization", bearer("owner")).expect(404);
  });

  it("returns only ciphertext to the active owner and prevents caching", async () => {
    prismaMock.user.findUnique.mockResolvedValue(original);
    const header = bearer("owner");
    const me = await request(app).get("/api/profile/me").set("Authorization", header).expect(200);
    expect(me.body.hasPrivateReport).toBe(true);
    await request(app).head(route).set("Authorization", header).expect(204);
    const res = await request(app).get(route).set("Authorization", header).expect(200);
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.headers.vary).toContain("Authorization");
    expect(Object.keys(res.body).sort()).toEqual(["ciphertext", "iv"]);
    expect(Buffer.from(res.body.iv, "base64")).toHaveLength(12);
    expect(res.body.ciphertext).toMatch(/^[A-Za-z0-9+/]+=*$/);
  });
});
