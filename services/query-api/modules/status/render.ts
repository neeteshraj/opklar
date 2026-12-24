// A status page as HTML: no script, no external requests, every value escaped. It follows the visitor's
// light or dark setting.

import { between, esc, when } from '../../lib/letter.ts'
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
    .map((u) => `<li><b>${esc(u.status ? (LABEL[u.status] ?? u.status) : 'Update')}</b><time datetime="${esc(u.at)}">${esc(when(u.at))}</time><p>${esc(u.message)}</p></li>`)
    .join('')
  const every = n.repeat === 'weekly' ? ', every week' : n.repeat === 'daily' ? ', every day' : ''
  const window = n.kind === 'maintenance' && n.starts_at && n.ends_at ? `${between(n.starts_at, n.ends_at)}${every}` : ''
  const about = [window, n.components.length ? `Affects ${n.components.join(', ')}` : ''].filter(Boolean).map((t) => `<p>${esc(t)}</p>`).join('')
  const tone = n.kind === 'maintenance' ? 'maint' : n.status === 'resolved' ? 'done' : n.impact === 'major' ? 'bad' : 'some'
  const state = n.kind === 'maintenance' ? n.status.charAt(0).toUpperCase() + n.status.slice(1) : (LABEL[n.status] ?? n.status)
  return `<details class="notice ${tone}"${open ? ' open' : ''}><summary><i class="lamp"></i><strong>${esc(n.title)}</strong><span>${esc(state)}</span><svg viewBox="0 0 256 256" aria-hidden="true"><path d="M213.66 101.66l-80 80a8 8 0 0 1-11.32 0l-80-80a8 8 0 0 1 11.32-11.32L128 164.69l74.34-74.35a8 8 0 0 1 11.32 11.32Z"/></svg></summary>${about}<ol>${updates}</ol></details>`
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
  const pct = (v: number) => `${v === 1 ? 100 : (Math.floor(v * 10000) / 100).toFixed(2)}% uptime`
  const rows = s.components
    .map((c) => {
      const byDay = new Map(c.days.map((d) => [d.day, d]))
      const bars = days.map((day) => `<i class="${dayClass(byDay.get(day))}" title="${esc(dayTitle(day, byDay.get(day)))}"></i>`).join('')
      return `<li class="${c.status}"><h3><i class="lamp"></i>${esc(c.name)}</h3><span class="state">${STATE[c.status]}</span><div class="days" role="img" aria-label="${esc(`${c.name} over ${days.length} days: ${c.uptime === null ? 'no data' : pct(c.uptime)}`)}">${bars}</div><span class="uptime">${c.uptime === null ? '' : pct(c.uptime)}</span></li>`
    })
    .join('\n')
  const part = (title: string, notices: PublicNotice[], open: (n: PublicNotice) => boolean) => (notices.length ? `<section><h2>${title}</h2>${notices.map((n) => notice(n, open(n))).join('')}</section>` : '')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(s.title)} status</title>
${s.description ? `<meta name="description" content="${esc(s.description)}">` : ''}
<style>
:root { color-scheme: light dark; --bg: #fff; --fg: #0c0e12; --muted: #525863; --line: #e6e8eb; --field: #d2d6db; --hover: #2a2e36; --none: #d9dde2; --red: #ff5f57; --amber: #febc2e; --green: #28c840; --err: #c5281c; --warn: #875700; }
@media (prefers-color-scheme: dark) { :root { --bg: #17191c; --fg: #f2f3f5; --muted: #abb0b9; --line: #2a2d32; --field: #42464e; --hover: #d3d6db; --none: #4a4f58; --err: #ff8d85; --warn: #f7c65a; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", sans-serif; -webkit-font-smoothing: antialiased; }
::selection { background: #ffe3a3; color: #0c0e12; }
:focus-visible { outline: 2px solid var(--fg); outline-offset: 3px; border-radius: 6px; }
main { max-width: 1160px; margin: 0 auto; padding: 32px clamp(20px, 4vw, 40px) 40px; }
h1, h2, h3, p, ol, ul { margin: 0; padding: 0; } ol, ul { list-style: none; }
h1 { font-size: 20px; line-height: 1.3; font-weight: 600; letter-spacing: -0.01em; }
h2 { margin: 72px 0 8px; font-size: 24px; line-height: 1.25; font-weight: 600; letter-spacing: -0.02em; }
.top { display: flex; justify-content: space-between; align-items: flex-start; gap: 20px 40px; flex-wrap: wrap; }
.lead { max-width: 65ch; color: var(--muted); }
.subscribe { display: grid; gap: 8px; font-size: 14px; color: var(--muted); }
.subscribe div { display: flex; gap: 8px; }
input { min-width: 0; width: 240px; height: 40px; padding: 0 14px; font: inherit; font-size: 16px; color: var(--fg); background: var(--bg); border: 1px solid var(--field); border-radius: 10px; }
input::placeholder { color: var(--muted); opacity: 1; }
button { height: 40px; padding: 0 18px; font: inherit; font-size: 15px; font-weight: 600; color: var(--bg); background: var(--fg); border: 0; border-radius: 999px; cursor: pointer; }
button:hover { background: var(--hover); }
.lamp { flex: none; display: inline-block; width: 10px; height: 10px; border-radius: 50%; background: var(--none); }
.up .lamp, .operational .lamp, .done .lamp { background: var(--green); }
.degraded .lamp, .partial .lamp, .some .lamp { background: var(--amber); }
.down .lamp, .major .lamp, .bad .lamp { background: var(--red); }
.maintenance .lamp, .maint .lamp { background: none; box-shadow: inset 0 0 0 .2em var(--muted); font-size: 10px; }
.now { display: flex; align-items: baseline; gap: .36em; margin-top: clamp(48px, 9vw, 104px); font-size: clamp(34px, 5.6vw, 68px); line-height: 1.05; font-weight: 600; letter-spacing: -0.035em; text-wrap: balance; }
.now .lamp { width: .5em; height: .5em; font-size: 1em; transform: translateY(-.1em); } .now.maintenance .lamp { box-shadow: inset 0 0 0 .1em var(--muted); }
.as-of { margin-top: 14px; color: var(--muted); }
.systems { margin-top: clamp(48px, 7vw, 80px); } h2 + .systems { margin-top: 0; }
.systems li { display: grid; grid-template-columns: minmax(9rem, 15rem) 7rem minmax(0, 1fr) 8rem; align-items: center; gap: 0 20px; padding: 18px 0; border-top: 1px solid var(--line); }
.systems li:first-child { border-top: 0; }
h3 { display: flex; align-items: baseline; gap: 12px; min-width: 0; font-size: 17px; line-height: 1.35; font-weight: 600; overflow-wrap: anywhere; }
.state { color: var(--muted); } .down .state { color: var(--err); font-weight: 600; } .degraded .state { color: var(--warn); font-weight: 600; }
.days { display: flex; gap: 2px; height: 32px; }
.days i { flex: 1; min-width: 0; border-radius: 2px; background: var(--none); }
.days .ok { background: var(--green); } .days .some { background: var(--amber); } .days .bad { background: var(--red); }
.uptime { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.systems .scale { padding: 0; border: 0; font-size: 14px; color: var(--muted); } .scale p { grid-column: 3; display: flex; justify-content: space-between; }
.notice { padding: 18px 0; } .notice + .notice { border-top: 1px solid var(--line); }
.notice summary { display: flex; align-items: baseline; gap: 12px; list-style: none; cursor: pointer; }
.notice summary::-webkit-details-marker { display: none; }
.notice strong { min-width: 0; font-size: 17px; line-height: 1.35; font-weight: 600; overflow-wrap: anywhere; }
.notice summary span { flex: none; color: var(--muted); }
.notice svg { flex: none; align-self: center; width: 16px; height: 16px; margin-left: auto; fill: var(--muted); } .notice[open] svg { transform: rotate(180deg); }
.notice > p, .notice ol { margin-left: 22px; }
.notice > p { color: var(--muted); }
.notice li { display: grid; grid-template-columns: 13rem minmax(0, 1fr); gap: 0 24px; margin-top: 18px; }
.notice li b { font-weight: 600; } .notice li time { grid-column: 1; font-size: 14px; color: var(--muted); }
.notice li p { grid-column: 2; grid-row: 1 / 3; max-width: 65ch; white-space: pre-wrap; overflow-wrap: anywhere; }
footer { margin-top: 88px; font-size: 14px; color: var(--muted); }
a { color: inherit; text-underline-offset: 3px; }
.message h1 { font-size: clamp(34px, 5vw, 56px); line-height: 1.05; letter-spacing: -0.035em; text-wrap: balance; } .message { padding-top: clamp(64px, 16vh, 180px); }
.message .lead { margin-top: 16px; } .message form { margin-top: 28px; }
@media (max-width: 860px) {
  h2 { margin-top: 56px; }
  .systems li { grid-template-columns: minmax(0, 1fr) auto; gap: 10px 16px; }
  .days { grid-column: 1 / -1; gap: 1px; } .uptime { grid-column: 1 / -1; margin-top: -4px; font-size: 14px; color: var(--muted); }
  .scale p { grid-column: 1 / -1; }
  .notice strong { flex: 1; } .notice li { grid-template-columns: 1fr; } .notice li p { grid-row: auto; grid-column: 1; margin-top: 4px; }
}
@media (max-width: 480px) { .subscribe, .subscribe input { width: 100%; } }
@media (forced-colors: active) { .lamp, .days i { forced-color-adjust: none; } }
</style>
</head>
<body>
<main>
<header class="top"><div><h1>${esc(s.title)}</h1>
${s.description ? `<p class="lead">${esc(s.description)}</p>` : ''}</div>
${s.subscribe ? `<form class="subscribe" method="post" action="${esc(s.subscribe)}"><label for="email">Incidents and maintenance by email</label><div><input id="email" name="email" type="email" required maxlength="254" placeholder="you@example.com" autocomplete="email"><button type="submit">Subscribe</button></div></form>` : ''}</header>
<p class="now ${s.overall}" role="status"><i class="lamp"></i>${HEADLINE[s.overall]}</p>
<p class="as-of">As of ${esc(when(s.updated_at))}</p>
${part('Happening now', s.incidents, () => true)}
${s.incidents.length ? '<h2>Every system</h2>' : ''}
<ul class="systems">
${rows}
<li class="scale" aria-hidden="true"><p><span>${days.length} days ago</span><span>Today</span></p></li>
</ul>
${part('Planned maintenance', s.maintenance, (n) => n.status === 'in progress')}
${part('Past incidents and maintenance', s.past, () => false)}
<footer>Monitored with <a href="https://github.com/neeteshraj/opklar" rel="noopener">Opklar</a></footer>
</main>
</body>
</html>`
}

/** A short page after a form or a link from an email: what happened, and the way back. */
export function renderMessage(o: { title: string; heading: string; text: string; back?: string; action?: { label: string; to: string } }) {
  const page = renderPage({ title: o.title, description: '', overall: 'unknown', components: [], incidents: [], maintenance: [], past: [], subscribe: null, updated_at: new Date().toISOString() }, [])
  const head = page.slice(0, page.indexOf('<body>'))
  const action = o.action ? `<form method="post" action="${esc(o.action.to)}"><button type="submit">${esc(o.action.label)}</button></form>` : ''
  return `${head}<body><main class="message"><h1>${esc(o.heading)}</h1><p class="lead">${esc(o.text)}</p>${action}${o.back ? `<p class="lead"><a href="${esc(o.back)}">Back to ${esc(o.title)}</a></p>` : ''}</main></body></html>`
}
