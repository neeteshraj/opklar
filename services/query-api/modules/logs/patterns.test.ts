import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MASKS } from './repository.ts'

// The same expressions as ClickHouse runs, in JavaScript.
const masked = (line: string) => MASKS.reduce((text, [what, shown]) => text.replace(new RegExp(what, 'g'), shown.replaceAll('\\', '$')), line)
const group = (line: string) => masked(line).replaceAll('<hex>', '<n>')

test('lines that differ only in an id share a pattern, however the id looks', () => {
  for (const id of ['a905686a', '17120717', 'bcebebfb', 'DEADBEEF', '0x71234567', '9999999', '10000000']) {
    assert.equal(group(`session 63663 checked for user ${id} in 3 ms`), 'session <n> checked for user <n> in <n> ms')
    assert.equal(group(`charged cus_${id}`), 'charged cus_<n>')
  }
  assert.equal(masked('user a905686a'), 'user <hex>')
  assert.equal(masked('usr_4f9a2b1c_retry and req_4f9a2b1c_8e7d6c5b'), 'usr_<hex>_retry and req_<hex>')
  assert.equal(group('started search-7d9f8b6c5-x2kqz on node 3'), group('started search-58c4d7f9bb-m7pwd on node 5'))
  assert.equal(masked('from 4f9a2b to 8e7d6c,1c2d3e'), 'from <hex> to <hex>,<hex>')
  assert.equal(masked('job 0b7c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3 sent "weekly digest" to ana@example.com'), 'job <uuid> sent "<str>" to <email>')
})

test('words are never masked, and numbers are numbers', () => {
  for (const line of ['added a decade ago, defaced the facade', 'bad feed: face beaded, cafe effaced', 'deed acceded']) assert.equal(masked(line), line)
  assert.equal(masked('10.0.0.5:8080 answered 9999999 of 10000000 in 2.5s'), '<n>.<n>:<n> answered <n> of <n> in <n>s')
})
