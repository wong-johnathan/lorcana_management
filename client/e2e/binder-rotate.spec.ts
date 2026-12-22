import { expect, test } from "@playwright/test";

test("rotating a binder photo changes the uploaded JPEG and invalidates its previous scan", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const card = {
    id: "bullseye", externalId: 2732, name: "Bullseye", subtitle: "Loyal Horse",
    cardNumber: "17/204 • EN • 12", setCode: "12", setName: "Wilds Unknown", rarity: "Common",
    foilTypes: ["None"], imageUrl: "", prices: [],
  };
  const pocket = {
    detection: { name: card.name, subtitle: card.subtitle, number: "17", setCode: "12", uncertain: false },
    candidates: [card], confident: true,
  };
  const uploads: string[] = [];
  await page.route("**/api/**", route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/auth/config") return route.fulfill({ json: {} });
    if (path === "/api/binder/access") return route.fulfill({ json: { publicScans: true } });
    expect(path).toBe("/api/binder/scan");
    expect(request.headers()["content-type"]).toBe("image/jpeg");
    const bytes = request.postDataBuffer()!;
    expect(bytes.subarray(0, 3).toString("hex")).toBe("ffd8ff");
    uploads.push(bytes.toString("base64"));
    return route.fulfill({ json: { pockets: uploads.length === 1 ? [pocket] : [pocket, pocket] } });
  });
  await page.goto("/beta/binder-test");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(button("Choose photos")).toBeEnabled();
  // A blank canvas has no visual clues for automatic orientation.
  const png = await page.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]);
  await page.getByLabel("Choose binder photos", { exact: true }).setInputFiles({
    name: "landscape.png", mimeType: "image/png", buffer: Buffer.from(png, "base64"),
  });
  const preview = page.getByRole("img", { name: "Binder photo 1", exact: true });
  const rotate = button("Rotate photo 1 clockwise");
  await expect(preview).toHaveJSProperty("naturalWidth", 300);
  await expect(preview).toHaveJSProperty("naturalHeight", 150);
  await rotate.click();
  await expect(preview).toHaveJSProperty("naturalWidth", 150);
  await expect(preview).toHaveJSProperty("naturalHeight", 300);
  expect(uploads).toHaveLength(0);
  await button("Scan 1 photo").click();
  const quantity = page.getByLabel(/Quantity for Bullseye/);
  await expect(quantity).toHaveValue("1");

  await button("Back to photos").click();
  await expect(button("Review cards")).toBeVisible();
  page.once("dialog", dialog => dialog.accept());
  await rotate.click();
  await expect(preview).toHaveJSProperty("naturalWidth", 300);
  await expect(preview).toHaveJSProperty("naturalHeight", 150);
  expect(uploads).toHaveLength(1);
  await button("Scan 1 photo").click();
  await expect(quantity).toHaveValue("2");

  // Decode the actual request bodies to catch a preview-only CSS rotation.
  const dimensions = await page.evaluate(images => Promise.all(images.map(async base64 => {
    const image = new Image();
    image.src = "data:image/jpeg;base64," + base64;
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  })), uploads);
  expect(dimensions).toEqual([[150, 300], [300, 150]]);
});

test("binder scan sends upright pixels for all four directions without extra API calls", async ({ page }) => {
  const uploads: string[] = [];
  await page.route("**/api/**", route => {
    const request = route.request();
    if (request.url().endsWith("/binder/scan")) {
      uploads.push(request.postDataBuffer()!.toString("base64"));
      return route.fulfill({ json: { pockets: [] } });
    }
    return route.fulfill({ json: { publicScans: true } });
  });
  await page.goto("/beta/binder-test");
  await expect(page.getByRole("button", { name: "Choose photos" })).toBeEnabled();
  const files = await page.evaluate(() => {
    // Synthetic binder with dark sleeves, ink symbols, name bars, rules and footers.
    const canvas = document.createElement("canvas");
    canvas.width = 324;
    canvas.height = 456;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#222";
    ctx.fillRect(0, 0, 324, 456);
    for (let i = 0; i < 9; i++) {
      ctx.save();
      ctx.translate(4 + 108 * (i % 3), 6 + 152 * Math.floor(i / 3));
      ctx.fillStyle = "#070707";
      ctx.fillRect(0, 0, 100, 140);
      ctx.fillStyle = i ? "#5ca0c6" : "#ef3820";
      ctx.fillRect(4, 4, 92, 74);
      ctx.fillStyle = "#111";
      ctx.beginPath();
      ctx.arc(10, 11, 9, 0, 2 * Math.PI);
      ctx.fill();
      ctx.strokeStyle = "#fff8ce";
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.fillText("3", 7, 14);
      ctx.fillStyle = "#943752";
      ctx.fillRect(4, 74, 92, 15);
      ctx.fillStyle = "#fff";
      ctx.fillText("NAME", 6, 85);
      ctx.fillText("4  3", 73, 85);
      ctx.fillStyle = "#ffe7b4";
      ctx.fillRect(4, 94, 92, 36);
      ctx.fillStyle = "#242424";
      ctx.font = "6px sans-serif";
      ctx.fillText("Ability text", 7, 104);
      ctx.fillText("A second line of text", 7, 113);
      ctx.fillStyle = "#fff";
      ctx.fillText("12/204", 6, 137);
      ctx.fillRect(47, 132, 6, 6);
      ctx.restore();
    }
    return [0, 1, 2, 3].map(turns => {
      const output = document.createElement("canvas");
      output.width = turns % 2 ? 456 : 324;
      output.height = turns % 2 ? 324 : 456;
      const draw = output.getContext("2d")!;
      draw.translate(output.width / 2, output.height / 2);
      draw.rotate(turns * Math.PI / 2);
      draw.drawImage(canvas, -162, -228);
      return output.toDataURL("image/jpeg").split(",")[1];
    });
  });
  await page.getByLabel("Choose binder photos").setInputFiles(files.map((file, i) => ({
    name: i + ".jpg", mimeType: "image/jpeg", buffer: Buffer.from(file, "base64"),
  })));
  await expect(page.getByRole("button", { name: "Scan 4 photos" })).toBeEnabled();
  expect(uploads).toHaveLength(0);
  await expect(page.getByText("Auto-rotated", { exact: true })).toHaveCount(3);
  await page.getByRole("button", { name: "Scan 4 photos" }).click();
  await expect(page.getByRole("heading", { name: /Review cards/ })).toBeVisible();
  expect(uploads).toHaveLength(4);
  const results = await page.evaluate(images => Promise.all(images.map(async base64 => {
    const image = new Image();
    image.src = "data:image/jpeg;base64," + base64;
    await image.decode();
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const [r, , b] = ctx.getImageData(50, 50, 1, 1).data;
    return [image.naturalWidth, image.naturalHeight, r > b];
  })), uploads);
  expect(results).toEqual(Array(4).fill([324, 456, true]));
});
