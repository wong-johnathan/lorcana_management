"""Build a self-contained static experiment. Never reads inventory or user photos."""

import argparse
import json
from pathlib import Path

import cv2
import numpy as np

from catalogue import SITE, catalog, download
from model import Embedder, prepare


# Keep crop geometry and extractor settings in sync with site/match.js.
def features(image, net, orb):
    card = cv2.resize(image, (360, 504), interpolation=cv2.INTER_LINEAR)
    art = card[50:250, 20:340]
    gray = cv2.cvtColor(art, cv2.COLOR_BGR2GRAY)
    small = cv2.resize(gray, (32, 32), interpolation=cv2.INTER_AREA)
    coeff = cv2.dct(small.astype("float32"))[:16, :16].flatten()
    coeff[0] = 0  # omit exposure
    phash = np.packbits(coeff > np.median(coeff))
    _, desc = orb.detectAndCompute(gray, None)
    if desc is None:
        desc = np.empty((0, 32), "uint8")
    embedding = net.embed(cv2.cvtColor(art, cv2.COLOR_BGR2RGB))
    return phash, desc, embedding, card


def build(data):
    cv2.setNumThreads(1)
    cards = data["cards"]
    files = download(cards)
    path = SITE / "model.onnx"
    if not path.is_file():
        prepare(path)
    net = Embedder(path)
    orb = cv2.ORB_create(nfeatures=60, nlevels=6, edgeThreshold=16, fastThreshold=12)
    rows, by_name, images = [], {}, []
    sheet = SITE / "thumbs"
    sheet.mkdir(exist_ok=True)
    with (
        (SITE / "orb.bin").open("wb") as orb_file,
        (SITE / "vectors.bin").open("wb") as vec_file,
    ):
        for i, c in enumerate(cards):
            if c["id"] not in files:
                continue
            try:
                image = cv2.imread(str(files[c["id"]]))
                if image is None:
                    raise ValueError("unreadable image")
            except Exception as exc:
                print(f"Skipping {c['id']}: {exc}")
                continue
            phash, desc, embedding, card = features(image, net, orb)
            # Same-title, very similar art. A proxy for reprints, not an official ID.
            group = c["id"]
            bucket = by_name.setdefault(c["fullName"], [])
            for other, vector, key in bucket:
                if (
                    np.unpackbits(phash ^ other).sum() <= 32
                    and vector @ embedding >= 0.85
                ):
                    group = key
                    break
            bucket.append((phash, embedding, group))
            rows.append(
                dict(
                    id=c["id"],
                    name=c["fullName"],
                    set=c["setCode"],
                    number=c["number"],
                    group=group,
                    hash=phash.tobytes().hex(),
                    count=len(desc),
                )
            )
            desc.tofile(orb_file)
            embedding.astype("<f4").tofile(vec_file)
            # Contact sheets keep result previews local without 3500 image requests.
            images.append(cv2.resize(card, (100, 140), interpolation=cv2.INTER_AREA))
            if len(images) == 100:
                save_sheet(sheet, (len(rows) - 1) // 100, images)
                images.clear()
            if i % 500 == 0:
                print(f"Indexed {i + 1}/{len(cards)}", flush=True)
    if images:
        save_sheet(sheet, (len(rows) - 1) // 100, images)
    if not rows:
        raise RuntimeError("No valid references")
    (SITE / "index.json").write_text(
        json.dumps(
            dict(
                cards=rows,
                total=len(cards),
                date=data.get("metadata", {}).get("generatedOn", "")[:10],
            ),
            separators=(",", ":"),
        ),
        encoding="utf-8",
    )
    print(
        f"Indexed {len(rows)} of {len(cards)} cards, {len(set(c['group'] for c in rows))} artwork groups."
    )
    ids = {row["id"] for row in rows}
    return [c for c in cards if c["id"] in ids]


def save_sheet(folder, i, images):
    tiles = images + [np.zeros_like(images[0])] * (100 - len(images))
    grid = np.vstack([np.hstack(tiles[j : j + 10]) for j in range(0, 100, 10)])
    if not cv2.imwrite(str(folder / f"{i}.jpg"), grid, [cv2.IMWRITE_JPEG_QUALITY, 82]):
        raise IOError("Could not write contact sheet")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    source = parser.add_mutually_exclusive_group()
    source.add_argument(
        "--current",
        action="store_true",
        help="Refresh from current English LorcanaJSON",
    )
    source.add_argument(
        "--catalog", type=Path, help="Path to a LorcanaJSON allCards.json"
    )
    parser.add_argument("--skip-samples", action="store_true")
    args = parser.parse_args()
    selected = build(catalog(args.catalog, args.current))
    if args.skip_samples:
        for filename in ["samples.json", "holdout.json"]:
            (SITE / filename).write_text("[]")
    else:
        from samples import build_samples

        build_samples(selected)
