// Multi-table lookup for ORB. Probe shared 12-bit prefixes in spaced pairs
// of bytes, then measure exact Hamming distance on all 256 bits of candidates.
// Faster on mobile than a brute-force pass over 200k descriptors per point.
export function makeLookup(bytes) {
  const n = bytes.length / 32
  const tables = []
  for (let offset = 0; offset < 32; offset += 2) {
    const heads = new Int32Array(4096).fill(-1),
      next = new Int32Array(n)
    for (let j = 0; j < n; j++) {
      const key = (bytes[32 * j + offset] << 4) | (bytes[32 * j + offset + 1] >> 4)
      next[j] = heads[key]
      heads[key] = j
    }
    tables.push({ heads, next, offset })
  }
  const db = new Uint32Array(bytes.buffer, bytes.byteOffset, n * 8)
  return function nearest(query, i) {
    const q = new Uint32Array(query.buffer, query.byteOffset + i * 32, 8)
    let best = 62,
      index = -1
    for (const { heads, next, offset } of tables) {
      const key = (query[i * 32 + offset] << 4) | (query[i * 32 + offset + 1] >> 4)
      for (let j = heads[key]; j !== -1; j = next[j]) {
        let dist = 0
        for (let k = 0; k < 8 && dist < best; k++) {
          let x = q[k] ^ db[8 * j + k]
          x -= (x >>> 1) & 0x55555555
          x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
          dist += (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
        }
        if (dist < best) {
          best = dist
          index = j
        }
      }
    }
    return { distance: best, index }
  }
}
