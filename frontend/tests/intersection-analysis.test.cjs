const { test, mock } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')

// Compile the standalone analysis module for Node's built-in test runner.
const filename = path.join(__dirname, '..', 'lib', 'intersectionAnalysis.ts')
const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText
const compiled = new Module(filename, module)
compiled.filename = filename
compiled.paths = module.paths
compiled._compile(source, filename)
const { analyzeIntersection } = compiled.exports

test('marks an unavailable Overpass response as approximate', async () => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => { throw new Error('offline') })
  const warnMock = mock.method(console, 'warn', () => {})
  try {
    const result = await analyzeIntersection(12.97, 77.59)
    assert.equal(result.fallbackReason, 'unavailable')
    assert.equal(result.wayCount, 4)
    assert.equal(fetchMock.mock.callCount(), 2)
  } finally {
    fetchMock.mock.restore()
    warnMock.mock.restore()
  }
})

test('distinguishes an empty response from a failed request', async () => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => Response.json({ elements: [] }))
  try {
    const result = await analyzeIntersection(12.97, 77.59)
    assert.equal(result.fallbackReason, 'insufficient-data')
    assert.equal(fetchMock.mock.callCount(), 2)
  } finally {
    fetchMock.mock.restore()
  }
})

test('returns real junction geometry when Overpass supplies intersecting ways', async () => {
  const node = (lat, lon) => ({ lat, lon })
  const center = node(12.97, 77.59)
  const elements = [
    { type: 'way', id: 1, tags: { highway: 'primary' },
      geometry: [node(12.9695, 77.59), center, node(12.9705, 77.59)] },
    { type: 'way', id: 2, tags: { highway: 'secondary' },
      geometry: [node(12.97, 77.5895), center, node(12.97, 77.5905)] },
  ]
  const fetchMock = mock.method(globalThis, 'fetch', async () => Response.json({ elements }))
  try {
    const result = await analyzeIntersection(12.97, 77.59)
    assert.equal(result.fallbackReason, undefined)
    assert.ok(result.wayCount >= 2)
    assert.equal(fetchMock.mock.callCount(), 1)
  } finally {
    fetchMock.mock.restore()
  }
})

test('tries the next server when Overpass reports a query error in a 200 response', async () => {
  let calls = 0
  const fetchMock = mock.method(globalThis, 'fetch', async () => {
    calls++
    return Response.json(calls === 1
      ? { elements: [], remark: 'runtime error: query timed out' }
      : { elements: [] })
  })
  try {
    const result = await analyzeIntersection(12.97, 77.59)
    assert.equal(result.fallbackReason, 'insufficient-data')
    assert.equal(calls, 3)
  } finally {
    fetchMock.mock.restore()
  }
})
