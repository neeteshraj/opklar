import assert from 'node:assert/strict'
import { test } from 'node:test'
import { consoleLevelsOf, printable } from './console-lines.ts'

test('console lines: warnings and errors by default, none on a fully masked page unless asked for', () => {
  assert.deepEqual(consoleLevelsOf(undefined, false), ['error', 'warn'])
  assert.deepEqual(consoleLevelsOf(undefined, true), [])
  assert.deepEqual(consoleLevelsOf('errors', true), ['error', 'warn'])
  assert.equal(consoleLevelsOf('all', false).length, 4)
  assert.deepEqual(consoleLevelsOf('false', false), [])
  assert.deepEqual(consoleLevelsOf('typo', false), [])
})

test('printable: errors, objects, things JSON cannot hold, and a limit', () => {
  const loop: Record<string, unknown> = {}
  loop.self = loop
  assert.equal(printable(['pay', new TypeError('x is undefined'), { id: 7 }, undefined, loop]), 'pay TypeError: x is undefined {"id":7} undefined [object Object]')
  assert.equal(printable(['a'.repeat(5000)]).length, 1000)
})
