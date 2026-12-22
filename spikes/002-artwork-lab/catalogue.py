"""Local build only. Prefer the app's own LorcanaJSON snapshot."""

import concurrent.futures
import hashlib
import json
import time
from http.client import IncompleteRead
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / ".cache"
SITE = ROOT / "site"
SNAPSHOT = ROOT / "../../server/data/allCards.json"
REMOTE = "https://lorcanajson.org/files/current/en/allCards.json"


def _download_catalog():
    request = Request(REMOTE, headers={"User-Agent": "LorcanaArtLab/1.0"})
    for attempt in range(3):
        try:
            with urlopen(request, timeout=60) as response:
                data = response.read()
            catalog = json.loads(data)
            cards = catalog.get("cards") if isinstance(catalog, dict) else None
            if not isinstance(cards, list) or not cards:
                raise ValueError("Missing LorcanaJSON cards")
            return data
        except (OSError, IncompleteRead, ValueError) as error:
            # HTTPError is also an OSError. Retry only transient status codes.
            if attempt == 2 or (
                isinstance(error, HTTPError)
                and error.code not in (408, 429, 500, 502, 503, 504)
            ):
                raise
            time.sleep(2**attempt)


def catalog(path=None, current=False):
    CACHE.mkdir(exist_ok=True)
    if not path:
        path = SNAPSHOT if not current and SNAPSHOT.is_file() else CACHE / "cards.json"
        if current or not path.exists():
            path.write_bytes(_download_catalog())
    return json.loads(Path(path).read_bytes())


def photo(card):
    url = card["images"].get("thumbnail") or card["images"]["full"]
    if urlparse(url).hostname != "api.lorcana.ravensburger.com" or not url.startswith(
        "https://"
    ):
        raise ValueError("Unrecognized reference image origin")
    path = CACHE / (hashlib.sha256(url.encode()).hexdigest() + ".jpg")
    if not path.exists():
        with urlopen(
            Request(url, headers={"User-Agent": "LorcanaArtLab/1.0"}), timeout=20
        ) as response:
            image = response.read(4_000_000)
        if not image.startswith((b"\xff\xd8", b"\x89PNG", b"RIFF")):
            raise ValueError("Invalid image")
        path.write_bytes(image)
    return path


def download(cards):
    def fetch(card):
        for attempt in range(3):
            try:
                return photo(card)
            except Exception as e:
                if attempt == 2 or getattr(e, "code", 0) in (404, 403):
                    print("Unavailable:", card["id"], e, flush=True)
                    return None
                time.sleep(2**attempt)

    files = {}
    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        for i, result in enumerate(pool.map(fetch, cards), 1):
            if result:
                files[cards[i - 1]["id"]] = result
            if i % 200 == 0:
                print(f"{i}/{len(cards)} images checked", flush=True)
    return files


if __name__ == "__main__":
    download(catalog()["cards"])
