import { rm } from "node:fs/promises";
import path from "node:path";
import { DeleteObjectsCommand, ListObjectVersionsCommand } from "@aws-sdk/client-s3";
import { LOCAL_UPLOAD_ROOT, s3Bucket, s3Client } from "./objectStorage.js";

const prefix = "listing-photos/";

export async function removeListingPhotos() {
  if (process.env.OBJECT_STORAGE_DRIVER !== "s3") {
    await rm(path.join(LOCAL_UPLOAD_ROOT, prefix), { recursive: true, force: true });
    return;
  }

  const client = s3Client();
  const Bucket = s3Bucket();
  try {
    // Each successful deletion advances the first page, including on versioned buckets.
    let previous: string | undefined;
    while (true) {
      const page = await client.send(new ListObjectVersionsCommand({ Bucket, Prefix: prefix }));
      const objects = [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])];
      if (!objects.length) break;
      const Objects = objects.map(({ Key, VersionId }) => {
        if (!Key?.startsWith(prefix)) throw new Error("Unexpected object outside listing photo prefix");
        return { Key, VersionId: VersionId ?? "null" };
      });
      const batch = JSON.stringify(Objects);
      if (batch === previous) throw new Error("No progress removing listing photos");
      previous = batch;
      const result = await client.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects } }));
      if (result.Errors?.length) throw new Error("Listing photo deletion failed: " + result.Errors[0].Code);
    }
  } finally {
    client.destroy();
  }
}

// Watchtower replaces the image without changing the host's Compose command.
// Restrict unattended cleanup to this installation after Prisma committed the wipe.
export async function cleanProductionPhotos() {
  if (process.env.OBJECT_STORAGE_DRIVER !== "s3" ||
      process.env.S3_PUBLIC_URL?.replace(/\/+$/, "") !== "https://minio.johnathanwwh.com") return;

  const { PrismaClient } = await import("@prisma/client");
  const db = new PrismaClient();
  try {
    const rows = await db.$queryRaw<{ applied: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM "_prisma_migrations"
        WHERE migration_name = '20261214000000_remove_marketplace_and_messages'
          AND finished_at IS NOT NULL AND rolled_back_at IS NULL
      ) AS applied`;
    if (!rows[0]?.applied) throw new Error("Removal migration has not completed");
    await removeListingPhotos();
    console.log("Removal migration applied and listing photo prefix verified empty");
  } finally {
    await db.$disconnect();
  }
}
