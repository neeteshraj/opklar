import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mapName, parseFrames, symbolicate, TraceMap } from './symbolicate.ts'

// A map for app.min.js, one line "function a(){throw new Error('x')}", built from src/cart.ts line 3 ("throw new Error('x')").
// Segments: column 0 maps to cart.ts 1:0 (name total), column 13 maps to cart.ts 3:2.
const map = new TraceMap({
  version: 3,
  file: 'app.min.js',
  sources: ['src/cart.ts'],
  sourcesContent: ["export function total(items) {\n  if (!items.length)\n  throw new Error('x')\n}\n"],
  names: ['total'],
  mappings: 'AAAAA,aAEE',
})

test('Chrome and Firefox frames parse; map names drop paths and queries', () => {
  const frames = parseFrames('Error: x\n    at a (https://shop.example/assets/app.min.js?v=3:1:14)\n    at https://shop.example/assets/vendor.js:2:7\nb@https://shop.example/assets/app.min.js:1:1\n    at new Promise (<anonymous>)\n    at Module._compile (node:internal/modules/cjs/loader:1968:14)')
  assert.deepEqual(frames.map((f) => [f.fn, f.line, f.column]), [['a', 1, 14], ['', 2, 7], ['b', 1, 1]])
  assert.equal(mapName(frames[0]!.url), 'app.min.js.map')
})

test('frames resolve to the original file, line and code; frames without a map stay as they were', () => {
  const [hit, miss] = symbolicate('Error: x\n    at a (https://shop.example/assets/app.min.js:1:14)\n    at b (https://shop.example/assets/vendor.js:1:1)', new Map([['app.min.js.map', map]]))
  assert.equal(hit!.original?.source, 'src/cart.ts')
  assert.equal(hit!.original?.line, 3)
  assert.equal(hit!.original?.context?.first, 1)
  assert.equal(hit!.original?.context?.lines[2], "  throw new Error('x')")
  assert.equal(miss!.original, null)
  // a's caller, b, has no map here, so the function a is in stays unnamed.
  assert.equal(hit!.function, null)
})

test("a frame's function is named at its caller's position", () => {
  // The caller (b) sits at column 1 of app.min.js, which maps to the name 'total': a frame in total.
  const [inner] = symbolicate('Error: x\n    at a (https://shop.example/assets/app.min.js:1:14)\n    at b (https://shop.example/assets/app.min.js:1:1)', new Map([['app.min.js.map', map]]))
  assert.equal(inner!.function, 'total')
})
