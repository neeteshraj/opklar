import assert from 'node:assert/strict'
import { test } from 'node:test'
import { idsToNames, Refs } from './references.ts'

test('references: ids become names in the file, and names become ids on import', () => {
  const names = new Map([['s1', 'Primary on-call']])
  assert.deepEqual(idsToNames({ name: 'critical', schedule_id: 's1' }, 'schedule_id', 'schedule', names), { name: 'critical', schedule: 'Primary on-call' })
  assert.deepEqual(idsToNames({ name: 'x', schedule_id: 'gone' }, 'schedule_id', 'schedule', names), { name: 'x', schedule: null })

  const refs = new Refs()
  const long = 'A check with a name far longer than the sixty-four characters an id field allows, on purpose'
  const route = refs.swap({ name: 'critical', schedule: 'Primary on-call' }, 'schedule', 'schedule_id') as { schedule_id: string }
  const slo = refs.swap({ name: 'up', check: long }, 'check', 'check_id') as { check_id: string }
  assert.equal(route.schedule_id, '@0')
  assert.equal(slo.check_id, '@1', 'short, whatever the name')
  assert.equal((refs.swap({ name: 'same', check: long }, 'check', 'check_id') as { check_id: string }).check_id, '@1')
  assert.deepEqual(refs.swap({ name: 'none', schedule: null }, 'schedule', 'schedule_id'), { name: 'none', schedule_id: null })
  assert.deepEqual(refs.unknown([route.schedule_id, slo.check_id, null], new Set(['Primary on-call'])), [long])
  assert.equal(refs.resolve(slo.check_id, new Map([[long, 'c9']])), 'c9')
  assert.equal(refs.resolve('plain-id', new Map()), 'plain-id', 'not a mark: kept')
})
