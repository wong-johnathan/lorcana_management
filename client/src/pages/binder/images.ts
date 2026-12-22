// Decode one file at a time, apply its orientation, and send only raster pixels.
// This also strips EXIF location and camera metadata from phone photos.
export async function preparePhoto(file: File) {
  // Some mobile browsers return HEIC captures and can decode them locally.
  if (!["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"].includes(file.type) || file.size > 20 * 1024 * 1024) {
    throw new Error("Choose JPG, PNG or WebP photos up to 20 MB each.");
  }
  const url = URL.createObjectURL(file);
  try {
    const source = new Image();
    source.src = url;
    await source.decode();
    const scale = Math.min(1, 2000 / Math.max(source.naturalWidth, source.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(source.naturalWidth * scale);
    canvas.height = Math.round(source.naturalHeight * scale);
    const context = canvas.getContext("2d")!;
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const image = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!image || image.size > 3 * 1024 * 1024) throw new Error();
    return image;
  } catch {
    throw new Error("Couldn’t prepare this photo. Try a smaller image or save it as a JPG.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
