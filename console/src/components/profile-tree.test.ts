import assert from 'node:assert/strict'
import { test } from 'node:test'
import { follow, type Frame, functionsOf, heaviest, layout, leadingTo, shortName, under } from './profile-tree.ts'

const frame = (name: string, self: number, ...children: Frame[]): Frame => ({ name, self, total: self + children.reduce((n, c) => n + c.total, 0), children })
// 100 in all: `walk` calls itself, and `parse` is called from two places.
const root = frame('all', 0, frame('serve', 5, frame('walk', 5, frame('walk', 10, frame('parse', 40))), frame('parse', 15)), frame('gc', 25))

test('a function that calls itself counts once, one called from two places is added up', () => {
  const by = new Map(functionsOf(root).map((f) => [f.name, f]))
  assert.deepEqual([by.get('walk')!.self, by.get('walk')!.total], [15, 55])
  assert.deepEqual([by.get('parse')!.self, by.get('parse')!.total], [55, 55])
  assert.equal(by.has('all'), false)
})

test('only what takes much by itself stands out, and the way to it is known', () => {
  const names = heaviest(functionsOf(root), root.total)
  assert.deepEqual([...names], ['parse'])
  assert.deepEqual([...leadingTo(root, names)].map((f) => f.name).sort(), ['all', 'parse', 'parse', 'serve', 'walk', 'walk'])
  const flat = frame('all', 0, ...Array.from({ length: 20 }, (_, i) => frame(`f${i}`, 5)))
  assert.equal(heaviest(functionsOf(flat), flat.total).size, 0)
})

test('what is found is measured with all it calls, and never twice', () => {
  assert.equal(under(root, 'walk'), 55)
  assert.equal(under(root, 'parse'), 55)
  assert.equal(under(root, 'nothing'), 0)
})

test('zooming in: the frame is as wide as the graph, the way there stays above it, and a newer profile without it stops earlier', () => {
  const placed = layout(follow(root, ['serve', 'walk']))
  const row = (name: string) => placed.filter((p) => p.frame.name === name).map((p) => [p.path.length, p.x, p.w])
  assert.deepEqual([row('all'), row('serve')], [[[0, 0, 1]], [[1, 0, 1]]])
  assert.deepEqual(row('walk'), [[2, 0, 1], [3, 0, 50 / 55]])
  assert.deepEqual(row('gc'), [])
  assert.deepEqual(layout(follow(root, [])).filter((p) => p.path.length === 1).map((p) => [p.frame.name, p.x]), [['serve', 0], ['gc', 0.75]])
  assert.deepEqual(follow(root, ['serve', 'gone', 'walk']).map((f) => f.name), ['all', 'serve'])
})

test('a function is called by its name, not by where it lies', () => {
  assert.equal(shortName('github.com/acme/shop/internal/db.(*Pool).Take'), 'db.(*Pool).Take')
  assert.equal(shortName('github.com/go-chi/chi/v5.(*Mux).ServeHTTP'), 'chi/v5.(*Mux).ServeHTTP')
  assert.equal(shortName('com/acme/shop/Cart.total'), 'Cart.total')
  assert.equal(shortName('/usr/lib/libc.so.6:malloc'), 'libc.so.6:malloc')
  assert.equal(shortName('slices.SortFunc[go.shape.[]a/b.T]'), 'slices.SortFunc[go.shape.[]a/b.T]')
  assert.equal(shortName('core::ops::call_once'), 'core::ops::call_once')
  assert.equal(shortName('(anonymous) /app/cart.js:12'), '(anonymous) /app/cart.js:12')
})
