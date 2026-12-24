import assert from 'node:assert/strict'
import { test } from 'node:test'
import { identity } from './identity.ts'

const store = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}
let n = 0
const random = () => `a_${++n}`

test('signing in keeps the anonymous id; signing out, or someone else signing in, begins a new one', () => {
  const who = identity(store(), store(), random)
  const first = who.anonymous
  assert.equal(who.identify('ann'), false)
  assert.deepEqual([who.user, who.anonymous], ['ann', first])
  assert.equal(who.identify('ann'), false)
  assert.equal(who.anonymous, first)
  let seen: unknown
  assert.equal(who.identify(null, (told) => (seen = [told, who.user, who.anonymous])), true)
  assert.deepEqual(seen, [true, 'ann', first], 'the old ids, while leaving')
  const second = who.anonymous
  assert.equal(who.user, '')
  assert.notEqual(second, first)
  assert.equal(who.identify('bo'), false)
  assert.equal(who.anonymous, second)
  assert.equal(who.identify('cy'), true)
  assert.notEqual(who.anonymous, second)
})

test('the next page remembers the person, but knows it has not been told', () => {
  const tab = store()
  const device = store()
  identity(tab, device, random).identify('ann')
  const next = identity(tab, device, random)
  assert.equal(next.user, 'ann')
  let told: boolean | undefined
  next.identify('', (t) => (told = t))
  assert.equal(told, false)
})

test('two tabs: one that has not noticed the sign-out never gives the new anonymous id to the old person', () => {
  const device = store()
  const [one, two] = [store(), store()]
  const a = identity(one, device, random)
  a.identify('ann')
  const old = a.anonymous
  identity(two, device, random).identify('ann')
  a.identify('')
  const reloaded = identity(two, device, random)
  assert.deepEqual([reloaded.user, reloaded.anonymous], ['ann', old])
  reloaded.identify('')
  assert.equal(reloaded.anonymous, a.anonymous, 'one new id for the browser, not one per tab')
})

test('ids kept when Opklar was called Oriel are taken over once, and do not come back after a sign-out', () => {
  const [tab, device] = [store(), store()]
  tab.setItem('oriel.replay.user', 'ann')
  tab.setItem('oriel.replay.anonymous', 'a_ann')
  device.setItem('oriel.anonymous_id', 'a_ann')
  const who = identity(tab, device, random)
  assert.deepEqual([who.user, who.anonymous], ['ann', 'a_ann'])
  who.identify('')
  const next = identity(tab, device, random)
  assert.deepEqual([next.user, next.anonymous], ['', who.anonymous])
  assert.notEqual(next.anonymous, 'a_ann')
  assert.equal(device.getItem('oriel.anonymous_id'), null)
})
