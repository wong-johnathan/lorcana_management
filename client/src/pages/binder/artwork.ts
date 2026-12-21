import type { Pocket } from "../../types/binder";
import { cardName, titleKey } from "./review";

const base = "/beta/artwork-test/";
const width = 10, height = 14, size = width * height * 3;

// A tiny RGB template covers the whole card. Promos can share artwork but
// have very different text boxes. Normalize the art and lower half separately
// so the difference in brightness between them doesn't dominate the score.
function readWindow(pixels: ImageData, x: number, y: number, output: Float32Array) {
  const data = pixels.data, half = size / 2;
  let sum = 0, squares = 0, index = 0;
  for (let row = 0; row < height; row++) {
    let offset = ((y + row) * pixels.width + x) * 4;
    for (let col = 0; col < width; col++, offset++) {
      for (let channel = 0; channel < 3; channel++) {
        const value = data[offset++];
        output[index++] = value;
        sum += value;
        squares += value * value;
      }
    }
    if (index % half === 0) {
      const norm = Math.sqrt(2 * (squares - sum * sum / half));
      if (norm < 8 * Math.sqrt(size)) return false;
      for (let i = index - half; i < index; i++) output[i] = (output[i] - sum / half) / norm;
      sum = squares = 0;
    }
  }
  return true;
}

function similarity(a: Float32Array, b: Float32Array) {
  let score = 0;
  for (let i = 0; i < size; i++) score += a[i] * b[i];
  return score;
}

function context(w: number, h: number) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  return ctx;
}

async function templates(ids: number[], signal: AbortSignal) {
  const get = async (file: string) => {
    const response = await fetch(base + file, { signal, mode: "same-origin" });
    if (!response.ok) throw new Error("Artwork unavailable");
    return response;
  };
  const { cards }: { cards: { id: number }[] } = await (await get("index.json")).json();
  const sheets = new Map<number, number[]>();
  for (const id of ids) {
    const index = cards.findIndex(card => card.id === id);
    if (index < 0) continue;
    const sheet = Math.floor(index / 100);
    if (!sheets.has(sheet)) sheets.set(sheet, []);
    sheets.get(sheet)!.push(index);
  }
  if (sheets.size > 10) throw new Error("Too many artwork sheets");
  const result = new Map<number, { pixels: Float32Array; score: number }>();
  // A missing sheet should only affect titles that use it.
  await Promise.allSettled([...sheets].map(async ([sheet, indices]) => {
    const bitmap = await createImageBitmap(await (await get("thumbs/" + sheet + ".jpg")).blob());
    try {
      const ctx = context(width, height);
      for (const i of indices) {
        ctx.drawImage(bitmap, (i % 10) * 100, Math.floor(i / 10) % 10 * 140, 100, 140, 0, 0, width, height);
        const pixels = new Float32Array(size);
        if (!readWindow(ctx.getImageData(0, 0, width, height), 0, 0, pixels)) continue;
        result.set(cards[i].id, { pixels, score: 0 });
      }
    } finally {
      bitmap.close();
    }
  }));
  return result;
}

export async function rankArtwork(image: Blob, pockets: Pocket[], signal: AbortSignal): Promise<Pocket[]> {
  const eligible = pockets.filter(({ detection, candidates, confident }) =>
    !confident && candidates.length > 1 &&
    candidates.every(c => titleKey(cardName(c)) === titleKey(cardName(detection))));
  const ids = [...new Set(eligible.flatMap(p => p.candidates.map(c => c.externalId)))];
  // Bound the work on phones. Larger candidate lists retain title-based ranges.
  if (!ids.length || ids.length > 16 || signal.aborted) return pockets;
  try {
    const refs = await templates(ids, AbortSignal.any([signal, AbortSignal.timeout(6000)]));
    // Compare only complete sets. A missing rival can create a false winner.
    const comparable = new Set(eligible.filter(p => p.candidates.every(c => refs.has(c.externalId))));
    if (!comparable.size || signal.aborted) return pockets;
    const bitmap = await createImageBitmap(image);
    try {
      // The vision response omits empty sleeves. Sweep the page, allowing
      // space for a phone screenshot's toolbar and borders around the binder.
      const patch = new Float32Array(size);
      const short = Math.min(bitmap.width, bitmap.height);
      if (Math.max(bitmap.width, bitmap.height) > short * 3) return pockets;
      for (let span = 20; span <= 56; span += 3) {
        if (signal.aborted) return pockets;
        const w = Math.round(bitmap.width * span / short), h = Math.round(bitmap.height * span / short);
        const ctx = context(w, h);
        ctx.drawImage(bitmap, 0, 0, w, h);
        const page = ctx.getImageData(0, 0, w, h);
        for (let y = 0; y <= h - height; y++) {
          for (let x = 0; x <= w - width; x++) {
            if (!readWindow(page, x, y, patch)) continue;
            for (const ref of refs.values()) ref.score = Math.max(ref.score, similarity(patch, ref.pixels));
          }
        }
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    } finally {
      bitmap.close();
    }
    if (signal.aborted) return pockets;
    return pockets.map(pocket => {
      if (!comparable.has(pocket)) return pocket;
      const ranked = [...pocket.candidates].sort((a, b) => refs.get(b.externalId)!.score - refs.get(a.externalId)!.score);
      const best = refs.get(ranked[0].externalId)!;
      if (best.score < 0.8) return pocket;
      // Near-identical reprints can only be suggested together. If distinct
      // designs both score well, the photo may contain multiple printings.
      const group = ranked.filter(c => similarity(best.pixels, refs.get(c.externalId)!.pixels) > 0.94);
      const others = ranked.filter(c => !group.includes(c));
      if (!others.length || best.score - refs.get(others[0].externalId)!.score < 0.07) return pocket;
      const candidates = [...group, ...others];
      return { ...pocket, candidates, visualIds: group.map(c => c.id) };
    });
  } catch {
    // Scanner assets are optional on lightweight builds and slow connections.
    return pockets;
  }
}
