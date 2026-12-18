"""Synthetic scan benchmark from higher resolution versions of catalogue images.

These are different files from the reference thumbnails, but represent the same
source artwork. They test image processing, not real phone-camera accuracy.
"""

import json
import random
import time
import warnings
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np

from catalogue import SITE, catalog, photo

# Public catalogue IDs only. Include visually similar characters and reprints.
FOCUS = (
    2791,
    2800,
    3047,
    3048,  # Four Buzz Lightyear cards
    2718,
    2736,
    2972,
    2984,  # Four Woody cards
    2016,
    2349,
    2622,
    2741,
    2767,
    3126,
    3288,  # Seven Mickey Mouse cards
    25,
    1967,  # Be Our Guest, sets 1 and 9
)


def groups(cards):
    """Each group is one slot, with other cards in that stratum as backups."""
    indexed = {c["id"]: c for c in cards}
    for cid in FOCUS:
        yield [indexed[cid]] if cid in indexed else []
    rng = random.Random(71423)
    for n in range(1, 15):
        pool = sorted(
            (
                c
                for c in cards
                if c["setCode"] == str(n)
                and c["id"] not in FOCUS
                and "/20" in c["fullIdentifier"]
            ),
            key=lambda c: c["id"],
        )
        rng.shuffle(pool)
        categories = ["Character", "Action" if n % 2 else "Item"]
        if n in (3, 4, 5, 6, 9, 10, 11, 12, 13, 14):
            categories.append("Location")
        for kind in categories:
            yield [c for c in pool if c["number"] <= 204 and c["type"] == kind]
        if n in (1, 4, 7, 10, 13):
            yield [c for c in pool if c["rarity"] == "Enchanted"]


def fetch(group):
    for card in group:
        for attempt in range(3):
            try:
                src = photo({"images": {"full": card["images"]["full"]}})
                ref = photo(card)
                if src == ref:
                    raise ValueError("Reference and test image are identical")
                return card, src, ref
            except Exception as e:
                if attempt == 2 or getattr(e, "code", 0) in (403, 404):
                    warnings.warn(f"Unavailable sample {card['id']}: {e}")
                    break
                time.sleep(2**attempt)
    warnings.warn("Skipping missing sample group")
    return None


def simulate(image, rng, glare):
    """Project the card onto a light surface and simulate uneven illumination."""
    w, h = 680, 856
    # Rotate a physical card in 3D before perspective division.
    corners = np.float32(
        [[-235, -328, 0], [235, -328, 0], [235, 328, 0], [-235, 328, 0]]
    )
    angles = [
        rng.uniform(-16, 16),
        rng.uniform(9, 23) * rng.choice([-1, 1]),
        rng.uniform(-9, 9),
    ]
    rotation, _ = cv2.Rodrigues(np.deg2rad(angles))
    xyz = corners @ rotation.T
    dest = (
        xyz[:, :2] * 1400 / (xyz[:, 2:] + 1400)
        + [w / 2, h / 2]
        + rng.uniform(-10, 10, 2)
    ).astype(np.float32)
    height, width = image.shape[:2]
    source = np.float32(
        [[0, 0], [width - 1, 0], [width - 1, height - 1], [0, height - 1]]
    )
    transform = cv2.getPerspectiveTransform(source, dest)
    frame = cv2.warpPerspective(image, transform, (w, h)).astype(np.float32)
    mask = cv2.warpPerspective(np.ones((height, width), np.float32), transform, (w, h))
    shadow = np.zeros((h, w), np.uint8)
    cv2.fillConvexPoly(shadow, np.int32(dest + ([-12, 16] if glare else [9, 9])), 255)
    shade = cv2.GaussianBlur(shadow, (0, 0), 9 if glare else 6) / np.float32(255)
    y, x = np.mgrid[:h, :w].astype(np.float32)
    background = np.float32([182, 194, 199] if glare else [190, 211, 224])
    frame += ((1 - mask) * (1 - shade * 0.38))[:, :, None] * background
    if glare:
        frame *= np.float32([1.05, 0.98, 0.90])
        frame *= (0.76 + 0.27 * x / w)[:, :, None]
        # Broad diagonal specular reflection across part of the illustration.
        offset = rng.uniform(0.31, 0.67) * w
        strip = x - offset + rng.choice([-1, 1]) * 0.48 * (y - h * 0.33)
        shine = 0.83 * np.exp(-0.5 * ((strip / 39) ** 2 + ((y - 0.33 * h) / 176) ** 2))
        frame += (255 - frame) * (shine * mask)[:, :, None]
    else:
        frame *= np.float32([0.88, 0.97, 1.03])
        frame *= (1.02 - 0.24 * y / h)[:, :, None]
    frame = cv2.GaussianBlur(frame, (5, 5), 1.12 if glare else 0.65)
    frame += rng.standard_normal(frame.shape, dtype=np.float32) * (5 if glare else 2)
    return np.clip(frame, 0, 255).astype(np.uint8)


def write_sample(card, src, ref):
    full, thumb = cv2.imread(str(src)), cv2.imread(str(ref))
    if (
        full is None
        or thumb is None
        or any(a <= b for a, b in zip(full.shape[:2], thumb.shape[:2]))
    ):
        warnings.warn(f"Skipping {card['id']}: no distinct higher resolution source")
        return False
    h, w = full.shape[:2]
    scale = 848 / max(h, w)
    image = cv2.resize(
        full, (round(w * scale), round(h * scale)), interpolation=cv2.INTER_AREA
    )
    directory = SITE / "samples" / str(card["id"])
    directory.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(card["id"])
    for mode, quality in (("clean", 90), ("tilt", 82), ("glare", 73)):
        pixels = image if mode == "clean" else simulate(image, rng, mode == "glare")
        target = directory / (mode + ".jpg")
        if not cv2.imwrite(str(target), pixels, [cv2.IMWRITE_JPEG_QUALITY, quality]):
            raise IOError(f"Cannot write {target}")
    return True


def holdout_groups(cards, original):
    """Stratify by set and card type, excluding all previously used art and titles."""
    rows = json.loads((SITE / "index.json").read_text())["cards"]
    index = {row["id"]: row for row in rows}
    used = {index[cid]["group"] for cid in original}
    titles = {index[cid]["name"] for cid in original}
    rng = random.Random(94086)
    for n in range(1, 15):
        pool = sorted(
            (
                c
                for c in cards
                if c["setCode"] == str(n)
                and c["id"] in index
                and "/20" in c["fullIdentifier"]
            ),
            key=lambda c: c["id"],
        )
        rng.shuffle(pool)
        slots = ["Character", "Character", "Item" if n % 2 else "Action"]
        if n in (3, 4, 5, 6, 9, 10, 11, 12, 13, 14):
            slots.append("Location")
        if n in (2, 5, 8, 11, 14):
            slots.append("Enchanted")
        if n in (9, 11, 13):
            slots.append("Epic")
        for kind in slots:
            choices = []
            for card in pool:
                row = index[card["id"]]
                if row["group"] in used or row["name"] in titles:
                    continue
                if kind in ("Epic", "Enchanted"):
                    if card["rarity"] != kind:
                        continue
                elif card["type"] != kind or card["number"] > 204:
                    continue
                # Reserve backups too, so concurrently downloaded slots never overlap.
                used.add(row["group"])
                titles.add(row["name"])
                choices.append(card)
                if len(choices) == 3:
                    break
            yield choices


def render(cards, slots, filename):
    ids = []
    with ThreadPoolExecutor(max_workers=6) as pool:
        for sample in pool.map(fetch, slots):
            if sample and write_sample(*sample):
                ids.append(sample[0]["id"])
    (SITE / filename).write_text(json.dumps(ids) + "\n")
    print(
        f"{filename}: {len(ids)} cards, {len(set(ids).intersection(FOCUS))} focus cards, {3 * len(ids)} images"
    )
    print(Counter(c["type"] for c in cards if c["id"] in ids))
    return ids


def build_samples(cards):
    ids = render(cards, groups(cards), "samples.json")
    render(cards, holdout_groups(cards, ids), "holdout.json")
    return ids


if __name__ == "__main__":
    build_samples(catalog()["cards"])
