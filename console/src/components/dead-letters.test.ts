import assert from 'node:assert/strict'
import { test } from 'node:test'
import { causesOf, counted, kindOf, lineOf, reasonOf, sentOf, whatAndWho } from './dead-letters.ts'

test('names what could not be stored', () => {
  assert.equal(kindOf('telemetry.spans.raw/4/52219'), 'span')
  assert.equal(kindOf('telemetry.logs.retry/4/1', 3), 'log lines')
  assert.equal(kindOf('elsewhere'), 'message')
  const of = (...topics: string[]) => topics.map((t) => ({ source: `telemetry.${t}.raw/0/1` }))
  assert.equal(counted(of('spans', 'logs', 'spans', 'metrics')), '2 spans, 1 log line and 1 metric point')
  assert.equal(counted(of('events')), '1 event')
  assert.equal(counted([]), '')
})

test('says a validation error in words, and which field it is about', () => {
  const say = (message: string) => reasonOf('SchemaError', message)
  assert.deepEqual(say('trace_id: Invalid string: must match pattern /^[0-9a-f]{32}$/'), { reason: 'trace_id does not have the right form', path: 'trace_id' })
  assert.deepEqual(say('value: Invalid input: expected number, received string'), { reason: 'value should be a number, but text was sent', path: 'value' })
  assert.equal(say('name: Invalid input: expected string, received undefined').reason, 'name is missing')
  assert.equal(say('event_name: Too small: expected string to have >=1 characters').reason, 'event_name is empty')
  assert.equal(say('user_id: Too big: expected string to have <=128 characters; anonymous_id: Invalid UUID').reason, 'user_id is longer than 128 characters, and 1 more')
  assert.equal(say('event_id: Invalid UUID').reason, 'event_id is not a valid UUID')
  assert.equal(say('attributes.x-id: Invalid input: expected string, received number; attributes.a/b: Invalid UUID').reason, 'attributes.x-id should be text, but a number was sent, and 1 more')
  assert.equal(say('type: Invalid option: expected one of "sum"|"gauge"').reason, 'type should be one of sum, gauge')
  assert.equal(say('timestamp: must be within the last 90 days and at most 1 day ahead').reason, 'timestamp must be within the last 90 days and at most 1 day ahead')
  assert.deepEqual(say('event: Unrecognized key: "extra"'), { reason: 'extra is not a known field', path: 'extra' })
  assert.equal(reasonOf('SyntaxError', 'Unexpected end of JSON input').reason, 'It is not valid JSON')
  assert.deepEqual(reasonOf('Error', 'Cannot parse input: 1; 2'), { reason: 'Cannot parse input: 1; 2' })
})

test('finds the field in what was sent', () => {
  const lines = JSON.stringify({ a: { x: 1 }, b: { y: 2 }, list: [{ y: 3 }] }, null, 2).split('\n')
  const at = (path: string) => lines[lineOf(lines, path)]?.trim()
  assert.equal(at('a.x'), '"x": 1')
  assert.equal(at('b.y'), '"y": 2')
  assert.equal(at('a.y'), '"a": {')
  assert.equal(at('list.0.y'), '"list": [')
  assert.equal(at('missing'), undefined)
  const span = JSON.stringify({ attributes: { http: { x: 1 }, 'http.route': '/a', 'http.status': 200 }, 'http.status': 1 }, null, 2).split('\n')
  assert.equal(span[lineOf(span, 'attributes.http.status')], '    "http.status": 200')
  assert.equal(span[lineOf(span, 'attributes.http.x')], '      "x": 1')
  assert.equal(span[lineOf(span, 'attributes.gone')], '  "attributes": {')
})

const letter = (topic: string, error_message: string, error_type = 'SchemaError', payload = '') => ({ failed_at: '', error_type, error_message, stack_hash: 'same', source: `telemetry.${topic}.raw/0/1`, payload })

test('puts together what failed for the same reason', () => {
  const causes = causesOf([
    letter('spans', 'trace_id: Invalid UUID'),
    letter('logs', 'trace_id: Invalid UUID'),
    letter('spans', 'name: Invalid UUID'),
    letter('spans', 'trace_id: Invalid UUID'),
    letter('spans', 'timeout after 31 ms', 'Error'),
    letter('spans', 'timeout after 32 ms', 'Error'),
  ])
  assert.deepEqual(causes.map((c) => [c.reason, c.letters.length]), [['trace_id is not a valid UUID', 2], ['trace_id is not a valid UUID', 1], ['name is not a valid UUID', 1], ['timeout after 31 ms', 2]])
})

test('reads what was sent and by whom, also when it is no JSON', () => {
  assert.deepEqual(sentOf('{"service":"checkout","n":1}'), { lines: ['{', '  "service": "checkout",', '  "n": 1', '}'], by: 'checkout' })
  assert.deepEqual(sentOf('null'), { lines: ['null'], by: '' })
  assert.deepEqual(sentOf('{"cut'), { lines: ['{"cut'], by: '' })
  const from = (...names: string[]) => whatAndWho(names.map((service) => letter('logs', '', '', JSON.stringify({ service }))))
  assert.equal(from('web', 'auth', 'web'), '3 log lines from web and auth')
  assert.equal(from('a', 'b', 'c', 'd'), '4 log lines from a, b and 2 others')
  assert.equal(whatAndWho([letter('events', '', '', '{"event_name":"signed_up"}')]), '1 event named signed_up')
  assert.equal(whatAndWho([letter('spans', '', '', 'x')]), '1 span')
})
