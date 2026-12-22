import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HistoryService } from './service.ts'

const rule = { name: 'Errors', query: { source: 'traces', measure: 'error_rate' }, condition: { type: 'threshold', reduce: 'avg', window_minutes: 5, op: 'above', threshold: 0.05 } }

function setup(rows: Record<string, { action: string; before: string; after: string }>, existing: boolean) {
  const calls: string[] = []
  const repo = { change: async (_p: string, _k: string, _id: string, at: string) => (rows[at] ? { name: 'Errors', at, ...rows[at] } : null) }
  const alerts = {
    update: async (_p: string, id: string, spec: { condition: { threshold: number } }) => void calls.push(`update ${id} ${spec.condition.threshold}`),
    create: async (_p: string, spec: { condition: { threshold: number } }, id: string) => void calls.push(`create ${id} ${spec.condition.threshold}`),
  }
  const alertRepo = { find: async () => (existing ? { id: 'r1' } : undefined) }
  const service = new HistoryService(repo as never, alerts as never, alertRepo as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never)
  return { service, calls }
}

test('restore: a change’s version is saved as an edit; a deleted rule comes back under its id', async () => {
  const rows = {
    t1: { action: 'changed', before: JSON.stringify(rule), after: JSON.stringify({ ...rule, condition: { ...rule.condition, threshold: 0.1 } }) },
    t2: { action: 'deleted', before: JSON.stringify(rule), after: '' },
    t3: { action: 'changed', before: '', after: JSON.stringify({ ...rule, condition: { type: 'nope' } }) },
  }
  const live = setup(rows, true)
  await live.service.restore('p', 'alert_rule', 'r1', 't1')
  assert.deepEqual(live.calls, ['update r1 0.1'])
  const gone = setup(rows, false)
  await gone.service.restore('p', 'alert_rule', 'r1', 't2')
  assert.deepEqual(gone.calls, ['create r1 0.05'])
  await assert.rejects(live.service.restore('p', 'alert_rule', 'r1', 't3'), /that version no longer fits: condition/)
  await assert.rejects(live.service.restore('p', 'alert_rule', 'r1', 'nope'), /no such change/)
})
