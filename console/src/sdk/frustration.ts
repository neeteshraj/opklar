// Frustration in a page, found as it happens: rage clicks (three or more quick clicks in one spot) and dead
// clicks (a click after which nothing on the page changes). Pure, so it is tested without a browser.

export type Click = { at: number; x: number; y: number; target: string }

/** Clicks this close together, in time and space, are one burst. */
export const RAGE = { clicks: 3, ms: 1000, px: 30 }
/** A click is dead when nothing follows it for this long. */
export const DEAD_MS = 1500

/**
 * Whether the latest click completes a rage burst: at least three clicks, each within a second of the first and
 * thirty pixels of it. A burst is reported once, on its third click.
 */
export function isRage(recent: Click[]): boolean {
  const last = recent.at(-1)
  if (!last) return false
  const burst = recent.filter((c) => last.at - c.at <= RAGE.ms && Math.hypot(c.x - last.x, c.y - last.y) <= RAGE.px)
  return burst.length === RAGE.clicks
}

/** Whether a click on this element is expected to change anything: links, buttons, inputs and the like. */
export function looksClickable(tag: string, attrs: { role?: string | null; href?: string | null; onclick?: boolean; type?: string | null; cursor?: string }) {
  if (['a', 'button', 'select', 'summary', 'label'].includes(tag) && (tag !== 'a' || attrs.href)) return true
  if (tag === 'input' && !['text', 'email', 'password', 'search', 'number', 'tel', 'url', ''].includes(attrs.type ?? '')) return true
  if (['button', 'link', 'tab', 'menuitem', 'checkbox', 'switch', 'option'].includes(attrs.role ?? '')) return true
  return !!attrs.onclick || attrs.cursor === 'pointer'
}

/** A short CSS path for an element: tag, id and up to two classes, for it and up to three ancestors. */
export function describe(el: { tag: string; id?: string; classes: string[] }[]) {
  return el
    .slice(0, 4)
    .reverse()
    .map((e) => (e.id ? `${e.tag}#${e.id}` : `${e.tag}${e.classes.slice(0, 2).map((c) => `.${c}`).join('')}`))
    .join(' > ')
}
