import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classifyDatastore, classifyOutside, classifyService, protocolLabel } from './node-kinds.ts'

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
  assert.deepEqual(classifyDatastore('redis'), { kind: 'cache', tech: 'Key-value · Redis' })
  assert.deepEqual(classifyDatastore('postgresql'), { kind: 'database', tech: 'SQL · PostgreSQL' })
  assert.deepEqual(classifyDatastore('mongodb'), { kind: 'database', tech: 'Document · MongoDB' })
  assert.deepEqual(classifyDatastore('cassandra'), { kind: 'database', tech: 'Wide-column · Cassandra' })
  assert.deepEqual(classifyDatastore('somedb'), { kind: 'database', tech: 'somedb' })
  assert.deepEqual(classifyOutside('kafka'), { kind: 'queue', tech: 'Kafka' })
  assert.deepEqual(classifyOutside(''), { kind: 'external', tech: 'External API' })
})

test('each line says its protocol', () => {
  assert.equal(protocolLabel('grpc', 'grpc'), 'gRPC')
  assert.equal(protocolLabel('messaging', 'kafka'), 'Kafka')
  assert.equal(protocolLabel('messaging', 'rabbitmq'), 'RabbitMQ')
  assert.equal(protocolLabel('messaging', 'aws_sqs'), 'SQS')
  assert.equal(protocolLabel('rpc', 'apache_dubbo'), 'Dubbo')
  assert.equal(protocolLabel('db', 'mongodb'), 'MongoDB')
  assert.equal(protocolLabel('http', ''), 'HTTP')
  assert.equal(protocolLabel('', ''), undefined)
})

test('calls that say nothing about their protocol join the pair line that does', async () => {
  const { mergeUnspoken } = await import('./service.ts')
  const row = (protocol: string, calls: number) => ({ source: 'a', target: 'b', protocol, calls, errors: 1, p95: calls })
  assert.deepEqual(mergeUnspoken([row('http', 3), row('', 3)]), [{ ...row('http', 3), calls: 6, errors: 2, p95: 3 }])
  // Two ways of talking stay two lines, and a pair with nothing labelled stays as it is.
  assert.equal(mergeUnspoken([row('http', 3), row('grpc', 2), row('', 1)]).length, 3)
  assert.equal(mergeUnspoken([row('', 4)]).length, 1)
})
