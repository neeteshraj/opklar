'use client'

import { Plus, X, Zap } from 'lucide-react'
import { Suspense, useState } from 'react'
import { EventPicker, useEventNames } from '@/components/event-picker'
import { Bar, EmptyState, ErrorNotice, KpiCard, PageHeader, PALETTE, Panel, Segmented } from '@/components/kit'
import { TimeChart } from '@/components/time-chart'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useQueryState } from '@/hooks/use-query-state'
import { useSeries } from '@/hooks/use-series'
import { type Property, useApi } from '@/lib/api'
import { change, compact, fmt } from '@/lib/format'
import { isRange, RANGES, type RangeId } from '@/lib/range'

export default function EventsPage() {
  return (
    <Suspense>
      <Explorer />
    </Suspense>
  )
}

const MEASURES = [
  { value: 'count', label: 'Count of events' },
  { value: 'unique', label: 'Unique' },
  { value: 'sum', label: 'Sum' },
  { value: 'avg', label: 'Average' },
  { value: 'min', label: 'Minimum' },
  { value: 'max', label: 'Maximum' },
  { value: 'p50', label: 'Median (p50)' },
  { value: 'p95', label: '95th percentile' },
  { value: 'p99', label: '99th percentile' },
] as const
const NUMERIC = new Set(['Double', 'Int64', 'UInt64'])
const NONE = '__none__'

function Explorer() {
  const { params, set } = useQueryState()
  const names = useEventNames()
  const event = params.get('event') ?? names.data?.events[0]?.event_name ?? null
  const measure = MEASURES.some((m) => m.value === params.get('measure')) ? params.get('measure')! : 'count'
  const property = params.get('property') ?? ''
  const group = params.get('group') ?? ''
  const where = params.getAll('where')
  const r = params.get('range')
  const range: RangeId = isRange(r) ? r : '24h'
  const props = useApi<{ properties: Property[] }>(event ? '/v1/events/properties' : null, { event_name: event ?? undefined })
  const properties = props.data?.properties ?? []
  const needsProperty = measure !== 'count' && measure !== 'unique'
  const ready = !!event && (!needsProperty || !!property)
  const s = useSeries({ event, measure, property, group, where, range }, { enabled: ready })

  const label =
    measure === 'count' ? 'Events' : measure === 'unique' ? `Unique ${property || 'people'}` : `${MEASURES.find((m) => m.value === measure)!.label} of ${property}`

  if (names.data && names.data.events.length === 0) {
    return (
      <>
        <PageHeader title="Events" />
        <Panel>
          <EmptyState icon={<Zap className="size-5" />} title="No events yet">
            Send events to the ingestion API and they appear here within a second.
          </EmptyState>
        </Panel>
      </>
    )
  }

  return (
    <>
      <PageHeader title="Events" description="Count, measure and split any event you send.">
        <Segmented label="Time range" value={range} onChange={(v) => set({ range: v })} options={Object.entries(RANGES).map(([value, v]) => ({ value: value as RangeId, label: v.label }))} />
      </PageHeader>

      <Panel className="mb-4 overflow-visible" delay={40}>
        <div className="flex flex-wrap items-end gap-3 p-4">
          <Field label="Event">
            <EventPicker label="Event" value={event} onChange={(v) => set({ event: v, property: null, group: null, where: null })} className="w-64" />
          </Field>
          <Field label="Measure">
            <Select value={measure} onValueChange={(v) => set({ measure: v, property: v === 'count' ? null : property })}>
              <SelectTrigger className="h-9 w-44 rounded-[10px] bg-card" aria-label="Measure">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MEASURES.map((m) => (
                  <SelectItem key={m.value} value={m.value}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {measure !== 'count' && (
            <Field label="Of">
              <PropertySelect
                value={property}
                onChange={(v) => set({ property: v })}
                properties={measure === 'unique' ? properties : properties.filter((p) => NUMERIC.has(p.type))}
                emptyLabel={measure === 'unique' ? 'People' : 'Choose a number'}
                allowEmpty={measure === 'unique'}
              />
            </Field>
          )}
          <Field label="Split by">
            <PropertySelect value={group} onChange={(v) => set({ group: v })} properties={properties} emptyLabel="Nothing" allowEmpty />
          </Field>
          <Filters where={where} properties={properties} onChange={(w) => set({ where: w })} />
        </div>
      </Panel>

      <ErrorNotice error={ready ? s.error : null} />
      {!ready ? (
        <Panel>
          <EmptyState title={event ? 'Choose a number to measure' : 'Choose an event'}>
            {event && `${MEASURES.find((m) => m.value === measure)!.label} needs a numeric property, such as a duration or an amount.`}
          </EmptyState>
        </Panel>
      ) : (
        <div className="grid gap-4">
          {!group && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <KpiCard label={label} value={s.value} format={measure === 'count' || measure === 'unique' ? compact : fmt} delta={change(s.value ?? 0, s.previousValue ?? 0)} spark={s.spark} loading={s.loading} />
              <KpiCard label="Previous period" value={s.previousValue} format={measure === 'count' || measure === 'unique' ? compact : fmt} loading={s.loading} hint={<span className="text-[11.5px] text-muted-foreground">same length, just before</span>} delay={40} />
            </div>
          )}
          <Panel title={`${label} per ${s.interval}`} description={group ? `Top ${s.groups.length} values of ${group === '$event' ? 'event name' : group}` : 'The dashed line is the period before.'} delay={80}>
            <div className="px-2 pb-3">
              {s.loading ? (
                <Skeleton className="mx-3 mb-2 h-[300px]" />
              ) : (
                <TimeChart
                  height={300}
                  data={s.data}
                  interval={s.interval}
                  previousKey={group ? undefined : 'previous'}
                  connectGaps={measure !== 'count' && measure !== 'unique' && measure !== 'sum'}
                  series={s.groups.map((g, i) => ({ key: g.key, label: g.label, color: PALETTE[i % PALETTE.length]! }))}
                />
              )}
            </div>
          </Panel>
          {group && <Breakdown groups={s.groups} label={label} additive={measure === 'count' || measure === 'unique' || measure === 'sum'} />}
        </div>
      )}
    </>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[11.5px] font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}

function PropertySelect({
  value,
  onChange,
  properties,
  emptyLabel,
  allowEmpty,
}: {
  value: string
  onChange: (v: string | null) => void
  properties: Property[]
  emptyLabel: string
  allowEmpty?: boolean
}) {
  return (
    <Select value={value || NONE} onValueChange={(v) => onChange(v === NONE ? null : v)}>
      <SelectTrigger className="h-9 w-44 rounded-[10px] bg-card" aria-label={emptyLabel}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE} disabled={!allowEmpty}>
          {emptyLabel}
        </SelectItem>
        {allowEmpty && emptyLabel === 'Nothing' && <SelectItem value="$event">Event name</SelectItem>}
        {properties.length > 0 && (
          <SelectGroup>
            <SelectLabel>Properties</SelectLabel>
            {properties.map((p) => (
              <SelectItem key={p.key} value={p.key}>
                <span className="font-mono text-[12.5px]">{p.key}</span>
                <span className="ml-auto pl-3 text-[11px] text-muted-foreground">{p.type.replace('Int64', 'integer').replace('Double', 'number').toLowerCase()}</span>
              </SelectItem>
            ))}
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
    <div className="flex flex-col gap-1.5">
      <span className="text-[11.5px] font-medium text-muted-foreground">Where</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {where.map((w, i) => (
          <span key={`${w}-${i}`} className="inline-flex h-9 items-center gap-1 rounded-[10px] bg-accent pr-1 pl-3 font-mono text-[12px] text-accent-foreground">
            {w}
            <button
              type="button"
              aria-label={`Remove filter ${w}`}
              onClick={() => onChange(where.filter((_, j) => j !== i))}
              className="grid size-6 place-items-center rounded-md outline-none hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3.5" />
            </button>
          </span>
        ))}
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault()
            if (!valid) return
            onChange([...where, draft.trim()])
            setDraft('')
          }}
        >
          <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="property:value" list="filter-keys" aria-label="Add a filter" className="h-9 w-40 rounded-[10px] bg-card font-mono text-[12.5px]" />
          <datalist id="filter-keys">
            {properties.map((p) => (
              <option key={p.key} value={`${p.key}:`} />
            ))}
          </datalist>
          <Button type="submit" variant="outline" size="icon" className="size-9 rounded-[10px]" disabled={!valid} aria-label="Add filter">
            <Plus />
          </Button>
        </form>
      </div>
    </div>
  )
}

function Breakdown({ groups, label, additive }: { groups: { key: string; label: string; total: number | null }[]; label: string; additive: boolean }) {
  const max = Math.max(1, ...groups.map((g) => Math.abs(g.total ?? 0)))
  const sum = groups.reduce((s, g) => s + (g.total ?? 0), 0)
  return (
    <Panel title="Breakdown" description={`${label} for each value, over the whole range`} delay={120}>
      <ul className="flex flex-col px-3 pb-4">
        {groups.map((g, i) => (
          <li key={g.key} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 gap-y-1.5 rounded-lg px-2 py-2.5">
            <span className="flex min-w-0 items-center gap-2 text-[13px]">
              <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: PALETTE[i % PALETTE.length] }} />
              <span className={g.label === '(not set)' ? 'text-muted-foreground' : 'truncate font-mono'}>{g.label}</span>
            </span>
            <span className="text-right text-[13px] font-semibold tabular">{fmt(g.total)}</span>
            <span className="w-12 text-right text-[11.5px] text-muted-foreground tabular">{/* A share of the total only means something when values add up. */}
              {additive && sum ? `${Math.round(((g.total ?? 0) / sum) * 100)}%` : ''}</span>
            <Bar className="col-span-3" value={Math.abs(g.total ?? 0) / max} color={PALETTE[i % PALETTE.length]} />
          </li>
        ))}
      </ul>
    </Panel>
  )
}
