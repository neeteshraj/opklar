// Core Web Vitals from real visits (Google's web-vitals library): LCP, INP, CLS, FCP and TTFB, sent to Opklar as
// $web_vital events with the page's path (ids folded, so /orders/123 and /orders/456 are one page) and the
// device class. Used by opklar-vitals.js on its own, and by opklar-replay.js.
import { type Metric, onCLS, onFCP, onINP, onLCP, onTTFB } from 'web-vitals'

/** /orders/8f3a…/items/12 → /orders/:id/items/:id: numbers, UUIDs and long hex or random-looking segments. */
export function pageOf(pathname: string) {
  const folded = pathname
    .split('/')
    .map((s) => (/^\d+$/.test(s) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) || /^[0-9a-f]{16,}$/i.test(s) || (s.length >= 20 && /\d/.test(s) && /^[\w-]+$/.test(s)) ? ':id' : s))
    .join('/')
  return folded.length > 1 ? folded.replace(/\/$/, '') : '/'
}

/** Mobile, tablet or desktop, from the layout width (what the page was designed for, more than the device). */
export const deviceOf = (width: number) => (width < 768 ? 'mobile' : width < 1100 ? 'tablet' : 'desktop')

/**
 * Reports as `who` is when a value settles. Returns a function that forgets who the waiting reports are about, for
 * a page that turns out to be someone else's than it remembered.
 */
export function startVitals(o: { key: string; endpoint: string; who: { user: string; anonymous: string } }) {
  const ids = () => ({ anonymous_id: o.who.anonymous, user_id: o.who.user || undefined })
  const queue: object[] = []
  const send = (leaving: boolean) => {
    if (!queue.length) return
    const events = queue.splice(0)
    const body = JSON.stringify({ batch_id: crypto.randomUUID(), sent_at: new Date().toISOString(), events })
    void fetch(`${o.endpoint}/v1/events/batch`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': o.key }, body, keepalive: leaving && body.length < 60_000 }).catch(() => {})
  }
  // The layout the page loaded in: a value reported as the page is left belongs to that, not to a later resize.
  const device = deviceOf(innerWidth)
  const report = (m: Metric) => {
    queue.push({
      event_id: crypto.randomUUID(),
      event_name: '$web_vital',
      timestamp: new Date().toISOString(),
      ...ids(),
      properties: {
        metric: m.name,
        value: Math.round(m.value * 1000) / 1000,
        rating: m.rating,
        page: pageOf(location.pathname),
        host: location.host,
        device,
        navigation: m.navigationType,
      },
    })
  }
  // LCP, CLS and INP settle when the page is hidden: reported then, and sent with the page's last request.
  for (const on of [onLCP, onINP, onCLS, onFCP, onTTFB]) on(report)
  addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && send(true))
  setInterval(() => send(false), 10_000)
  return () => queue.forEach((e) => Object.assign(e, ids()))
}
