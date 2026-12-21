// A status page as HTML: no script, no external requests, every value escaped. It follows the visitor's
// light or dark setting.

export type Day = { day: string; n: number; failed: number }
export type Component = { name: string; status: 'up' | 'down' | 'unknown'; uptime: number | null; days: Day[] }
export type Summary = { title: string; description: string; overall: 'operational' | 'partial' | 'major' | 'unknown'; components: Component[]; updated_at: string }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

export function overallOf(components: Pick<Component, 'status'>[]): Summary['overall'] {
  const known = components.filter((c) => c.status !== 'unknown')
  if (!known.length) return 'unknown'
  const down = known.filter((c) => c.status === 'down').length
  return down === 0 ? 'operational' : down === known.length ? 'major' : 'partial'
}

const HEADLINE = { operational: 'All systems operational', partial: 'Some systems are down', major: 'Major outage', unknown: 'Waiting for the first checks' }
const STATE = { up: 'Operational', down: 'Down', unknown: 'No data' }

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
:root { --bg: #f7f7f5; --card: #fff; --fg: #17181c; --muted: #6b6e78; --line: #e4e4e0; --ok: #1f8a57; --some: #d99a1f; --banner-some: #a3640d; --bad: #c9353d; --none: #e2e2de; }
@media (prefers-color-scheme: dark) { :root { --bg: #0c0d10; --card: #121318; --fg: #ececf0; --muted: #9c9eaa; --line: #23252d; --ok: #3fd59b; --some: #f3b546; --banner-some: #f3b546; --bad: #ff6b81; --none: #23252d; } .banner { color: #0c0d10; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 860px; margin: 0 auto; padding: 56px 20px 40px; }
h1 { margin: 0; font-size: 28px; letter-spacing: -0.02em; font-weight: 600; }
.lead { margin: 8px 0 0; color: var(--muted); }
.banner { margin: 32px 0 24px; padding: 18px 20px; border-radius: 12px; font-weight: 600; font-size: 17px; display: flex; align-items: center; gap: 12px; color: #fff; }
.banner.operational { background: var(--ok); } .banner.partial { background: var(--banner-some); } .banner.major { background: var(--bad); } .banner.unknown { background: var(--muted); }
.banner::before { content: ""; width: 10px; height: 10px; border-radius: 50%; background: currentColor; }
.list { background: var(--card); border: 1px solid var(--line); border-radius: 12px; }
.component { padding: 18px 20px; } .component + .component { border-top: 1px solid var(--line); }
.row { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; }
h2 { margin: 0; font-size: 15.5px; font-weight: 600; }
.state { font-size: 13.5px; font-weight: 500; } .state.up { color: var(--ok); } .state.down { color: var(--bad); } .state.unknown { color: var(--muted); }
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
<h1>${esc(s.title)}</h1>
${s.description ? `<p class="lead">${esc(s.description)}</p>` : ''}
<div class="banner ${s.overall}" role="status">${HEADLINE[s.overall]}</div>
<div class="list">
${rows}
</div>
<footer><span>Updated ${esc(s.updated_at.slice(0, 16).replace('T', ' '))} UTC · refreshes when you reload</span><span>Monitored with <a href="https://github.com/neeteshraj/oriel" rel="noopener">Oriel</a></span></footer>
</main>
</body>
</html>`
}
