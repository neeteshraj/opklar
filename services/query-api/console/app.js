// SplitStream console. Plain browser JavaScript, no build step and no dependencies.
// Every value from the API is inserted as text or attributes, never as HTML.

const KEY_STORAGE = 'splitstream.queryKey'
const main = document.getElementById('main')
const RESERVED = new Set(['$exposure', '$identify'])
const SERIES = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6', '--s7', '--s8']
const RANGES = {
  '1h': { ms: 3_600_000, interval: 'minute' },
  '6h': { ms: 21_600_000, interval: 'quarter_hour' },
  '24h': { ms: 86_400_000, interval: 'hour' },
  '7d': { ms: 604_800_000, interval: 'hour' },
  '30d': { ms: 2_592_000_000, interval: 'day' },
}
const STEP = { minute: 60_000, quarter_hour: 900_000, hour: 3_600_000, day: 86_400_000 }
const INTERVAL_LABEL = { minute: 'minute', quarter_hour: '15 minutes', hour: 'hour', day: 'day' }
const MEASURES = ['count', 'unique', 'sum', 'avg', 'min', 'max', 'p50', 'p95', 'p99']
const ADDITIVE = new Set(['count', 'unique', 'sum'])

// ---------- DOM ----------

function h(tag, attrs, ...children) {
  const el = document.createElement(tag)
  return build(el, attrs, children)
}

function s(tag, attrs, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
  return build(el, attrs, children)
}

// Set as DOM properties (they reflect live state); everything else is an attribute.
const PROPERTIES = new Set(['value', 'checked', 'selected', 'disabled', 'hidden', 'required'])

function build(el, attrs, children) {
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'class') el.setAttribute('class', v)
    else if (k === 'style') Object.assign(el.style, v)
    else if (PROPERTIES.has(k)) el[k] = v
    else el.setAttribute(k, v === true ? '' : v)
  }
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue
    el.append(child instanceof Node ? child : document.createTextNode(String(child)))
  }
  return el
}

/** Keyboard equivalent of a click, for rows that expand. */
const onActivate = (fn) => (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return
  e.preventDefault()
  fn()
}

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

// ---------- formatting ----------

const integer = new Intl.NumberFormat()
const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 })
const signedPercent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' })

const fmt = (v) => (v === null || v === undefined || Number.isNaN(v) ? '—' : Number.isInteger(v) ? integer.format(v) : decimal.format(v))
const fmtAxis = (v) => (Math.abs(v) >= 10_000 ? compact.format(v) : decimal.format(v))

function fmtTime(iso, interval) {
  const d = new Date(iso)
  if (interval === 'day') return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  if (interval === 'hour') return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric' })
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

function ago(iso) {
  const sec = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
  if (sec < 60) return `${sec}s ago`
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`
  if (sec < 86_400) return `${Math.floor(sec / 3600)}h ago`
  return `${Math.floor(sec / 86_400)}d ago`
}

// ---------- API ----------

class AuthError extends Error {}

async function api(path, params = {}) {
  const url = new URL(path, location.origin)
  for (const [k, v] of Object.entries(params)) {
    for (const item of [v].flat()) if (item !== undefined && item !== null && item !== '') url.searchParams.append(k, item)
  }
  const res = await fetch(url, { headers: { 'x-api-key': localStorage.getItem(KEY_STORAGE) ?? '' } })
  const body = await res.json().catch(() => ({}))
  if (res.status === 401) throw new AuthError(body.error)
  if (!res.ok) throw Object.assign(new Error(body.error ?? `request failed (${res.status})`), { status: res.status })
  return body
}

// Event names and property keys change slowly: cache them briefly so controls stay snappy.
const cache = new Map()
function cached(key, ms, load) {
  const hit = cache.get(key)
  if (hit && hit.until > Date.now()) return hit.value
  const value = load().catch((err) => {
    cache.delete(key)
    throw err
  })
  cache.set(key, { value, until: Date.now() + ms })
  return value
}
const eventNames = () => cached('events', 30_000, () => api('/v1/events').then((r) => r.events))
const propertiesOf = (event) => cached(`props:${event}`, 30_000, () => api('/v1/events/properties', { event_name: event }).then((r) => r.properties))

// ---------- routing ----------

let renderId = 0
let cleanup = () => {}

function route() {
  const [path, query = ''] = location.hash.slice(1).split('?')
  return { path: path || '/events', params: new URLSearchParams(query) }
}

function go(path, params, { replace = false } = {}) {
  const query = params ? new URLSearchParams([...params].filter(([, v]) => v !== '' && v !== undefined)).toString() : ''
  const hash = `#${path}${query ? `?${query}` : ''}`
  if (replace) history.replaceState(null, '', hash)
  else location.hash = hash
  if (replace) render()
}

function withParam(params, key, value) {
  const next = new URLSearchParams(params)
  if (value === undefined || value === '') next.delete(key)
  else next.set(key, value)
  return next
}

async function render() {
  cleanup()
  cleanup = () => {}
  const id = ++renderId
  const current = () => id === renderId
  const { path, params } = route()

  if (!localStorage.getItem(KEY_STORAGE)) return renderSignIn()
  for (const a of document.querySelectorAll('nav a')) {
    const match = path === a.getAttribute('href').slice(1) || path.startsWith(`${a.getAttribute('href').slice(1)}/`)
    if (match) a.setAttribute('aria-current', 'page')
    else a.removeAttribute('aria-current')
  }

  try {
    if (path === '/events') await renderEvents(params, current)
    else if (path === '/live') await renderLive(params, current)
    else if (path === '/experiments') await renderExperiments(current)
    else if (path.startsWith('/experiments/')) await renderExperiment(decodeURIComponent(path.slice(13)), params, current)
    else if (path === '/dead-letters') await renderDeadLetters(current)
    else go('/events', null, { replace: true })
  } catch (err) {
    if (!current()) return
    if (err instanceof AuthError) return signOut('That key was not accepted. Use a query key.')
    main.replaceChildren(h('div', { class: 'notice error', role: 'alert' }, err.message))
  }
}

// ---------- session ----------

async function startSession() {
  const { project_id } = await api('/v1/whoami')
  document.getElementById('project').textContent = project_id
  document.getElementById('nav').hidden = false
  document.getElementById('session').hidden = false
}

function signOut(message) {
  localStorage.removeItem(KEY_STORAGE)
  cache.clear()
  document.getElementById('nav').hidden = true
  document.getElementById('session').hidden = true
  renderSignIn(message)
}

function renderSignIn(message) {
  const input = h('input', { type: 'password', name: 'key', required: true, autocomplete: 'current-password', 'aria-describedby': 'key-help' })
  const error = h('div', { class: 'notice error', role: 'alert', hidden: !message }, message ?? '')
  const form = h(
    'form',
    {
      onsubmit: async (e) => {
        e.preventDefault()
        localStorage.setItem(KEY_STORAGE, input.value.trim())
        try {
          await startSession()
          render()
        } catch (err) {
          localStorage.removeItem(KEY_STORAGE)
          error.hidden = false
          error.textContent = err instanceof AuthError ? 'That key was not accepted. Use a query key, not an ingest key.' : err.message
        }
      },
    },
    h('h1', {}, 'Sign in'),
    h('p', { class: 'muted', id: 'key-help' }, 'Enter a query API key. It stays in this browser and is sent only to this server.'),
    h('label', { class: 'field' }, 'Query key', input),
    error,
    h('button', { class: 'primary', type: 'submit' }, 'Open console'),
  )
  main.replaceChildren(h('div', { class: 'signin panel panel-body' }, form))
  input.focus()
}

// ---------- events explorer ----------

async function renderEvents(params, current) {
  const events = await eventNames()
  if (!current()) return
  if (events.length === 0) return main.replaceChildren(emptyProject())

  const selected = params.get('event')
  if (!selected || !events.some((e) => e.event_name === selected)) {
    return go('/events', withParam(params, 'event', events[0].event_name), { replace: true })
  }

  const filter = h('input', { type: 'search', placeholder: 'Filter events', 'aria-label': 'Filter events' })
  const list = h(
    'ul',
    {},
    events.map((e) =>
      h(
        'li',
        { 'data-name': e.event_name.toLowerCase() },
        h(
          'a',
          { href: `#/events?event=${encodeURIComponent(e.event_name)}`, 'aria-current': e.event_name === selected ? 'true' : null, title: e.event_name },
          h('span', { class: 'name' }, e.event_name),
          h('span', { class: 'count' }, compact.format(Number(e.events))),
        ),
      ),
    ),
  )
  filter.addEventListener('input', () => {
    const q = filter.value.toLowerCase()
    for (const li of list.children) li.hidden = !li.dataset.name.includes(q)
  })

  const results = h('div', { class: 'stack' }, h('div', { class: 'panel loading' }, 'Loading…'))
  const controls = h('div', { class: 'panel panel-body' }, h('div', { class: 'loading' }, 'Loading properties…'))
  main.replaceChildren(
    h(
      'div',
      { class: 'explorer' },
      h('aside', { class: 'panel event-list', 'aria-label': 'Events' }, h('div', { class: 'search' }, filter), list),
      h('section', { class: 'stack' }, h('div', { class: 'page-head' }, h('h1', { class: 'mono' }, selected)), controls, results),
    ),
  )

  const properties = await propertiesOf(selected)
  if (!current()) return
  const q = {
    measure: MEASURES.includes(params.get('measure')) ? params.get('measure') : 'count',
    property: params.get('property') ?? '',
    group: params.get('group') ?? '',
    range: RANGES[params.get('range')] ? params.get('range') : '24h',
    where: params.getAll('where'),
  }
  controls.replaceChildren(explorerControls(params, q, properties))

  if (q.measure !== 'count' && q.measure !== 'unique' && !q.property) {
    return results.replaceChildren(h('div', { class: 'panel empty' }, `Choose a numeric property to compute ${q.measure}.`))
  }
  await renderStats(selected, q, results, current)
}

function explorerControls(params, q, properties) {
  const set = (key, value) => go('/events', withParam(params, key, value))
  const numeric = properties.filter((p) => p.type === 'Double' || p.type === 'Int64' || p.type === 'UInt64')
  const choices = q.measure === 'unique' ? properties : numeric
  const option = (value, label, selected) => h('option', { value, selected: value === selected }, label)

  const measure = h('select', { onchange: (e) => set('measure', e.target.value) }, MEASURES.map((m) => option(m, m, q.measure)))
  const property = h(
    'select',
    { onchange: (e) => set('property', e.target.value), disabled: q.measure === 'count' },
    option('', q.measure === 'unique' ? 'people' : q.measure === 'count' ? '—' : 'choose…', q.property),
    choices.map((p) => option(p.key, p.key, q.property)),
  )
  const group = h(
    'select',
    { onchange: (e) => set('group', e.target.value) },
    option('', 'nothing', q.group),
    properties.map((p) => option(p.key, p.key, q.group)),
  )
  const range = h(
    'div',
    { class: 'segmented', role: 'group', 'aria-label': 'Time range' },
    Object.keys(RANGES).map((r) => h('button', { type: 'button', 'aria-pressed': String(r === q.range), onclick: () => set('range', r) }, r)),
  )

  const whereInput = h('input', { placeholder: 'property:value', 'aria-label': 'Add a filter', list: 'filter-keys', size: 18 })
  const addWhere = (e) => {
    e.preventDefault()
    const value = whereInput.value.trim()
    if (!/^[^:]+:/.test(value)) return whereInput.setCustomValidity('Use property:value')
    const next = new URLSearchParams(params)
    next.append('where', value)
    go('/events', next)
  }
  whereInput.addEventListener('input', () => whereInput.setCustomValidity(''))
  const chips = q.where.map((w, i) =>
    h(
      'span',
      { class: 'chip' },
      w,
      h(
        'button',
        {
          type: 'button',
          'aria-label': `Remove filter ${w}`,
          onclick: () => {
            const next = new URLSearchParams(params)
            next.delete('where')
            for (const [j, other] of q.where.entries()) if (j !== i) next.append('where', other)
            go('/events', next)
          },
        },
        '×',
      ),
    ),
  )

  return h(
    'div',
    { class: 'stack' },
    h(
      'div',
      { class: 'controls' },
      h('label', { class: 'field' }, 'Measure', measure),
      h('label', { class: 'field' }, 'Of', property),
      h('label', { class: 'field' }, 'Split by', group),
      h('div', { class: 'field' }, h('span', { class: 'muted' }, 'Range'), range),
    ),
    h(
      'form',
      { class: 'chips', onsubmit: addWhere },
      h('span', { class: 'muted' }, 'Where'),
      chips,
      whereInput,
      h('datalist', { id: 'filter-keys' }, properties.map((p) => h('option', { value: `${p.key}:` }))),
      h('button', { type: 'submit' }, 'Add'),
    ),
  )
}

async function renderStats(event, q, results, current) {
  const { ms, interval } = RANGES[q.range]
  const to = Date.now()
  const from = to - ms
  const common = {
    event_name: event,
    measure: q.measure,
    property: q.property,
    group_by: q.group,
    where: q.where,
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
  }
  const [totals, series] = await Promise.all([api('/v1/events/stats', { ...common, limit: 10 }), api('/v1/events/stats', { ...common, interval, limit: 10 })])
  if (!current()) return

  const label = q.measure === 'count' ? 'events' : q.measure === 'unique' ? `unique ${q.property || 'people'}` : `${q.measure} of ${q.property}`
  const groups = q.group ? totals.rows.map((r) => r.group) : [null]
  const color = (i) => cssVar(SERIES[i % SERIES.length])

  // Fill every interval so gaps read as zero (for additive measures) or as a break in the line.
  const buckets = []
  for (let t = Math.floor(from / STEP[interval]) * STEP[interval]; t < to; t += STEP[interval]) buckets.push(t)
  const byKey = new Map(series.rows.map((r) => [`${r.time}|${r.group ?? ''}`, r.value]))
  const lines = groups.map((g, i) => ({
    name: g === null ? (q.group ? '(not set)' : label) : g,
    color: color(i),
    points: buckets.map((t) => {
      const v = byKey.get(`${new Date(t).toISOString().replace('.000', '')}|${g ?? ''}`)
      return [t, v ?? (ADDITIVE.has(q.measure) ? 0 : null)]
    }),
  }))

  const summary = q.group
    ? groupTable(totals.rows, label, color, q.measure)
    : h('div', { class: 'panel-body' }, h('div', { class: 'big-number' }, fmt(totals.rows[0]?.value ?? (ADDITIVE.has(q.measure) ? 0 : null))), h('div', { class: 'muted' }, `${label}, last ${q.range}`))

  results.replaceChildren(
    h('div', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', {}, `${label} per ${INTERVAL_LABEL[interval]}`)), h('div', { class: 'panel-body' }, lineChart(lines, interval))),
    h('div', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', {}, q.group ? `Top ${q.group} values, last ${q.range}` : 'Total')), summary),
  )
}

function groupTable(rows, label, color, measure) {
  if (rows.length === 0) return h('div', { class: 'empty' }, 'No events in this range.')
  const max = Math.max(...rows.map((r) => Math.abs(r.value ?? 0)), 1)
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Value'), h('th', { class: 'num' }, label), ADDITIVE.has(measure) && h('th', {}, ''))),
      h(
        'tbody',
        {},
        rows.map((r, i) =>
          h(
            'tr',
            {},
            h('td', {}, h('span', { class: 'swatch', style: { background: color(i) } }), r.group === null ? h('span', { class: 'muted' }, '(not set)') : h('span', { class: 'mono' }, r.group)),
            h('td', { class: 'num' }, fmt(r.value)),
            ADDITIVE.has(measure) && h('td', { style: { width: '35%' } }, h('div', { class: 'bar' }, h('span', { style: { width: `${(100 * Math.abs(r.value ?? 0)) / max}%`, background: color(i) } }))),
          ),
        ),
      ),
    ),
  )
}

// ---------- chart ----------

function niceMax(v) {
  if (v <= 0) return 1
  const exp = 10 ** Math.floor(Math.log10(v))
  return [1, 2, 2.5, 5, 10].map((m) => m * exp).find((m) => m >= v)
}

function lineChart(lines, interval) {
  const W = Math.max(main.clientWidth - 360, 480)
  const H = 260
  const pad = { l: 52, r: 12, t: 8, b: 26 }
  const points = lines[0]?.points ?? []
  const values = lines.flatMap((l) => l.points.map((p) => p[1])).filter((v) => v !== null)
  const lo = Math.min(0, ...values)
  const hi = niceMax(Math.max(0, ...values))
  const x = (i) => pad.l + (points.length < 2 ? 0 : (i / (points.length - 1)) * (W - pad.l - pad.r))
  const y = (v) => pad.t + (1 - (v - lo) / (hi - lo || 1)) * (H - pad.t - pad.b)

  const grid = []
  for (let k = 0; k <= 4; k++) {
    const v = lo + ((hi - lo) * k) / 4
    grid.push(s('line', { x1: pad.l, x2: W - pad.r, y1: y(v), y2: y(v) }))
    grid.push(s('text', { x: pad.l - 8, y: y(v) + 4, 'text-anchor': 'end' }, fmtAxis(v)))
  }
  const every = Math.max(1, Math.ceil(points.length / 6))
  const xLabels = points
    .map((p, i) => (i % every === 0 ? s('text', { x: x(i), y: H - 6, 'text-anchor': i === 0 ? 'start' : 'middle' }, fmtTime(p[0], interval)) : null))
    .filter(Boolean)

  const paths = lines.map((line) => {
    let d = ''
    let pen = false
    line.points.forEach(([, v], i) => {
      if (v === null) {
        pen = false
        return
      }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`
      pen = true
    })
    const area = lines.length === 1 && d ? s('path', { class: 'area', d: `${d}L${x(points.length - 1)},${y(lo)}L${x(0)},${y(lo)}Z`, fill: line.color }) : null
    return s('g', { class: 'series' }, area, s('path', { d, stroke: line.color }))
  })

  const cursor = s('line', { class: 'cursor', y1: pad.t, y2: H - pad.b, visibility: 'hidden' })
  const tooltip = h('div', { class: 'tooltip', hidden: true, role: 'status' })
  const svg = s(
    'svg',
    { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Chart of ${lines.map((l) => l.name).join(', ')}` },
    s('g', { class: 'grid' }, grid.filter((g) => g.tagName === 'line')),
    s('g', { class: 'axis' }, grid.filter((g) => g.tagName === 'text'), xLabels),
    paths,
    cursor,
  )

  svg.addEventListener('pointermove', (e) => {
    const box = svg.getBoundingClientRect()
    const px = ((e.clientX - box.left) / box.width) * W
    const i = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (points.length - 1))
    if (i < 0 || i >= points.length) return
    cursor.setAttribute('x1', x(i))
    cursor.setAttribute('x2', x(i))
    cursor.setAttribute('visibility', 'visible')
    const rows = lines.map((l) => ({ name: l.name, color: l.color, v: l.points[i][1] })).sort((a, b) => (b.v ?? -Infinity) - (a.v ?? -Infinity))
    tooltip.replaceChildren(
      h('div', { class: 'muted' }, new Date(points[i][0]).toLocaleString()),
      ...rows.slice(0, 10).map((r) => h('div', { class: 'row' }, h('span', {}, h('span', { class: 'swatch', style: { background: r.color } }), r.name), h('b', {}, fmt(r.v)))),
    )
    tooltip.hidden = false
    const left = (x(i) / W) * box.width
    tooltip.style.left = `${left > box.width * 0.6 ? left - tooltip.offsetWidth - 12 : left + 12}px`
    tooltip.style.top = '8px'
  })
  svg.addEventListener('pointerleave', () => {
    cursor.setAttribute('visibility', 'hidden')
    tooltip.hidden = true
  })

  const legend =
    lines.length > 1 ? h('div', { class: 'legend' }, lines.map((l) => h('span', {}, h('span', { class: 'swatch', style: { background: l.color } }), l.name))) : null
  return h('div', { class: 'chart' }, svg, tooltip, legend)
}

// ---------- live ----------

async function renderLive(params, current) {
  const events = await eventNames()
  if (!current()) return
  const selected = params.get('event') ?? ''
  let paused = false
  const seen = new Set()
  const open = new Set()
  const status = h('span', { class: 'muted', role: 'status' }, 'Connecting…')
  const pause = h('button', { type: 'button', 'aria-pressed': 'false' }, 'Pause')
  pause.addEventListener('click', () => {
    paused = !paused
    pause.textContent = paused ? 'Resume' : 'Pause'
    pause.setAttribute('aria-pressed', String(paused))
  })
  const picker = h(
    'select',
    { 'aria-label': 'Event', onchange: (e) => go('/live', withParam(params, 'event', e.target.value)) },
    h('option', { value: '' }, 'All events'),
    events.map((e) => h('option', { value: e.event_name, selected: e.event_name === selected }, e.event_name)),
  )
  const body = h('tbody', {})
  main.replaceChildren(
    h('div', { class: 'page-head' }, h('h1', {}, 'Live events'), h('div', { class: 'controls' }, status, picker, pause)),
    h(
      'div',
      { class: 'panel table-wrap' },
      h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Arrived'), h('th', {}, 'Event'), h('th', {}, 'Who'), h('th', {}, 'Properties'))), body),
    ),
  )

  const poll = async () => {
    if (paused || document.hidden) return
    try {
      const { events: rows } = await api('/v1/events/recent', { event_name: selected, limit: 100 })
      if (!current()) return
      const first = seen.size === 0
      body.replaceChildren(
        ...(rows.length === 0 ? [h('tr', {}, h('td', { colspan: 4, class: 'empty' }, 'No events in the last 24 hours.'))] : []),
        ...rows.flatMap((r) => {
          const fresh = !first && !seen.has(r.event_id)
          seen.add(r.event_id)
          const props = JSON.parse(r.properties || '{}')
          const row = h(
            'tr',
            {
              class: `clickable${fresh ? ' fresh' : ''}`,
              tabindex: 0,
              'aria-expanded': String(open.has(r.event_id)),
              onclick: () => toggle(r.event_id),
              onkeydown: onActivate(() => toggle(r.event_id)),
            },
            h('td', { class: 'when', title: new Date(r.ingested_at).toLocaleString() }, ago(r.ingested_at)),
            h('td', { class: 'mono' }, r.event_name),
            h('td', { class: 'mono' }, r.user_id || r.anonymous_id || h('span', { class: 'muted' }, '—')),
            h('td', {}, propsPreview(props)),
          )
          const detail = open.has(r.event_id)
            ? h('tr', {}, h('td', { colspan: 4 }, h('pre', { class: 'json' }, JSON.stringify({ ...r, properties: props }, null, 2))))
            : null
          return [row, detail].filter(Boolean)
        }),
      )
      status.textContent = `Updated ${new Date().toLocaleTimeString()}`
    } catch (err) {
      if (err instanceof AuthError) return render()
      status.textContent = `Could not refresh: ${err.message}`
    }
  }
  const toggle = (id) => {
    if (open.has(id)) open.delete(id)
    else open.add(id)
    seen.add(id)
    poll()
  }
  await poll()
  const timer = setInterval(poll, 2000)
  cleanup = () => clearInterval(timer)
}

function propsPreview(props) {
  const entries = Object.entries(props)
  if (entries.length === 0) return h('span', { class: 'muted' }, '—')
  return h(
    'div',
    { class: 'props' },
    entries.slice(0, 5).map(([k, v]) => h('span', {}, `${k}=`, h('b', {}, typeof v === 'object' ? JSON.stringify(v) : String(v)))),
    entries.length > 5 ? h('span', {}, `+${entries.length - 5} more`) : null,
  )
}

// ---------- experiments ----------

async function renderExperiments(current) {
  const { experiments } = await api('/v1/experiments')
  if (!current()) return
  main.replaceChildren(
    h('div', { class: 'page-head' }, h('h1', {}, 'Experiments')),
    experiments.length === 0
      ? h(
          'div',
          { class: 'panel empty' },
          h('p', {}, 'No experiments yet. Send a $exposure event with experiment_id and variant when someone sees a variant.'),
        )
      : h(
          'div',
          { class: 'panel table-wrap' },
          h(
            'table',
            {},
            h('thead', {}, h('tr', {}, h('th', {}, 'Experiment'), h('th', { class: 'num' }, 'People'), h('th', {}, 'First seen'), h('th', {}, 'Last seen'))),
            h(
              'tbody',
              {},
              experiments.map((e) =>
                h(
                  'tr',
                  {},
                  h('td', {}, h('a', { class: 'mono', href: `#/experiments/${encodeURIComponent(e.experiment_id)}` }, e.experiment_id)),
                  h('td', { class: 'num' }, fmt(Number(e.visitors))),
                  h('td', { class: 'muted' }, new Date(e.first_seen).toLocaleString()),
                  h('td', { class: 'muted' }, ago(e.last_seen)),
                ),
              ),
            ),
          ),
        ),
  )
}

async function renderExperiment(id, params, current) {
  const events = (await eventNames()).filter((e) => !RESERVED.has(e.event_name))
  if (!current()) return
  const metric = params.get('metric') || events[0]?.event_name
  const path = `/experiments/${encodeURIComponent(id)}`
  const head = h('div', { class: 'page-head' }, h('div', {}, h('a', { href: '#/experiments' }, '← Experiments'), h('h1', { class: 'mono' }, id)))
  if (!metric) return main.replaceChildren(head, h('div', { class: 'panel empty' }, 'Send a conversion event to measure this experiment against.'))

  const result = await api(`/v1/experiments/${encodeURIComponent(id)}/results`, { metric, control: params.get('control'), split: params.get('split') })
  if (!current()) return

  const metricPicker = h(
    'select',
    { onchange: (e) => go(path, withParam(params, 'metric', e.target.value)) },
    events.map((e) => h('option', { value: e.event_name, selected: e.event_name === metric }, e.event_name)),
  )
  const controlPicker = h(
    'select',
    { onchange: (e) => go(path, withParam(params, 'control', e.target.value)) },
    result.variants.map((v) => h('option', { value: v.variant, selected: v.variant === result.control }, v.variant)),
  )
  const split = h('input', { value: params.get('split') ?? '', placeholder: 'equal', size: 22, 'aria-label': 'Expected split' })
  const splitForm = h(
    'form',
    {
      class: 'controls',
      onsubmit: (e) => {
        e.preventDefault()
        go(path, withParam(params, 'split', split.value.trim()))
      },
    },
    h('label', { class: 'field' }, 'Expected split, e.g. control:50,variant_b:50', split),
    h('button', { type: 'submit' }, 'Check'),
  )

  const srm = result.sample_ratio
  const notice = srm.mismatch
    ? h(
        'div',
        { class: 'notice warn', role: 'alert' },
        h('b', {}, 'Sample ratio mismatch. '),
        `Traffic does not match the expected split (p = ${srm.p_value.toExponential(1)}). Something is assigning or recording people unevenly, so these results may be biased.`,
      )
    : h('div', { class: 'muted' }, `Traffic matches the expected split (p = ${srm.p_value.toFixed(2)}).`)

  const diffs = result.variants.flatMap((v) => v.vs_control?.confidence_interval_95 ?? [])
  const scale = Math.max(...diffs.map(Math.abs), 1e-9)
  const pos = (d) => `${50 + (d / scale) * 48}%`

  const rows = result.variants.map((v) => {
    const c = v.vs_control
    const direction = !c?.significant ? '' : c.absolute_difference > 0 ? 'up' : 'down'
    return h(
      'tr',
      {},
      h('td', {}, h('span', { class: 'mono' }, v.variant), v.variant === result.control ? [' ', h('span', { class: 'badge neutral' }, 'baseline')] : null),
      h('td', { class: 'num' }, fmt(v.visitors)),
      h('td', { class: 'num' }, fmt(v.conversions)),
      h('td', {}, h('div', { class: 'controls', style: { flexWrap: 'nowrap', alignItems: 'center' } }, h('span', { class: 'num', style: { minWidth: '52px' } }, percent.format(v.conversion_rate)), h('div', { class: 'bar' }, h('span', { style: { width: `${v.conversion_rate * 100}%` } })))),
      h('td', { class: 'num' }, c ? (c.relative_lift === null ? '—' : signedPercent.format(c.relative_lift)) : ''),
      h(
        'td',
        {},
        c
          ? h(
              'div',
              { title: `${signedPercent.format(c.confidence_interval_95[0])} to ${signedPercent.format(c.confidence_interval_95[1])} (absolute)` },
              h(
                'div',
                { class: `interval ${direction}` },
                h('span', { class: 'zero', style: { left: '50%' } }),
                h('span', { class: 'range', style: { left: pos(c.confidence_interval_95[0]), right: `calc(100% - ${pos(c.confidence_interval_95[1])})` } }),
                h('span', { class: 'point', style: { left: pos(c.absolute_difference) } }),
              ),
              h('div', { class: 'muted num', style: { textAlign: 'left', fontSize: '12px' } }, `${signedPercent.format(c.confidence_interval_95[0])} to ${signedPercent.format(c.confidence_interval_95[1])}`),
            )
          : '',
      ),
      h('td', { class: 'num' }, c ? c.p_value.toFixed(3) : ''),
      h(
        'td',
        {},
        c
          ? c.significant
            ? h('span', { class: `badge ${direction === 'up' ? 'good' : 'bad'}` }, direction === 'up' ? 'Better' : 'Worse')
            : h('span', { class: 'badge neutral' }, 'No clear difference')
          : '',
      ),
    )
  })

  main.replaceChildren(
    head,
    h(
      'div',
      { class: 'stack' },
      h('div', { class: 'panel panel-body controls' }, h('label', { class: 'field' }, 'Converts on', metricPicker), h('label', { class: 'field' }, 'Compared with', controlPicker), splitForm),
      notice,
      h(
        'div',
        { class: 'panel table-wrap' },
        h(
          'table',
          {},
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              h('th', {}, 'Variant'),
              h('th', { class: 'num' }, 'People'),
              h('th', { class: 'num' }, 'Converted'),
              h('th', {}, 'Rate'),
              h('th', { class: 'num' }, 'Lift'),
              h('th', {}, 'Difference, 95% interval'),
              h('th', { class: 'num' }, 'p-value'),
              h('th', {}, ''),
            ),
          ),
          h('tbody', {}, rows),
        ),
      ),
      h('p', { class: 'muted' }, 'People are counted once, in the first variant they saw. "Better" and "Worse" mean p < 0.05 against the control.'),
    ),
  )
}

// ---------- dead letters ----------

async function renderDeadLetters(current) {
  const { dead_letters: rows } = await api('/v1/dead-letters', { limit: 200 })
  if (!current()) return
  const open = new Set()
  const body = h('tbody', {})
  const draw = () =>
    body.replaceChildren(
      ...rows.flatMap((r, i) => {
        const row = h(
          'tr',
          {
            class: 'clickable',
            tabindex: 0,
            'aria-expanded': String(open.has(i)),
            onclick: () => toggle(i),
            onkeydown: onActivate(() => toggle(i)),
          },
          h('td', { class: 'when', title: new Date(r.failed_at).toLocaleString() }, ago(r.failed_at)),
          h('td', {}, h('span', { class: 'badge bad' }, r.error_type)),
          h('td', {}, r.error_message),
          h('td', { class: 'mono muted' }, r.stack_hash),
        )
        let payload = r.payload
        try {
          payload = JSON.stringify(JSON.parse(r.payload), null, 2)
        } catch {}
        const detail = open.has(i) ? h('tr', {}, h('td', { colspan: 4 }, h('div', { class: 'muted mono' }, r.source), h('pre', { class: 'json' }, payload))) : null
        return [row, detail].filter(Boolean)
      }),
    )
  const toggle = (i) => {
    if (open.has(i)) open.delete(i)
    else open.add(i)
    draw()
  }
  draw()
  main.replaceChildren(
    h('div', { class: 'page-head' }, h('h1', {}, 'Dead letters'), h('span', { class: 'muted' }, 'Kept for 30 days')),
    rows.length === 0
      ? h('div', { class: 'panel empty' }, 'Nothing has failed. Events that can never be stored appear here.')
      : h(
          'div',
          { class: 'stack' },
          h(
            'div',
            { class: 'panel table-wrap' },
            h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Failed'), h('th', {}, 'Error'), h('th', {}, 'Message'), h('th', {}, 'Same failure as'))), body),
          ),
          h('p', { class: 'muted' }, 'After fixing the cause, put them back with: make replay-dlq -- --since=1h --error="…"'),
        ),
  )
}

// ---------- empty project ----------

function emptyProject() {
  return h(
    'div',
    { class: 'panel empty' },
    h('h2', {}, 'No events yet'),
    h('p', {}, 'Send one and it appears here within a second:'),
    h(
      'pre',
      { class: 'json' },
      `curl ${location.protocol}//${location.hostname}:8080/v1/events/batch \\
  -H 'x-api-key: YOUR_INGEST_KEY' -H 'content-type: application/json' \\
  -d '{"batch_id": "${crypto.randomUUID()}", "sent_at": "${new Date().toISOString()}",
       "events": [{"event_id": "${crypto.randomUUID()}", "event_name": "hello",
                   "timestamp": "${new Date().toISOString()}"}]}'`,
    ),
  )
}

// ---------- start ----------

document.getElementById('sign-out').addEventListener('click', () => signOut())
window.addEventListener('hashchange', render)
if (localStorage.getItem(KEY_STORAGE)) {
  startSession()
    .then(render)
    .catch((err) => (err instanceof AuthError ? signOut() : render()))
} else {
  render()
}
