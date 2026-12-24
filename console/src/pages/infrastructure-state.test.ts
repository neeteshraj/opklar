import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cores, full, type Host, hostStanding, type K8sEvent, type K8sNode, ofBytes, ofCores, type Pod, ranOutOfMemory, standing, tilesOf, troubleOf, worstFirst } from './infrastructure-state.ts'

const pod = (name: string, over: Partial<Pod> = {}): Pod => ({
  name, namespace: 'shop', node: 'node-a', cluster: 'c', deployment: name, phase: 'Running', cpu: 0.1, memory: 1, cpu_request: 0, cpu_limit: 1, memory_request: 0, memory_limit: 1,
  restarts: 0, containers: 1, ready_containers: 1, seen_at: 0, ...over,
})
const node = (name: string, over: Partial<K8sNode> = {}): K8sNode => ({
  name, cluster: 'c', ready: true, memory_pressure: false, disk_pressure: false, cpu: 1, cpu_allocatable: 8, memory: 10, memory_allocatable: 100, filesystem: null,
  pods: 1, pods_allocatable: 110, cpu_requests: 0, memory_requests: 0, cpu_trend: [], memory_trend: [], ...over,
})
const crashing = { ready_containers: 0, restarts: 8 }
const event = (reason: string, time: string, message = ''): K8sEvent => ({ time, level: 'warn', warning: reason !== 'Started', reason, kind: 'Pod', object: 'images', namespace: 'shop', node: 'node-a', message, count: 1, cluster: 'c' })

test('a title says what is wrong with nodes and pods, and counts when that is too much to say', () => {
  const words = (nodes: K8sNode[], pods: Pod[], one?: boolean) => { const s = standing(nodes, pods, one); return s && [s.tone, s.words] }
  assert.deepEqual(words([node('a')], [pod('web'), pod('job', { phase: 'Succeeded' }), pod('auth')]), ['green', 'All 2 pods running'])
  assert.deepEqual(words([node('a')], [pod('images', crashing), pod('import', { phase: 'Pending' })]), ['red', '1 pod restarting, 1 pending'])
  assert.deepEqual(words([node('a', { ready: false })], [pod('web')]), ['red', 'a: not ready'])
  assert.deepEqual(words([node('a', { memory: 85 })], [pod('web')], true), ['amber', 'Memory 85% full'])
  assert.deepEqual(words([node('a', { ready: false })], [pod('x', crashing), pod('y', { phase: 'Failed' }), pod('z', { phase: 'Pending' })]), ['red', 'a: not ready, 3 pods need a look'])
  assert.equal(words([node('a', { ready: null })], []), null)
})

test('what needs a look comes first, and a pod without a node has a place too', () => {
  const pods = [pod('web', { cpu: 3 }), pod('auth', { cpu: 5 }), pod('import', { phase: 'Pending', node: '' }), pod('images', { ...crashing, node: 'node-b' })]
  assert.deepEqual(worstFirst(pods).map((p) => p.name), ['images', 'import', 'auth', 'web'])
  assert.deepEqual(tilesOf([node('node-a')], pods).map((t) => [t.name, t.pods.length]), [['node-b', 1], ['', 1], ['node-a', 2]])
  assert.deepEqual(tilesOf([node('node-a'), node('node-b'), node('node-c', { ready: false })], pods).map((t) => t.name), ['node-c', 'node-b', '', 'node-a'])
})

test('a machine is as well as its fullest disk, its memory, its CPU and its load', () => {
  const host = (name: string, over: Partial<Host> = {}): Host => ({ name, cpus: 4, cpu: 0.2, load: { m1: 1, m5: 1, m15: 1 }, memory: { used: 50, total: 100 }, filesystem: null, filesystems: [], network: { receive: 0, transmit: 0 }, disk: { read: 0, write: 0 }, cpu_trend: [], memory_trend: [], seen_at: 0, ...over })
  const disk = host('db-1', { filesystem: { device: 'sdb', mountpoint: '/data', used: 93, total: 100, utilization: 0.93 } })
  assert.deepEqual(hostStanding([host('a'), disk]), { tone: 'red', words: 'db-1: disk 93% full' })
  assert.deepEqual(hostStanding([disk, host('b', { load: { m1: 5, m5: 5.07, m15: 4 } }), host('a')]), { tone: 'red', words: '2 of 3 need a look' })
  assert.deepEqual(hostStanding([host('a'), host('b')]), { tone: 'green', words: 'All 2 working' })
})

test('out of memory is said only when the data says so', () => {
  const killed = event('OOMKilling', '2026-12-23T14:29:50Z', 'Memory cgroup out of memory: Killed process 23536 (node)')
  const started = event('Started', '2026-12-23T14:30:53Z')
  assert.equal(ranOutOfMemory([started], [], [killed], 0.95), true)
  assert.equal(ranOutOfMemory([started], [], [killed], 0.4), false, 'something else on the node was killed')
  assert.equal(ranOutOfMemory([event('Started', '2026-12-23T14:20:00Z')], [], [killed], 0.95), false, 'it started before')
  assert.equal(ranOutOfMemory([], ['container was OOMKilled'], [], 0), true)
  assert.equal(ranOutOfMemory([], ['connected to zoom-gateway'], [], 0), false)
  assert.equal(troubleOf(pod('images', crashing), [], true)?.says, 'Restarted 8 times: out of memory')
  assert.deepEqual(troubleOf(pod('import', { phase: 'Pending' }), [event('FailedScheduling', '', '2 Insufficient memory')], false), { says: 'No node can take it', why: '2 Insufficient memory' })
  assert.equal(troubleOf(pod('web', { restarts: 1 }), [], false), null)
})

test('figures say their unit once', () => {
  const MB = 1024 * 1024
  assert.deepEqual([0.0328, 0.5287, 5.79, 12.41, 8, 0.0002].map(cores), ['0.033', '0.53', '5.8', '12.4', '8', '<0.001'])
  assert.deepEqual([ofCores(0.53, 1), ofCores(5.79, 8), ofCores(1), ofCores(null, 1)], ['0.53 of 1 core', '5.8 of 8 cores', '1 core', '–'])
  assert.deepEqual([ofBytes(421 * MB, 512 * MB), ofBytes(96 * MB, 4096 * MB), ofBytes(96 * MB)], ['421 of 512\u00a0MB', '96\u00a0MB of 4\u00a0GB', '96\u00a0MB'])
  assert.deepEqual([0.93, 0.7999, 0.999, null].map(full), ['93%', '79%', '99%', '–'])
})
