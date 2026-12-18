// All corners use source-image coordinates (independent of the CSS zoom).
const ratio = 360 / 504
const distance = ([x, y], [u, v]) => Math.hypot(x - u, y - v)
const scale = (quad, x, y) => quad?.map(([u, v]) => [u * x, v * y]) ?? null

function frame(source, limit, out = document.createElement('canvas')) {
  const width = source.videoWidth || source.width
  const height = source.videoHeight || source.height
  const s = Math.min(1, limit / Math.max(width, height))
  if (out.width !== Math.round(width * s)) out.width = Math.round(width * s)
  if (out.height !== Math.round(height * s)) out.height = Math.round(height * s)
  out.getContext('2d', { willReadFrequently: true }).drawImage(source, 0, 0, out.width, out.height)
  return out
}

// approxPolyDP returns a cycle, with arbitrary winding and starting vertex.
function order(data) {
  const p = Array.from({ length: 4 }, (_, i) => [data[i * 2], data[i * 2 + 1]])
  const cross = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0])
  if (cross < 0) p.reverse()
  const y = p.map(([, v], i) => v + p[(i + 1) % 4][1])
  const first = y.indexOf(Math.min(...y))
  return p.slice(first).concat(p.slice(0, first))
}

function plausible(quad) {
  const sides = quad.map((p, i) => distance(p, quad[(i + 1) % 4]))
  const width = sides[0] + sides[2]
  const height = sides[1] + sides[3]
  if (Math.abs(Math.min(width, height) / Math.max(width, height) - ratio) > 0.17) return false
  // Reject extremely foreshortened views and parallelograms with acute corners.
  return sides.every((a, i) => {
    const b = sides[(i + 1) % 4]
    const diagonal = distance(quad[i], quad[(i + 2) % 4])
    return (
      a > 24 && a < 1.8 * sides[(i + 2) % 4] && Math.abs(a * a + b * b - diagonal * diagonal) < 1.1 * a * b
    )
  })
}

export function detect(canvas) {
  const cv = globalThis.cv
  const small = Math.max(canvas.width, canvas.height) > 640 ? frame(canvas, 640) : canvas
  const { width, height } = small
  const src = cv.imread(small)
  const hull = new cv.Mat(),
    gray = new cv.Mat(),
    mask = new cv.Mat(),
    poly = new cv.Mat()
  const hierarchy = new cv.Mat(),
    contours = new cv.MatVector()
  const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5))
  let best = null,
    area = width * height * 0.075
  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY)
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0)
    // Edges work on patterned tables. Thresholding recovers the black border
    // when shadows interrupt an edge. Prefer the outermost outline.
    for (const pass of ['edge', 58, 14]) {
      if (pass === 'edge') cv.Canny(gray, mask, 16, 48)
      else cv.threshold(gray, mask, pass, 255, cv.THRESH_BINARY_INV)
      cv.morphologyEx(mask, mask, cv.MORPH_CLOSE, kernel)
      cv.findContours(mask, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE)
      for (let i = 0; i < contours.size(); i++) {
        const contour = contours.get(i)
        try {
          const size = cv.contourArea(contour)
          if (size < area) continue
          // Glare can interrupt an edge and pull the outline into the artwork.
          // Bridge those gaps, but reject sparse outlines with little support.
          cv.convexHull(contour, hull)
          if (size < cv.contourArea(hull) * 0.58) continue
          cv.approxPolyDP(hull, poly, cv.arcLength(hull, true) * 0.025, true)
          if (poly.rows !== 4 || !cv.isContourConvex(poly)) continue
          const quad = order(poly.data32S)
          // A dark table can be returned as a contour around the entire video.
          if (quad.some(([x, y]) => x <= 1 || y <= 1 || x >= width - 2 || y >= height - 2)) continue
          if (!plausible(quad)) continue
          best = quad
          area = size
        } finally {
          contour.delete()
        }
      }
    }
    // A tight upload often exposes only the inner edge of the inked frame.
    // Preserve the printed margins if the entire image is already card-sized.
    if (
      best &&
      Math.abs(Math.min(width, height) / Math.max(width, height) - ratio) < 0.015 &&
      area > width * height * 0.72
    ) {
      return [
        [0, 0],
        [canvas.width - 1, 0],
        [canvas.width - 1, canvas.height - 1],
        [0, canvas.height - 1],
      ]
    }
    return scale(best, canvas.width / width, canvas.height / height)
  } finally {
    for (const obj of [src, hull, gray, mask, poly, hierarchy, contours, kernel]) obj.delete()
  }
}

export function rectify(canvas, quad) {
  const cv = globalThis.cv
  // Cap WASM allocations even when a phone supplies a multi-megapixel photo.
  const source = Math.max(canvas.width, canvas.height) > 2048 ? frame(canvas, 2048) : canvas
  const { width, height } = source
  const corners = scale(quad, width / canvas.width, height / canvas.height) ?? [
    [0, 0],
    [width - 1, 0],
    [width - 1, height - 1],
    [0, height - 1],
  ]
  if (
    distance(corners[0], corners[1]) + distance(corners[2], corners[3]) >
    distance(corners[1], corners[2]) + distance(corners[3], corners[0])
  ) {
    corners.push(corners.shift())
  }
  const src = cv.imread(source),
    dst = new cv.Mat()
  const from = cv.matFromArray(4, 1, cv.CV_32FC2, corners.flat())
  const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, 359, 0, 359, 503, 0, 503])
  let matrix
  try {
    matrix = cv.getPerspectiveTransform(from, to)
    cv.warpPerspective(src, dst, matrix, new cv.Size(360, 504), cv.INTER_LINEAR, cv.BORDER_REPLICATE)
    const result = document.createElement('canvas')
    cv.imshow(result, dst)
    return result
  } finally {
    for (const obj of [src, dst, from, to, matrix]) obj?.delete()
  }
}

export async function startCamera(video, { onFrame = () => {}, onCapture, onError = console.error }) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Camera access needs HTTPS or localhost. You can still choose a photo.')
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
  })
  const preview = document.createElement('canvas')
  let timer,
    stopped = false,
    auto = true,
    lastTime = -1
  let anchor = null,
    stableSince = 0,
    absentSince = 0,
    locked = false,
    busy = false

  function stop() {
    stopped = true
    clearTimeout(timer)
    window.removeEventListener('pagehide', stop)
    for (const track of stream.getTracks()) {
      track.removeEventListener('ended', disconnected)
      track.stop()
    }
    if (video.srcObject === stream) video.srcObject = null
  }

  function disconnected() {
    stop()
    onError(new Error('The camera disconnected. Open it again to resume scanning.'))
  }

  async function capture() {
    if (stopped || busy || video.readyState < 2) return
    busy = true
    try {
      const photo = frame(video, 1920)
      const quad = detect(photo)
      locked = true
      absentSince = 0
      await onCapture(photo, quad)
    } catch (e) {
      if (!stopped) onError(e)
    } finally {
      busy = false
    }
  }

  function tick() {
    if (stopped) return
    try {
      if (!document.hidden && !busy && video.readyState >= 2 && video.currentTime !== lastTime) {
        lastTime = video.currentTime
        frame(video, 640, preview)
        const quad = detect(preview)
        const { width, height } = preview
        onFrame(quad, width, height)
        const now = performance.now()
        if (!quad) {
          anchor = null
          // One missed frame should never count as presenting a new card.
          if (!absentSince) absentSince = now
          if (now - absentSince > 850) locked = false
        } else {
          absentSince = 0
          if (!anchor || quad.some((p, i) => distance(p, anchor[i]) > Math.min(width, height) * 0.035)) {
            anchor = quad
            stableSince = now
          } else if (auto && !locked && now - stableSince >= 450) {
            void capture()
          }
        }
      }
      if (!stopped) timer = setTimeout(tick, 125)
    } catch (e) {
      stop()
      onError(e)
    }
  }

  window.addEventListener('pagehide', stop)
  for (const track of stream.getVideoTracks()) track.addEventListener('ended', disconnected)
  try {
    video.playsInline = video.muted = true
    video.srcObject = stream
    await video.play()
    timer = setTimeout(tick, 0)
    return {
      stop,
      capture,
      setAuto(enabled) {
        auto = enabled
        anchor = null
      },
    }
  } catch (e) {
    stop()
    throw e
  }
}
