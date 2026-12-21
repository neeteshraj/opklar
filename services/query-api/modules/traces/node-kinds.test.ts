import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classifyDatastore, classifyOutside, classifyService } from './node-kinds.ts'

test('gateways and proxies are told apart from services, by name, scope or attributes', () => {
  assert.deepEqual(classifyService('kong', {}), { kind: 'gateway', tech: 'Kong' })
  assert.deepEqual(classifyService('edge', { scopes: ['nginx'] }), { kind: 'gateway', tech: 'NGINX' })
  assert.deepEqual(classifyService('istio-ingressgateway', {}), { kind: 'gateway', tech: 'Istio' })
  assert.deepEqual(classifyService('front-proxy', { envoy: true }), { kind: 'gateway', tech: 'Envoy' })
  assert.deepEqual(classifyService('front-proxy', {}), { kind: 'gateway', tech: 'Gateway' })
  assert.deepEqual(classifyService('mesh-in', { envoy: true }), { kind: 'gateway', tech: 'Envoy' })
  assert.deepEqual(classifyService('api-gateway', {}), { kind: 'gateway', tech: 'API gateway' })
  assert.deepEqual(classifyService('gateway', { language: 'nodejs' }), { kind: 'gateway', tech: 'Gateway · Node.js' })
  assert.deepEqual(classifyService('ingress-nginx-controller', {}), { kind: 'gateway', tech: 'NGINX' })
  // A service using an HTTP client library is not a gateway because of it.
  assert.deepEqual(classifyService('checkout', { language: 'java', scopes: ['io.opentelemetry.http-url-connection'] }), { kind: 'service', tech: 'Java' })
  assert.deepEqual(classifyService('payments-gateway-client', { language: 'go' }), { kind: 'service', tech: 'Go' })
  assert.deepEqual(classifyService('catalog', { language: 'python' }), { kind: 'service', tech: 'Python' })
  assert.deepEqual(classifyService('web-frontend', { language: 'webjs' }), { kind: 'frontend', tech: 'Browser' })
})

test('datastores and outside systems', () => {
  assert.deepEqual(classifyDatastore('redis'), { kind: 'cache', tech: 'Redis' })
  assert.deepEqual(classifyDatastore('postgresql'), { kind: 'database', tech: 'PostgreSQL' })
  assert.deepEqual(classifyDatastore('somedb'), { kind: 'database', tech: 'somedb' })
  assert.deepEqual(classifyOutside('kafka'), { kind: 'queue', tech: 'Kafka' })
  assert.deepEqual(classifyOutside(''), { kind: 'external', tech: 'External API' })
})
