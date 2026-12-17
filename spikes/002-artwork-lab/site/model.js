// Exact RGB layout, ImageNet normalization and feature scaling used by model.py.
let pending
async function load() {
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmPaths = new URL('./vendor/', import.meta.url).href
  const url = new URL('./model.onnx', import.meta.url)
  return ort.InferenceSession.create(url.href, { executionProviders: ['wasm'] })
}

export async function embed(art) {
  if (art.width !== 320 || art.height !== 200) {
    throw new Error('Expected a 320 by 200 artwork crop')
  }
  pending ??= load().catch((error) => {
    pending = undefined
    throw error
  })
  const session = await pending
  const rgba = art.getContext('2d').getImageData(0, 0, 320, 200).data
  const size = 320 * 200
  const input = new Float32Array(size * 3)
  for (let i = 0; i < size; i++) {
    input[i] = (rgba[4 * i] / 255 - 0.485) / 0.229
    input[i + size] = (rgba[4 * i + 1] / 255 - 0.456) / 0.224
    input[i + 2 * size] = (rgba[4 * i + 2] / 255 - 0.406) / 0.225
  }
  const tensor = new ort.Tensor('float32', input, [1, 3, 200, 320])
  const { features } = await session.run({ pixel_values: tensor })
  const data = features.data
  let sum = 0
  for (const v of data) sum += v * v
  const scale = 1 / Math.max(1e-12, Math.sqrt(sum))
  return data.map((v) => v * scale)
}
