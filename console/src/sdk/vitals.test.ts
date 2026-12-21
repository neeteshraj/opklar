import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deviceOf, pageOf } from './vitals.ts'

test('pages fold their ids', () => {
  assert.equal(pageOf('/'), '/')
  assert.equal(pageOf('/orders/12345'), '/orders/:id')
  assert.equal(pageOf('/orders/0b4a2c9e-8f1d-4c4e-9a1a-2f6a1b3c4d5e/items/7'), '/orders/:id/items/:id')
  assert.equal(pageOf('/u/9f86d081884c7d659a2feaa0c55ad015'), '/u/:id')
  assert.equal(pageOf('/products/blue-running-shoes'), '/products/blue-running-shoes', 'words stay')
  assert.equal(pageOf('/checkout/'), '/checkout')
})

test('device class by layout width', () => {
  assert.equal(deviceOf(390), 'mobile')
  assert.equal(deviceOf(820), 'tablet')
  assert.equal(deviceOf(1440), 'desktop')
})
