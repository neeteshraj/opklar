import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ServiceMap, ServiceSummary } from '../lib/api.ts'
import { type Focus, judged, layout, lit, ROOM, standing } from './service-map-graph.ts'

const edge = (source: string, target: string, over: Partial<ServiceMap['edges'][number]> = {}): ServiceMap['edges'][number] => ({ source, target, protocol: 'http', calls: 100, errors: 0, error_rate: 0, p95_ms: 20, ...over })
const summary = (service: string, over: Partial<ServiceSummary> = {}): ServiceSummary => ({ service, calls: 100, errors: 0, error_rate: 0, rate_per_second: 1, p50_ms: 5, p90_ms: 9, p95_ms: 20, p99_ms: 30, measured_on: 'entry', apdex: 1, apdex_threshold_ms: 300, ...over })
const map: ServiceMap = {
  nodes: [{ id: 'web', kind: 'service' }, { id: 'search', kind: 'service', k8s: { namespaces: ['shop'], nodes: ['b', 'a'], pods: 1 } }, { id: 'bank', kind: 'external' }],
  edges: [edge('web', 'search', { p95_ms: 2440 }), edge('search', 'bank', { errors: 6, error_rate: 0.06 })],
}

test('a service is held to its own target, a host without spans to the calls made to it', () => {
  const { parts, calls } = judged(map, [summary('web'), summary('search', { p95_ms: 2440 })], 100)
  assert.deepEqual(parts.map((p) => [p.node.id, p.zone, p.fails, p.why.replace('\u00a0', ' ')]), [['bank', 'bad', true, '6% fail'], ['search', 'bad', false, '2.44 s'], ['web', 'ok', false, '']])
  assert.deepEqual(calls.map((c) => [c.id, c.zone]), [['search->bank:http', 'bad'], ['web->search:http', 'bad']])
  assert.deepEqual(standing(parts), { tone: 'red', words: '2 of 3 need a look' })
  assert.deepEqual(standing(judged(map, [summary('web'), summary('search', { p95_ms: 400 })], 100).parts.filter((p) => p.node.id !== 'bank')), { tone: 'amber', words: 'search is slow' })
})

test('callers stand to the left, in the same place whatever order the answer comes in', () => {
  const skipping = { ...map, edges: [...map.edges, edge('web', 'bank')] }
  const at = layout(judged(skipping, [], 100), 'namespace', ROOM)
  const [web, search, bank] = ['web', 'search', 'bank'].map((id) => at.spots.get(id)!)
  assert.ok(web!.x < search!.x && search!.x < bank!.x)
  assert.deepEqual([at.via.get('web->search:http'), at.via.get('web->bank:http')!.map((p) => p.x)], [[], [search!.x + ROOM.width / 2]])
  assert.deepEqual(layout(judged({ nodes: map.nodes.toReversed(), edges: skipping.edges.toReversed() }, [], 100), 'namespace', ROOM), at)
})

test('the legend lights parts and the calls to and from them; a chosen part, all it talks to', () => {
  const graph = judged({ ...map, edges: [...map.edges, edge('web', 'bank', { protocol: 'grpc' })] }, [], 100)
  const none: Focus = { kinds: [], zones: [], protocols: [] }
  const on = (focus: Focus, chosen?: string) => Object.values(lit(graph, focus, chosen)).map((s) => [...s].sort())
  assert.deepEqual(on(none), [['bank', 'search', 'web'], ['search->bank:http', 'web->bank:grpc', 'web->search:http']])
  assert.deepEqual(on({ ...none, kinds: ['external'], protocols: ['http'] }), [['bank'], ['search->bank:http']])
  assert.deepEqual(on({ ...none, protocols: ['grpc'] }), [['bank', 'web'], ['web->bank:grpc']])
  assert.deepEqual(on(none, 'search'), [['bank', 'search', 'web'], ['search->bank:http', 'web->search:http']])
})
