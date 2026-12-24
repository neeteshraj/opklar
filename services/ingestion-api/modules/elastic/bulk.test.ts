import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toLogRows } from '../../../shared/log.ts'
import { bulkToOtlp, keyFrom } from './bulk.ts'

test('_bulk: ECS and plain documents become log records with their service, level, time and trace', () => {
  const body = [
    JSON.stringify({ index: { _index: 'filebeat-8' } }),
    JSON.stringify({ '@timestamp': '2026-12-21T10:00:00.000Z', message: 'card declined', log: { level: 'error' }, service: { name: 'payments' }, trace: { id: '5b8efff798038103d269b633813fc60c' }, kubernetes: { namespace: 'shop', pod: { name: 'payments-7f' } }, order: { id: 42 } }),
    JSON.stringify({ create: {} }),
    JSON.stringify({ msg: 'cache warm', level: 'info', app: 'catalog' }),
    JSON.stringify({ delete: { _id: '1' } }),
    'not json',
    '',
  ].join('\n')
  const { request, items } = bulkToOtlp(body, 'app-logs', Date.parse('2026-12-21T11:00:00Z'))
  assert.deepEqual(items.map((i) => i.index.status), [201, 201, 400, 400])
  const rows = toLogRows('p', request)
  const pay = rows.find((r) => r.service === 'payments')!
  assert.deepEqual([pay.body, pay.level, pay.trace_id, pay.timestamp.slice(0, 19)], ['card declined', 'error', '5b8efff798038103d269b633813fc60c', '2026-12-21 10:00:00'])
  assert.equal(pay.resource['k8s.namespace.name'], 'shop')
  assert.equal(pay.attributes['order.id'], '42')
  const cat = rows.find((r) => r.service === 'catalog')!
  assert.deepEqual([cat.body, cat.level, cat.resource['elasticsearch.index']], ['cache warm', 'info', 'app-logs'])
})

test('_bulk keys: x-api-key, Elasticsearch ApiKey, bearer, and a basic-auth password', () => {
  const key = 'opklar_ingest_abc'
  assert.equal(keyFrom({ 'x-api-key': key }), key)
  assert.equal(keyFrom({ authorization: `ApiKey ${Buffer.from(`id:${key}`).toString('base64')}` }), key)
  assert.equal(keyFrom({ authorization: `ApiKey ${key}` }), key)
  assert.equal(keyFrom({ authorization: `Bearer ${key}` }), key)
  assert.equal(keyFrom({ authorization: `Basic ${Buffer.from(`opklar:${key}`).toString('base64')}` }), key)
  assert.equal(keyFrom({}), undefined)
})
