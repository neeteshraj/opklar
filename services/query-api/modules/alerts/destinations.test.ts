import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Message, outgoing } from './destinations.ts'
import { channelSchema } from './schema.ts'

const m = (kind: Message['kind'], severity: 'critical' | 'warning' | 'info' = 'critical'): Message => ({
  rule: { id: 'r1', name: 'Checkout p95', project: 'p', severity },
  kind,
  headline: kind === 'firing' ? 'Checkout p95 is firing (critical)' : 'Checkout p95 resolved',
  message: 'p95 1.2s > 800ms for checkout',
  value: 1200,
  breaches: [],
  at: '2026-12-21T10:00:00.000Z',
  link: 'https://opklar.example/console/alerts/r1',
})
const KEY = 'R0123456789abcdefABCDEF012345678'

test('PagerDuty: one incident per rule, triggered then resolved, in the chosen region', () => {
  const fire = outgoing({ type: 'pagerduty', routing_key: KEY, region: 'us' }, m('firing')) as { url: string; body: Record<string, any> }
  assert.equal(fire.url, 'https://events.pagerduty.com/v2/enqueue')
  assert.equal(fire.body.event_action, 'trigger')
  assert.equal(fire.body.dedup_key, 'oriel-r1')
  assert.equal(fire.body.payload.severity, 'critical')
  assert.equal(fire.body.payload.source, 'opklar')
  const former = outgoing({ type: 'pagerduty', routing_key: KEY, region: 'us' }, m('firing'), 'oriel').body as Record<string, any>
  assert.equal(former.payload.source, 'oriel', 'routing rules made when it was called that go on matching')
  assert.equal(fire.body.links[0].href, 'https://opklar.example/console/alerts/r1')
  const done = outgoing({ type: 'pagerduty', routing_key: KEY, region: 'eu' }, m('resolved')) as { url: string; body: Record<string, any> }
  assert.equal(done.url, 'https://events.eu.pagerduty.com/v2/enqueue')
  assert.deepEqual(done.body, { routing_key: KEY, dedup_key: 'oriel-r1', event_action: 'resolve' })
  // A test never touches the rule's real incident.
  assert.notEqual((outgoing({ type: 'pagerduty', routing_key: KEY, region: 'us' }, m('test')).body as any).dedup_key, 'oriel-r1')
})

test('Opsgenie: create by alias with a priority from severity, close by alias', () => {
  const ch = { type: 'opsgenie' as const, api_key: '0d4c2a4e-1111-2222-3333-444455556666', region: 'eu' as const }
  const fire = outgoing(ch, m('firing', 'warning'))
  assert.equal(fire.url, 'https://api.eu.opsgenie.com/v2/alerts')
  assert.equal(fire.headers.authorization, `GenieKey ${ch.api_key}`)
  assert.equal((fire.body as any).priority, 'P3')
  assert.equal((fire.body as any).alias, 'oriel-r1')
  assert.equal(outgoing(ch, m('resolved')).url, 'https://api.eu.opsgenie.com/v2/alerts/oriel-r1/close?identifierType=alias')
})

test('Teams, Discord and Telegram get their own message shapes', () => {
  const teams = outgoing({ type: 'teams', url: 'https://prod.example.logic.azure.com/workflows/x' }, m('firing')).body as any
  assert.equal(teams.attachments[0].contentType, 'application/vnd.microsoft.card.adaptive')
  assert.equal(teams.attachments[0].content.actions[0].url, 'https://opklar.example/console/alerts/r1')
  const discord = outgoing({ type: 'discord', url: 'https://discord.com/api/webhooks/1/x' }, m('resolved')).body as any
  assert.deepEqual(discord.allowed_mentions, { parse: [] })
  assert.equal(discord.embeds[0].color, 0x30a46c)
  const tg = outgoing({ type: 'telegram', bot_token: '123456789:AAEXAMPLEexampleEXAMPLEexample0001', chat_id: '-100123' }, m('firing'))
  assert.equal(tg.url, 'https://api.telegram.org/bot123456789:AAEXAMPLEexampleEXAMPLEexample0001/sendMessage')
  assert.equal((tg.body as any).chat_id, '-100123')
})

test('a replay to watch reaches every kind of channel', () => {
  const replay = 'https://opklar.example/console/replays/s_1?at=2026-12-21T09%3A59%3A00.000Z'
  const url = 'https://example.com/hook'
  for (const ch of [
    { type: 'webhook' as const, url },
    { type: 'slack' as const, url },
    { type: 'teams' as const, url },
    { type: 'discord' as const, url },
    { type: 'pagerduty' as const, routing_key: KEY, region: 'us' as const },
    { type: 'opsgenie' as const, api_key: 'k', region: 'us' as const },
    { type: 'telegram' as const, bot_token: 't', chat_id: '1' },
  ]) {
    assert.ok(JSON.stringify(outgoing(ch, { ...m('firing'), replay }).body).includes(replay), ch.type)
    assert.ok(!JSON.stringify(outgoing(ch, m('firing')).body).includes('Watch a replay'), ch.type)
  }
})

test('channel settings are checked', () => {
  assert.ok(channelSchema.safeParse({ type: 'pagerduty', routing_key: KEY }).success)
  assert.deepEqual(channelSchema.parse({ type: 'pagerduty', routing_key: KEY }), { type: 'pagerduty', routing_key: KEY, region: 'us' })
  assert.ok(!channelSchema.safeParse({ type: 'pagerduty', routing_key: 'short' }).success)
  assert.ok(!channelSchema.safeParse({ type: 'telegram', bot_token: 'nope', chat_id: '1' }).success)
  assert.ok(!channelSchema.safeParse({ type: 'telegram', bot_token: '123456789:AAEXAMPLEexampleEXAMPLEexample0001', chat_id: 'not a chat' }).success)
  assert.ok(channelSchema.safeParse({ type: 'telegram', bot_token: '123456789:AAEXAMPLEexampleEXAMPLEexample0001', chat_id: '@opklar_alerts' }).success)
})

test('channels shown without their secrets', async () => {
  const { withoutSecrets } = await import('./destinations.ts')
  assert.deepEqual(withoutSecrets({ type: 'pagerduty', routing_key: KEY, region: 'us' }), { type: 'pagerduty', routing_key: '••••5678', region: 'us' })
  assert.deepEqual(withoutSecrets({ type: 'slack', url: 'https://hooks.slack.com/services/T0/B0/secret' }), { type: 'slack', url: 'https://hooks.slack.com/••••' })
  assert.equal((withoutSecrets({ type: 'telegram', bot_token: '123456789:AAEXAMPLEexampleEXAMPLEexample0001', chat_id: '-100' }) as { bot_token: string }).bot_token, '••••0001')
  assert.deepEqual(withoutSecrets({ type: 'email', to: ['a@b.co'] }), { type: 'email', to: ['a@b.co'] })
})
