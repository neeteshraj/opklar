import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ROW_JSON } from './tokens.ts'

test('rows for ClickHouse: half an emoji is replaced, whatever else is in them stays', () => {
  const back = (row: object) => JSON.parse(ROW_JSON.stringify(row))
  assert.deepEqual(back({ body: 'party 🎉'.slice(0, 7), attributes: { said: 'she said "hi \ud83d"' } }), { body: 'party \ufffd', attributes: { said: 'she said "hi \ufffd"' } })
  const fine = { body: 'party 🎉', spelled: '\\ud83d', n: 1, none: null, list: ['é'] }
  assert.equal(ROW_JSON.stringify(fine), JSON.stringify(fine))
})
