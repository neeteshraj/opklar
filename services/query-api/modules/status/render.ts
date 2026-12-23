// A status page as HTML: no script, no external requests, every value escaped. It follows the visitor's
// light or dark setting.

import type { ComponentStatus, Overall } from './notices.ts'

export type Day = { day: string; n: number; failed: number }
export type Component = { name: string; status: ComponentStatus; uptime: number | null; days: Day[] }
/** A notice as the public sees it: components by their public names. */
export type PublicNotice = {
  kind: 'incident' | 'maintenance'
  title: string
  impact?: 'minor' | 'major'
  status: string
  components: string[]
  starts_at?: string
  ends_at?: string
  repeat?: 'daily' | 'weekly'
  updates: { at: string; status?: string; message: string }[]
}
export type Summary = {
  title: string
  description: string
  overall: Overall
  components: Component[]
  incidents: PublicNotice[]
  maintenance: PublicNotice[]
  past: PublicNotice[]
  /** Where the subscribe form posts, when the page takes subscriptions. */
  subscribe: string | null
  updated_at: string
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const when = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`

const HEADLINE: Record<Overall, string> = {
  operational: 'All systems operational',
  degraded: 'Some systems are degraded',
  partial: 'Some systems are down',
  major: 'Major outage',
  maintenance: 'Maintenance in progress',
  unknown: 'Waiting for the first checks',
}
const STATE: Record<ComponentStatus, string> = { up: 'Operational', down: 'Down', degraded: 'Degraded', maintenance: 'Maintenance', unknown: 'No data' }
const LABEL: Record<string, string> = { investigating: 'Investigating', identified: 'Identified', monitoring: 'Monitoring', resolved: 'Resolved' }

function notice(n: PublicNotice, open: boolean) {
  const updates = [...n.updates]
    .reverse()
    .map((u) => `<li><b>${esc(u.status ? (LABEL[u.status] ?? u.status) : 'Update')}</b> <time>${esc(when(u.at))}</time><p>${esc(u.message)}</p></li>`)
    .join('')
  const every = n.repeat === 'weekly' ? ', every week' : n.repeat === 'daily' ? ', every day' : ''
  const window = n.kind === 'maintenance' && n.starts_at && n.ends_at ? `<p class="window">${esc(when(n.starts_at))} to ${esc(when(n.ends_at))}${every}</p>` : ''
  const affects = n.components.length ? `<p class="affects">Affects ${n.components.map(esc).join(', ')}</p>` : ''
  const tone = n.kind === 'maintenance' ? 'maint' : n.status === 'resolved' ? 'done' : n.impact === 'major' ? 'bad' : 'some'
  const tag = n.kind === 'maintenance' ? n.status.charAt(0).toUpperCase() + n.status.slice(1) : (LABEL[n.status] ?? n.status)
  return `<details class="notice ${tone}"${open ? ' open' : ''}><summary><span class="tag">${esc(tag)}</span><strong>${esc(n.title)}</strong></summary>${window}${affects}<ol>${updates}</ol></details>`
}

function dayClass(d: Day | undefined) {
  if (!d?.n) return 'none'
  const share = d.failed / d.n
  return share === 0 ? 'ok' : share < 0.05 ? 'some' : 'bad'
}

function dayTitle(date: string, d: Day | undefined) {
  if (!d?.n) return `${date}: no data`
  if (!d.failed) return `${date}: no failed checks`
  return `${date}: ${d.failed} of ${d.n} checks failed`
}

export function renderPage(s: Summary, days: string[]) {
  const pct = (v: number | null) => (v === null ? '–' : `${(Math.floor(v * 10000) / 100).toFixed(2)}%`)
  const rows = s.components
    .map((c) => {
      const byDay = new Map(c.days.map((d) => [d.day, d]))
      const bars = days.map((day) => `<i class="${dayClass(byDay.get(day))}" title="${esc(dayTitle(day, byDay.get(day)))}"></i>`).join('')
      return `<section class="component">
  <div class="row"><h2>${esc(c.name)}</h2><span class="state ${c.status}">${STATE[c.status]}</span></div>
  <div class="bars" role="img" aria-label="${esc(`${c.name}: availability over ${days.length} days, ${pct(c.uptime)}`)}">${bars}</div>
  <div class="legend"><span>${days.length} days ago</span><span>${pct(c.uptime)} uptime</span><span>Today</span></div>
</section>`
    })
    .join('\n')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(s.title)} status</title>
${s.description ? `<meta name="description" content="${esc(s.description)}">` : ''}
<style>
:root { --bg: #f7f7f5; --card: #fff; --fg: #17181c; --muted: #6b6e78; --line: #e4e4e0; --ok: #1f8a57; --some: #d99a1f; --banner-some: #a3640d; --bad: #c9353d; --maint: #2f6fd0; --none: #e2e2de; }
@media (prefers-color-scheme: dark) { :root { --bg: #0c0d10; --card: #121318; --fg: #ececf0; --muted: #9c9eaa; --line: #23252d; --ok: #3fd59b; --some: #f3b546; --banner-some: #f3b546; --bad: #ff6b81; --maint: #6ea8ff; --none: #23252d; } .banner { color: #0c0d10; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 860px; margin: 0 auto; padding: 56px 20px 40px; }
h1 { margin: 0; font-size: 28px; letter-spacing: -0.02em; font-weight: 600; }
.top { display: flex; justify-content: space-between; align-items: flex-end; gap: 24px; flex-wrap: wrap; }
.subscribe { display: grid; gap: 6px; font-size: 12.5px; color: var(--muted); }
.subscribe div { display: flex; gap: 6px; }
.subscribe input { font: inherit; font-size: 14px; color: var(--fg); background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 7px 10px; width: 220px; }
.subscribe button, .action { font: inherit; font-size: 14px; font-weight: 600; color: #fff; background: #5b4bdb; border: 0; border-radius: 8px; padding: 8px 14px; cursor: pointer; }
.subscribe input:focus-visible, .subscribe button:focus-visible, .action:focus-visible { outline: 2px solid #5b4bdb; outline-offset: 2px; }
.lead { margin: 8px 0 0; color: var(--muted); }
.banner { margin: 32px 0 24px; padding: 18px 20px; border-radius: 12px; font-weight: 600; font-size: 17px; display: flex; align-items: center; gap: 12px; color: #fff; }
.banner.operational { background: var(--ok); } .banner.partial, .banner.degraded { background: var(--banner-some); } .banner.major { background: var(--bad); } .banner.maintenance { background: var(--maint); } .banner.unknown { background: var(--muted); }
.notices { display: grid; gap: 10px; margin-bottom: 24px; }
.notice { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 14px 18px; }
.notice summary { cursor: pointer; display: flex; align-items: center; gap: 10px; list-style: none; }
.notice summary::-webkit-details-marker { display: none; }
.tag { font-size: 12px; font-weight: 600; white-space: nowrap; padding: 2px 9px; border-radius: 999px; color: var(--muted); background: color-mix(in srgb, var(--muted) 14%, transparent); }
.bad .tag { color: var(--bad); background: color-mix(in srgb, var(--bad) 13%, transparent); }
.some .tag { color: var(--banner-some); background: color-mix(in srgb, var(--some) 18%, transparent); }
.maint .tag { color: var(--maint); background: color-mix(in srgb, var(--maint) 13%, transparent); }
.done .tag { color: var(--ok); background: color-mix(in srgb, var(--ok) 13%, transparent); }
.notice strong { font-size: 15px; }
.window, .affects { margin: 8px 0 0; font-size: 13px; color: var(--muted); }
.notice ol { list-style: none; margin: 10px 0 0; padding: 0; display: grid; gap: 10px; }
.notice li { border-top: 1px solid var(--line); padding-top: 10px; font-size: 13.5px; }
.notice li time { color: var(--muted); font-size: 12.5px; margin-left: 6px; }
.notice li p { margin: 4px 0 0; white-space: pre-wrap; }
.past { margin: 32px 0 12px; font-size: 15px; font-weight: 600; }
.banner::before { content: ""; width: 10px; height: 10px; border-radius: 50%; background: currentColor; }
.list { background: var(--card); border: 1px solid var(--line); border-radius: 12px; }
.component { padding: 18px 20px; } .component + .component { border-top: 1px solid var(--line); }
.row { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; }
h2 { margin: 0; font-size: 15.5px; font-weight: 600; }
.state { font-size: 13.5px; font-weight: 500; } .state.up { color: var(--ok); } .state.down { color: var(--bad); } .state.degraded { color: var(--some); } .state.maintenance { color: var(--maint); } .state.unknown { color: var(--muted); }
.bars { display: flex; gap: 2px; height: 32px; margin-top: 12px; }
.bars i { flex: 1; border-radius: 2px; background: var(--none); }
.bars i.ok { background: var(--ok); } .bars i.some { background: var(--some); } .bars i.bad { background: var(--bad); }
.legend { display: flex; justify-content: space-between; margin-top: 6px; font-size: 12px; color: var(--muted); }
footer { margin-top: 28px; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; font-size: 12.5px; color: var(--muted); }
footer a { color: inherit; }
@media (max-width: 560px) { .bars { gap: 1px; } .bars i:nth-child(-n+60) { display: none; } .legend span:first-child { visibility: hidden; } }
</style>
</head>
<body>
<main>
<header class="top"><div><h1>${esc(s.title)}</h1>
${s.description ? `<p class="lead">${esc(s.description)}</p>` : ''}</div>
${s.subscribe ? `<form class="subscribe" method="post" action="${esc(s.subscribe)}"><label for="email">Get incident and maintenance updates by email</label><div><input id="email" name="email" type="email" required maxlength="254" placeholder="you@example.com" autocomplete="email"><button type="submit">Subscribe</button></div></form>` : ''}</header>
<div class="banner ${s.overall}" role="status">${HEADLINE[s.overall]}</div>
${s.incidents.length ? `<section class="notices" aria-label="Current incidents">${s.incidents.map((n) => notice(n, true)).join('')}</section>` : ''}
${s.maintenance.length ? `<section class="notices" aria-label="Maintenance">${s.maintenance.map((n) => notice(n, n.status === 'in progress')).join('')}</section>` : ''}
<div class="list">
${rows}
</div>
${s.past.length ? `<h3 class="past">Past incidents and maintenance</h3><section class="notices">${s.past.map((n) => notice(n, false)).join('')}</section>` : ''}
<footer><span>Updated ${esc(s.updated_at.slice(0, 16).replace('T', ' '))} UTC · refreshes when you reload</span><span>Monitored with <a href="https://github.com/neeteshraj/oriel" rel="noopener">Opklar</a></span></footer>
</main>
</body>
</html>`
}

/** A short page after a form or a link from an email: what happened, and the way back. */
export function renderMessage(o: { title: string; heading: string; text: string; back?: string; action?: { label: string; to: string } }) {
  const page = renderPage({ title: o.title, description: '', overall: 'unknown', components: [], incidents: [], maintenance: [], past: [], subscribe: null, updated_at: new Date().toISOString() }, [])
  const head = page.slice(0, page.indexOf('<body>'))
  const action = o.action ? `<form method="post" action="${esc(o.action.to)}"><button class="action" type="submit">${esc(o.action.label)}</button></form>` : ''
  return `${head}<body><main><h1>${esc(o.heading)}</h1><p class="lead">${esc(o.text)}</p>${action}${o.back ? `<p class="lead"><a href="${esc(o.back)}">Back to ${esc(o.title)}</a></p>` : ''}</main></body></html>`
}
