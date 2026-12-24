import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Crumb, RecordedEvent } from '../lib/replay.ts'
import { movement, wake, windowOf } from './replay-math.ts'

const change = (timestamp: number, data: object) => ({ timestamp, type: 3, data }) as RecordedEvent

test('the window is taken at its largest', () => {
  const events = [{ timestamp: 0, type: 4, data: { width: 390, height: 664 } }, change(5, { source: 4, width: 390, height: 748 }), change(6, { source: 3, id: 1, y: 9000 })]
  assert.deepEqual(windowOf(events), { width: 390, height: 748 })
  assert.deepEqual(windowOf([]), { width: 1280, height: 800 })
})

test('the strip is high where much was done, and flat where nothing was', () => {
  const events = [
    { timestamp: 1000, type: 4 },
    // The pointer arrives, which says nothing yet, then goes 300 px.
    change(1000, { source: 1, positions: [{ x: 500, y: 500, timeOffset: 0 }, { x: 500, y: 800, timeOffset: 10 }] }),
    // Scrolled by 1200 px, a quarter of the way through.
    change(3500, { source: 3, id: 1, y: 1200 }),
    change(7600, { source: 2, type: 2 }),
    { timestamp: 11_000, type: 5 },
  ]
  assert.deepEqual(movement(events, 4), [0.5, 1, 0.5, 0])
})

test('play goes on a second before the next thing, and only out of a pause', () => {
  const recording = { idle: [{ from: 20_000, to: 60_000 }], crumbs: [{ at: 45_000 } as Crumb] }
  assert.equal(wake(recording, 5000), 5000)
  assert.equal(wake(recording, 30_000), 44_000)
  // Just before it, and after it.
  assert.equal(wake(recording, 44_500), 44_500)
  assert.equal(wake(recording, 46_000), 59_000)
})
