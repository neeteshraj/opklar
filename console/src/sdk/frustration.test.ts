import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describe, isRage, looksClickable } from './frustration.ts'

const c = (at: number, x = 100, y = 100) => ({ at, x, y, target: 'button#pay' })

test('three quick clicks in one spot are a rage click, reported once', () => {
  assert.equal(isRage([c(0), c(300)]), false)
  assert.equal(isRage([c(0), c(300), c(600)]), true)
  assert.equal(isRage([c(0), c(300), c(600), c(800)]), false, 'the fourth click is the same burst')
  assert.equal(isRage([c(0), c(300), c(1600)]), false, 'too slow')
  assert.equal(isRage([c(0), c(200, 300, 300), c(400)]), false, 'not the same spot')
})

test('what counts as clickable', () => {
  assert.ok(looksClickable('button', {}))
  assert.ok(looksClickable('a', { href: '/x' }))
  assert.ok(!looksClickable('a', {}))
  assert.ok(looksClickable('div', { role: 'button' }))
  assert.ok(looksClickable('span', { cursor: 'pointer' }))
  assert.ok(!looksClickable('p', {}))
  assert.ok(!looksClickable('input', { type: 'text' }), 'clicking into a field changes nothing visible')
  assert.ok(looksClickable('input', { type: 'submit' }))
})

test('element paths', () => {
  assert.equal(describe([{ tag: 'button', classes: ['btn', 'primary', 'lg'] }, { tag: 'form', id: 'checkout', classes: [] }, { tag: 'main', classes: [] }]), 'main > form#checkout > button.btn.primary')
})
