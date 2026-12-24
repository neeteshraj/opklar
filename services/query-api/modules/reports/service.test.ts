import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ReportService } from './service.ts'

const NOW = Date.parse('2026-12-21T09:00:00Z')
function setup(o: { email?: boolean } = {}) {
  const store = new Map<string, unknown>()
  const sent: { to: string; subject: string }[] = []
  const repo = {
    settings: async (p: string) => (store.get(p) as object) ?? { enabled: false, recipients: [], weekday: 1, hour: 9 },
    save: async (p: string, s: object) => void store.set(p, s),
    setSent: async (p: string, at: number) => void store.set(`${p}:sent`, at),
  }
  const incidents = {
    list: async () => [
      { rule_id: 'r1', started: '2026-12-15T10:00:00.000Z', ended: '2026-12-15T10:20:00.000Z', rule: { name: 'Orders are failing', severity: 'critical' } },
      { rule_id: 'r1', started: '2026-12-16T10:00:00.000Z', ended: '2026-12-16T10:05:00.000Z', rule: { name: 'Orders are failing', severity: 'critical' } },
      // Began before the week: not this week's.
      { rule_id: 'r2', started: '2026-12-10T10:00:00.000Z', ended: null, rule: { name: 'Disk', severity: 'warning' } },
    ],
    actions: async () => [{ text: 'Add a lock test', owner: 'inventory', started: '2026-12-15T10:00:00.000Z', rule: { name: 'Orders are failing' } }],
  }
  // Acknowledged 2 minutes into the first incident; an ack after the second ended does not count for it.
  const incidentRepo = { acks: async () => [{ rule: 'r1', at: '2026-12-15T10:02:00.000Z' }, { rule: 'r1', at: '2026-12-16T11:00:00.000Z' }] }
  const deployments = { list: async () => [{ service: 'checkout', version: '2.0.0', at: '2026-12-15T09:50:00.000Z', verdict: { verdict: 'worse' } }, { service: 'cart', version: '1.1', at: '', verdict: { verdict: 'same' } }] }
  const accounts = { project: async () => ({ id: 'p1', name: 'Shop' }) }
  const notifier = {
    email: o.email ?? true,
    link: () => 'https://opklar.example',
    mail: async (to: string, subject: string) => {
      if (to.startsWith('bounce')) throw new Error('refused')
      sent.push({ to, subject })
    },
  }
  return { store, sent, service: new ReportService(repo as never, incidents as never, incidentRepo as never, deployments as never, accounts as never, notifier as never) }
}

test('gather: this week’s incidents, time to acknowledge from acks while firing, worse deploys, open actions', async () => {
  const { service } = setup()
  const r = await service.gather('p1', NOW)
  assert.equal(r.project, 'Shop')
  assert.deepEqual(r.incidents.map((i) => [i.name, i.to_ack]), [['Orders are failing', 120_000], ['Orders are failing', null]])
  assert.deepEqual(r.worse_deploys.map((d) => d.service), ['checkout'])
  assert.deepEqual(r.open_actions, [{ text: 'Add a lock test', owner: 'inventory', incident: 'Orders are failing, 2026-12-15' }])
})

test('settings and sending: email needed; turning it on waits for the next due time; partial failures reported', async () => {
  const { service, store, sent } = setup()
  await assert.rejects(service.send('p1'), /add someone/)
  await service.save('p1', { enabled: true, recipients: ['ann@acme.example', 'bounce@acme.example'], weekday: 1, hour: 9 })
  assert.ok((store.get('p1:sent') as number) > 0)
  // As of the test's own date: a week back from the real clock would leave out incidents as days pass.
  const result = await service.send('p1', NOW)
  assert.deepEqual(result, { sent: 1, failed: ['bounce@acme.example'] })
  assert.match(sent[0]!.subject, /^Shop: 2 incidents this week, 1 action item open$/)
  await assert.rejects(setup({ email: false }).service.save('p1', { enabled: true, recipients: ['a@b.example'], weekday: 1, hour: 9 }), /SMTP_URL/)
})
