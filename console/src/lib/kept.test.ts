// What the browser kept when Opklar was called Oriel: public/theme.js, which every page runs first, as a script on storage of our own.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const script = readFileSync(new URL('../../public/theme.js', import.meta.url), 'utf8')
const HIDDEN = ['getItem', 'setItem', 'removeItem']
/** Like a browser's storage: its keys are what Object.keys gives. */
function storage(kept: Record<string, string>): Record<string, any> {
  const store: Record<string, any> = { ...kept }
  store.getItem = (key: string) => store[key] ?? null
  store.setItem = (key: string, value: string) => { store[key] = value }
  store.removeItem = (key: string) => { delete store[key] }
  for (const name of HIDDEN) Object.defineProperty(store, name, { enumerable: false })
  return store
}
let dark: boolean | undefined
const open = (local: object, session = storage({})) => {
  const root = { classList: { toggle: (_: string, on: boolean) => { dark = on } } }
  new Function('localStorage', 'sessionStorage', 'matchMedia', 'document', script)(local, session, () => ({ matches: false }), { documentElement: root })
}

test('the console goes on with what was kept under its former name, and leaves it to a tab that was open before', () => {
  const local = storage({ 'oriel.project': 'B', 'oriel.theme': 'dark', other: '1' })
  open(local)
  assert.equal(local.getItem('opklar.project'), 'B')
  assert.equal(dark, true, 'the theme is known before the first picture')
  assert.equal(local.getItem('oriel.project'), 'B', 'a tab from before the update names its project by this')
  assert.equal(local.getItem('other'), '1')
})

test('it is copied once: a project left by signing out, or changed since, does not come back', () => {
  const local = storage({ 'oriel.project': 'B' })
  open(local)
  local.removeItem('opklar.project')
  open(local)
  assert.equal(local.getItem('opklar.project'), null)
  local.setItem('opklar.project', 'C')
  open(local)
  assert.equal(local.getItem('opklar.project'), 'C')
})
