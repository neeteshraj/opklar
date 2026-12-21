import assert from 'node:assert/strict'
import { test } from 'node:test'
import { metricArea, spanProtocol } from './protocol.ts'

test('a span says what it spoke; a metric what it is about', () => {
  assert.deepEqual(spanProtocol({ 'messaging.system': 'kafka', 'messaging.destination.name': 'orders.placed' }), { protocol: 'messaging', label: 'Kafka', detail: 'orders.placed' })
  assert.deepEqual(spanProtocol({ 'rpc.system': 'grpc', 'rpc.service': 'inventory.v1.Inventory', 'rpc.method': 'Reserve' }), { protocol: 'grpc', label: 'gRPC', detail: 'inventory.v1.Inventory/Reserve' })
  assert.deepEqual(spanProtocol({ 'db.system.name': 'mongodb', 'db.collection.name': 'shipments' }), { protocol: 'db', label: 'MongoDB', detail: 'shipments' })
  assert.deepEqual(spanProtocol({ 'db.system': 'mysql' }), { protocol: 'db', label: 'MySQL', detail: undefined })
  assert.deepEqual(spanProtocol({ 'http.request.method': 'GET' }), { protocol: 'http', label: 'HTTP' })
  assert.equal(spanProtocol({}), null)
  assert.equal(metricArea('rpc.server.duration'), 'RPC · gRPC')
  assert.equal(metricArea('messaging.client.consumed.messages'), 'Messaging')
  assert.equal(metricArea('db.client.connection.count'), 'Database')
  assert.equal(metricArea('k8s.pod.cpu.usage'), 'Kubernetes')
  assert.equal(metricArea('jvm.memory.used'), 'Runtime')
  assert.equal(metricArea('shop.orders'), undefined)
})
