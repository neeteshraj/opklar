import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ownerOf } from './service.ts'

test('a pod without a deployment attached is given its owner by name', () => {
  assert.equal(ownerOf('catalog-7d4b9c8f6d-x2kpq'), 'catalog')
  assert.equal(ownerOf('payments-api-5f6c7b9d88-abcde'), 'payments-api')
  assert.equal(ownerOf('otel-agent-k9z2m'), 'otel-agent') // a DaemonSet's pod
  assert.equal(ownerOf('redis-0'), 'redis-0') // a StatefulSet's pod keeps its name
})
