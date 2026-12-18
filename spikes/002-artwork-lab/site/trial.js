import { detect, rectify } from './camera.js'
import { rank, artwork, methods } from './match.js'

export async function decode(source) {
  const image = new Image()
  const local = source instanceof Blob
  image.src = local ? URL.createObjectURL(source) : source
  try {
    await image.decode()
    const scale = Math.min(1, 1920 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(image.naturalWidth * scale)
    canvas.height = Math.round(image.naturalHeight * scale)
    canvas
      .getContext('2d', { willReadFrequently: true })
      .drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas
  } finally {
    if (local) URL.revokeObjectURL(image.src)
  }
}

export async function trial(source, { cropped = false, corners, flip = false, enabled = methods } = {}) {
  const start = performance.now()
  const quad = cropped ? null : corners === undefined ? detect(source) : corners
  const card = quad || cropped ? rectify(source, quad) : null
  if (card && flip) {
    const ctx = card.getContext('2d')
    ctx.setTransform(-1, 0, 0, -1, card.width, card.height)
    ctx.drawImage(card, 0, 0)
    ctx.resetTransform()
  }
  const art = card ? artwork(card) : null
  const prep = performance.now() - start
  const results = []
  if (art)
    for (const method of enabled) {
      try {
        results.push(await rank(art, method))
      } catch (e) {
        console.error(method, e)
        results.push({ method, error: String(e), top: [], ms: null })
      }
    }
  return { source, card, art, quad, prep, results, detected: !!art, ms: performance.now() - start }
}
