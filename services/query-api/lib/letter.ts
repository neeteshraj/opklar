// What people read outside the console: every email the server sends, and the public status pages. Times and escaping
// are the same in all of them.

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

const CLOCK = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
/** Nobody's clock is known here, so times are UTC and say so: "22 Dec 2026, 02:00 UTC". */
export const when = (iso: string) => `${CLOCK.format(new Date(iso))} UTC`
/** "22 Dec 2026, 02:00 to 03:00 UTC": the day once, where it is the same. */
export const between = (from: string, to: string) => {
  const [a, b] = [when(from), when(to)]
  return `${a.slice(0, -4)} to ${a.split(',')[0] === b.split(',')[0] ? b.split(', ')[1] : b}`
}

const LIGHT = { red: '#ff5f57', amber: '#febc2e', green: '#28c840' }
/** The colour of what is said less loudly. */
export const QUIET = 'color:#525863'

/**
 * An email as HTML: a sentence with its light, what there is to say, one black button. `body` and `foot` are HTML, so
 * escape what people typed; the rest is text. Styles stand on each element and nothing is loaded, as mail programs want it.
 */
export function letter(o: { title: string; light?: keyof typeof LIGHT; body: string[]; button?: { label: string; to: string }; foot?: string }) {
  const light = o.light ? `<span style="display:inline-block;width:13px;height:13px;margin-right:10px;border-radius:50%;background:${LIGHT[o.light]}"></span>` : ''
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body style="margin:0;background:#fff">
<div style="max-width:560px;padding:28px 24px;font:16px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',sans-serif;color:#0c0e12">
<h1 style="margin:0 0 16px;font-size:24px;line-height:1.25;font-weight:600;letter-spacing:-0.02em">${light}${esc(o.title)}</h1>
${o.body.map((b) => `<div style="margin:0 0 16px">${b}</div>`).join('\n')}
${o.button ? `<p style="margin:24px 0 0"><a href="${esc(o.button.to)}" style="display:inline-block;padding:10px 20px;border-radius:999px;background:#0c0e12;color:#fff;font-weight:600;text-decoration:none">${esc(o.button.label)}</a></p>` : ''}
${o.foot ? `<p style="margin:32px 0 0;font-size:14px;${QUIET}">${o.foot}</p>` : ''}
</div></body></html>`
}
