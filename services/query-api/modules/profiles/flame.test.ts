import assert from 'node:assert/strict'
import { test } from 'node:test'
import { diffFlame, flame } from './flame.ts'

test('stacks merge by path into totals and self, heaviest first, slivers left out', () => {
  const root = flame([
    { stack: ['main', 'a', 'b'], value: 6 },
    { stack: ['main', 'a'], value: 2 },
    { stack: ['main', 'c'], value: 9 },
    { stack: ['main', 'a', 'b'], value: 3 },
    { stack: ['other'], value: 0 },
  ])
  assert.equal(root.total, 20)
  const main = root.children[0]!
  assert.deepEqual([main.name, main.total, main.self], ['main', 20, 0])
  assert.deepEqual(main.children.map((c) => [c.name, c.total, c.self]), [['a', 11, 2], ['c', 9, 9]])
  assert.deepEqual([main.children[0]!.children[0]!.name, main.children[0]!.children[0]!.self], ['b', 9])
  const big = flame([{ stack: ['x'], value: 1_000_000 }, { stack: ['tiny'], value: 1 }])
  assert.deepEqual(big.children.map((c) => c.name), ['x'])
  assert.equal(big.total, 1_000_001)
})

test('diff: both profiles merged by path, frames from either kept', () => {
  const root = diffFlame(
    [
      { stack: ['main', 'a'], value: 8 },
      { stack: ['main', 'gone'], value: 2 },
    ],
    [
      { stack: ['main', 'a'], value: 10 },
      { stack: ['main', 'new'], value: 30 },
    ],
  )
  assert.deepEqual([root.base, root.total], [10, 40])
  const main = root.children[0]!
  assert.deepEqual(main.children.map((c) => [c.name, c.base, c.total, c.baseSelf, c.self]), [['new', 0, 30, 0, 30], ['a', 8, 10, 8, 10], ['gone', 2, 0, 2, 0]])
})
