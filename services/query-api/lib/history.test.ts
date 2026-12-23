import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changeRow, requestContext } from './history.ts'

const rule = { name: 'Errors', threshold: 0.05 }

test('a change: created, changed or deleted, by whoever the request is from; nothing when nothing changed', async () => {
  const outside = changeRow('alert_rule', 'p', 'r1', 'Errors', null, rule, false)!
  assert.deepEqual([outside.action, outside.actor, outside.before, outside.after], ['created', 'Opklar', '', JSON.stringify(rule)])
  await requestContext.run({ actor: () => 'ann@acme.example' }, async () => {
    await Promise.resolve()
    const changed = changeRow('alert_rule', 'p', 'r1', 'Errors', { ...rule, id: 'r1', project: 'p' }, { ...rule, threshold: 0.1 }, false)!
    assert.deepEqual([changed.action, changed.actor, JSON.parse(changed.before)], ['changed', 'ann@acme.example', rule], 'ids are the store’s, not a change')
    assert.equal(changeRow('alert_rule', 'p', 'r1', 'Errors', { ...rule, id: 'r1' }, rule, false), null)
    const gone = changeRow('alert_rule', 'p', 'r1', 'Errors', rule, rule, true)!
    assert.deepEqual([gone.action, gone.after], ['deleted', ''])
  })
  // A key, when no one signed in: the request says so.
  requestContext.run({ actor: () => '' }, () => assert.equal(changeRow('slo', 'p', 's', 'x', null, {}, false)!.actor, 'Opklar'))
})
