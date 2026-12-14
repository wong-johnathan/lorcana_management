import { rm } from "node:fs/promises";
import path from "node:path";
import { DeleteObjectsCommand, ListObjectVersionsCommand } from "@aws-sdk/client-s3";
import { LOCAL_UPLOAD_ROOT, s3Bucket, s3Client } from "../src/services/objectStorage.js";

const prefix = "listing-photos/";

async function main() {
  if (process.argv[2] !== "--apply") throw new Error("Pass --apply to permanently remove listing photos.");
  if (process.env.OBJECT_STORAGE_DRIVER !== "s3") {
    await rm(path.join(LOCAL_UPLOAD_ROOT, prefix), { recursive: true, force: true });
    return;
  }

  const client = s3Client();
  const Bucket = s3Bucket();
  try {
    // Each successful deletion advances the first page, including on versioned buckets.
    while (true) {
      const page = await client.send(new ListObjectVersionsCommand({ Bucket, Prefix: prefix }));
      const objects = [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])];
      if (!objects.length) break;
      const Objects = objects.map(({ Key, VersionId }) => {
        if (!Key?.startsWith(prefix)) throw new Error("Unexpected object outside listing photo prefix");
        return { Key, VersionId: VersionId ?? "null" };
      });
      const result = await client.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects } }));
      if (result.Errors?.length) throw new Error("Listing photo deletion failed: " + result.Errors[0].Code);
    }
  } finally {
    client.destroy();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
