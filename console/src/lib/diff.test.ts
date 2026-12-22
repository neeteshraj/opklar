import assert from 'node:assert/strict'
import { test } from 'node:test'
import { brief, fieldChanges } from './diff.ts'

test('field changes: only what differs, by path, with lists item by item', () => {
  const before = { name: 'Errors', condition: { threshold: 0.05, op: 'above' }, channels: [{ type: 'slack' }], tags: ['a'] }
  const after = { name: 'Errors', condition: { threshold: 0.1, op: 'above' }, channels: [{ type: 'slack' }, { type: 'email' }], tags: ['a'], enabled: false }
  assert.deepEqual(fieldChanges(before, after), [
    { path: 'condition.threshold', before: 0.05, after: 0.1 },
    { path: 'channels.1', before: undefined, after: { type: 'email' } },
    { path: 'enabled', before: undefined, after: false },
  ])
  assert.deepEqual(fieldChanges(before, before), [])
  assert.deepEqual(fieldChanges(null, { a: 1 }), [{ path: '(all)', before: null, after: { a: 1 } }])
  assert.equal(brief('x'.repeat(100), 10), 'xxxxxxxxx…')
  assert.equal(brief(undefined), '–')
})
