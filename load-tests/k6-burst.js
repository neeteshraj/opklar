// Spike from 2k to 40k events/s, past the 20k/s limit. Expect 429s, never 5xx or timeouts.
import { check } from 'k6'
import { Counter } from 'k6/metrics'
import { accepted, EVENTS_PER_BATCH, makeBatch, sendRest } from './lib.js'

const limited = new Counter('batches_rate_limited')
const per = (events) => events / EVENTS_PER_BATCH

export const options = {
  scenarios: {
    burst: {
      executor: 'ramping-arrival-rate',
      startRate: per(2000),
      timeUnit: '1s',
      preAllocatedVUs: 300,
      maxVUs: 1000,
      stages: [
        { target: per(2000), duration: '15s' },
        { target: per(40000), duration: '2s' },
        { target: per(40000), duration: '20s' },
        { target: per(2000), duration: '2s' },
        { target: per(2000), duration: '15s' },
      ],
    },
  },
  thresholds: { checks: ['rate>0.999'], batches_rate_limited: ['count>0'] },
}

export default function () {
  const { status, body } = sendRest(makeBatch('page_view', 'burst'))
  check(status, { 'acknowledged or rate limited': (s) => s === 202 || s === 429 })
  if (status === 429) limited.add(1)
  if (body) accepted.add(body.accepted)
}
