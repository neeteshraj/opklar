import assert from 'node:assert/strict'
import { test } from 'node:test'
import { maskAttributes } from './mask-attributes.ts'

test('text in attributes is hidden where text is masked, and nowhere else', () => {
  const full = { type: 2, data: { node: { id: 1, childNodes: [
    { id: 2, attributes: { alt: 'Maya Rai', class: 'photo', src: '/a.png' }, childNodes: [] },
    { id: 3, attributes: { title: 'Help' }, childNodes: [] },
  ] } } }
  maskAttributes(full, (id) => id === 2)
  assert.deepEqual(full.data.node.childNodes.map((n) => n.attributes), [{ alt: '**** ***', class: 'photo', src: '/a.png' }, { title: 'Help' }])
})

test('later changes are hidden too: added elements and changed attributes', () => {
  const change = { type: 3, data: { source: 0, adds: [{ node: { id: 4, attributes: { 'aria-label': 'Maya' } } }], attributes: [{ id: 5, attributes: { title: 'Rai', style: 'top:0', placeholder: null } }] } }
  maskAttributes(change, () => true)
  assert.equal(change.data.adds[0].node.attributes['aria-label'], '****')
  assert.deepEqual(change.data.attributes[0].attributes, { title: '***', style: 'top:0', placeholder: null })
})
