import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ttlFor } from './repository.ts'

test('retention becomes a ClickHouse TTL: delete after the days, moving to cold storage first when asked', () => {
  assert.equal(ttlFor('timestamp', 90, null), 'toDateTime(timestamp) + INTERVAL 90 DAY')
  assert.equal(ttlFor('minute', 400, 30), "minute + INTERVAL 30 DAY TO VOLUME 'cold', minute + INTERVAL 400 DAY")
  // Kept forever: no TTL at all. A cold move no shorter than the retention is pointless and left out.
  assert.equal(ttlFor('timestamp', null, 30), null)
  assert.equal(ttlFor('timestamp', 15, 30), 'toDateTime(timestamp) + INTERVAL 15 DAY')
})
