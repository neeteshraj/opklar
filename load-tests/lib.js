import http from 'k6/http'
import grpc from 'k6/net/grpc'
import { Counter, Trend } from 'k6/metrics'

export const EVENTS_PER_BATCH = 50
export const accepted = new Counter('events_accepted')
export const ackLatency = new Trend('ack_latency', true)
const KEY = __ENV.API_KEY || 'dev-ingest-key'
const VARIANTS = ['control', 'variant_b']

export function makeBatch(eventName, prefix = 'load') {
  const now = new Date().toISOString()
  const events = []
  for (let i = 0; i < EVENTS_PER_BATCH; i++) {
    const person = Math.floor(Math.random() * 100000)
    const exposure = i % 5 === 0
    events.push({
      event_id: crypto.randomUUID(),
      event_name: exposure ? '$exposure' : eventName,
      timestamp: now,
      anonymous_id: `${prefix}_${person}`,
      ...(exposure && { experiment_id: `exp_${prefix}`, variant: VARIANTS[person % 2] }),
      properties: { cart_value: 149.5, currency: 'USD', path: '/checkout', run: prefix },
    })
  }
  return { batch_id: crypto.randomUUID(), sent_at: now, events }
}

export function sendRest(batch) {
  const res = http.post('http://localhost:8080/v1/events/batch', JSON.stringify(batch), {
    headers: { 'content-type': 'application/json', 'x-api-key': KEY },
    timeout: '10s',
  })
  ackLatency.add(res.timings.duration)
  return { status: res.status, body: res.status === 202 ? res.json() : null }
}

const client = new grpc.Client()
client.load(['../contracts'], 'splitstream.proto')
let connected = false
export function sendGrpc(batch) {
  if (!connected) {
    client.connect('localhost:50051', { plaintext: true })
    connected = true
  }
  const start = Date.now()
  const res = client.invoke('splitstream.v1.SplitStream/IngestBatch', batch, { metadata: { 'x-api-key': KEY } })
  ackLatency.add(Date.now() - start)
  return { status: res.status === grpc.StatusOK ? 202 : res.status, body: res.message }
}
