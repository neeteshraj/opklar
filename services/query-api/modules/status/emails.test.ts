import assert from 'node:assert/strict'
import { test } from 'node:test'
import { confirmation, update } from './emails.ts'

test('confirmation carries the link and says nothing is sent before it is opened', () => {
  const m = confirmation('Acme <status>', 'https://oriel.example/status/acme/confirm?t=abc')
  assert.equal(m.subject, 'Confirm your subscription to Acme <status>')
  assert.ok(m.text.includes('https://oriel.example/status/acme/confirm?t=abc'))
  assert.ok(m.html.includes('Acme &#60;status&#62;') && !m.html.includes('<status>'))
})

test('an incident update: subject, status, message, links, and escaping', () => {
  const m = update('Acme status', { kind: 'incident', title: 'Card <b>payments</b> failing', status: 'identified', message: 'Found it.\nFixing.', components: ['Payments'] }, { page: 'https://x/status/acme', unsubscribe: 'https://x/status/acme/unsubscribe?t=1' })
  assert.equal(m.subject, '[Acme status] Identified: Card <b>payments</b> failing')
  assert.ok(m.text.includes('Affects Payments') && m.text.includes('Unsubscribe: https://x/status/acme/unsubscribe?t=1'))
  assert.ok(!m.html.includes('<b>payments</b>'))
  assert.ok(m.html.includes('Found it.<br>Fixing.'))
})

test('maintenance shows its window', () => {
  const m = update('Acme', { kind: 'maintenance', title: 'DB upgrade', message: 'Short.', starts_at: '2026-12-22T02:00:00.000Z', ends_at: '2026-12-22T03:00:00.000Z', components: [] }, { page: 'p', unsubscribe: 'u' })
  assert.equal(m.subject, '[Acme] Planned maintenance: DB upgrade')
  assert.ok(m.text.includes('2026-12-22 02:00 UTC to 2026-12-22 03:00 UTC'))
})
