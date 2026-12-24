import assert from 'node:assert/strict'
import { test } from 'node:test'
import { attributeFilters, namesOf } from './clickhouse.ts'

test('an attribute goes by its old and its new name, any other only by its own', () => {
  assert.deepEqual(namesOf('db.system'), ['db.system', 'db.system.name'])
  assert.deepEqual(namesOf('db.system.name'), ['db.system.name', 'db.system'])
  assert.deepEqual(namesOf('k8s.pod.name'), ['k8s.pod.name'])
  assert.deepEqual(namesOf('oriel.project'), ['oriel.project', 'opklar.project'])
})

test('a filter binds its keys and its value, colons in the value included', () => {
  const params: Record<string, unknown> = {}
  const sql = attributeFilters(['http.url:https://a.example/x', 'team:web'], params)
  assert.deepEqual(params, { k0_0: 'http.url', k0_1: 'url.full', kv0: 'https://a.example/x', k1_0: 'team', kv1: 'web' })
  assert.equal(sql[1], '(attributes[{k1_0:String}] = {kv1:String} OR resource[{k1_0:String}] = {kv1:String})')
  assert.equal(sql[0]!.match(/ OR /g)!.length, 3)
})
