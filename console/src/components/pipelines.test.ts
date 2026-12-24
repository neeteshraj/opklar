import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changesOf, type Filter, linesOf, namesIn, problemOf, ready, stepsOf } from './pipelines.ts'

const none: Filter = { services: [], levels: [], contains: '', attribute: null }

test('says which lines a pipeline is for', () => {
  assert.equal(linesOf(none), 'Every line')
  assert.equal(linesOf({ ...none, services: ['auth'], levels: ['debug'] }), 'Debug lines from auth')
  assert.equal(linesOf({ ...none, contains: '{"' }), 'Lines that contain “{"”')
  assert.equal(linesOf({ services: ['auth', 'web', 'mail'], levels: ['warn', 'error'], contains: 'x', attribute: { key: 'user.id', value: '' } }), 'Warning and error lines from auth, web and mail that contain “x” where user.id is set')
})

test('says what the steps do, and what is taken from one field after another in one go', () => {
  assert.equal(
    stepsOf([{ type: 'parse_json', from: 'body' }, { type: 'set_level', from: 'level' }, { type: 'set_body', from: 'msg' }, { type: 'remove', keys: ['level', 'msg'] }]),
    'read as JSON, take the level from “level” and the message from “msg”, remove level and msg',
  )
  assert.equal(stepsOf([{ type: 'regex', from: 'body', pattern: '(?<method>[A-Z]+) (?<=x)(?<path>\\S+)' }, { type: 'drop' }]), 'take method and path out of the message, never stored')
  assert.deepEqual(namesIn('(?:a)(?<!b)(?<n_1>c)'), ['n_1'])
})

test('knows a step that is not filled in yet, and the one the server refuses', () => {
  assert.equal(ready({ type: 'rename', from: 'a', to: '' }), false)
  assert.equal(ready({ type: 'remove', keys: [] }), false)
  assert.ok(ready({ type: 'add', key: 'team', value: '' }))
  assert.ok(ready({ type: 'drop' }))
  assert.deepEqual(problemOf('processors.2.pattern: not a valid pattern: Invalid regular expression: /a: (/: Unterminated group'), { at: 2, says: 'Unterminated group' })
  assert.deepEqual(problemOf('processors.0.pattern: backreferences are not allowed'), { at: 0, says: 'Backreferences are not allowed' })
  assert.deepEqual(problemOf('The database did not answer in time'), { says: 'The database did not answer in time' })
})

test('tells apart which attributes are new, changed and gone', () => {
  const line = { time: '', service: 'web', level: 'info', body: '' }
  assert.deepEqual(changesOf({ ...line, attributes: { a: '1', b: '2', c: '3' } }, { ...line, attributes: { a: '1', b: '[n]', d: '4' } }), { New: [['d', '4']], Changed: [['b', '[n]']], Gone: [['c', '3']] })
})
