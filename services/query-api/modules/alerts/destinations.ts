// The HTTP request each kind of channel gets for a notification: built here, sent by the notifier. Kept pure,
// so the exact payload every service receives is tested without the network.
import type { Breach, Channel } from './schema.ts'

export type Message = {
  rule: { id: string; name: string; project: string; severity?: 'critical' | 'warning' | 'info' }
  /** firing, resolved, or a test the person asked for. */
  kind: 'firing' | 'resolved' | 'test'
  headline: string
  message: string
  value: number | null
  breaches: Breach[]
  at: string
  link?: string
  /** A session replay of what the alert is about. */
  replay?: string
}
export type Outgoing = { url: string; headers: Record<string, string>; body: unknown }

/**
 * One incident per rule in PagerDuty and Opsgenie, so firing again updates it and resolving closes it. The key begins
 * as it did when Opklar was called Oriel: under another, an incident open at the upgrade would never be closed.
 */
const incidentKey = (m: Message) => (m.kind === 'test' ? `oriel-test-${m.rule.id}-${Date.parse(m.at) || 0}` : `oriel-${m.rule.id}`)
const JSON_TYPE = { 'content-type': 'application/json' }
// The colour of the side bar in Teams, Discord and Slack-like cards.
const COLOUR = { firing: 0xe5484d, resolved: 0x30a46c, test: 0x7262ff }

export function outgoing(ch: Exclude<Channel, { type: 'email' }>, m: Message, source = 'opklar'): Outgoing {
  const links = [...(m.link ? [{ text: 'Open in Opklar', url: m.link }] : []), ...(m.replay ? [{ text: 'Watch a replay', url: m.replay }] : [])]
  switch (ch.type) {
    case 'webhook':
      return {
        url: ch.url,
        headers: JSON_TYPE,
        body: { rule: { id: m.rule.id, name: m.rule.name }, project: m.rule.project, state: m.kind === 'resolved' ? 'ok' : 'firing', test: m.kind === 'test', severity: m.rule.severity, value: m.value, breaches: m.breaches, message: m.message, at: m.at, link: m.link, replay: m.replay },
      }
    case 'slack': {
      const icon = m.kind === 'test' ? ':test_tube:' : m.kind === 'firing' ? ':red_circle:' : ':large_green_circle:'
      return { url: ch.url, headers: JSON_TYPE, body: { text: `${icon} *${m.headline}*\n${m.message}${m.link ? `\n<${m.link}|Open in Opklar>` : ''}${m.replay ? `\n<${m.replay}|Watch a replay>` : ''}` } }
    }
    case 'pagerduty': {
      const url = `https://events.${ch.region === 'eu' ? 'eu.' : ''}pagerduty.com/v2/enqueue`
      const base = { routing_key: ch.routing_key, dedup_key: incidentKey(m) }
      if (m.kind === 'resolved') return { url, headers: JSON_TYPE, body: { ...base, event_action: 'resolve' } }
      return {
        url,
        headers: JSON_TYPE,
        body: {
          ...base,
          event_action: 'trigger',
          payload: {
            summary: m.headline.slice(0, 1024),
            source,
            severity: m.kind === 'test' ? 'info' : (m.rule.severity ?? 'warning'),
            timestamp: m.at,
            component: m.rule.name,
            custom_details: { message: m.message, value: m.value, breaches: m.breaches.slice(0, 20) },
          },
          ...(links.length ? { links: links.map((l) => ({ href: l.url, text: l.text })) } : {}),
          client: 'Opklar',
          ...(m.link ? { client_url: m.link } : {}),
        },
      }
    }
    case 'opsgenie': {
      const api = `https://api.${ch.region === 'eu' ? 'eu.' : ''}opsgenie.com/v2/alerts`
      const headers = { ...JSON_TYPE, authorization: `GenieKey ${ch.api_key}` }
      const alias = incidentKey(m)
      if (m.kind === 'resolved') return { url: `${api}/${encodeURIComponent(alias)}/close?identifierType=alias`, headers, body: { source: 'Opklar', note: m.message.slice(0, 25000) } }
      const priority = m.kind === 'test' ? 'P5' : { critical: 'P1', warning: 'P3', info: 'P5' }[m.rule.severity ?? 'warning']
      return {
        url: api,
        headers,
        body: {
          message: m.headline.slice(0, 130),
          alias,
          description: `${m.message}${m.link ? `\n\nOpen in Opklar: ${m.link}` : ''}${m.replay ? `\nWatch a replay: ${m.replay}` : ''}`.slice(0, 15000),
          priority,
          source: 'Opklar',
          // Both names: rules at Opsgenie may go by the former one.
          tags: ['opklar', 'oriel', ...(m.rule.severity ? [m.rule.severity] : [])],
          details: { rule: m.rule.name, ...(m.value !== null ? { value: String(m.value) } : {}), ...(m.link ? { link: m.link } : {}) },
        },
      }
    }
    case 'teams':
      return {
        url: ch.url,
        headers: JSON_TYPE,
        body: {
          type: 'message',
          attachments: [
            {
              contentType: 'application/vnd.microsoft.card.adaptive',
              content: {
                $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
                type: 'AdaptiveCard',
                version: '1.4',
                body: [
                  { type: 'TextBlock', text: m.headline, weight: 'Bolder', size: 'Medium', wrap: true, color: m.kind === 'firing' ? 'Attention' : m.kind === 'resolved' ? 'Good' : 'Accent' },
                  { type: 'TextBlock', text: m.message, wrap: true },
                ],
                ...(links.length ? { actions: links.map((l) => ({ type: 'Action.OpenUrl', title: l.text, url: l.url })) } : {}),
              },
            },
          ],
        },
      }
    case 'discord':
      return {
        url: ch.url,
        headers: JSON_TYPE,
        body: {
          username: 'Opklar',
          // Plain text only: no one gets pinged by a metric label that happens to say @everyone.
          allowed_mentions: { parse: [] },
          embeds: [{ title: m.headline.slice(0, 256), description: `${m.message.slice(0, 3000)}${m.replay ? `\n[Watch a replay](${m.replay})` : ''}`, color: COLOUR[m.kind], timestamp: m.at, ...(m.link ? { url: m.link } : {}) }],
        },
      }
    case 'telegram':
      return {
        url: `https://api.telegram.org/bot${ch.bot_token}/sendMessage`,
        headers: JSON_TYPE,
        // Plain text: alert messages are not escaped for Telegram's markup.
        body: { chat_id: ch.chat_id, text: `${m.headline}\n${m.message}${m.link ? `\n${m.link}` : ''}${m.replay ? `\nWatch a replay: ${m.replay}` : ''}`.slice(0, 4096), disable_web_page_preview: true },
      }
  }
}


/**
 * A channel as shown to someone who may not change alerts: what it is and where it goes, without the key,
 * token or webhook path that would let them send to it themselves.
 */
export function withoutSecrets(ch: Channel): Channel {
  const tail = (s: string) => `••••${s.slice(-4)}`
  switch (ch.type) {
    case 'email':
      return ch
    case 'pagerduty':
      return { ...ch, routing_key: tail(ch.routing_key) }
    case 'opsgenie':
      return { ...ch, api_key: tail(ch.api_key) }
    case 'telegram':
      return { ...ch, bot_token: tail(ch.bot_token) }
    default: {
      // A webhook's path is its password (Slack, Teams, Discord): keep the host only.
      const host = URL.canParse(ch.url) ? new URL(ch.url).origin : ''
      return { ...ch, url: `${host}/••••` }
    }
  }
}
