import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agentCanRun, locationId } from './service.ts'

test('a location id: letters without accents, and never the same for two places', () => {
  const named = { 'São Paulo': 'sao-paulo', Zürich: 'zurich', Tromsø: 'tromso', Łódź: 'lodz', 'Straße 7': 'strasse-7', İstanbul: 'istanbul', Diyarbakır: 'diyarbakir', 'eu-west-1 (AWS)': 'eu-west-1-aws', '10.0.0.5': '10-0-0-5' }
  for (const [name, id] of Object.entries(named)) assert.equal(locationId(name), id)
  assert.equal(locationId('Sa\u0303o Paulo'), 'sao-paulo', 'typed with a separate accent, as macOS writes file names')
  // Another script: the id says what it can, and a hash of the name makes up for the letters it cannot.
  const others = ['東京', '大阪', 'Москва', '東京 2', '大阪 2', '東京 DC2', '🚀', '!'].map(locationId)
  assert.equal(new Set(others).size, others.length)
  for (const id of others) assert.match(id, /^[a-z0-9]+-[0-9a-f]{8}$/)
  assert.match(locationId('東京 DC2'), /^dc2-/)
  assert.equal(locationId('東京'), locationId('東京'), 'the same name gives the same id')
})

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
    ['opklar-probe/2', [true, true, false, false]],
    ['opklar-probe/3', [true, true, true, false]],
    ['opklar-probe/4', [true, true, true, false]],
    ['opklar-probe/4 +browser', [true, true, true, true]],
    ['opklar-probe/3 +browser', [true, true, true, false]],
  ]
  for (const [version, can] of cases)
    assert.deepEqual(
      [plain, steps, secret, inBrowser].map((c) => agentCanRun(c as never, version)),
      can,
      version || 'no version',
    )
  // TCP and DNS checks from version 5.
  assert.equal(agentCanRun({ url: 'tcp://db:5432' } as never, 'opklar-probe/4 +browser'), false)
  assert.equal(agentCanRun({ url: 'dns://example.com' } as never, 'opklar-probe/5'), true)
  assert.equal(agentCanRun({ url: 'heartbeat://backup' } as never, 'opklar-probe/5 +browser'), false)
})
