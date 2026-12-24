import assert from 'node:assert/strict'
import { test } from 'node:test'
import { IncidentService } from './service.ts'

function setup() {
  const reviews = new Map<string, { incident: string; updated_at: string; author: string; body: string }>()
  const save = (incident: string, actions: { text: string; owner: string; done: boolean }[]) =>
    reviews.set(incident, { incident, updated_at: new Date().toISOString(), author: 'ann@acme.example', body: JSON.stringify({ summary: '', root_cause: '', went_well: '', went_badly: '', actions }) })
  const repo = {
    allReviews: async () => [...reviews.values()],
    review: async (_p: string, id: string) => reviews.get(id) ?? null,
    saveReview: async (_p: string, incident: string, author: string, body: string) => void reviews.set(incident, { incident, updated_at: new Date().toISOString(), author, body }),
  }
  const alerts = { list: async () => [{ id: 'r1', name: 'Orders are failing', severity: 'critical' }] }
  const uptime = { list: async () => [{ id: 'c1', name: 'Checkout API', severity: 'critical' }], states: async () => [null] }
  return { reviews, save, service: new IncidentService(repo as never, alerts as never, {} as never, {} as never, uptime as never, {} as never, {} as never) }
}

test('action items across reviews: open first, newest incident first; filters; ticked from the list', async () => {
  const { save, service, reviews } = setup()
  save('r1~1700000000000', [{ text: 'Old and open', owner: 'bo', done: false }, { text: 'Old and done', owner: '', done: true }])
  save('r1~1800000000000', [{ text: 'New and open', owner: 'cy', done: false }])
  save('gone~1750000000000', [{ text: 'From a deleted rule', owner: '', done: false }])

  const open = await service.actions('p', 'open')
  assert.deepEqual(open.map((a) => [a.text, a.rule?.name ?? null, a.index]), [['New and open', 'Orders are failing', 0], ['From a deleted rule', null, 0], ['Old and open', 'Orders are failing', 0]])
  assert.equal(open[0]!.started, new Date(1800000000000).toISOString())
  assert.deepEqual((await service.actions('p', 'done')).map((a) => a.text), ['Old and done'])
  assert.equal((await service.actions('p', 'all')).length, 4)

  await service.setActionDone('p', 'r1~1700000000000', 0, true, 'dee@acme.example')
  assert.deepEqual((await service.actions('p', 'open')).map((a) => a.text), ['New and open', 'From a deleted rule'])
  assert.equal(reviews.get('r1~1700000000000')!.author, 'dee@acme.example')
  await assert.rejects(service.setActionDone('p', 'r1~1700000000000', 7, true, 'x'), /no such action item/)
  await assert.rejects(service.setActionDone('p', 'r1~1', 0, true, 'x'), /no saved review/)
})

test("an uptime outage's review: its action items carry the check's name", async () => {
  const { save, service } = setup()
  save('uptime:c1~1800000000000', [{ text: 'Add a second region', owner: 'ann', done: false }])
  const [item] = await service.actions('p', 'open')
  assert.deepEqual([item!.text, item!.rule], ['Add a second region', { name: 'Checkout API', severity: 'critical', kind: 'uptime' }])
})
