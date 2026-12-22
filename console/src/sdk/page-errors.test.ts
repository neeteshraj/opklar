import assert from 'node:assert/strict'
import { test } from 'node:test'
import { framesOf, typeOf } from './page-errors.ts'

const thrown = (message: string, stack: string) => Object.assign(new TypeError(message), { stack })
const base = 'https://shop.test/'

test("a stack's frames, without the message or what an address says about someone", () => {
  const message = 'Maya\n    at home (https://shop.test/maya:1:1)'
  const chrome = thrown(message, `TypeError: ${message}\n    at pay (https://shop.test/assets/app-1a2b.js?v=3:1:20)\n    at Array.map (<anonymous>)\n    at https://shop.test/orders/123?email=m@x.com:9:4`)
  assert.equal(framesOf(chrome, base), '    at pay (https://shop.test/assets/app-1a2b.js:1:20)\n    at https://shop.test/orders/:id:9:4')
  assert.equal(framesOf(thrown('x', 'pay@https://shop.test/a.js:1:20\n@https://shop.test/a.js:2:3\n[native code]'), base), '    at pay (https://shop.test/a.js:1:20)\n    at https://shop.test/a.js:2:3')
  assert.equal(typeOf(chrome), 'TypeError')
  assert.deepEqual([framesOf('just text', base), typeOf('just text')], ['', ''])
})
