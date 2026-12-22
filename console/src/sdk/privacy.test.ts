import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isSecret, type Masking, maskEvent, maskingOf, plainError, plainUrl } from './privacy.ts'

const el = (tagName: string, attributes: Record<string, string> = {}) =>
  ({ tagName: tagName.toUpperCase(), type: attributes.type ?? '', getAttribute: (n: string) => attributes[n] ?? null, hasAttribute: (n: string) => n in attributes }) as unknown as Element
const mask = <T extends { type: number; data: unknown }>(masking: Masking, event: T, elements: Record<number, Element>, marked: number[] = []) => {
  maskEvent(event, { masking, base: 'https://shop.test/', element: (id) => elements[id] ?? null, marked: (e) => marked.some((id) => elements[id] === e) })
  return event
}

test('the setting: fields unless said, on and off by several names, strict for a word not known', () => {
  assert.deepEqual([undefined, '', 'fields', 'strict', 'on', 'true', 'off', 'FALSE', 'strickt'].map((v) => maskingOf(v, false)), ['fields', 'fields', 'fields', 'strict', 'strict', 'strict', 'off', 'off', 'strict'])
  assert.equal(maskingOf('off', true), 'strict')
})

test('passwords, cards and codes are secret by type, autocomplete or name; ordinary fields are not', () => {
  for (const a of [{ type: 'password' }, { type: 'hidden' }, { autocomplete: 'billing cc-number' }, { name: 'cardNumber' }, { id: 'card' }, { name: 'card_cvc' }, { placeholder: 'One-time PIN' }, { name: 'user_ssn' }, { 'data-rr-is-password': '' }]) assert.ok(isSecret(el('input', a as Record<string, string>)), JSON.stringify(a))
  for (const a of [{ type: 'email', name: 'email' }, { name: 'shipping' }, { id: 'discard' }, { name: 'company' }]) assert.ok(!isSecret(el('input', a as Record<string, string>)), JSON.stringify(a))
})

test('strict addresses and errors keep their shape, not their details', () => {
  assert.equal(plainUrl('/orders/123/items?email=maya@x.com#a', 'https://shop.test/x'), 'https://shop.test/orders/:id/items')
  assert.equal(plainUrl('https://shop.test/u/maya@x.com', 'https://shop.test/'), 'https://shop.test/u/:id')
  assert.equal(plainUrl('mailto:maya@x.com', 'https://shop.test/'), 'mailto:')
  assert.equal(plainError('Uncaught TypeError: Maya has no address'), 'TypeError (message hidden)')
  assert.equal(plainError('Maya: Error'), 'Error (message hidden)')
})

test('strict keeps the layout and nothing else, in snapshots and in later changes', () => {
  const attributes = { class: 'card', style: 'top:0;background:url("/maya.png")', title: 'Maya Rai', 'data-patient': 'Maya', 'data-state': 'open', href: '/u/42?q=maya', checked: true }
  const kept = { class: 'card', style: 'top:0;background:none', title: '**** ***', 'data-state': 'open', href: 'https://shop.test/u/:id' }
  const full = mask('strict', { type: 2, data: { node: { id: 1, childNodes: [{ id: 2, type: 2, attributes: { ...attributes } }, { id: 3, type: 5, textContent: 'maya' }] } } }, { 2: el('a') })
  assert.deepEqual(full.data.node.childNodes, [{ id: 2, type: 2, attributes: kept }, { id: 3, type: 5, textContent: '' }])
  const change = mask('strict', { type: 3, data: { source: 0, adds: [{ node: { id: 2, attributes: { ...attributes } } }], attributes: [{ id: 2, attributes: { title: null, style: { 'background-image': ['url(/maya.png)', 'important'] } } }] } }, { 2: el('a') })
  assert.deepEqual(change.data.adds[0].node.attributes, kept)
  assert.deepEqual(change.data.attributes[0].attributes, { title: null, style: { 'background-image': ['none', 'important'] } })
  assert.equal(mask('strict', { type: 4, data: { href: 'https://shop.test/u/42?q=maya' } }, {}).data.href, 'https://shop.test/u/:id')
})

test('fields hides values and choices, and leaves the page; marked parts are hidden in any mode', () => {
  const at = () => ({ type: 3, data: { source: 0, attributes: [{ id: 1, attributes: { value: 'diabetes', checked: true, title: 'Help' } as Record<string, unknown> }] } })
  const input = { 1: el('input', { type: 'radio' }) }
  assert.deepEqual(mask('fields', at(), input).data.attributes[0].attributes, { value: '********', title: 'Help' })
  assert.deepEqual(mask('off', at(), input).data.attributes[0].attributes, { value: 'diabetes', checked: true, title: 'Help' })
  assert.deepEqual(mask('off', at(), input, [1]).data.attributes[0].attributes, { value: '********', title: '****' })
  assert.deepEqual(mask('off', at(), {}).data.attributes[0].attributes, { value: '********', title: '****' })
  const choice = () => ({ type: 3, data: { source: 5, id: 1, text: 'diabetes', isChecked: true } })
  assert.deepEqual(mask('fields', choice(), input).data, { source: 5, id: 1, text: '********', isChecked: false })
  assert.deepEqual(mask('off', choice(), input).data, { source: 5, id: 1, text: 'diabetes', isChecked: true })
})
