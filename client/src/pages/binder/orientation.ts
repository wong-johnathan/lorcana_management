// Each 10×14 grid weights one feature of an upright Lorcana card, including
// the ink symbol at top left, the rules box and the footer. Fitted offline
// from catalog thumbnails with spikes/002-artwork-lab/orientation.py.
const edges = [
   -1,   6,  -4,   1,   1,  -2,   2,   2,   3,  -3,
    9,  18, -10,  -1,  -5,   3,   0,  -4,  -3,  -1,
   -5,  -7,   1,   3,   5,  -1,   1,   0,  -2,   0,
    2,  -2,   0,   0,   1,   0,   2,   1,  -1,  -1,
    0,  -1,   2,  -1,   1,   0,   0,  -1,   0,   0,
    0,  -1,   1,   0,   1,   1,  -1,   0,   0,  -3,
    1,  -2,   1,  -2,   0,   1,   2,   1,  -1,   0,
    0,  -2,  -1,   2,  -3,   1,  -3,   0,  -2,   4,
    0,   1,   1,   0,  -1,   3,  -3,   6,   2,  -3,
    8,  -3,  -1,   1,   1,   1,  -1,  -1,   3,   4,
   -4,   2,   5,   1,   0,  -3,   0,   3,  -6,  -4,
   -1,  -1,   4,   3,   0,  -5,  -1,   1,  -8,   6,
    4,  -6,  -1,  -1,  -5,  -2,   0,  -2,  -6,   8,
    1,   5,  -6, -11,   5,  12,  -5,  -4,   5,  -1
];
const light = [
    0,  -3,   0,   0,  -1,  -1,   0,  -1,  -3,  -2,
   -2,  -6,   3,   0,   0,   0,  -1,   1,   1,  -1,
    0,   0,   1,   0,   1,  -1,   0,   2,   1,  -1,
    1,  -1,   0,   2,   1,   0,   4,   2,   0,   0,
   -1,  -1,   0,   1,  -2,   0,  -1,  -1,  -1,   0,
    0,   1,   1,   1,  -2,   1,  -2,   3,   3,  -2,
   -2,  -2,   0,  -1,   0,   3,   0,   0,   3,   0,
    0,   4,   2,   0,  -1,   1,  -1,   1,   0,  -1,
   -2,   5,   2,   1,   0,   3,  -2,   3,   0,  -2,
   -2,  -1,  -4,  -2,  -1,  -3,  -6,  -1,   5,  -1,
   -1,   4,   2,   1,   2,   2,   1,   3,   5,  -2,
   -2,   1,  -2,  -1,   0,   1,   1,  -1,   2,  -3,
   -3,   2,   3,   3,   2,   4,   4,   1,   3,   2,
   -3,   1,  -1,  -3,  -5,  -7,  -4,  -2,  -1,  -2
];

const center = (values: number[]) => {
  const mean = values.reduce((sum, n) => sum + n, 0) / values.length;
  return values.map(n => n - mean);
};
const edgeWeights = center(edges), lightWeights = center(light);
const norm = Math.hypot(...edgeWeights, ...lightWeights) * Math.SQRT2;
const minHit = 0.145;

// Summed area tables let us sample any square in constant time.
function features({ data, width, height }: ImageData) {
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = (data[4 * i] + data[4 * i + 1] * 2 + data[4 * i + 2]) >> 2;
  }
  const intensity = new Int32Array(gray.length), detail = new Int32Array(gray.length);
  for (let y = 1; y < height; y++) {
    let edgeSum = 0, lightSum = 0;
    for (let i = y * width + 1; i < (y + 1) * width; i++) {
      lightSum += gray[i];
      edgeSum += Math.abs(gray[i] - gray[i - 1]) + Math.abs(gray[i] - gray[i - width]);
      intensity[i] = lightSum + intensity[i - width];
      detail[i] = edgeSum + detail[i - width];
    }
  }
  return { intensity, detail };
}

type Hit = { x: number; y: number; score: number };

function vote(hits: Hit[]) {
  // Don't let several overlapping windows on one ink symbol win a vote.
  const best: Hit[] = [];
  for (const hit of hits.sort((a, b) => b.score - a.score)) {
    if (best.some(other => Math.abs(hit.x - other.x) < 12 && Math.abs(hit.y - other.y) < 16)) continue;
    best.push(hit);
    if (best.length === 6) break;
  }
  return best.length < 2 ? 0 : best.reduce((sum, hit) => sum + hit.score - minHit, 0);
}

// Score opposite directions together, sharing the variance of each window.
// Each cell overlaps its neighbors by half, so the template samples every other cell.
function match(detail: Float32Array, intensity: Float32Array, width: number, height: number, sideways: boolean) {
  const across = sideways ? -width : 1, down = sideways ? 1 : width;
  const start = sideways ? (height - 1) * width : 0;
  const cols = sideways ? height : width, rows = sideways ? width : height;
  const offsets = edgeWeights.map((_, i) => 2 * ((i % 10) * across + Math.floor(i / 10) * down));
  const n = offsets.length;
  const forward: Hit[] = [], reverse: Hit[] = [];
  for (let y = 0; y < rows - 26; y++) {
    for (let x = 0; x < cols - 18; x++) {
      const startCell = start + y * down + x * across;
      let eSum = 0, eSquares = 0, lSum = 0, lSquares = 0;
      let eForward = 0, lForward = 0, eReverse = 0, lReverse = 0;
      for (let i = 0; i < n; i++) {
        const cell = startCell + offsets[i];
        const edge = detail[cell], level = intensity[cell];
        eSum += edge;
        eSquares += edge * edge;
        lSum += level;
        lSquares += level * level;
        eForward += edge * edgeWeights[i];
        lForward += level * lightWeights[i];
        eReverse += edge * edgeWeights[n - 1 - i];
        lReverse += level * lightWeights[n - 1 - i];
      }
      // Regularize low-contrast patches as in the offline fit.
      const edgeScale = Math.sqrt(eSquares - eSum * eSum / n + 5 ** 2 * n);
      const lightScale = Math.sqrt(lSquares - lSum * lSum / n + 18 ** 2 * n);
      const a = (eForward / edgeScale + lForward / lightScale) / norm;
      const b = (eReverse / edgeScale + lReverse / lightScale) / norm;
      if (a > minHit) forward.push({ x, y, score: a });
      if (b > minHit) reverse.push({ x, y, score: b });
    }
  }
  return [vote(forward), vote(reverse)];
}

// Return clockwise quarter turns. Test multiple card sizes so gallery toolbars,
// empty sleeves and a wide two-page spread don't dictate the orientation.
export async function detectTurns(pixels: ImageData) {
  const { width, height } = pixels;
  const { intensity, detail } = features(pixels);
  const scores = [0, 0, 0, 0];
  const long = Math.max(width, height);
  let lastYield = performance.now();
  for (let size = Math.max(6, Math.round(long / 75)); size <= long / 23; size++) {
    const step = size / 2;
    const w = Math.floor((width - 1) / step) - 1, h = Math.floor((height - 1) / step) - 1;
    if (Math.min(w, h) < 19) break;
    const sample = (sums: Int32Array, i: number) =>
      (sums[i + size * width + size] - sums[i + size * width] - sums[i + size] + sums[i]) / (size * size);
    const edges = new Float32Array(w * h), light = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = Math.floor(y * step) * width + Math.floor(x * step);
        edges[y * w + x] = sample(detail, i);
        light[y * w + x] = sample(intensity, i);
      }
    }
    for (const turn of [0, 1]) {
      const [a, b] = match(edges, light, w, h, turn === 1);
      scores[turn] = Math.max(scores[turn], a);
      scores[turn + 2] = Math.max(scores[turn + 2], b);
    }
    if (performance.now() - lastYield > 16) {
      await new Promise(resolve => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
  }
  const best = Math.max(...scores), turns = scores.indexOf(best);
  const runnerUp = Math.max(...scores.filter((_, i) => i !== turns));
  // Favor leaving the photo alone when clutter or mixed card directions
  // produce strong competing votes. These are scores, not probabilities.
  return best >= 0.26 && best - runnerUp >= 0.12 && best >= runnerUp * 1.5 ? turns : 0;
}
