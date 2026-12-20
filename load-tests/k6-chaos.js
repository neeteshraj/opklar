// Behaves like a real client: keeps resending a batch, same event_ids, until it is acknowledged.
import { sleep } from 'k6'
import { Counter } from 'k6/metrics'
import { EVENTS_PER_BATCH, makeBatch, sendRest } from './lib.js'

const generated = new Counter('events_generated')
const resent = new Counter('batches_resent')
const gaveUp = new Counter('batches_given_up')

export const options = {
  scenarios: {
    chaos: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.EVENTS_PER_SEC || 5000) / EVENTS_PER_BATCH,
      timeUnit: '1s',
      duration: '90s',
      preAllocatedVUs: 300,
      maxVUs: 1500,
      gracefulStop: '60s',
    },
  },
  thresholds: { batches_given_up: ['count==0'], dropped_iterations: ['count==0'] },
}

export default function () {
  const batch = makeBatch('chaos', __ENV.RUN_ID)
  generated.add(EVENTS_PER_BATCH)
  for (let attempt = 0; attempt < 30; attempt++) {
    if (sendRest(batch).status === 202) return
    resent.add(1)
    sleep(1)
  }
  gaveUp.add(1)
}

export function handleSummary({ metrics: m }) {
  const count = (name) => m[name]?.values.count ?? 0
  return {
    stdout: `generated=${count('events_generated')} resent_batches=${count('batches_resent')} given_up=${count('batches_given_up')} dropped=${count('dropped_iterations')}\n`,
    [__ENV.OUT]: String(count('events_generated')),
  }
}
