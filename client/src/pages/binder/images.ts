import { detectTurns } from "./orientation";

async function autoRotate(source: HTMLImageElement, canvas: HTMLCanvasElement) {
  const scale = Math.min(1, 600 / Math.max(source.naturalWidth, source.naturalHeight));
  canvas.width = Math.round(source.naturalWidth * scale);
  canvas.height = Math.round(source.naturalHeight * scale);
  if (Math.min(canvas.width, canvas.height) < 120) return 0;
  try {
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return await detectTurns(ctx.getImageData(0, 0, canvas.width, canvas.height));
  } catch {
    // Some browser privacy settings block pixel reads. Manual rotation still works.
    return 0;
  }
}

// Browser decoding applies EXIF orientation first. Bake any further correction
// into the same metadata-free JPEG used for preview, recognition and artwork.
export async function preparePhoto(file: Blob, manualTurns?: number) {
  // Some mobile browsers return HEIC captures and can decode them locally.
  if (!["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"].includes(file.type) || file.size > 20 * 1024 * 1024) {
    throw new Error("Choose JPG, PNG or WebP photos up to 20 MB each.");
  }
  const url = URL.createObjectURL(file);
  const canvas = document.createElement("canvas");
  try {
    const source = new Image();
    source.src = url;
    await source.decode();
    const turns = manualTurns ?? await autoRotate(source, canvas);
    const scale = Math.min(1, 2000 / Math.max(source.naturalWidth, source.naturalHeight));
    const width = Math.round(source.naturalWidth * scale), height = Math.round(source.naturalHeight * scale);
    canvas.width = turns % 2 ? height : width;
    canvas.height = turns % 2 ? width : height;
    const context = canvas.getContext("2d")!;
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate(turns * Math.PI / 2);
    context.drawImage(source, -width / 2, -height / 2, width, height);
    const image = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!image || image.size > 3 * 1024 * 1024) throw new Error();
    return { image, autoRotated: manualTurns === undefined && turns !== 0 };
  } catch {
    throw new Error("Couldn’t prepare this photo. Try a smaller image or save it as a JPG.");
  } finally {
    canvas.width = 0;
    URL.revokeObjectURL(url);
  }
}
