"""Chromium smoke check and optional synthetic benchmark. No real camera needed."""

import argparse
import csv
import io
import json
import shutil
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

from catalogue import SITE


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def verify(url, output):
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=shutil.which("chromium"))
        page = browser.new_page(viewport={"width": 375, "height": 782})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        requests = []
        page.on("request", lambda r: requests.append((r.url, r.method)))
        # Exercise the real MediaStream lifecycle with a stationary card.
        page.add_init_script("""
          navigator.mediaDevices.getUserMedia = async () => {
            const img = new Image()
            img.src = window.cameraFixture
            await img.decode()
            const c = document.createElement('canvas')
            c.width = img.width
            c.height = img.height
            const ctx = c.getContext('2d')
            const stream = c.captureStream(10)
            const t = setInterval(()=>{
              ctx.drawImage(img,0,0)
              if (!stream.active) clearInterval(t)
            },80)
            window.testStream = stream
            return stream
          }
        """)
        page.goto(url)
        page.wait_for_selector("#results .result")
        assert page.locator("#results .result").count() == 3
        assert page.locator("#count").inner_text() == "0"
        assert page.evaluate("document.body.scrollWidth<=innerWidth")
        uid = page.evaluate("async()=> (await (await fetch('samples.json')).json())[0]")
        page.evaluate("id=>window.cameraFixture='samples/'+id+'/tilt.jpg'", uid)
        page.click("#camera")
        page.wait_for_function("document.querySelector('#count').textContent==='1'")
        assert page.evaluate("!window.testStream.active")
        assert page.locator("#results .result").count() == 3
        page.locator("#picks button").first.click()
        page.click("#adjust")
        page.click("#apply")
        page.wait_for_function("document.querySelector('#count').textContent==='2'")
        page.check("#cropped")
        page.wait_for_function("document.querySelector('#count').textContent==='3'")
        fixture = SITE / "samples" / str(uid) / "clean.jpg"
        page.locator("#files").set_input_files([fixture, fixture])
        page.wait_for_function("document.querySelector('#count').textContent==='5'")
        page.click("[data-tab=bench]")
        page.click("#run")
        page.wait_for_function(
            "!document.querySelector('#run').disabled", timeout=120000
        )
        assert page.locator("#count").inner_text() == "35"
        page.click("[data-tab=history]")
        page.locator("[data-label]").first.click()
        page.fill("#search", "Be Our Guest")
        page.locator("#choices button").first.click()
        assert not page.locator("#picker").is_visible()
        with page.expect_download() as info:
            page.click("#history .export")
        content = info.value.path().read_text()
        rows = list(csv.DictReader(io.StringIO(content)))
        assert len(rows) == 105 and all(not r["error"] for r in rows)
        assert all(len(r) == len(rows[0]) for r in rows)
        print(
            "Mobile viewport, auto capture, camera shutdown, crop retry, batch, labels and CSV passed.",
            flush=True,
        )
        if output:
            page.on("dialog", lambda d: d.accept())
            page.click("#clear")
            page.click("[data-tab=bench]")
            page.select_option("#amount", "holdout")
            page.click("#run")
            page.wait_for_function(
                "!document.querySelector('#run').disabled", timeout=300000
            )
            print(page.locator("#stats").inner_text(), flush=True)
            with page.expect_download() as info:
                page.click("#bench .export")
            info.value.save_as(output)
            with open(output, encoding="utf8") as f:
                rows = list(csv.DictReader(f))
            expected = json.loads((SITE / "holdout.json").read_text())
            assert expected and len(rows) == len(expected) * 9
            assert all(not r["error"] for r in rows)
        assert not errors, errors
        assert all(
            method == "GET" and target.startswith((url, "data:", "blob:"))
            for target, method in requests
        )
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--holdout-csv", type=Path)
    parser.add_argument("--url", help="Test the running integration at its full scanner URL")
    args = parser.parse_args()
    if args.url:
        verify(args.url, args.holdout_csv)
        raise SystemExit(0)
    with ThreadingHTTPServer(
        ("127.0.0.1", 0), partial(Handler, directory=str(SITE))
    ) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            verify(f"http://127.0.0.1:{server.server_port}/", args.holdout_csv)
        finally:
            server.shutdown()
