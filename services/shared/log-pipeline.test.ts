import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { LogRow } from './log.ts'
import { applyPipelines, type Pipeline, pipelineSchema, unsafePattern } from './log-pipeline.ts'

const row = (over: Partial<LogRow> = {}): LogRow => ({
  project_id: 'p',
  id: '0123456789abcdef',
  timestamp: '2026-12-21 10:00:00.000000000',
  observed_timestamp: '2026-12-21 10:00:00.000000000',
  trace_id: '',
  span_id: '',
  level: 'unknown',
  severity_number: 0,
  severity_text: '',
  service: 'api',
  body: '',
  event_name: '',
  attributes: {},
  resource: {},
  scope: '',
  ...over,
})
const pipeline = (spec: unknown, id = 'a'): Pipeline => ({ ...pipelineSchema.parse(spec), id })
const all = { services: [], levels: [], contains: '', attribute: null }

test('parse JSON, then lift its level and message', () => {
  const p = pipeline({ name: 'json', filter: all, processors: [{ type: 'parse_json', from: 'body' }, { type: 'set_level', from: 'level' }, { type: 'set_body', from: 'msg' }] })
  const [r] = applyPipelines([row({ body: '{"level":"warning","msg":"slow query","db":{"ms":182}}' })], [p])
  assert.equal(r!.level, 'warn')
  assert.equal(r!.severity_number, 13)
  assert.equal(r!.body, 'slow query')
  assert.equal(r!.attributes['db.ms'], '182')
})

test('regex groups become attributes; masking reaches message and attributes', () => {
  const p = pipeline({
    name: 'nginx',
    filter: all,
    processors: [
      { type: 'regex', from: 'body', pattern: '^(?<method>[A-Z]+) (?<path>\\S+) (?<status>\\d{3})' },
      { type: 'mask', pattern: '[\\w.+-]+@[\\w-]+\\.[\\w.]+', replacement: '[email]' },
    ],
  })
  const [r] = applyPipelines([row({ body: 'GET /users 404 for ann@example.com', attributes: { user: 'bob@example.org' } })], [p])
  assert.equal(r!.attributes.method, 'GET')
  assert.equal(r!.attributes.status, '404')
  assert.equal(r!.body, 'GET /users 404 for [email]')
  assert.equal(r!.attributes.user, '[email]')
})

test('filters pick the records, drop removes them, order and disabled pipelines are respected', () => {
  const drop = pipeline({ name: 'no health checks', position: 1, filter: { ...all, contains: 'GET /health' }, processors: [{ type: 'drop' }] }, 'd')
  const tag = pipeline({ name: 'tag', position: 0, filter: { ...all, services: ['api'] }, processors: [{ type: 'add', key: 'team', value: 'core' }, { type: 'rename', from: 'team', to: 'owner' }] }, 't')
  const off = pipeline({ name: 'off', enabled: false, filter: all, processors: [{ type: 'drop' }] }, 'o')
  const out = applyPipelines([row({ body: 'GET /health 200' }), row({ body: 'POST /orders 201' }), row({ service: 'web', body: 'hello' })], [drop, tag, off])
  assert.deepEqual(out.map((r) => r.body), ['POST /orders 201', 'hello'])
  assert.equal(out[0]!.attributes.owner, 'core')
  assert.equal(out[1]!.attributes.owner, undefined)
})

test('patterns that backtrack catastrophically are refused', () => {
  assert.match(unsafePattern('(a+)+$')!, /repeat/)
  assert.match(unsafePattern('(\\w*)*x')!, /repeat/)
  assert.match(unsafePattern('(a)\\1')!, /backreferences/)
  assert.match(unsafePattern('(')!, /not a valid pattern/)
  assert.equal(unsafePattern('^(?<method>[A-Z]+) (?<path>\\S+)'), null)
  assert.equal(pipelineSchema.safeParse({ name: 'x', filter: all, processors: [{ type: 'mask', pattern: '(a+)+', replacement: '' }] }).success, false)
})
