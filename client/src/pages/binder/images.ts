import { detectTurns } from "./orientation";

async function autoRotate(frame: HTMLCanvasElement) {
  const scale = Math.min(1, 600 / Math.max(frame.width, frame.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(frame.width * scale);
  canvas.height = Math.round(frame.height * scale);
  if (Math.min(canvas.width, canvas.height) < 120) return 0;
  try {
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
    return await detectTurns(ctx.getImageData(0, 0, canvas.width, canvas.height));
  } catch {
    // Some browser privacy settings block pixel reads. Manual rotation still works.
    return 0;
  } finally {
    canvas.width = 0;
  }
}

// Freeze the entire frame before awaiting orientation detection. The preview
// can keep playing while we process the exact page the user captured.
export async function prepareFrame(source: HTMLImageElement | HTMLVideoElement, manualTurns?: number) {
  const w = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const h = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!w || !h) throw new Error("No image available");
  const scale = Math.min(1, 2000 / Math.max(w, h));
  const frame = document.createElement("canvas");
  const rotated = document.createElement("canvas");
  try {
    frame.width = Math.round(w * scale);
    frame.height = Math.round(h * scale);
    const { width, height } = frame;
    frame.getContext("2d")!.drawImage(source, 0, 0, width, height);
    const turns = manualTurns ?? await autoRotate(frame);
    if (turns) {
      rotated.width = turns % 2 ? height : width;
      rotated.height = turns % 2 ? width : height;
      const context = rotated.getContext("2d")!;
      context.translate(rotated.width / 2, rotated.height / 2);
      context.rotate(turns * Math.PI / 2);
      context.drawImage(frame, -width / 2, -height / 2);
    }
    const canvas = turns ? rotated : frame;
    const image = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!image || image.size > 3 * 1024 * 1024) throw new Error("Couldn’t encode this photo");
    return { image, autoRotated: manualTurns === undefined && turns !== 0 };
  } finally {
    frame.width = 0;
    rotated.width = 0;
  }
}

// Browser decoding applies EXIF orientation first. Only raster pixels reach
// the shared JPEG encoder, stripping location and other camera metadata.
export async function preparePhoto(file: Blob, manualTurns?: number) {
  // Some mobile browsers return HEIC captures and can decode them locally.
  if (!["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"].includes(file.type) || file.size > 20 * 1024 * 1024) {
    throw new Error("Choose JPG, PNG or WebP photos up to 20 MB each.");
  }
  const url = URL.createObjectURL(file);
  try {
    const source = new Image();
    source.src = url;
    await source.decode();
    return await prepareFrame(source, manualTurns);
  } catch {
    throw new Error("Couldn’t prepare this photo. Try a smaller image or save it as a JPG.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
