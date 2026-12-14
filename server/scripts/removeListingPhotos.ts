import { removeListingPhotos } from "../src/services/legacyPhotos.js";

if (process.argv[2] !== "--apply") throw new Error("Pass --apply to permanently remove listing photos.");
removeListingPhotos().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
