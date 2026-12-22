import { expect, test } from "@playwright/test";

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

const route = "/beta/binder-test";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", intercept => intercept.abort());
  await page.route("**/api/auth/config", intercept => intercept.fulfill({ json: {} }));
  await page.route("**/api/binder/access", intercept => intercept.fulfill({ json: { publicScans: true } }));
});

test("a single live stream captures several pages, shares the gallery limit and stops on Done", async ({ page }) => {
  await page.addInitScript(() => {
    const counts = { requests: 0, stops: 0 };
    Object.assign(window, { cameraCounts: counts });
    Object.defineProperty(navigator, "mediaDevices", { value: {
      async getUserMedia() {
        counts.requests++;
        // Real video frames without camera hardware or a permission prompt.
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "#268";
        const stream = canvas.captureStream(10);
        const timer = setInterval(() => ctx.fillRect(0, 0, canvas.width, canvas.height), 100);
        const [track] = stream.getVideoTracks();
        const stop = track.stop.bind(track);
        track.stop = () => {
          counts.stops++;
          clearInterval(timer);
          stop();
        };
        return stream;
      },
    } });
  });
  const counts = () => page.evaluate(() => Reflect.get(window, "cameraCounts"));
  let scans = 0;
  await page.route("**/api/binder/scan", intercept => {
    expect(intercept.request().headers()["content-type"]).toBe("image/jpeg");
    scans++;
    return intercept.fulfill({ json: { pockets: [] } });
  });
  await page.goto(route);
  const take = page.getByRole("button", { name: "Take photo", exact: true });
  await expect(take).toBeEnabled();
  const png = await page.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]);
  await page.getByLabel("Choose binder photos").setInputFiles(Array.from({ length: 9 }, (_, i) => ({
    name: `gallery-${i}.png`, mimeType: "image/png", buffer: Buffer.from(png, "base64"),
  })));
  await expect(page.getByRole("button", { name: "Scan 9 photos" })).toBeEnabled();
  await take.tap();
  const dialog = page.getByRole("dialog", { name: "Binder camera" });
  const capture = dialog.getByRole("button", { name: "Capture page" });
  const undo = dialog.getByRole("button", { name: "Undo last photo" });
  await expect(dialog.locator("video")).toHaveJSProperty("videoWidth", 300);
  for (let i = 0; i < 3; i++) await capture.tap();
  await expect(undo).toBeEnabled();
  await expect(capture).toBeDisabled();
  await undo.tap();
  await expect(capture).toBeEnabled();
  expect(await counts()).toEqual({ requests: 1, stops: 0 });
  await dialog.getByRole("button", { name: "Done" }).tap();
  await expect(dialog).toBeHidden();
  await expect.poll(counts).toEqual({ requests: 1, stops: 1 });
  await expect(page.getByRole("button", { name: /^Remove photo \d+$/ })).toHaveCount(11);
  expect(scans).toBe(0);
  await page.getByRole("button", { name: "Scan 11 photos" }).tap();
  await expect(page.getByRole("heading", { name: /Review cards/ })).toBeVisible();
  expect(scans).toBe(11);
});

test("denied live camera access offers the native rear camera", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", { value: {
      async getUserMedia() { throw new DOMException("Denied", "NotAllowedError"); },
    } });
  });
  await page.goto(route);
  await page.getByRole("button", { name: "Take photo", exact: true }).tap();
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Use phone camera" }).tap(),
  ]);
  expect(chooser.isMultiple()).toBe(false);
  expect(await chooser.element().getAttribute("capture")).toBe("environment");
  const jpeg = await page.evaluate(() => document.createElement("canvas").toDataURL("image/jpeg").split(",")[1]);
  await chooser.setFiles({ name: "image.jpg", mimeType: "image/jpeg", buffer: Buffer.from(jpeg, "base64") });
  await expect(page.getByRole("button", { name: "Scan 1 photo" })).toBeEnabled();
});

test("closing while permission is pending releases a camera that arrives later", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", { value: {
      getUserMedia() {
        return new Promise<MediaStream>(resolve => {
          Object.assign(window, { grantCamera() {
            const stream = document.createElement("canvas").captureStream();
            resolve(stream);
            return stream.getVideoTracks()[0];
          } });
        });
      },
    } });
  });
  await page.goto(route);
  await page.getByRole("button", { name: "Take photo", exact: true }).tap();
  await page.waitForFunction(() => "grantCamera" in window);
  await expect(page.getByRole("button", { name: "Capture page" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const track = await page.evaluateHandle<MediaStreamTrack>(() => Reflect.get(window, "grantCamera")());
  await expect.poll(() => track.evaluate(t => t.readyState)).toBe("ended");
  await expect(page.getByRole("button", { name: "Scan photos" })).toBeDisabled();
});
