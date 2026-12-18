# Ink Lab — Lorcana artwork recognition

This standalone experiment stops at phase 4. It indexes card art, matches uploads, compares three methods and captures a single card from a live browser camera. It has no login, inventory access or write endpoint. It does not infer foil finish.

## Phone testing at `/beta/artwork-test`

Open the path directly in Safari or Chrome over HTTPS. Tap **Open camera** and grant access. If the phone opens a messaging app's embedded browser, open the URL in the system browser. The page is accessible without login to anyone who can access this deployment. The route uses the site's origin and a separate document so the scanner's CSP does not change the React application's policy. History lives in the current tab.

The nginx image includes a cached Python build stage for the catalog and browser tools. Generated files go under `/beta/artwork-test/`. The bare route, a trailing slash and a refresh all serve the same scanner. The existing database and inventory routes do not load these files. No Python service is needed at runtime. A cold build requires network access and may take several minutes. Rebuild the artwork stage without its layer cache to refresh the catalog.

For local Vite development, run the Python setup below through `build.py` once before `npm run dev` or `npm run build` in `client/`. Both commands stage the files from the lab. Without generated assets the lightweight client shows setup instructions at this path. For Docker Compose the nginx service on port 80 builds the complete lab. Use a trusted HTTPS proxy for phone access.

To run the simulated camera test against the packaged route, use `python verify.py --url http://127.0.0.1:4173/beta/artwork-test` with the Vite preview running on port 4173 and the same sample files available locally.

## Run locally

Use Python 3.12 on a system with wheels for the packages in `requirements.txt`. From the repository root on Linux or macOS run

```sh
cd spikes/002-artwork-lab
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python vendor.py
python build.py --current
python -m http.server 3000 --bind 127.0.0.1 --directory site
```

Open [localhost](http://localhost:3000) in a current browser. To test from a phone, serve only the generated `site/` directory over a trusted HTTPS origin and open it in Safari or Chrome. A plain HTTP LAN address will generally block the camera. The static host must support ES modules, WebAssembly and .mjs files. Keep this lab on its own origin. The pinned OpenCV build needs dynamic code generation. Do not relax the main site's CSP.

- `--current` downloads the current English [LorcanaJSON](https://lorcanajson.org/) data. Without that flag the builder prefers the repository's `server/data/allCards.json`. Use `--catalog FILE` to test a specific snapshot. The snapshot contains image links. Some may have expired. Unavailable images are logged and excluded. Check the indexed count before comparing runs.
- Build time needs network access for runtimes, the model and public reference images. Thumbnails are cached by URL in `.cache/`. The browser uses same-origin assets and performs inference locally. No per-scan API calls are needed. Initial scanner assets total roughly 41 MiB plus preview sheets. Simulations load their own test images. Local hosting keeps even the static asset requests on your machine.
- To omit the synthetic suite, use `--skip-samples`. Rebuild in a separate folder before swapping an active site. Index and vector files must come from the same build. The generated files, including card images, are excluded from Git. Only use card art and datasets as permitted by their rights holders. See `site/vendor/LICENSES.txt` after setup for library and model notices.

## Try physical cards

1. Open **Scanner**. The initial sample warms the three matchers and is excluded from history.
2. Select **Open camera**, place one upright card on a contrasting matte surface and show every edge. The outlined area must stay steady for about half a second. Auto capture then stops the stream. Turn off auto capture and use **Capture** for manual timing. You can also select one or several photos.
3. Check the artwork crop. **Adjust corners** allows dragging four points for perspective correction. **Already cropped** treats an edge-to-edge card photo as the entire card. **Rotate 180°** corrects upside-down artwork. Each retry is a separate observation.
4. Expand each method to see up to three candidates. Verify the actual set and collector number when labeling. Use **Find a card** if the correct one is missing. Use the outside-catalog label for negatives. Label earlier batch entries under **History** in file selection order. Images and filenames are not saved in the results.
5. Inspect **Benchmarks** to see scores for labeled camera and photo trials separately from simulations. **Export CSV** saves all rows, including the scores and IDs of the top three, preprocessing time, per-method time, and errors. Export before closing or refreshing. The log lives in tab memory.

## Benchmark design

All methods search the same full reference index. The gold label never narrows the candidates. Thumbnail references and larger test renders come from different files of the same underlying digital asset. The quick test takes the first ten original cards. The original suite includes reprints and multiple versions of Buzz, Woody and Mickey. The held-out suite excludes their titles and inferred artwork groups. This split is for evaluating the scanner, not training MobileNet.

**Clean crop** bypasses edge detection. **Tilt & shadow** and **Glare & blur** project the card into a synthetic scene with lighting, noise and JPEG compression. These run automatic detection and rectification. Seeds are fixed per card. The same cropped pixels go to all enabled methods.

- **pHash** uses 256 low-frequency DCT bits. Its score is the fraction of matching bits.
- **ORB** uses OpenCV descriptors. Sixteen lookup tables shortlist features sharing 12-bit keys. Hamming distance weights approximate nearest-neighbor votes. Flat areas can yield no votes.
- **MobileNet** uses a frozen MobileNetV3 Small from timm with the classifier removed, 576 pooled features, and cosine similarity in single-threaded ONNX Runtime Web.

The renderer normalizes a card to 360 × 504 and extracts a 320 × 200 upper crop. Locations and borderless layouts can contain non-art elements in that crop. Scores are method-specific and uncalibrated. Outputs are nearest candidates even when the subject is unrelated. No threshold here authorizes an automatic add.

**Art** estimates groups using identical full names, a reference hash distance of at most 32 bits and reference embedding cosine of at least 0.85. This proxy uses features from two of the methods and may merge or split near-identical pictures. **Print** uses exact LorcanaJSON IDs. Similar artwork can leave the printing ambiguous. Errors and missed outlines count as misses on labeled in-catalog trials. Unknown labels are measured separately by how often any candidate was returned. Latencies only cover executed matchers. Total time also includes crop preparation, excluding camera startup and decoding.

## Observed held-out runs

In headless Chromium on a Linux CPU, with all methods warm, the 2026-11-08 English snapshot indexed 3,556 entries. The 60 held-out cards from 14 sets generated 180 trials. Two glare cases missed the card outline. Each counts against every method.

| Matcher | Art first | Print first | Print top 3 | Median | P95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| pHash | 178/180 | 159/180 | 178/180 | 2.1 ms | 4.5 ms |
| ORB | 174/180 | 152/180 | 169/180 | 53.4 ms | 83.7 ms |
| MobileNet | 176/180 | 161/180 | 176/180 | 24.6 ms | 42.4 ms |

The repository snapshot at `39d14d8` indexed 3,190 of 3,232 entries. Forty-two thumbnail URLs returned HTTP 404. Across its 55 held-out cards and 165 trials, pHash found 165 artwork groups and 150 exact IDs first, ORB 163 and 147, MobileNet 161 and 146. The two datasets have different coverage and test cases.

Start with pHash for speed and review the set number on reprints. The small exact-print difference is inconclusive. These measurements describe synthetic images and do not establish accuracy on phones, sleeves or reflective cards.

## Automated checks

After a full build, the optional test launches a loopback server and uses Chromium with a simulated camera. It verifies mobile layout, actual frame capture, camera release, crop retries, uploads, batch results, labels, export and same-origin GET requests. With the CSV option it also runs the held-out set. For a short smoke test omit that option.

```sh
python -m pip install playwright
python -m playwright install chromium
python verify.py --holdout-csv .cache/results.csv
```
