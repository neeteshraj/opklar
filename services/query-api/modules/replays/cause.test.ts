import assert from 'node:assert/strict'
import { test } from 'node:test'
import { panelQuerySchema } from '../dashboards/schema.ts'
import { causeOf, why } from './cause.ts'

const above = { type: 'threshold', op: 'above', threshold: 800 }
const said = (q: object, c: object = above) => why(causeOf(panelQuerySchema.parse(q), c as typeof above))

test('an incident shows the sessions its rule is about, and says why', () => {
  assert.equal(said({ source: 'replays', kind: 'rage', page: '/cart' }), 'with rage clicks at /cart')
  assert.equal(said({ source: 'replays', measure: 'error_free', service: ['shop'], release: '1.5.0' }), 'that met an error in the page in shop 1.5.0')
  assert.equal(said({ source: 'exceptions', measure: 'count', type: 'Declined', service: ['pay'] }), 'whose requests ran into Declined in pay')
  assert.equal(said({ source: 'traces', measure: 'error_rate', service: ['pay'] }), 'whose requests failed in pay')
  assert.equal(said({ source: 'traces', measure: 'p95', service: ['pay'] }), 'whose requests took over 800 ms in pay')
  // "Below 800 ms", or unlike usual, names no slow request.
  assert.equal(said({ source: 'traces', measure: 'p95' }, { ...above, op: 'below' }), 'whose requests failed')
  assert.equal(said({ source: 'traces', measure: 'p95' }, { type: 'anomaly' }), 'whose requests failed')
  assert.equal(said({ source: 'metrics', metric: 'm', where: ['service:pay', 'host:a'] }), 'whose requests failed in pay')
  assert.equal(why(causeOf()), 'whose requests failed')
  assert.equal(why({ kind: 'exceptions', fingerprint: 'f' }, true), 'that ran into it')
})
