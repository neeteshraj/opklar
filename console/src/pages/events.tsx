import { useNavigate, useSearch } from '@tanstack/react-router'
import { Plus, X, Zap } from '@/components/icons'
import { useState } from 'react'
import { TimeSeries } from '@/components/chart'
import { EventPicker, useEventNames } from '@/components/event-picker'
import { DataTable, Empty, ErrorBox, Loading, Panel, seriesColor, Stat, StatStrip } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { type Property, type Stats, useApi } from '@/lib/api'
import { compact, fmt } from '@/lib/format'
import { iso } from '@/lib/time'

const MEASURES = [
  ['count', 'Count'],
  ['unique', 'Unique'],
  ['sum', 'Sum'],
  ['avg', 'Average'],
  ['min', 'Min'],
  ['max', 'Max'],
  ['p50', 'p50'],
  ['p95', 'p95'],
  ['p99', 'p99'],
] as const
const NUMERIC = new Set(['Double', 'Int64', 'UInt64'])
const ADDITIVE = new Set(['count', 'unique', 'sum'])
const NONE = '__none__'

/** Interval for a window: about 60 to 300 points. */
function intervalFor(ms: number) {
  if (ms <= 3 * 3_600_000) return { name: 'minute', step: 60 }
  if (ms <= 12 * 3_600_000) return { name: 'quarter_hour', step: 900 }
  if (ms <= 8 * 86_400_000) return { name: 'hour', step: 3600 }
  return { name: 'day', step: 86_400 }
}

export function EventsPage() {
  const search = useSearch({ from: '/events' })
  const navigate = useNavigate({ from: '/events' })
  const set = (patch: Partial<typeof search>) => navigate({ search: (s) => ({ ...s, ...patch }), replace: true })
  const range = useTimeRange('24h')
  const names = useEventNames()
  const event = search.event ?? names.data?.events[0]?.event_name
  const measure = MEASURES.some(([m]) => m === search.measure) ? search.measure! : 'count'
  const needsProperty = measure !== 'count' && measure !== 'unique'
  const ready = !!event && (!needsProperty || !!search.property)
  const props = useApi<{ properties: Property[] }>(event ? '/v1/events/properties' : null, { event_name: event })
  const properties = props.data?.properties ?? []
  const interval = intervalFor(range.to - range.from)
  const base = { event_name: event, measure, property: search.property, group_by: search.group, where: search.where, from: iso(range.from), to: iso(range.to), limit: 8 }
  const totals = useApi<Stats>(ready ? '/v1/events/stats' : null, base)
  const series = useApi<Stats>(ready ? '/v1/events/stats' : null, { ...base, interval: interval.name })

  const groups = search.group ? (totals.data?.rows ?? []).map((r) => r.group ?? null) : [null]
  const times: number[] = []
  for (let t = Math.floor(range.from / 1000 / interval.step) * interval.step; t < range.to / 1000; t += interval.step) times.push(t)
  const index = new Map((series.data?.rows ?? []).map((r) => [`${Date.parse(r.time!) / 1000}|${r.group ?? ''}`, r.value]))
  const fill = ADDITIVE.has(measure) ? 0 : null
  const chartSeries = groups.map((g, i) => ({ label: g ?? (search.group ? '(not set)' : 'value'), color: seriesColor(i), values: times.map((t) => index.get(`${t}|${g ?? ''}`) ?? fill) }))

  if (names.data && names.data.events.length === 0) {
    return (
      <>
        <PageBar title="Events" />
        <Empty icon={<Zap className="size-5" />} title="No events yet">Send events to /v1/events/batch, or OpenTelemetry log events to /v1/logs.</Empty>
      </>
    )
  }

  return (
    <>
      <PageBar title="Events">
        <TimeRangePicker fallback="24h" />
      </PageBar>
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-end gap-2 rounded-md border bg-card p-2.5">
          <Field label="Event"><EventPicker label="Event" value={event} onChange={(v) => set({ event: v, property: undefined, group: undefined, where: undefined })} className="w-56" /></Field>
          <Field label="Measure">
            <Select value={measure} onValueChange={(v) => set({ measure: v, property: v === 'count' ? undefined : search.property })}>
              <SelectTrigger size="sm" className="h-7 w-28 rounded-md text-[12px]" aria-label="Measure"><SelectValue /></SelectTrigger>
              <SelectContent>{MEASURES.map(([v, l]) => <SelectItem key={v} value={v} className="text-[12.5px]">{l}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          {measure !== 'count' && (
            <Field label="Of">
              <PropertySelect value={search.property} onChange={(v) => set({ property: v })} properties={measure === 'unique' ? properties : properties.filter((p) => NUMERIC.has(p.type))} empty={measure === 'unique' ? 'people' : 'choose'} allowEmpty={measure === 'unique'} />
            </Field>
          )}
          <Field label="Group by"><PropertySelect value={search.group} onChange={(v) => set({ group: v })} properties={properties} empty="nothing" allowEmpty withEventName /></Field>
          <Filters where={search.where ?? []} properties={properties} onChange={(w) => set({ where: w.length ? w : undefined })} />
        </div>
        <ErrorBox error={totals.error ?? series.error} />
        {!ready ? (
          <Panel><Empty title={event ? 'Choose a numeric property' : 'Choose an event'} /></Panel>
        ) : (
          <>
            {!search.group && (
              <StatStrip>
                <Stat label={measure === 'count' ? 'Events' : `${measure} ${search.property ?? 'people'}`} value={ADDITIVE.has(measure) ? compact(totals.data?.rows[0]?.value ?? 0) : fmt(totals.data?.rows[0]?.value)} />
                <Stat label="Interval" value={interval.name.replace('_', ' ')} />
              </StatStrip>
            )}
            <Panel title={`${MEASURES.find(([m]) => m === measure)![1]} of ${event}${search.group ? ` by ${search.group === '$event' ? 'event name' : search.group}` : ''}`} bodyClassName="p-3">
              {series.isLoading ? <Loading /> : <TimeSeries times={times} series={chartSeries} format={(v) => (ADDITIVE.has(measure) ? compact(v) : fmt(v))} area={!search.group} height={240} />}
            </Panel>
            {search.group && (
              <Panel title="Breakdown" bodyClassName="p-1">
                <DataTable
                  rows={(totals.data?.rows ?? []).map((r, i) => ({ ...r, i }))}
                  rowKey={(r) => String(r.group)}
                  columns={[
                    { key: 'g', header: search.group === '$event' ? 'Event' : search.group, cell: (r) => <span className="num inline-flex items-center gap-2"><span className="size-2 rounded-[2px]" style={{ background: seriesColor(r.i) }} />{r.group ?? '(not set)'}</span> },
                    { key: 'v', header: 'Value', align: 'right', cell: (r) => fmt(r.value), sort: (r) => r.value ?? 0 },
                  ]}
                />
              </Panel>
            )}
          </>
        )}
      </div>
    </>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[11px] text-faint">{label}</span>
      {children}
    </div>
  )
}

function PropertySelect({ value, onChange, properties, empty, allowEmpty, withEventName }: { value?: string; onChange: (v: string | undefined) => void; properties: Property[]; empty: string; allowEmpty?: boolean; withEventName?: boolean }) {
  return (
    <Select value={value || NONE} onValueChange={(v) => onChange(v === NONE ? undefined : v)}>
      <SelectTrigger size="sm" className="num h-7 w-40 rounded-md text-[12px]" aria-label={empty}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE} disabled={!allowEmpty} className="text-[12.5px]">{empty}</SelectItem>
        {withEventName && <SelectItem value="$event" className="text-[12.5px]">event name</SelectItem>}
        {properties.length > 0 && (
          <SelectGroup>
            <SelectLabel className="text-[11px]">Properties</SelectLabel>
            {properties.map((p) => <SelectItem key={p.key} value={p.key} className="num text-[12px]">{p.key}</SelectItem>)}
          </SelectGroup>
        )}
      </SelectContent>
    </Select>
  )
}

function Filters({ where, properties, onChange }: { where: string[]; properties: Property[]; onChange: (w: string[]) => void }) {
  const [draft, setDraft] = useState('')
  const valid = /^[^:]+:/.test(draft)
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[11px] text-faint">Where</span>
      <div className="flex flex-wrap items-center gap-1">
        {where.map((w, i) => (
          <span key={`${w}${i}`} className="num inline-flex h-7 items-center gap-1 rounded-md border bg-accent pr-1 pl-2 text-[12px] text-accent-foreground">
            {w}
            <button type="button" aria-label={`Remove filter ${w}`} onClick={() => onChange(where.filter((_, j) => j !== i))} className="grid size-5 place-items-center rounded-[3px] hover:bg-primary/15"><X className="size-3" /></button>
          </span>
        ))}
        <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); if (valid) { onChange([...where, draft.trim()]); setDraft('') } }}>
          <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="key:value" list="filter-keys" aria-label="Add a filter" className="num h-7 w-32 rounded-md text-[12px]" />
          <datalist id="filter-keys">{properties.map((p) => <option key={p.key} value={`${p.key}:`} />)}</datalist>
          <Button type="submit" variant="outline" size="icon" className="size-7 rounded-md" disabled={!valid} aria-label="Add filter"><Plus className="size-3.5" /></Button>
        </form>
      </div>
    </div>
  )
}
