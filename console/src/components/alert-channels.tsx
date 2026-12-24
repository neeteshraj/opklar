// Where an alert, a route or an uptime check sends word: email, chat, a pager, or any address that takes JSON.
import { useState } from 'react'
import { Plus, X } from '@/components/icons'
import { Segmented } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { AlertChannel } from '@/lib/api'

const NAMES: Record<AlertChannel['type'], string> = {
  email: 'Email',
  slack: 'Slack',
  pagerduty: 'PagerDuty',
  opsgenie: 'Opsgenie',
  teams: 'Microsoft Teams',
  discord: 'Discord',
  telegram: 'Telegram',
  webhook: 'Webhook',
}
const URL_HINT: Record<'webhook' | 'slack' | 'teams' | 'discord', string> = {
  slack: 'https://hooks.slack.com/services/…',
  teams: 'Workflow URL: https://…logic.azure.com/workflows/…',
  discord: 'https://discord.com/api/webhooks/…',
  webhook: 'https://example.com/opklar-alerts',
}

/** A fresh channel of a kind, keeping a URL across the kinds that use one. */
function channelOf(type: AlertChannel['type'], from?: AlertChannel): AlertChannel {
  switch (type) {
    case 'email':
      return { type, to: [] }
    case 'pagerduty':
      return { type, routing_key: '', region: 'us' }
    case 'opsgenie':
      return { type, api_key: '', region: 'us' }
    case 'telegram':
      return { type, bot_token: '', chat_id: '' }
    default:
      return { type, url: from && 'url' in from ? from.url : '' }
  }
}

/** Where a channel sends, as people recognise it: its kind and its address, never its secret. */
export function addressOf(c: AlertChannel): { name: string; to: string } {
  const to = () => {
    if (c.type === 'email') return c.to.join(', ')
    if (c.type === 'pagerduty') return `…${c.routing_key.slice(-4)}`
    if (c.type === 'opsgenie') return `…${c.api_key.slice(-4)}`
    if (c.type === 'telegram') return c.chat_id
    return URL.canParse(c.url) ? new URL(c.url).host : ''
  }
  return { name: NAMES[c.type], to: to() }
}
/** The same in one go, for a sentence: "Slack (hooks.slack.com)", or just the addresses. */
export const channelLabel = (c: AlertChannel) => {
  const { name, to } = addressOf(c)
  return c.type === 'email' && to ? to : to ? `${name} (${to})` : name
}

/** The channels of a rule or a route, and the way to add one. */
export function Channels({ channels, email, onChange }: { channels: AlertChannel[]; email?: boolean; onChange: (c: AlertChannel[]) => void }) {
  return (
    <div className="grid gap-2">
      {channels.map((ch, i) => (
        <ChannelRow key={i} channel={ch} email={!!email} onChange={(c) => onChange(channels.map((x, j) => (j === i ? c : x)))} onRemove={() => onChange(channels.filter((_, j) => j !== i))} />
      ))}
      <Button variant="outline" size="sm" className="justify-self-start" disabled={channels.length >= 10} onClick={() => onChange([...channels, channelOf(email ? 'email' : 'slack')])}>
        <Plus /> Add a channel
      </Button>
      {email === false && <p className="text-sm text-muted-foreground">Email needs a mail server: set <code className="font-mono text-xs">SMTP_URL</code> on the query API.</p>}
    </div>
  )
}

/** One channel. Email addresses are typed as text and kept as a list. */
export function ChannelRow({ channel: ch, email, onChange, onRemove }: { channel: AlertChannel; email: boolean; onChange: (c: AlertChannel) => void; onRemove: () => void }) {
  const [addresses, setAddresses] = useState(ch.type === 'email' ? ch.to.join(', ') : '')
  const field = 'flex-1 basis-40'
  const secret = { className: `${field} font-mono text-sm`, autoComplete: 'off', spellCheck: false }
  const region = (value: 'us' | 'eu', set: (r: 'us' | 'eu') => void) => <Segmented label="Region" value={value} onChange={set} options={[{ value: 'us', label: 'US' }, { value: 'eu', label: 'EU' }]} />
  return (
    <div className="flex items-start gap-2">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <Select value={ch.type} onValueChange={(v) => onChange(channelOf(v as AlertChannel['type'], ch))}>
          <SelectTrigger aria-label="Channel type" className="w-42 shrink-0"><SelectValue /></SelectTrigger>
          <SelectContent>
            {(Object.keys(NAMES) as AlertChannel['type'][]).filter((t) => t !== 'email' || email || ch.type === 'email').map((t) => <SelectItem key={t} value={t}>{NAMES[t]}</SelectItem>)}
          </SelectContent>
        </Select>
        {ch.type === 'email' ? (
          <Input
            value={addresses}
            onChange={(e) => {
              setAddresses(e.target.value)
              onChange({ type: 'email', to: e.target.value.split(/[\s,;]+/).filter(Boolean) })
            }}
            placeholder="oncall@example.com, team@example.com"
            aria-label="Email addresses"
            className={field}
          />
        ) : ch.type === 'pagerduty' ? (
          <>
            <Input {...secret} value={ch.routing_key} onChange={(e) => onChange({ ...ch, routing_key: e.target.value.trim() })} placeholder="Integration key (Events API v2)" aria-label="PagerDuty integration key" />
            {region(ch.region, (r) => onChange({ ...ch, region: r }))}
          </>
        ) : ch.type === 'opsgenie' ? (
          <>
            <Input {...secret} value={ch.api_key} onChange={(e) => onChange({ ...ch, api_key: e.target.value.trim() })} placeholder="API integration key" aria-label="Opsgenie API key" />
            {region(ch.region, (r) => onChange({ ...ch, region: r }))}
          </>
        ) : ch.type === 'telegram' ? (
          <>
            <Input {...secret} value={ch.bot_token} onChange={(e) => onChange({ ...ch, bot_token: e.target.value.trim() })} placeholder="Bot token, 123456789:AA…" aria-label="Telegram bot token" />
            <Input value={ch.chat_id} onChange={(e) => onChange({ ...ch, chat_id: e.target.value.trim() })} placeholder="Chat id or @channel" aria-label="Telegram chat id" className="w-40" />
          </>
        ) : (
          <Input {...secret} value={ch.url} onChange={(e) => onChange({ type: ch.type, url: e.target.value })} placeholder={URL_HINT[ch.type]} aria-label={`${ch.type} URL`} />
        )}
      </div>
      <Button variant="ghost" size="icon-sm" className="mt-0.5 text-muted-foreground" aria-label="Remove channel" onClick={onRemove}><X /></Button>
    </div>
  )
}
