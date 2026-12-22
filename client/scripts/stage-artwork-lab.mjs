// Keep the scanner outside the SPA bundle. Its generated assets are never imported by React.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const site = fileURLToPath(new URL("../../spikes/002-artwork-lab/site/", import.meta.url));
const target = fileURLToPath(new URL("../public/beta/artwork-test/", import.meta.url));
const index = join(target, "index.html");
// Keep the standalone scanner's font requests inside its own route.
const fonts = fileURLToPath(new URL(".", import.meta.resolve("@fontsource-variable/inter/wght.css")));
mkdirSync(join(target, "files"), { recursive: true });
cpSync(join(fonts, "wght.css"), join(target, "inter.css"));
cpSync(join(fonts, "files"), join(target, "files"), {
  recursive: true,
  filter: (path) => path === join(fonts, "files") || path.endsWith("-wght-normal.woff2"),
});
const required = [
  "index.html", "index.json", "vectors.bin", "orb.bin", "model.onnx", "thumbs",
  "vendor/opencv.js", "vendor/ort.wasm.min.js", "vendor/ort-wasm-simd-threaded.mjs",
  "vendor/ort-wasm-simd-threaded.wasm", "samples.json", "holdout.json",
];

if (required.every((file) => existsSync(join(site, file)))) {
  cpSync(site, target, { recursive: true });
  // Resolve all fetches and module URLs at either spelling of the route.
  const html = readFileSync(index, "utf8")
    .replace("base-uri 'none'", "base-uri 'self'")
    .replace("<title>", '<base href="/beta/artwork-test/" />\n    <link rel="stylesheet" href="inter.css" />\n    <title>');
  writeFileSync(index, html);
} else if (process.env.REQUIRE_ARTWORK_LAB === "1") {
  throw new Error("Artwork lab is incomplete. Run vendor.py and build.py before packaging it.");
} else if (!existsSync(index) || !existsSync(join(target, "index.json"))) {
  // Lightweight local client development and CI do not require a catalog download.
  writeFileSync(index, `<!doctype html><meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/beta/artwork-test/inter.css">
<style>body { font-family: "Inter Variable", Inter, ui-sans-serif, system-ui, sans-serif; }</style>
<title>Artwork scanner setup</title><h1>Artwork scanner setup</h1>
<p>In spikes/002-artwork-lab, run vendor.py and build.py as described in the README.
Then restart the client to load the scanner.</p>
<a href="/beta/binder-test">Open the binder beta</a>`);
}
