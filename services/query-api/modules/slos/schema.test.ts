import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sloSchema } from './schema.ts'

const base = { name: 'site is up', objective: 0.999, window_days: 30 }

test('an uptime SLO names a check and needs no service; the others need a service', () => {
  assert.equal(sloSchema.safeParse({ ...base, kind: 'uptime', check_id: 'c1' }).success, true)
  assert.equal(sloSchema.safeParse({ ...base, kind: 'uptime' }).success, false)
  assert.equal(sloSchema.safeParse({ ...base, kind: 'availability' }).success, false)
  assert.equal(sloSchema.safeParse({ ...base, kind: 'availability', service: 'checkout' }).success, true)
  assert.equal(sloSchema.safeParse({ ...base, kind: 'latency', service: 'checkout' }).success, false)
})
