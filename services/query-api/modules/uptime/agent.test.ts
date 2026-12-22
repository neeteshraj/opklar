import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agentCanRun } from './service.ts'

const step = (body = '') => ({ name: 's', method: 'GET', url: 'https://x', headers: {}, body, assertions: [], extract: [] })
const browser = { wait_for: '', text_contains: '', max_load_ms: 0 }

test('agents are sent only the checks they can run', () => {
  const plain = {}
  const steps = { steps: [step()] }
  const secret = { steps: [step('{{secret.key}}')] }
  const inBrowser = { browser }
  // Each version, and what it can run: one address, steps, steps with secrets, browser.
  const cases: [string, boolean[]][] = [
    ['', [true, false, false, false]],
    ['oriel-probe/2', [true, true, false, false]],
    ['oriel-probe/3', [true, true, true, false]],
    ['oriel-probe/4', [true, true, true, false]],
    ['oriel-probe/4 +browser', [true, true, true, true]],
    ['oriel-probe/3 +browser', [true, true, true, false]],
  ]
  for (const [version, can] of cases)
    assert.deepEqual(
      [plain, steps, secret, inBrowser].map((c) => agentCanRun(c as never, version)),
      can,
      version || 'no version',
    )
  // TCP and DNS checks from version 5.
  assert.equal(agentCanRun({ url: 'tcp://db:5432' } as never, 'oriel-probe/4 +browser'), false)
  assert.equal(agentCanRun({ url: 'dns://example.com' } as never, 'oriel-probe/5'), true)
  assert.equal(agentCanRun({ url: 'heartbeat://backup' } as never, 'oriel-probe/5 +browser'), false)
})
