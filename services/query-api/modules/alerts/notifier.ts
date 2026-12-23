// Delivers alert notifications: email over SMTP, and HTTP to Slack, PagerDuty, Opsgenie, Teams, Discord,
// Telegram and plain JSON webhooks (see destinations.ts for what each receives).
import { createTransport, type Transporter } from 'nodemailer'
import { log } from '../../../shared/runtime.ts'
import { Service, Token } from '../../../shared/di.ts'
import { outgoing } from './destinations.ts'
import type { Channel, Rule, State } from './schema.ts'

export type NotifierConfig = {
  /** smtp://user:password@smtp.example.com:587 (STARTTLS) or smtps://...:465. Empty: no email channel. */
  smtpUrl?: string
  emailFrom?: string
  /** Where people open the console, for links in notifications. */
  publicUrl?: string
}
export const NOTIFIER_CONFIG = new Token<NotifierConfig>('notifier settings')
export type Delivery = { type: Channel['type']; ok: boolean; status?: number; error?: string }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** A plain-text email, and the same as simple HTML that mail clients render without remote content. */
export function emailBody(headline: string, state: Pick<State, 'state' | 'message' | 'breaches' | 'evaluated_at'>, link?: string, replay?: string) {
  const rows = state.breaches.slice(0, 20).map((b) => [Object.entries(b.labels).map(([k, v]) => `${k}=${v}`).join(', ') || 'all', String(b.value)])
  const text = [headline, '', state.message, ...(rows.length ? ['', ...rows.map(([l, v]) => `  ${l}: ${v}`)] : []), '', `Checked at ${state.evaluated_at}`, ...(link ? [link] : []), ...(replay ? [`Watch a replay: ${replay}`] : [])].join('\n')
  const color = state.state === 'firing' ? '#d03a52' : '#1f9d63'
  const html = `<div style="font:14px/1.5 -apple-system,Segoe UI,sans-serif;color:#1c1d21;max-width:560px">
<p style="margin:0 0 4px;font-weight:600;color:${color}">${esc(headline)}</p>
<p style="margin:0 0 12px">${esc(state.message)}</p>
${rows.length ? `<table style="border-collapse:collapse;font:13px ui-monospace,Menlo,monospace">${rows.map(([l, v]) => `<tr><td style="padding:2px 16px 2px 0;color:#5b5f6b">${esc(l!)}</td><td style="padding:2px 0">${esc(v!)}</td></tr>`).join('')}</table>` : ''}
<p style="margin:12px 0 0;color:#8a8f99;font-size:12px">Checked at ${esc(state.evaluated_at)}${link ? ` · <a href="${esc(link)}" style="color:#4e74f8">Open in Opklar</a>` : ''}${replay ? ` · <a href="${esc(replay)}" style="color:#4e74f8">Watch a replay</a>` : ''}</p>
</div>`
  return { text, html }
}

@Service(NOTIFIER_CONFIG)
export class Notifier {
  private readonly mailer: Transporter | null
  private readonly from: string
  private readonly publicUrl: string | undefined

  constructor(config: NotifierConfig) {
    this.mailer = config.smtpUrl ? createTransport({ url: config.smtpUrl, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10_000 }) : null
    this.from = config.emailFrom || 'Opklar alerts <alerts@oriel.localhost>'
    this.publicUrl = config.publicUrl || undefined
  }

  /** Whether this server can send email. */
  get email() {
    return this.mailer !== null
  }

  /**
   * A console link, from the configured public URL only: never from a request's Host or Origin, which an
   * attacker can set to make a reset email point at their own site. Undefined when none is configured.
   */
  link(path: string) {
    return this.publicUrl ? `${this.publicUrl.replace(/\/$/, '')}${path}` : undefined
  }

  /** Any other email the server sends, such as a password reset. */
  async mail(to: string, subject: string, body: { text: string; html: string }, headers?: Record<string, string>) {
    if (!this.mailer) throw new Error('email is not configured')
    await this.mailer.sendMail({ from: this.from, to, subject, ...body, ...(headers ? { headers } : {}) })
  }

  /**
   * Sends to the given channels (the rule's own unless routes add more); one failing channel does not stop the
   * others. `note` goes before the headline, as "Escalated".
   */
  send(rule: Rule, state: State, test = false, channels: Channel[] = rule.channels, note = ''): Promise<Delivery[]> {
    return Promise.all(
      channels.map(async (ch) => {
        try {
          const result = await this.deliver(ch, rule, state, test, note)
          if (!result.ok) log.warn({ rule: rule.id, channel: ch.type, status: result.status }, 'alert notification refused')
          return { type: ch.type, ...result }
        } catch (err) {
          log.warn({ rule: rule.id, channel: ch.type, err: (err as Error).message }, 'alert notification failed')
          return { type: ch.type, ok: false, error: (err as Error).message }
        }
      }),
    )
  }

  // ponytail: webhooks go wherever a query-key holder points them, inside the network too. Redirects are not
  // followed and responses are never shown; put an egress proxy in front if that is not acceptable.
  private async deliver(ch: Channel, rule: Rule, state: State, test: boolean, note = ''): Promise<{ ok: boolean; status?: number }> {
    const link = this.publicUrl ? `${this.publicUrl}/console${rule.path ?? `/alerts/${rule.id}`}` : undefined
    // Of the series that breached most: breaches come worst first.
    const watch = state.breaches.find((b) => b.replay)?.replay
    const replay = this.publicUrl && watch ? `${this.publicUrl}/console/replays/${encodeURIComponent(watch.session_id)}?at=${encodeURIComponent(watch.at)}` : undefined
    const base = test ? `Test notification for ${rule.name}` : state.state === 'firing' ? `${rule.name} ${rule.words?.firing ?? 'is firing'}` : `${rule.name} ${rule.words?.resolved ?? 'resolved'}`
    const headline = `${note ? `${note}: ` : ''}${base}${rule.severity && !test && state.state === 'firing' ? ` (${rule.severity})` : ''}`
    if (ch.type === 'email') {
      if (!this.mailer) throw new Error('email is not set up on this server (SMTP_URL)')
      const tag = test ? 'Test' : note || (state.state === 'firing' ? `Firing${rule.severity ? ` · ${rule.severity}` : ''}` : 'Resolved')
      await this.mailer.sendMail({ from: this.from, to: ch.to, subject: `[${tag}] ${rule.name}`, ...emailBody(headline, state, link, replay) })
      return { ok: true }
    }
    const kind = test ? 'test' : state.state === 'firing' ? 'firing' : 'resolved'
    const r = outgoing(ch, {
        rule: { id: rule.id, name: rule.name, project: rule.project, severity: rule.severity },
        kind,
        headline,
        message: state.message,
        value: state.value,
        breaches: state.breaches,
        at: state.evaluated_at,
        link,
        replay,
    })
    const res = await fetch(r.url, {
      method: 'POST',
      headers: { ...r.headers, 'user-agent': 'oriel-alerts' },
      body: JSON.stringify(r.body),
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    })
    await res.body?.cancel()
    return { ok: res.ok, status: res.status }
  }
}
