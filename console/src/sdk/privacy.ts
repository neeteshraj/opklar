// What a recording may hold. rrweb masks a page's text and typed values; this decides how much, and hides what
// rrweb leaves readable: attributes, chosen boxes, hidden inputs, comments, addresses and error messages.
import { pageOf } from './vitals.ts'

/**
 * strict: no text, form value, image, address detail or error message leaves the page. fields (the default): form
 * fields only. off: everything as shown, except passwords, card numbers and the like, which are never recorded.
 */
export type Masking = 'strict' | 'fields' | 'off'

/** From the script tag, so an environment variable can fill it: empty is unset, and a word not known is strict. */
export function maskingOf(setting: string | undefined, maskText: boolean): Masking {
  const value = (setting ?? '').trim().toLowerCase()
  if (maskText) return 'strict'
  if (value === '' || value === 'fields') return 'fields'
  return value === 'off' || value === 'false' ? 'off' : 'strict'
}

/** What strict leaves out as a whole: anything that can be a picture of someone or of their data. */
export const MEDIA = 'img, picture, svg, video, audio, canvas, object, embed, map, iframe'

export const stars = (text: string) => text.replace(/\S/g, '*')

const SECRET_TYPES = new Set(['password', 'hidden', 'file'])
const SECRET_AUTOCOMPLETE = /(^|\s)(cc-|current-password|new-password|one-time-code)/i
const SECRET_NAME = /passw|passcode|passphrase|secret|token|credit|debit|\bcards?\b|card.?(num|no\b)|\bcc.?(num|no\b)|cvc|cvv|security.?code|\bssn\b|social.?security|\biban\b|account.?num|routing.?num|\bpin\b|\botp\b/i
/** A field never recorded, whatever the setting. By its type, autocomplete, and what it is called. */
export function isSecret(el: Element) {
  const input = el as HTMLInputElement
  if (SECRET_TYPES.has((input.type ?? '').toLowerCase()) || el.hasAttribute('data-rr-is-password')) return true
  if (SECRET_AUTOCOMPLETE.test(el.getAttribute('autocomplete') ?? '')) return true
  const names = [...['name', 'id', 'placeholder', 'aria-label'].map((a) => el.getAttribute(a)), ...[...(input.labels ?? [])].map((l) => l.textContent)]
  // cardNumber and card_number read as "card Number".
  return names.some((n) => n && SECRET_NAME.test(n.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ')))
}

/** An address without what can identify someone: no query or fragment, and ids in the path folded. */
export function plainUrl(url: string, base: string) {
  try {
    const u = new URL(url, base)
    if (u.origin === 'null') return u.protocol
    return u.origin + pageOf(u.pathname).split('/').map((s) => (/@|%40/i.test(s) ? ':id' : s)).join('/')
  } catch {
    return ''
  }
}

/** "Uncaught TypeError: Maya has no address" → "TypeError (message hidden)". */
export const plainError = (message: string) => `${/^(?:Uncaught )?(?:\(in promise\) )?(\w*(?:Error|Exception))\b/.exec(message)?.[1] ?? 'Error'} (message hidden)`

const HOLDS_TEXT = new Set(['alt', 'title', 'placeholder', 'label', 'value', 'content', 'aria-label', 'aria-description', 'aria-valuetext', 'aria-placeholder', 'aria-roledescription'])
/** All that strict keeps: what the page's layout and styles need. Any other attribute can hold anything. */
const LAYOUT = new Set(
  'class id style type rel media for role dir lang hidden open disabled readonly required multiple tabindex target is width height size rows cols span colspan rowspan align valign border cellpadding cellspacing _csstext data-state data-side data-align data-orientation data-theme data-mode data-variant data-size data-disabled aria-hidden aria-expanded aria-disabled aria-current aria-orientation aria-modal aria-busy aria-haspopup'.split(' '),
)
const BUTTONS = new Set(['submit', 'button', 'reset'])

type Attributes = Record<string, unknown>
type Node = { type?: number; id: number; textContent?: string; needBlock?: boolean; attributes?: Attributes; childNodes?: Node[] }
type Data = { href?: string; source?: number; text?: string; isChecked?: boolean; node?: Node; adds?: { node: Node }[]; attributes?: { id: number; attributes: Attributes }[] }

const COMMENT = 5
const TEXT = 3

function withoutUrls(style: unknown): unknown {
  if (typeof style === 'string') return style.replace(/url\((?:"[^"]*"|'[^']*'|[^)]*)\)/gi, 'none')
  if (Array.isArray(style)) return style.map(withoutUrls)
  if (style && typeof style === 'object') return Object.fromEntries(Object.entries(style).map(([k, v]) => [k, withoutUrls(v)]))
  return style
}

/**
 * Hides, in place, what rrweb left readable in an event. `element` finds an element by its rrweb id; one that is
 * gone cannot be checked, so it counts as masked. `marked` says whether the page asked to mask an element's text.
 */
export function maskEvent(event: { type: number; data: unknown }, o: { masking: Masking; base: string; element: (id: number) => Element | null; marked: (el: Element) => boolean }) {
  const strict = o.masking === 'strict'
  const hide = (id: number, attributes: Attributes) => {
    const el = o.element(id)
    const tag = el?.tagName.toLowerCase() ?? ''
    const type = ((el as HTMLInputElement | null)?.type ?? '').toString().toLowerCase()
    const text = strict || !el || o.marked(el)
    const field = tag === 'input' || tag === 'textarea' || tag === 'select'
    const value = text || (field && !BUTTONS.has(type) && (o.masking === 'fields' || isSecret(el!)))
    for (const [name, v] of Object.entries(attributes)) {
      if (v === null) continue
      const key = name.toLowerCase()
      if (key === 'checked' && (o.masking !== 'off' || text)) delete attributes[name]
      else if (HOLDS_TEXT.has(key)) {
        if ((key === 'value' ? value : text) && typeof v === 'string') attributes[name] = stars(v)
      } else if (strict) {
        if (key === 'style') attributes[name] = withoutUrls(v)
        else if (key === 'href') attributes[name] = tag === 'link' && /stylesheet/i.test(el?.getAttribute('rel') ?? '') ? v : plainUrl(String(v), o.base)
        else if (!LAYOUT.has(key) && !key.startsWith('rr_')) delete attributes[name]
      }
    }
  }
  const walk = (node: Node) => {
    if (node.type === COMMENT) node.textContent = ''
    if (node.attributes) hide(node.id, node.attributes)
    // The player shows what was left out as a striped box.
    if (node.needBlock && node.attributes) node.attributes.class = `${node.attributes.class ?? ''} rr-block`.trim()
    const el = node.childNodes?.length ? o.element(node.id) : null
    if (el?.tagName === 'TEXTAREA' && (o.masking !== 'off' || o.marked(el) || isSecret(el))) for (const child of node.childNodes!) if (child.type === TEXT) child.textContent = stars(child.textContent ?? '')
    node.childNodes?.forEach(walk)
  }
  const data = event.data as Data
  if (event.type === 2 && data.node) walk(data.node)
  if (event.type === 4 && strict && data.href) data.href = plainUrl(data.href, o.base)
  if (event.type === 3 && data.source === 0) {
    data.adds?.forEach((add) => walk(add.node))
    data.attributes?.forEach((change) => hide(change.id, change.attributes))
  }
  // Which box was ticked is an answer too, and rrweb does not mask it.
  if (event.type === 3 && data.source === 5) {
    const el = o.element((event.data as { id: number }).id)
    if (o.masking !== 'off' || !el || o.marked(el) || isSecret(el)) {
      data.text = stars(data.text ?? '')
      data.isChecked = false
    }
  }
}
