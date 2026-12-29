const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const source = path.join(root, 'node_modules', 'onnxruntime-web', 'dist')
const version = require(path.join(root, 'node_modules', 'onnxruntime-web', 'package.json')).version
const destination = path.join(root, 'public', 'onnxruntime', version)
const assets = [
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.jsep.mjs',
  'ort-wasm-simd-threaded.jsep.wasm',
]

fs.mkdirSync(destination, { recursive: true })
for (const asset of assets) {
  const from = path.join(source, asset)
  const to = path.join(destination, asset)
  if (!fs.existsSync(from)) {
    throw new Error(`ONNX Runtime Web asset is missing: ${from}`)
  }
  fs.copyFileSync(from, to)
}
