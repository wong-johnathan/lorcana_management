import { makeLookup } from './search.js'
import { embed } from './model.js'

export const methods = ['pHash', 'ORB', 'MobileNet']
export let cards, meta
let vectors, bank, owners, hashes
const cos = Float64Array.from({ length: 16 * 32 }, (_, i) => {
  const u = i >> 5
  return Math.cos((Math.PI * ((i % 32) + 0.5) * u) / 32) * (u ? 1 : Math.SQRT1_2)
})

async function get(file) {
  const r = await fetch(file)
  if (!r.ok) throw new Error('Missing asset: ' + file + '. Run build.py first.')
  return r
}
export async function init() {
  if (!globalThis.cv) throw new Error('OpenCV missing. Run vendor.py first.')
  const [, data, desc, vec] = await Promise.all([
    // OpenCV 4.12 resolves to itself, which is also a thenable. Do not await it directly.
    new Promise((ok, fail) =>
      globalThis.cv.then((c) => {
        globalThis.cv = c
        ok()
      }, fail),
    ),
    get('index.json').then((r) => r.json()),
    get('orb.bin').then((r) => r.arrayBuffer()),
    get('vectors.bin').then((r) => r.arrayBuffer()),
  ])
  meta = data
  cards = data.cards
  vectors = new Float32Array(vec)
  owners = new Uint32Array(desc.byteLength / 32)
  hashes = new Uint8Array(cards.length * 32)
  let base = 0
  cards.forEach((c, i) => {
    c.idx = i
    c.label = c.name + ' · ' + c.set + ' #' + c.number
    owners.fill(i, base, base + c.count)
    base += c.count
    for (let j = 0; j < 32; j++) hashes[i * 32 + j] = parseInt(c.hash.slice(j * 2, j * 2 + 2), 16)
  })
  if (base !== owners.length || cards.length * 576 !== vectors.length)
    throw new Error('Index files inconsistent. Refresh after the build finishes.')
  bank = makeLookup(new Uint8Array(desc))
  return data
}

export function artwork(card) {
  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 200
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(card, -20, -50)
  return canvas
}

function grayOf(art) {
  const rgba = cv.imread(art),
    gray = new cv.Mat()
  try {
    cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY)
    return gray
  } finally {
    rgba.delete()
  }
}

// Separable orthonormal DCT (the shared scale cancels in median thresholding).
const bits = Uint8Array.from({ length: 256 }, (_, n) => n.toString(2).split('1').length - 1)
function perceptual(art) {
  const gray = grayOf(art),
    small = new cv.Mat()
  const rows = new Float64Array(32 * 16),
    dct = new Float64Array(256)
  try {
    cv.resize(gray, small, new cv.Size(32, 32), 0, 0, cv.INTER_AREA)
    const pix = small.data
    for (let y = 0; y < 32; y++)
      for (let u = 0; u < 16; u++)
        for (let x = 0; x < 32; x++) rows[y * 16 + u] += cos[u * 32 + x] * pix[y * 32 + x]
  } finally {
    gray.delete()
    small.delete()
  }
  for (let v = 0; v < 16; v++)
    for (let u = 0; u < 16; u++)
      for (let y = 0; y < 32; y++) dct[v * 16 + u] += cos[v * 32 + y] * rows[y * 16 + u]
  dct[0] = 0
  const sorted = dct.slice().sort(),
    mid = (sorted[127] + sorted[128]) / 2
  const hash = new Uint8Array(32)
  dct.forEach((v, i) => {
    if (v > mid) hash[i >> 3] |= 128 >> (i & 7)
  })
  return cards.map((_, i) => {
    let dist = 0
    for (let j = 0; j < 32; j++) dist += bits[hashes[i * 32 + j] ^ hash[j]]
    return 1 - dist / 256
  })
}

// Independent ORB search: one approximate nearest-neighbor vote per query feature.
// A close feature match carries more weight. Discard distant descriptors.
function orbVotes(art) {
  const gray = grayOf(art),
    mask = new cv.Mat(),
    desc = new cv.Mat()
  const keys = new cv.KeyPointVector()
  const detector = new cv.ORB(100, 1.2, 6, 16, 0, 2, 0, 31, 12)
  const votes = cards.map(() => 0)
  try {
    detector.detectAndCompute(gray, mask, keys, desc)
    for (let i = 0; i < desc.rows; i++) {
      const m = bank(desc.data, i)
      if (m.index !== -1) votes[owners[m.index]] += 1 - m.distance / 62
    }
    return votes
  } finally {
    for (const x of [gray, mask, desc, keys, detector]) x.delete()
  }
}
async function neural(art) {
  const embedding = await embed(art)
  return cards.map((_, idx) => {
    let sum = 0
    for (let j = 0; j < 576; j++) sum += vectors[idx * 576 + j] * embedding[j]
    return sum
  })
}
export async function rank(art, method) {
  const start = performance.now()
  const scores = await { pHash: perceptual, ORB: orbVotes, MobileNet: neural }[method](art)
  const sorted = cards
    .map((c, i) => ({ id: c.id, score: scores[i] }))
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score)
  return { method, ms: performance.now() - start, top: sorted.slice(0, 3) }
}
