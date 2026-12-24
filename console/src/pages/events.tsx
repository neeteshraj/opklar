import { useNavigate, useSearch } from '@tanstack/react-router'
import { useState } from 'react'
import { TimeSeries } from '@/components/chart'
import { Choices, EventPicker, focusList, Pick, useEventNames } from '@/components/event-picker'
import { FilterBar, FilterMenu, FilterPill } from '@/components/filters'
import { ArrowLeft, Zap } from '@/components/icons'
import { ChartSkeleton, Chip, DataTable, Empty, ErrorBox, Loading, Meter, Panel, seriesColor } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { type Params, type Property, RESERVED, type Stats, useApi } from '@/lib/api'
import { ago, compact, fmt, percent } from '@/lib/format'
import { iso, stepsOf } from '@/lib/time'
import { cn } from '@/lib/utils'

/** How to count: the word in the question, what stands over a column of such values, and what the figure is, `p` being the property. */
const MEASURES: Record<string, { word: string; head: string; says: (p: string | undefined, one: boolean) => string }> = {
  count: { word: 'every time', head: 'Times', says: (_, one) => (one ? 'time' : 'times') },
  unique: { word: 'once for each', head: 'Different', says: (p, one) => (p ? `different ${one ? 'value' : 'values'} of ${p}` : one ? 'person' : 'people') },
  sum: { word: 'as the sum of', head: 'Sum', says: (p) => `the sum of ${p}` },
  avg: { word: 'as the average', head: 'Average', says: (p) => `the average ${p}` },
  min: { word: 'as the lowest', head: 'Lowest', says: (p) => `the lowest ${p}` },
  max: { word: 'as the highest', head: 'Highest', says: (p) => `the highest ${p}` },
  p50: { word: 'as the p50 of', head: 'p50', says: (p) => `the median ${p}` },
  p95: { word: 'as the p95 of', head: 'p95', says: (p) => `the p95 of ${p}` },
  p99: { word: 'as the p99 of', head: 'p99', says: (p) => `the p99 of ${p}` },
}
const NUMERIC = new Set(['Double', 'Int64', 'UInt64'])
/** Text and yes or no, but no ids: nearly every one of those is another. */
const telling = (p: Property) => (p.type === 'String' || p.type === 'Bool') && !/(^id|[._-]id|I[dD])$/.test(p.key)
const ADDITIVE = new Set(['count', 'unique', 'sum'])
/** As many as the table lists. The chart draws the largest of them. */
const GROUPS = 50
const LINES = 6

/** Interval for a window: about 60 to 300 points. */
function intervalFor(ms: number) {
  if (ms <= 3 * 3_600_000) return { name: 'minute', step: 60, words: 'Each minute' }
  if (ms <= 12 * 3_600_000) return { name: 'quarter_hour', step: 900, words: 'Every 15 minutes' }
  if (ms <= 8 * 86_400_000) return { name: 'hour', step: 3600, words: 'Each hour' }
  return { name: 'day', step: 86_400, words: 'Each day' }
}

export function EventsPage() {
  const search = useSearch({ from: '/events' })
  const navigate = useNavigate({ from: '/events' })
  const set = (patch: Partial<typeof search>, replace = true) => navigate({ search: (s) => ({ ...s, ...patch }), replace })
  const range = useTimeRange('24h')
  const names = useEventNames()
  const events = names.data?.events ?? []
  // An empty name in the address means any event.
  const event = search.event ?? (events.find((e) => !RESERVED.has(e.event_name)) ?? events[0])?.event_name
  const measure = search.measure && search.measure in MEASURES ? search.measure : 'count'
  const m = MEASURES[measure]!
  const needsProperty = measure !== 'count' && measure !== 'unique'
  const head = measure === 'unique' && !search.property ? 'People' : m.head
  const ready = event !== undefined && (!needsProperty || !!search.property)
  const properties = useApi<{ properties: Property[] }>(event ? '/v1/events/properties' : null, { event_name: event }).data?.properties ?? []
  const numeric = properties.filter((p) => NUMERIC.has(p.type))
  const interval = intervalFor(range.to - range.from)
  const where = search.where ?? []
  const base = { event_name: event, measure, property: search.property, where, from: iso(range.from), to: iso(range.to) }
  const all = useApi<Stats>(ready ? '/v1/events/stats' : null, base)
  const before = useApi<Stats>(ready && ADDITIVE.has(measure) ? '/v1/events/stats' : null, { ...base, from: iso(2 * range.from - range.to), to: base.from })
  const split = useApi<Stats>(ready && search.group ? '/v1/events/stats' : null, { ...base, group_by: search.group, limit: GROUPS })
  const series = useApi<Stats>(ready ? '/v1/events/stats' : null, { ...base, group_by: search.group, limit: GROUPS, interval: interval.name })

  const format = ADDITIVE.has(measure) ? compact : fmt
  // Before one splits it: how it divides by what most of them were sent with.
  const shown = search.group || !ADDITIVE.has(measure) ? [] : properties.filter((p) => telling(p) && !where.some((w) => w.startsWith(`${p.key}:`))).slice(0, 3)
  const total = all.data?.rows[0]?.value ?? (ADDITIVE.has(measure) ? 0 : null)
  const was = before.isPlaceholderData ? undefined : before.data?.rows[0]?.value
  const rows = search.group ? (split.data?.rows ?? []) : []
  const most = Math.max(0, ...rows.map((r) => r.value ?? 0))
  const span = range.preset ? range.label.slice(5) : 'time'
  const lines = search.group ? rows.slice(0, LINES).map((r) => r.group ?? null) : [null]
  const times = stepsOf(range, interval.step)
  const index = new Map((series.data?.rows ?? []).map((r) => [`${Date.parse(r.time!) / 1000}|${r.group ?? ''}`, r.value]))
  const fill = ADDITIVE.has(measure) ? 0 : null
  const bars = !search.group && ADDITIVE.has(measure)
  const drawn = lines.map((g, i) => ({ label: g ?? (search.group ? 'not set' : head), color: bars ? 'var(--bar)' : seriesColor(i), values: times.map((t) => index.get(`${t}|${g ?? ''}`) ?? fill) }))
  const seen = events.filter((e) => !event || e.event_name === event).map((e) => e.last_seen).sort().at(-1)
  // The last answers stay while the next ones are on their way, unless they are drawn another way.
  const waiting = all.isPlaceholderData || split.isPlaceholderData || series.isPlaceholderData
  const fits = series.data?.rows.every((r) => (r.group !== undefined) === !!search.group)

  if (names.data && events.length === 0) {
    return (
      <>
        <PageBar title="Events" />
        <Empty icon={<Zap />} title="No events yet">Send events to <code className="font-mono text-sm">/v1/events/batch</code>, or OpenTelemetry log events to <code className="font-mono text-sm">/v1/logs</code>.</Empty>
      </>
    )
  }

  return (
    <>
      <PageBar title="Events" state={seen && `last one ${Date.now() - Date.parse(seen) < 60_000 ? 'just now' : ago(seen)}`}>
        <TimeRangePicker fallback="24h" />
      </PageBar>
      <div className="page @container">
        <FilterBar className="text-muted-foreground">
          <EventPicker label="Event" anyLabel="any event" value={event} onChange={(v) => set({ event: v ?? '', property: undefined, where: undefined, group: v ? undefined : '$event', ...(!v && { measure: undefined }) })} className="text-foreground" />
          counted
          <Pick
            label="Counted"
            value={measure}
            options={Object.entries(MEASURES).map(([value, { word }]) => ({ value, label: word }))}
            onChange={(v) => set({ measure: v, property: v === 'count' || v === 'unique' ? undefined : numeric.some((p) => p.key === search.property) ? search.property : numeric[0]?.key })}
          />
          {measure === 'unique' && <Pick label="Once for each" value={search.property ?? PERSON} options={[{ value: PERSON, label: 'person' }, ...properties.map((p) => ({ value: p.key }))]} onChange={(v) => set({ property: v === PERSON ? undefined : v })} />}
          {needsProperty && <Pick label="Property" value={search.property} placeholder="a number" options={numeric.map((p) => ({ value: p.key }))} empty="This event was sent without a number." onChange={(v) => set({ property: v })} />}
          <FilterMenu single label="Split by" options={[{ value: '$event', label: 'event name' }, ...properties.map((p) => ({ value: p.key }))]} value={search.group ? [search.group] : []} onChange={(v) => set({ group: v?.[0] })} />
          {where.map((w, i) => (
            <Chip key={w} label={`Remove ${words(w)}`} onRemove={() => set({ where: where.length > 1 ? where.filter((x) => x !== w) : undefined })}>
              <span className="text-muted-foreground">{i ? 'and' : 'Only where'}</span> <span className="font-medium text-foreground">{words(w)}</span>
            </Chip>
          ))}
          {/* The server takes ten. */}
          {where.length < 10 && <Condition label={where.length ? 'And where' : 'Only where'} properties={properties} base={base} onAdd={(w) => set({ where: [...where.filter((x) => x !== w), w] })} />}
        </FilterBar>

        <ErrorBox error={names.error ?? all.error ?? split.error ?? series.error} />
        {names.data && !ready ? (
          <Empty slim title="Choose a number">What to add up or average is a property of this event that holds one.</Empty>
        ) : (
          <section className={cn('transition-opacity', waiting && 'opacity-50 delay-200')}>
            {all.data ? (
              <p className="flex flex-wrap items-baseline gap-x-2.5 pb-5 text-muted-foreground">
                <span className="num text-2xl font-semibold tracking-[-0.03em] text-foreground">{format(total)}</span>
                <span className="num">{m.says(search.property, total === 1)} {range.preset ? `in the last ${span}` : 'in this range'}{typeof was === 'number' && total !== null && change(total, was, span, measure === 'sum' ? 'much' : 'many')}</span>
              </p>
            ) : (
              !all.error && <div className="placeholder mb-5 h-7 w-56 rounded-md" aria-busy aria-label="Loading" />
            )}
            {fits && (!search.group || split.data) ? (
              series.data!.rows.length ? (
                <TimeSeries times={times} range={range} series={drawn} label={interval.words} quiet bars={bars} sums={measure === 'count' || measure === 'sum'} format={format} height={300} />
              ) : (
                <Empty slim title="Nothing in this range">Choose a longer one{where.length ? ', or take a condition away' : ''}.</Empty>
              )
            ) : (
              !series.error && !split.error && <ChartSkeleton height={300} />
            )}
          </section>
        )}
        {!!all.data && !!total && shown.length > 0 && (
          <Panel title="What was sent with it" className="has-[>div:empty]:hidden" bodyClassName="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-x-12 gap-y-8">
            {shown.map(({ key }) => <Largest key={key} property={key} head={head} base={base} onSplit={() => set({ group: key }, false)} onPick={(w) => set({ where: [...where, w] }, false)} />)}
          </Panel>
        )}
        {ready && search.group && (
          <section>
            {split.data ? rows.length > 0 && (
              <DataTable
                rows={rows}
                rowKey={(r) => String(r.group)}
                // One of them alone: the question gets narrower, and Back widens it again.
                onRowClick={(r) => r.group != null && set(search.group === '$event' ? { event: r.group, group: undefined } : { group: undefined, where: [...where, `${search.group}:${r.group}`] }, false)}
                columns={[
                  { key: 'group', header: search.group === '$event' ? 'Event' : search.group, cell: (r) => r.group ?? 'not set', sort: (r) => r.group ?? '' },
                  { key: 'bar', header: '', width: '60%', cell: (r) => <Meter value={most && (r.value ?? 0) / most} className="min-w-24" /> },
                  // People who are in two groups are counted in both, so only what adds up has a share.
                  ...(total && (measure === 'count' || measure === 'sum') ? [{ key: 'share', header: 'Share', align: 'right' as const, cell: (r: Stats['rows'][number]) => percent((r.value ?? 0) / total) }] : []),
                  { key: 'value', header: head, align: 'right', cell: (r) => <span className="font-semibold text-foreground">{fmt(r.value)}</span>, sort: (r) => r.value ?? 0 },
                ]}
              />
            ) : (
              !split.error && <Loading />
            )}
            {rows.length === GROUPS && <p className="pt-3 text-sm text-muted-foreground">These are the {GROUPS} largest. Narrow the question to see the others.</p>}
          </section>
        )}
      </div>
    </>
  )
}

/** The largest values of one property, in small. One of them narrows the question, the name of the property splits it. One that was always the same tells nothing. */
function Largest({ property, head, base, onSplit, onPick }: { property: string; head: string; base: Params; onSplit: () => void; onPick: (w: string) => void }) {
  const { data, error } = useApi<Stats>('/v1/events/stats', { ...base, group_by: property, limit: 5 })
  const rows = data?.rows.filter((r) => r.group != null) ?? []
  const most = rows[0]?.value || 1
  if (error) return <ErrorBox error={error} />
  if (!data) return <Loading rows={5} />
  if (rows.length < 2) return null
  return (
    <DataTable
      rows={rows}
      rowKey={(r) => r.group!}
      onRowClick={(r) => onPick(`${property}:${r.group}`)}
      columns={[
        { key: 'value', header: <button type="button" onClick={onSplit} title={`Split by ${property}`} className="underline decoration-faint underline-offset-3 hover:text-foreground">{property}</button>, cell: (r) => <span className="block max-w-[18ch] truncate">{r.group || 'empty'}</span> },
        { key: 'bar', header: '', width: '45%', cell: (r) => <Meter value={(r.value ?? 0) / most} className="min-w-12" /> },
        { key: 'count', header: head, align: 'right', cell: (r) => compact(r.value) },
      ]}
    />
  )
}

const PERSON = '$person'
/** "device:mobile" in words. */
const words = (w: string) => `${w.slice(0, w.indexOf(':'))} is ${w.slice(w.indexOf(':') + 1) || 'empty'}`

/** Against as long a time before. More of an event is not good or bad by itself, so this has no colour. */
function change(now: number, was: number, span: string, many: string) {
  const then = `in the ${span} before`
  if (!was) return now ? `, none ${then}` : ''
  const by = (now - was) / Math.abs(was)
  if (Math.abs(by) < 0.005) return `, the same as ${then}`
  if (by < 1) return `, ${percent(Math.abs(by))} ${by > 0 ? 'more' : 'less'} than ${then}`
  return `, ${fmt(by < 9 ? Math.round(by * 10 + 10) / 10 : Math.round(by + 1))} times as ${many} as ${then}`
}

/** One more condition: first the property, then one of the values it had, each with how often. Anything else can be typed. */
function Condition({ label, properties, base, onAdd }: { label: string; properties: Property[]; base: Params; onAdd: (w: string) => void }) {
  const [open, setOpen] = useState(false)
  const [key, setKey] = useState<string>()
  const values = useApi<Stats>(open && key ? '/v1/events/stats' : null, { ...base, measure: 'count', property: undefined, group_by: key, limit: GROUPS }, { placeholderData: undefined })
  const add = (w: string) => {
    onAdd(w)
    setOpen(false)
  }
  return (
    <FilterPill label={label} onClear={() => {}} open={open} onOpenChange={(o) => { setOpen(o); if (o) setKey(undefined) }} onOpenAutoFocus={focusList}>
      {!key ? (
        <Choices
          options={properties.map((p) => ({ value: p.key }))}
          find="Find by name, or type device:mobile"
          empty="Type a property and its value."
          other={(t) => (/^[^:]+:/.test(t) ? { value: t, label: words(t) } : undefined)}
          onPick={(v) => (v.includes(':') ? add(v) : setKey(v))}
        />
      ) : (
        <>
          <Button variant="ghost" size="sm" className="mb-1 w-fit max-w-full self-start px-2.5" onClick={() => setKey(undefined)}><ArrowLeft /><span className="truncate">{key} is</span></Button>
          <ErrorBox error={values.error} />
          {values.data ? (
            <Choices
              autoFocus
              options={values.data.rows.flatMap((r) => (r.group == null ? [] : { value: r.group, label: r.group || 'empty', count: r.value ?? 0 }))}
              find="Find, or type another value"
              empty="Type a value."
              other={(t) => (t && !values.data.rows.some((r) => r.group === t) ? { value: t } : undefined)}
              onPick={(v) => add(`${key}:${v}`)}
            />
          ) : (
            !values.error && <Loading rows={3} />
          )}
        </>
      )}
    </FilterPill>
  )
}
