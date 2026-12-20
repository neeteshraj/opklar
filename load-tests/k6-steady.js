// Sustained 10k events/s: k6 run -e PROTOCOL=rest|grpc -e DURATION=5m load-tests/k6-steady.js
import { check } from 'k6'
import { accepted, EVENTS_PER_BATCH, makeBatch, sendGrpc, sendRest } from './lib.js'

const RATE = Number(__ENV.EVENTS_PER_SEC || 10000)
const PREFIX = __ENV.RUN_ID || 'steady'
const send = __ENV.PROTOCOL === 'grpc' ? sendGrpc : sendRest

export const options = {
  scenarios: {
    steady: {
      executor: 'constant-arrival-rate',
      rate: RATE / EVENTS_PER_BATCH,
      timeUnit: '1s',
      duration: __ENV.DURATION || '5m',
      preAllocatedVUs: 50,
      maxVUs: 400,
    },
  },
  summaryTrendStats: ['p(50)', 'p(95)', 'p(99)', 'max'],
  thresholds: { ack_latency: ['p(99)<25'], checks: ['rate>0.999'], dropped_iterations: ['count==0'] },
}

export default function () {
  const { status, body } = send(makeBatch('page_view', PREFIX))
  check(status, { 'batch acknowledged': (s) => s === 202 })
  if (body) accepted.add(body.accepted)
}

export function handleSummary({ metrics: m }) {
  const l = m.ack_latency.values
  const ms = (k) => `${l[k].toFixed(1)} ms`
  const row = `| ${__ENV.PROTOCOL || 'rest'} | ${Math.round(m.events_accepted.values.rate)} | ${m.events_accepted.values.count} | ${ms('p(50)')} | ${ms('p(95)')} | ${ms('p(99)')} | ${ms('max')} | ${(100 * (1 - m.checks.values.rate)).toFixed(3)}% |`
  return { stdout: `${row}\n` }
}
