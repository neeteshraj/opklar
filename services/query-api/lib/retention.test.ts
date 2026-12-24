import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { filters } from '../modules/logs/schema.ts'
import { DAY, windowSchema } from './http.ts'
import { RETENTION_DEFAULTS, retainedWindow, setRetentionCache } from './retention.ts'

const to = Date.parse('2026-12-24T00:00:00Z')
const month = { from: new Date(to - 30 * DAY).toISOString(), to: new Date(to).toISOString() }
const days = (w: { from: number; to: number }) => (w.to - w.from) / DAY
after(() => setRetentionCache(RETENTION_DEFAULTS))

test('asked for more than is kept, the answer is all there is', () => {
  assert.deepEqual((['logs', 'exceptions', 'traces', 'metrics', 'rollups'] as const).map((kind) => days(retainedWindow(kind, DAY).parse(month))), [15, 15, 15, 30, 30])
  assert.equal(days(filters.parse(month)), 15)
  setRetentionCache({ ...RETENTION_DEFAULTS, logs: 60 })
  assert.equal(days(filters.parse(month)), 30, 'as asked, once it is kept that long')
  assert.equal(days(retainedWindow('logs', DAY).parse({ to: month.to })), 1, 'the default')
  assert.equal(retainedWindow('logs', DAY).safeParse({ from: month.to, to: month.from }).success, false, 'a window that ends before it begins')
})

test('what is too much to read at once is refused, and says so', () => {
  const tried = windowSchema(DAY, 7 * DAY, 'at most 7 days at a time').safeParse(month)
  assert.equal(tried.error?.issues[0]?.message, 'at most 7 days at a time')
})
