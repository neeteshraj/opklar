import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apdex } from './service.ts'

test('apdex counts satisfied requests whole and tolerating ones half', () => {
  assert.equal(apdex({ n: 100, sat: 60, tol: 30 }), 0.75)
  assert.equal(apdex({ n: 4, sat: 4, tol: 0 }), 1)
  // Failed and frustrated requests are in n but in neither count.
  assert.equal(apdex({ n: 10, sat: 0, tol: 0 }), 0)
  assert.equal(apdex({ n: 0, sat: 0, tol: 0 }), null)
})
