import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanProductionPhotos, removeListingPhotos } from "../src/services/legacyPhotos.js";

const { send, query, disconnect, destroy, rm } = vi.hoisted(() => ({
  send: vi.fn(), query: vi.fn(), disconnect: vi.fn(), destroy: vi.fn(), rm: vi.fn(),
}));
vi.mock("node:fs/promises", () => ({ rm }));
vi.mock("@prisma/client", () => ({
  PrismaClient: class { $queryRaw = query; $disconnect = disconnect; },
}));
vi.mock("../src/services/objectStorage.js", () => ({
  s3Client: () => ({ send, destroy }), s3Bucket: () => "photos", LOCAL_UPLOAD_ROOT: "/uploads",
}));

beforeEach(() => {
  vi.stubEnv("OBJECT_STORAGE_DRIVER", "s3");
  vi.stubEnv("S3_PUBLIC_URL", "https://minio.johnathanwwh.com/");
  query.mockResolvedValue([{ applied: true }]);
  send.mockReset();
});
afterEach(() => { vi.unstubAllEnvs(); });

it("skips automatic deletion on other installations and local storage", async () => {
  vi.stubEnv("S3_PUBLIC_URL", "https://example.org");
  await cleanProductionPhotos();
  vi.stubEnv("OBJECT_STORAGE_DRIVER", "local");
  await cleanProductionPhotos();
  expect(query).not.toHaveBeenCalled();
  expect(rm).not.toHaveBeenCalled();
  await removeListingPhotos();
  expect(rm).toHaveBeenCalledWith("/uploads/listing-photos/", { recursive: true, force: true });
});

it("requires a committed migration before automatic cleanup", async () => {
  query.mockResolvedValueOnce([{ applied: false }]);
  await expect(cleanProductionPhotos()).rejects.toThrow("migration");
  expect(send).not.toHaveBeenCalled();
  expect(disconnect).toHaveBeenCalled();
});

const version = { Key: "listing-photos/a", VersionId: "1" };
it("deletes only listing versions and markers and verifies the prefix is empty", async () => {
  const marker = { ...version, VersionId: "2" };
  send.mockResolvedValueOnce({ Versions: [version], DeleteMarkers: [marker] })
    .mockResolvedValueOnce({}).mockResolvedValueOnce({});
  await cleanProductionPhotos();
  expect(send).toHaveBeenCalledTimes(3);
  expect(send.mock.calls[0][0].input).toEqual({ Bucket: "photos", Prefix: "listing-photos/" });
  expect(send.mock.calls[1][0].input.Delete.Objects).toEqual([version, marker]);
  expect(disconnect).toHaveBeenCalled();
  expect(destroy).toHaveBeenCalled();
});

it("rejects unrelated keys before sending a delete", async () => {
  send.mockResolvedValueOnce({ Versions: [version, { Key: "profile-images/a" }] });
  await expect(removeListingPhotos()).rejects.toThrow("outside");
  expect(send).toHaveBeenCalledTimes(1);
});

it("reports partial failures and stops if the same versions persist", async () => {
  const page = { Versions: [{ Key: version.Key }] };
  send.mockResolvedValueOnce(page).mockResolvedValueOnce({ Errors: [{ Code: "Denied" }] });
  await expect(removeListingPhotos()).rejects.toThrow("Denied");
  send.mockResolvedValueOnce(page).mockResolvedValueOnce({}).mockResolvedValueOnce(page);
  await expect(removeListingPhotos()).rejects.toThrow("No progress");
});
