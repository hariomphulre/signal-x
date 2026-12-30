export interface BrowserDetection {
  x1: number
  y1: number
  x2: number
  y2: number
  confidence: number
  label: string
  source?: DetectionSource
}

export type DetectionSource = 'traffic' | 'accident' | 'ambulance'

interface ModelManifest {
  format: 'onnx'
  task: 'detect'
  model: string
  sha256: string
  imageSize: number
  names: Record<string, string>
  input: { name: string; shape: Array<number | string | null> }
  outputs: Array<{ name: string; shape: Array<number | string | null> }>
}

type Ort = typeof import('onnxruntime-web')
type Session = Awaited<ReturnType<Ort['InferenceSession']['create']>>

interface LoadedModel {
  ort: Ort
  session: Session
  manifest: ModelManifest
  provider: 'webgpu' | 'wasm'
}

const modelCache = new Map<string, Promise<LoadedModel>>()
const inferenceTails = new Map<string, Promise<void>>()
const VEHICLE_LABELS = new Set(['car', 'bike', 'motorcycle', 'motorbike', 'bus', 'truck'])
const CONFIDENCE_THRESHOLD = 0.5
const NMS_IOU_THRESHOLD = 0.7
const ORT_ASSET_BASE = '/onnxruntime/1.31.1'

export function normalizeVehicleType(label: string): string | null {
  const normalized = label.trim().toLowerCase()
  if (normalized === 'car') return 'Car'
  if (normalized === 'bike' || normalized === 'motorcycle' || normalized === 'motorbike') return 'Bike'
  if (normalized === 'bus') return 'Bus'
  if (normalized === 'truck') return 'Truck'
  return null
}

async function createRuntime(): Promise<{ ort: Ort; useWebGpu: boolean }> {
  const useWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator
  if (useWebGpu) {
    try {
      const gpu = await import('onnxruntime-web/webgpu')
      gpu.env.wasm.wasmPaths = {
        mjs: `${ORT_ASSET_BASE}/ort-wasm-simd-threaded.jsep.mjs`,
        wasm: `${ORT_ASSET_BASE}/ort-wasm-simd-threaded.jsep.wasm`,
      }
      return { ort: gpu as Ort, useWebGpu: true }
    } catch (error) {
      console.warn('WebGPU runtime could not load; using ONNX Runtime WASM.', error)
    }
  }
  const ort = (await import('onnxruntime-web')) as Ort
  ort.env.wasm.wasmPaths = {
    mjs: `${ORT_ASSET_BASE}/ort-wasm-simd-threaded.mjs`,
    wasm: `${ORT_ASSET_BASE}/ort-wasm-simd-threaded.wasm`,
  }
  return { ort, useWebGpu: false }
}

async function loadModel(modelUrl: string): Promise<LoadedModel> {
  const cached = modelCache.get(modelUrl)
  if (cached) return cached

  const loading = (async () => {
    const manifestUrl = `${modelUrl}.json`
    const manifestResponse = await fetch(manifestUrl, { cache: 'no-cache' })
    if (!manifestResponse.ok) throw new Error(`Model metadata request failed (${manifestResponse.status}).`)
    const manifest = (await manifestResponse.json()) as ModelManifest
    if (
      manifest.format !== 'onnx' ||
      manifest.task !== 'detect' ||
      manifest.model !== modelUrl.split('/').pop() ||
      !manifest.input?.name ||
      !/^[a-f\d]{64}$/i.test(manifest.sha256) ||
      !Number.isFinite(manifest.imageSize) ||
      !manifest.names ||
      !Array.isArray(manifest.input.shape) ||
      manifest.input.shape.length !== 4 ||
      manifest.input.shape[0] !== 1 ||
      manifest.input.shape[1] !== 3 ||
      manifest.input.shape[2] !== manifest.imageSize ||
      manifest.input.shape[3] !== manifest.imageSize ||
      !Array.isArray(manifest.outputs) ||
      manifest.outputs.length !== 1 ||
      !manifest.outputs[0]?.name
    ) {
      throw new Error('The ONNX model metadata is incomplete.')
    }

    const { ort, useWebGpu } = await createRuntime()
    const versionedModelUrl = `${modelUrl}?v=${manifest.sha256}`
    const options = { graphOptimizationLevel: 'all' as const }
    let provider: 'webgpu' | 'wasm' = useWebGpu ? 'webgpu' : 'wasm'
    let session: Session
    try {
      session = await ort.InferenceSession.create(versionedModelUrl, {
        ...options,
        executionProviders: [provider],
      })
    } catch (error) {
      if (provider === 'wasm') throw error
      console.warn('WebGPU model initialization failed; retrying with WASM.', error)
      provider = 'wasm'
      session = await ort.InferenceSession.create(versionedModelUrl, {
        ...options,
        executionProviders: ['wasm'],
      })
    }
    if (
      !session.inputNames.includes(manifest.input.name) ||
      !session.outputNames.includes(manifest.outputs[0].name)
    ) {
      await session.release()
      throw new Error('ONNX input metadata does not match the model.')
    }
    return { ort, session, manifest, provider }
  })()

  modelCache.set(modelUrl, loading)
  try {
    return await loading
  } catch (error) {
    modelCache.delete(modelUrl)
    throw error
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function prepareTensor(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  ort: Ort,
  imageSize: number,
  inputShape: Array<number | string | null>
) {
  const sourceWidth = video.videoWidth
  const sourceHeight = video.videoHeight
  if (!sourceWidth || !sourceHeight) throw new Error('The live video frame is not ready yet.')

  const scale = Math.min(imageSize / sourceWidth, imageSize / sourceHeight)
  const resizedWidth = Math.max(1, Math.round(sourceWidth * scale))
  const resizedHeight = Math.max(1, Math.round(sourceHeight * scale))
  const padLeft = Math.floor((imageSize - resizedWidth) / 2)
  const padTop = Math.floor((imageSize - resizedHeight) / 2)

  canvas.width = imageSize
  canvas.height = imageSize
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Browser canvas is unavailable for ONNX preprocessing.')
  context.fillStyle = 'rgb(114, 114, 114)'
  context.fillRect(0, 0, imageSize, imageSize)
  context.drawImage(video, padLeft, padTop, resizedWidth, resizedHeight)

  const pixels = context.getImageData(0, 0, imageSize, imageSize).data
  const planeSize = imageSize * imageSize
  const input = new Float32Array(3 * planeSize)
  for (let index = 0; index < planeSize; index += 1) {
    input[index] = pixels[index * 4] / 255
    input[planeSize + index] = pixels[index * 4 + 1] / 255
    input[planeSize * 2 + index] = pixels[index * 4 + 2] / 255
  }

  const shape = inputShape.map((part, index) => {
    if (typeof part === 'number' && part > 0) return part
    return index === 0 ? 1 : index === 1 ? 3 : imageSize
  })
  return {
    tensor: new ort.Tensor('float32', input, shape),
    transform: { scale, padLeft, padTop, sourceWidth, sourceHeight },
  }
}

function intersectionOverUnion(a: BrowserDetection, b: BrowserDetection): number {
  const left = Math.max(a.x1, b.x1)
  const top = Math.max(a.y1, b.y1)
  const right = Math.min(a.x2, b.x2)
  const bottom = Math.min(a.y2, b.y2)
  const intersection = Math.max(0, right - left) * Math.max(0, bottom - top)
  const areaA = Math.max(0, a.x2 - a.x1) * Math.max(0, a.y2 - a.y1)
  const areaB = Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1)
  return intersection / Math.max(areaA + areaB - intersection, 1e-6)
}

function className(names: Record<string, string>, classIndex: number): string {
  return names[String(classIndex)] ?? String(classIndex)
}

function decodeOutput(
  values: Float32Array,
  outputShape: readonly number[],
  names: Record<string, string>,
  transform: { scale: number; padLeft: number; padTop: number; sourceWidth: number; sourceHeight: number }
): BrowserDetection[] {
  const detections: BrowserDetection[] = []
  if (outputShape.length !== 3 || outputShape[0] !== 1) {
    throw new Error(`Unsupported YOLO output shape: [${outputShape.join(', ')}].`)
  }

  const axisA = outputShape[1]
  const axisB = outputShape[2]
  // Ultralytics end-to-end detection exports max_det=300 rows of xyxy/conf/class.
  // A raw two-class YOLO head also has six channels, so checking only for a 6
  // dimension misreads those raw [1, 6, anchors] outputs as end-to-end boxes.
  const endToEnd = (axisB === 6 && axisA === 300) || (axisA === 6 && axisB === 300)
  const channelsFirst = endToEnd ? axisB !== 6 : axisA < axisB
  const channels = channelsFirst ? axisA : axisB
  const candidates = channelsFirst ? axisB : axisA
  const at = (candidate: number, channel: number) =>
    channelsFirst ? values[channel * candidates + candidate] : values[candidate * channels + channel]

  for (let candidate = 0; candidate < candidates; candidate += 1) {
    let x1: number
    let y1: number
    let x2: number
    let y2: number
    let score: number
    let detectedClass: number

    if (endToEnd) {
      x1 = at(candidate, 0)
      y1 = at(candidate, 1)
      x2 = at(candidate, 2)
      y2 = at(candidate, 3)
      score = at(candidate, 4)
      detectedClass = Math.round(at(candidate, 5))
    } else {
      if (channels < 5) throw new Error(`Unsupported YOLO output channel count: ${channels}.`)
      const cx = at(candidate, 0)
      const cy = at(candidate, 1)
      const width = at(candidate, 2)
      const height = at(candidate, 3)
      let objectness = 1
      let firstClass = 4
      if (channels - 5 === Object.keys(names).length) {
        objectness = at(candidate, 4)
        firstClass = 5
      }
      let classScore = -Infinity
      detectedClass = 0
      for (let index = firstClass; index < channels; index += 1) {
        const value = at(candidate, index)
        if (value > classScore) {
          classScore = value
          detectedClass = index - firstClass
        }
      }
      score = objectness * classScore
      x1 = cx - width / 2
      y1 = cy - height / 2
      x2 = cx + width / 2
      y2 = cy + height / 2
    }

    if (
      ![x1, y1, x2, y2, score].every(Number.isFinite) ||
      score <= CONFIDENCE_THRESHOLD
    ) continue
    const label = className(names, detectedClass)
    const left = clamp((x1 - transform.padLeft) / transform.scale, 0, transform.sourceWidth)
    const top = clamp((y1 - transform.padTop) / transform.scale, 0, transform.sourceHeight)
    const right = clamp((x2 - transform.padLeft) / transform.scale, 0, transform.sourceWidth)
    const bottom = clamp((y2 - transform.padTop) / transform.scale, 0, transform.sourceHeight)
    if (right <= left || bottom <= top) continue
    detections.push({ x1: left, y1: top, x2: right, y2: bottom, confidence: score, label })
  }

  detections.sort((a, b) => b.confidence - a.confidence)
  const kept: BrowserDetection[] = []
  for (const item of detections) {
    if (kept.every((existing) => existing.label !== item.label || intersectionOverUnion(existing, item) < NMS_IOU_THRESHOLD)) {
      kept.push(item)
      if (kept.length >= 100) break
    }
  }
  return kept
}

export function drawDetections(
  canvas: HTMLCanvasElement,
  video: HTMLVideoElement,
  detections: BrowserDetection[],
  fit: 'cover' | 'contain'
): void {
  const width = video.clientWidth
  const height = video.clientHeight
  if (!width || !height || !video.videoWidth || !video.videoHeight) return
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
  canvas.width = Math.round(width * pixelRatio)
  canvas.height = Math.round(height * pixelRatio)
  const context = canvas.getContext('2d')
  if (!context) return
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
  context.clearRect(0, 0, width, height)
  const scale = fit === 'cover'
    ? Math.max(width / video.videoWidth, height / video.videoHeight)
    : Math.min(width / video.videoWidth, height / video.videoHeight)
  const offsetX = (width - video.videoWidth * scale) / 2
  const offsetY = (height - video.videoHeight * scale) / 2
  context.lineWidth = 2
  context.font = '600 12px ui-sans-serif, system-ui, sans-serif'
  for (const detection of detections) {
    const x = offsetX + detection.x1 * scale
    const y = offsetY + detection.y1 * scale
    const boxWidth = (detection.x2 - detection.x1) * scale
    const boxHeight = (detection.y2 - detection.y1) * scale
    const color = detection.source === 'accident'
      ? '#fb923c'
      : detection.source === 'ambulance'
        ? '#60a5fa'
        : '#33d17a'
    context.strokeStyle = color
    context.strokeRect(x, y, boxWidth, boxHeight)
    const label = `${detection.label} ${Math.round(detection.confidence * 100)}%`
    const labelWidth = context.measureText(label).width + 10
    context.fillStyle = `${color}e8`
    context.fillRect(x, Math.max(0, y - 20), labelWidth, 19)
    context.fillStyle = '#ffffff'
    context.fillText(label, x + 5, Math.max(14, y - 6))
  }
}

export async function inferVideoFrame(
  modelUrl: string,
  video: HTMLVideoElement,
  scratchCanvas: HTMLCanvasElement
): Promise<{ detections: BrowserDetection[]; vehicleCount: number }> {
  const loaded = await loadModel(modelUrl)
  const previous = inferenceTails.get(modelUrl) ?? Promise.resolve()
  let release!: () => void
  const current = new Promise<void>((resolve) => { release = resolve })
  inferenceTails.set(modelUrl, previous.then(() => current))
  await previous.catch(() => undefined)

  try {
    const { tensor, transform } = prepareTensor(
      video,
      scratchCanvas,
      loaded.ort,
      loaded.manifest.imageSize,
      loaded.manifest.input.shape
    )
    const feeds = { [loaded.manifest.input.name]: tensor }
    let output: Awaited<ReturnType<Session['run']>>
    try {
      output = await loaded.session.run(feeds)
    } catch (error) {
      if (loaded.provider !== 'webgpu') throw error
      console.warn('WebGPU inference failed; switching this model to WASM.', error)
      try {
        await loaded.session.release()
      } catch (releaseError) {
        console.warn('Unable to release the failed WebGPU session.', releaseError)
      }
      const session = await loaded.ort.InferenceSession.create(
        `${modelUrl}?v=${loaded.manifest.sha256}`,
        {
          graphOptimizationLevel: 'all',
          executionProviders: ['wasm'],
        }
      )
      loaded.session = session
      loaded.provider = 'wasm'
      output = await loaded.session.run(feeds)
    }
    const outputMeta = loaded.manifest.outputs[0]
    const outputTensor = outputMeta ? output[outputMeta.name] : Object.values(output)[0]
    if (!outputTensor) throw new Error('The ONNX model did not return a detection tensor.')
    const detections = decodeOutput(
      outputTensor.data as Float32Array,
      outputTensor.dims,
      loaded.manifest.names,
      transform
    )
    const vehicleCount = detections.filter((item) => VEHICLE_LABELS.has(item.label.toLowerCase())).length
    return { detections, vehicleCount }
  } finally {
    release()
  }
}
