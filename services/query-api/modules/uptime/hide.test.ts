import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hideSteps } from './controller.ts'

test('steps shown to people who cannot change checks: header values and bodies masked, the rest as it is', () => {
  type S = { name: string; url: string; headers: Record<string, string>; body: string }
  const check: { name: string; steps: S[] } = { name: 'Orders', steps: [{ name: 'Log in', url: 'https://x/login', headers: { authorization: 'Bearer s3cret', 'content-type': 'application/json' }, body: '{"password":"hunter2"}' }, { name: 'Read', url: 'https://x/o', headers: {}, body: '' }] }
  const shown = hideSteps(check)
  assert.deepEqual(shown.steps![0], { name: 'Log in', url: 'https://x/login', headers: { authorization: '••••••', 'content-type': '••••••' }, body: '••••••' })
  assert.deepEqual(shown.steps![1], check.steps[1])
  assert.doesNotMatch(JSON.stringify(shown), /s3cret|hunter2/)
  assert.deepEqual(hideSteps({ name: 'One address' } as { name: string; steps?: S[] }).steps, [])
})
