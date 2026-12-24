// The fields that define a query, for each source: a metric, a trace measure, or a count of logs. Used by
// dashboard panels and alert rules, which hold the same queries.
import { Command as Primitive } from 'cmdk'
import { type ReactNode, useEffect, useId, useState } from 'react'
import { ChevronDown, ChevronsUpDown, Plus } from '@/components/icons'
import { Chip, Field, WhereChips } from '@/components/kit'
import { AGGREGATIONS, AREAS, areaOf, nameNow, unitInWords } from '@/components/metric-words'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Command, CommandEmpty, CommandGroup, CommandItem, CommandList } from '@/components/ui/command'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { FIELD, Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  type ExceptionPanelQuery,
  type VitalsPanelQuery,
  type UptimePanelQuery,
  type ProfilesPanelQuery,
  type ReplaysPanelQuery,
  type LogFacets,
  type LogPanelQuery,
  type MetricInfo,
  type MetricKeys,
  type MetricPanelQuery,
  type PanelQuery,
  type ServiceSummary,
  type TracePanelQuery,
  useApi,
} from '@/lib/api'
import { isShare } from '@/lib/query'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

export const SOURCES: { value: PanelQuery['source']; label: string }[] = [
  { value: 'metrics', label: 'Metrics' },
  { value: 'traces', label: 'Traces' },
  { value: 'logs', label: 'Logs' },
  { value: 'exceptions', label: 'Exceptions' },
  { value: 'vitals', label: 'Web vitals' },
  { value: 'profiles', label: 'Profiles' },
  { value: 'uptime', label: 'Uptime' },
  { value: 'replays', label: 'Replays' },
]
/** What a panel starts with when its source is picked. */
export const START: Record<PanelQuery['source'], PanelQuery> = {
  metrics: { source: 'metrics', metric: '' },
  traces: { source: 'traces', measure: 'p95', group_by: 'service' },
  logs: { source: 'logs', measure: 'count', group_by: 'level' },
  exceptions: { source: 'exceptions', measure: 'count', group_by: 'type' },
  vitals: { source: 'vitals', metric: 'LCP', stat: 'p75' },
  profiles: { source: 'profiles', service: '', type: 'cpu', measure: 'total_share' },
  uptime: { source: 'uptime', measure: 'duration_ms', stat: 'p95', group_by: 'check' },
  replays: { source: 'replays', measure: 'clicks', group_by: 'kind' },
}

/** Whether a query is complete enough to run: a metric needs its name and aggregation. */
export const isReady = (q: PanelQuery) => (q.source === 'profiles' ? !!q.service : q.source !== 'metrics' || (!!q.metric && !!q.agg))

/**
 * The source, then that source's fields, in the order one thinks: what to look at, how to count it, split by what, only
 * for whom. Two fields stand side by side where the form is wide enough. Switching source starts from `start`.
 */
export function QueryEditor({
  query,
  range,
  onChange,
  start = START,
}: { query: PanelQuery; range: { from: number; to: number }; onChange: (q: PanelQuery) => void; start?: Record<PanelQuery['source'], PanelQuery> }) {
  const source = <Choice label="Source" value={query.source} onChange={(source) => onChange(start[source])} options={SOURCES.map((s) => [s.value, s.label])} />
  const props = { range, source }
  return (
    <div className="@container">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-3 gap-y-5 @sm:grid-cols-2">
        {query.source === 'metrics' && <MetricFields query={query} onChange={onChange} {...props} />}
        {query.source === 'traces' && <TraceFields query={query} onChange={onChange} {...props} />}
        {query.source === 'logs' && <LogFields query={query} onChange={onChange} {...props} />}
        {query.source === 'exceptions' && <ExceptionFields query={query} onChange={onChange} {...props} />}
        {query.source === 'vitals' && <VitalsFields query={query} onChange={onChange} {...props} />}
        {query.source === 'profiles' && <ProfileFields query={query} onChange={onChange} {...props} />}
        {query.source === 'uptime' && <UptimeFields query={query} onChange={onChange} {...props} />}
        {query.source === 'replays' && <ReplaysFields query={query} onChange={onChange} {...props} />}
      </div>
    </div>
  )
}

/** Why there is nothing to choose from: the answer failed or is on its way, or there is none. */
export const whyEmpty = ({ error, isLoading }: { error: unknown; isLoading: boolean }, none = 'Nothing in this time range') => (error ? 'Could not be loaded' : isLoading ? 'Loading' : none)

type FieldsProps<Q> = { query: Q; range: { from: number; to: number }; onChange: (q: Q) => void; source: ReactNode }
// "None" is a choice like any other; the query leaves the field out.
const orNone = <T extends string>(v: T | '') => (v === '' ? undefined : v)
const listed = (v: string[]) => (v.length ? v : undefined)

const What = ({ children }: { children: ReactNode }) => <Field label="What to look at" className="@sm:col-span-2">{children}</Field>
const How = ({ children }: { children: ReactNode }) => <Field label="How to count it">{children}</Field>
const Split = ({ children }: { children: ReactNode }) => <Field label="Split by">{children}</Field>
const Only = ({ children }: { children: ReactNode }) => <Field label="Only for" className="@sm:col-span-2"><div className="grid grid-cols-[minmax(0,1fr)] gap-x-3 gap-y-2 @sm:grid-cols-2">{children}</div></Field>
const Wide = ({ children }: { children: ReactNode }) => <div className="@sm:col-span-2">{children}</div>

function MetricFields({ query: q, range, onChange, source }: FieldsProps<MetricPanelQuery>) {
  const catalog = useApi<{ metrics: MetricInfo[] }>('/v1/metrics')
  const metrics = catalog.data?.metrics ?? []
  const groups = AREAS.map((area) => ({ heading: area, items: metrics.filter((m) => areaOf(m.metric) === area).map((m) => ({ value: m.metric, note: unitInWords(m.unit) })) }))
  const first = groups.find((g) => g.items.length)?.items[0]!.value
  const info = metrics.find((m) => m.metric === nameNow(q.metric))
  const attributes = useApi<MetricKeys>(q.metric ? `/v1/metrics/${encodeURIComponent(q.metric)}/attributes` : null, { from: iso(range.from), to: iso(range.to) })
  const keys = attributes.data?.keys ?? []
  // A new panel opens on the first metric, and a metric starts on its default aggregation, so the preview has something to show.
  useEffect(() => {
    if (!q.metric && first) onChange({ ...q, metric: first })
    else if (info && !(q.agg && info.aggregations.includes(q.agg))) onChange({ ...q, agg: info.aggregations[0] })
  }, [first, info, q.metric, q.agg])
  return (
    <>
      <What>
        {source}
        <Finder
          placeholder="Find a metric"
          groups={groups}
          chosen={nameNow(q.metric)}
          onPick={(metric) => onChange({ source: 'metrics', metric })}
        >
          <Opener label="Metric" empty={!q.metric}>{nameNow(q.metric) || whyEmpty(catalog, 'No metrics yet')}</Opener>
        </Finder>
      </What>
      <How><Choice label="Aggregation" value={q.agg ?? ''} onChange={(agg) => onChange({ ...q, agg })} options={(info?.aggregations ?? []).map((a) => [a, [AGGREGATIONS[a]?.label ?? a, AGGREGATIONS[a]?.hint].filter(Boolean).join(', ')])} /></How>
      <Split><MultiPick label="Group by" all="Nothing" max={4} empty={whyEmpty(attributes)} options={keys.map((k) => k.key)} value={q.group_by ?? []} onChange={(g) => onChange({ ...q, group_by: listed(g) })} /></Split>
      <Field label="Only for" className="@sm:col-span-2">
        <div className="flex flex-wrap gap-2"><MetricWhere keys={keys} where={q.where ?? []} onChange={(w) => onChange({ ...q, where: listed(w) })} /></div>
      </Field>
    </>
  )
}

function TraceFields({ query: q, range, onChange, source }: FieldsProps<TracePanelQuery>) {
  const services = useApi<{ services: ServiceSummary[] }>('/v1/services', { from: iso(range.from), to: iso(range.to) })
  return (
    <>
      <What>{source}</What>
      <How>
        <Choice
          label="Measure"
          value={q.measure}
          onChange={(measure) => onChange({ ...q, measure })}
          options={[['rate', 'Requests a second'], ['errors', 'Failed requests a second'], ['error_rate', 'Error rate'], ['p50', 'p50, half are faster'], ['p95', 'p95, 1 in 20 is slower'], ['p99', 'p99, 1 in 100 is slower']]}
        />
      </How>
      <Split><Choice label="Group by" value={q.group_by ?? ''} onChange={(g) => onChange({ ...q, group_by: orNone(g) })} options={[['', 'Nothing'], ['service', 'Service'], ['operation', 'Operation']]} /></Split>
      <Only>
        <MultiPick label="Services" all="Every service" empty={whyEmpty(services)} options={(services.data?.services ?? []).map((s) => s.service)} value={q.service ?? []} onChange={(service) => onChange({ ...q, service: listed(service) })} />
        <Input value={q.operation ?? ''} onChange={(e) => onChange({ ...q, operation: e.target.value || undefined })} placeholder="Operation: POST /checkout" aria-label="Operation" />
        <Wide><Choice label="Spans" value={q.kind ?? 'entry'} onChange={(kind) => onChange({ ...q, kind: kind === 'entry' ? undefined : kind })} options={[['entry', 'Requests a service received'], ['all', 'All spans, also the calls it makes']]} /></Wide>
        <Wide><WhereChips where={q.where ?? []} onChange={(w) => onChange({ ...q, where: listed(w) })} /></Wide>
      </Only>
    </>
  )
}

const COUNTED: [value: 'count' | 'rate', label: string][] = [['count', 'How many'], ['rate', 'How many a second']]

function LogFields({ query: q, range, onChange, source }: FieldsProps<LogPanelQuery>) {
  const facets = useApi<LogFacets>('/v1/logs/facets', { from: iso(range.from), to: iso(range.to) })
  return (
    <>
      <What>{source}</What>
      <How><Choice label="Measure" value={q.measure} onChange={(measure) => onChange({ ...q, measure })} options={COUNTED} /></How>
      <Split><Choice label="Group by" value={q.group_by ?? ''} onChange={(g) => onChange({ ...q, group_by: orNone(g) })} options={[['', 'Nothing'], ['level', 'Level'], ['service', 'Service']]} /></Split>
      <Only>
        <MultiPick label="Levels" all="Every level" options={['fatal', 'error', 'warn', 'info', 'debug', 'trace']} value={q.level ?? []} onChange={(level) => onChange({ ...q, level: listed(level) })} />
        <MultiPick label="Services" all="Every service" empty={whyEmpty(facets)} options={(facets.data?.services ?? []).map((s) => s.value)} value={q.service ?? []} onChange={(service) => onChange({ ...q, service: listed(service) })} />
        <Wide><Written label="Log text" placeholder="Lines that contain this text" value={q.q} onCommit={(text) => onChange({ ...q, q: text })} /></Wide>
        <Wide><WhereChips where={q.where ?? []} onChange={(w) => onChange({ ...q, where: listed(w) })} /></Wide>
      </Only>
    </>
  )
}

function ExceptionFields({ query: q, range, onChange, source }: FieldsProps<ExceptionPanelQuery>) {
  const services = useApi<{ services: ServiceSummary[] }>('/v1/services', { from: iso(range.from), to: iso(range.to) })
  return (
    <>
      <What>{source}</What>
      <How><Choice label="Measure" value={q.measure} onChange={(measure) => onChange({ ...q, measure })} options={COUNTED} /></How>
      <Split><Choice label="Group by" value={q.group_by ?? ''} onChange={(g) => onChange({ ...q, group_by: orNone(g) })} options={[['', 'Nothing'], ['type', 'Type'], ['service', 'Service'], ['group', 'Group']]} /></Split>
      <Only>
        <MultiPick label="Services" all="Every service" empty={whyEmpty(services)} options={(services.data?.services ?? []).map((s) => s.service)} value={q.service ?? []} onChange={(service) => onChange({ ...q, service: listed(service) })} />
        <Written label="Exception type" placeholder="Type: TimeoutError" value={q.type} onCommit={(type) => onChange({ ...q, type })} />
        {q.fingerprint && <Wide><span className="text-muted-foreground">One group, <code className="font-mono text-xs">{q.fingerprint.slice(0, 8)}</code></span></Wide>}
        <Wide>
          <label className="flex w-fit cursor-pointer items-start gap-2.5 pt-1">
            <Checkbox className="mt-px" checked={!!q.origin} onCheckedChange={(on) => onChange({ ...q, origin: on ? true : undefined })} />
            <span>Only where they started<span className="block text-sm text-pretty text-muted-foreground">Leaves out the same failure recorded again by each caller it passed through.</span></span>
          </label>
        </Wide>
      </Only>
    </>
  )
}

function VitalsFields({ query: q, range, onChange, source }: FieldsProps<VitalsPanelQuery>) {
  // The pages that report, to pick from.
  const pages = useApi<{ pages: { page: string }[] }>('/v1/web-vitals', { from: iso(range.from), to: iso(range.to) })
  return (
    <>
      <What>
        {source}
        <Choice
          label="Metric"
          value={q.metric}
          onChange={(metric) => onChange({ ...q, metric })}
          options={[['LCP', 'LCP, until the largest part is drawn'], ['INP', 'INP, until a press is answered'], ['CLS', 'CLS, how much the page jumps about'], ['FCP', 'FCP, until something is drawn'], ['TTFB', 'TTFB, until the first byte arrives']]}
        />
      </What>
      <How><Choice label="Statistic" value={q.stat ?? 'p75'} onChange={(stat) => onChange({ ...q, stat })} options={[['p75', 'p75, 1 in 4 is worse'], ['p90', 'p90, 1 in 10 is worse'], ['p50', 'p50, half are worse'], ['poor_share', 'Share of poor visits']]} /></How>
      <Split><Choice label="Group by" value={q.group_by ?? ''} onChange={(g) => onChange({ ...q, group_by: orNone(g) })} options={[['', 'Nothing'], ['page', 'Page'], ['device', 'Device']]} /></Split>
      <Only>
        <Written label="Page" placeholder="Every page, or /checkout" value={q.page} options={(pages.data?.pages ?? []).map((p) => p.page)} onCommit={(page) => onChange({ ...q, page })} />
        <Choice label="Device" value={q.device ?? ''} onChange={(d) => onChange({ ...q, device: orNone(d) })} options={[['', 'Every device'], ['mobile', 'Mobile'], ['tablet', 'Tablet'], ['desktop', 'Desktop']]} />
      </Only>
    </>
  )
}

function ProfileFields({ query: q, range, onChange, source }: FieldsProps<ProfilesPanelQuery>) {
  // Profiles are kept 15 days: the services and types that sent within that.
  const types = useApi<{ services: { service: string; types: { type: string }[] }[] }>('/v1/profiles/types', { from: iso(Math.max(range.from, range.to - 14 * 86_400_000)), to: iso(range.to) })
  const services = types.data?.services ?? []
  const service = services.find((s) => s.service === q.service)
  const first = services[0]?.service
  useEffect(() => {
    if (!q.service && first) onChange({ ...q, service: first })
  }, [first, q.service])
  return (
    <>
      <What>{source}</What>
      <Field label="Of which service"><Choice label="Service" placeholder={services.length ? 'Choose a service' : whyEmpty(types, 'No profiles yet')} value={q.service} onChange={(service) => onChange({ ...q, service })} options={[...new Set([...services.map((s) => s.service), q.service].filter(Boolean))].map((s) => [s, s])} /></Field>
      <Field label="What it used"><Choice label="Profile type" value={q.type ?? 'cpu'} onChange={(type) => onChange({ ...q, type })} options={[...new Set([q.type ?? 'cpu', ...(service?.types ?? []).map((t) => t.type)])].map((t) => [t, t])} /></Field>
      <Field label="Only for" className="@sm:col-span-2"><Written label="Function" placeholder="The whole service, or a function as the flame graph names it" value={q.function} onCommit={(fn) => onChange({ ...q, function: fn })} /></Field>
      <Field label="How to count it" className="@sm:col-span-2">
        <Choice label="Measure" value={q.function ? (q.measure ?? 'total_share') : 'value'} onChange={(measure) => onChange({ ...q, measure })} options={[['total_share', 'Its share, with what it calls'], ['self_share', 'Its share, on its own'], ['value', 'The amount']]} />
      </Field>
    </>
  )
}

/** Rage and dead clicks, or the share of visits or people that met no error in the page. */
function ReplaysFields(props: FieldsProps<ReplaysPanelQuery>) {
  const { query: q, onChange, source } = props
  return (
    <>
      <What>{source}</What>
      <How>
        <Choice
          label="Measure"
          value={q.measure ?? 'clicks'}
          onChange={(measure) => {
            const next: ReplaysPanelQuery = { source: 'replays', measure }
            // Clicks and shares have nothing in common to keep.
            onChange(isShare(next) === isShare(q) ? { ...q, measure } : isShare(next) ? { ...next, group_by: 'release', min_visits: 20 } : { ...next, group_by: 'kind' })
          }}
          options={[['clicks', 'Rage and dead clicks'], ['sessions', 'Sessions with one of them'], ['error_free', 'Visits free of errors'], ['error_free_people', 'People free of errors']]}
        />
      </How>
      {isShare(q) ? <ShareFields {...props} /> : <ClickFields {...props} />}
    </>
  )
}

/** Whose visits: an app's or a release's, as the page's script tag names them, and how many it takes to judge. */
function ShareFields({ query: q, range, onChange }: FieldsProps<ReplaysPanelQuery>) {
  const releases = useApi<{ releases: { service: string; release: string }[] }>('/v1/replays/releases', { from: iso(range.from), to: iso(range.to) }).data?.releases ?? []
  return (
    <>
      <Split><Choice label="Group by" value={q.group_by ?? ''} onChange={(g) => onChange({ ...q, group_by: orNone(g) })} options={[['', 'Nothing'], ['release', 'Release'], ['service', 'App']]} /></Split>
      <Only>
        <Written label="App" placeholder="Every app, or shop-web" value={q.service?.[0]} options={releases.map((r) => r.service)} onCommit={(app) => onChange({ ...q, service: app ? [app] : undefined })} />
        <Written label="Release" placeholder="Every release, or 1.5.0" value={q.release} options={releases.map((r) => r.release)} onCommit={(release) => onChange({ ...q, release })} />
        <Wide>
          <label className="flex flex-wrap items-center gap-2 pt-1">
            With at least
            <Input type="number" inputMode="numeric" min={1} step={1} value={q.min_visits ?? 1} onChange={(e) => onChange({ ...q, min_visits: Math.max(1, Math.round(e.target.valueAsNumber) || 1) })} className="num h-8 w-20" />
            {q.measure === 'error_free' ? 'visits' : 'people'}
            <span className="basis-full text-sm text-pretty text-muted-foreground">With fewer, one bad visit would decide the figure.</span>
          </label>
        </Wide>
      </Only>
    </>
  )
}

function ClickFields({ query: q, range, onChange }: FieldsProps<ReplaysPanelQuery>) {
  // What people clicked in vain or in anger in this period, to pick from.
  const elements = useApi<{ elements: { target: string; path: string }[] }>('/v1/replays/frustration', { from: iso(range.from), to: iso(range.to) }).data?.elements ?? []
  return (
    <>
      <Split><Choice label="Group by" value={q.group_by ?? ''} onChange={(g) => onChange({ ...q, group_by: orNone(g) })} options={[['', 'Nothing'], ['kind', 'Kind'], ['page', 'Page'], ['element', 'Element']]} /></Split>
      <Only>
        <Wide><Choice label="Clicks" value={q.kind ?? ''} onChange={(kind) => onChange({ ...q, kind: orNone(kind) })} options={[['', 'Rage and dead clicks'], ['rage', 'Rage clicks'], ['dead', 'Dead clicks']]} /></Wide>
        <Written label="Page" placeholder="Every page, or /checkout" value={q.page} options={elements.map((e) => e.path || '/')} onCommit={(page) => onChange({ ...q, page })} />
        <Written label="Element" placeholder="Every element, or button#pay" value={q.element} options={elements.map((e) => e.target)} onCommit={(element) => onChange({ ...q, element })} />
      </Only>
    </>
  )
}

/** Which uptime checks, how long they took or how often they failed, or a browser check's vitals. */
function UptimeFields({ query: q, onChange, source }: FieldsProps<UptimePanelQuery>) {
  const checks = useApi<{ checks: { id: string; name: string; tags?: string[] }[] }>('/v1/uptime').data?.checks ?? []
  const tags = [...new Set(checks.flatMap((c) => c.tags ?? []))].sort()
  // One choice for whose results: every check, one check, or a tag's.
  const scope = q.tag ? `tag:${q.tag}` : q.check?.length === 1 ? `check:${q.check[0]}` : 'all'
  const inBrowser = !['duration_ms', 'failed_share'].includes(q.measure)
  return (
    <>
      <Field label="What to look at" className="@sm:col-span-2" hint={inBrowser && 'Only browser checks measure this.'}>
        {source}
        <Choice
          label="Measure"
          value={q.measure}
          onChange={(measure) => onChange({ ...q, measure })}
          options={[['duration_ms', 'Time taken'], ['failed_share', 'Failed checks'], ['lcp_ms', 'LCP, until the largest part is drawn'], ['ttfb_ms', 'TTFB, until the first byte arrives'], ['load_ms', 'Until the page has loaded'], ['cls', 'CLS, how much the page jumps about']]}
        />
      </Field>
      {q.measure !== 'failed_share' && <How><Choice label="Statistic" value={q.stat ?? 'avg'} onChange={(stat) => onChange({ ...q, stat })} options={[['avg', 'Average'], ['p50', 'p50, half are faster'], ['p95', 'p95, 1 in 20 is slower'], ['max', 'Highest']]} /></How>}
      <Split><Choice label="Group by" value={q.group_by ?? ''} onChange={(g) => onChange({ ...q, group_by: orNone(g) })} options={[['', 'Nothing'], ['check', 'Check'], ['location', 'Place']]} /></Split>
      <Field label="Only for" className="@sm:col-span-2">
        <Choice
          label="Checks"
          value={scope}
          onChange={(v) => onChange({ ...q, check: v.startsWith('check:') ? [v.slice(6)] : undefined, tag: v.startsWith('tag:') ? v.slice(4) : undefined })}
          options={[['all', 'Every check'], ...tags.map((t): [string, string] => [`tag:${t}`, `Those tagged ${t}`]), ...checks.map((c): [string, string] => [`check:${c.id}`, c.name])]}
        />
      </Field>
    </>
  )
}

// The list cannot hold an empty value.
const NONE = ' '
/** One of several, as a field. */
function Choice<T extends string>({ label, value, onChange, options, placeholder }: { label: string; value: T; onChange: (v: T) => void; options: [value: T, label: string][]; placeholder?: string }) {
  return (
    <Select value={value || (options.some(([v]) => v === '') ? NONE : '')} onValueChange={(v) => onChange((v === NONE ? '' : v) as T)}>
      <SelectTrigger className="w-full" aria-label={label}><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>
        {options.map(([v, words]) => <SelectItem key={v} value={v || NONE}>{words}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

/** A button that looks like the field of a Select, for the lists a Select cannot show. */
const Opener = ({ label, empty, children, ...props }: { label: string; empty?: boolean; children: string } & React.ComponentProps<'button'>) => (
  <button type="button" {...props} aria-label={`${label}: ${children}`} className={cn(FIELD, 'flex h-9 w-full min-w-0 items-center justify-between gap-2 pr-2 pl-3 text-left select-none')}>
    <span className={cn('truncate', empty && 'text-faint')}>{children}</span>
    <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
  </button>
)

/** Any number of values, up to `max`; none picked means all. */
function MultiPick({ label, all, empty, options, value, onChange, max = Number.POSITIVE_INFINITY }: { label: string; all: string; empty?: string; options: string[]; value: string[]; onChange: (v: string[]) => void; max?: number }) {
  const shown = [...new Set([...value, ...options])]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Opener label={label}>{value.length ? value.join(', ') : all}</Opener></DropdownMenuTrigger>
      <DropdownMenuContent className="max-h-80 w-(--radix-dropdown-menu-trigger-width) min-w-72">
        {shown.length === 0 && <p className="px-2.5 py-1.5 text-sm text-muted-foreground">{empty}</p>}
        {shown.map((o) => (
          <DropdownMenuCheckboxItem key={o} checked={value.includes(o)} disabled={!value.includes(o) && value.length >= max} onSelect={(e) => e.preventDefault()} onCheckedChange={(on) => onChange(on ? [...value, o] : value.filter((v) => v !== o))}>
            <span className="truncate">{o}</span>
          </DropdownMenuCheckboxItem>
        ))}
        {value.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onChange([])}>{all}</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Free text, with suggestions where there are any, taken on Enter or on leaving the field; empty means any. */
function Written({ label, placeholder, value, options = [], onCommit }: { label: string; placeholder: string; value?: string; options?: string[]; onCommit: (v: string | undefined) => void }) {
  const [text, setText] = useState(value ?? '')
  const id = useId()
  const commit = () => onCommit(text.trim() || undefined)
  return (
    <span>
      <Input value={text} list={options.length ? id : undefined} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} placeholder={placeholder} aria-label={label} />
      <datalist id={id}>{[...new Set(options.filter(Boolean))].map((o) => <option key={o} value={o} />)}</datalist>
    </span>
  )
}

/** A long list that opens under a button, with a field to find something in it. With `typed`, what was written can be taken as it is. */
function Finder({ children, placeholder, groups, chosen, typed, onPick }: { children: ReactNode; placeholder: string; groups: { heading: string; items: { value: string; label?: string; note?: string }[] }[]; chosen?: string; typed?: (text: string) => boolean; onPick: (value: string) => void }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const pick = (value: string) => {
    onPick(value)
    setOpen(false)
    setText('')
  }
  return (
    // Modal: in a dialog the list could not be scrolled otherwise.
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-80 gap-0 p-1.5">
        <Command loop defaultValue={chosen}>
          <Primitive.Input value={text} onValueChange={setText} placeholder={placeholder} aria-label={placeholder} className={cn(FIELD, 'mb-1.5 h-8 px-3 text-sm')} />
          <CommandList className="p-0">
            <CommandEmpty className="py-5 text-sm">Nothing by that name</CommandEmpty>
            {groups.map((g) => g.items.length > 0 && (
              <CommandGroup key={g.heading} heading={g.heading} className="**:[[cmdk-group-heading]]:px-2.5">
                {g.items.map((o) => (
                  <CommandItem key={o.value} value={o.value} onSelect={() => pick(o.value)} aria-checked={o.value === chosen} className="min-h-8 px-2.5 text-sm aria-checked:font-semibold">
                    <span className="min-w-0 flex-1 truncate">{o.label ?? o.value}</span>
                    {o.note && <span className="text-xs font-normal text-muted-foreground">{o.note}</span>}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
            {typed?.(text.trim()) && <CommandItem forceMount value={`= ${text}`} onSelect={() => pick(text.trim())} className="min-h-8 px-2.5 text-sm">Only {text.trim()}</CommandItem>}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

const keyOf = (filter: string) => filter.slice(0, filter.indexOf(':'))
/** Which of a metric's lines to look at, as attribute and value, found among those it has or written as key:value. */
export function MetricWhere({ keys, where, onChange }: { keys: MetricKeys['keys']; where: string[]; onChange: (where: string[]) => void }) {
  return (
    <>
      {where.map((w) => (
        <Chip key={w} label={`Remove the filter ${w}`} onRemove={() => onChange(where.filter((x) => x !== w))}>
          <span className="text-muted-foreground">{keyOf(w)}</span> {w.slice(keyOf(w).length + 1)}
        </Chip>
      ))}
      <Finder
        placeholder="Find a value, or write key:value"
        groups={keys.map((k) => ({ heading: k.key, items: k.values.map((v) => ({ value: `${k.key}:${v}`, label: v })) }))}
        typed={(text) => /^[^:]+:./.test(text) && !keys.some((k) => k.values.some((v) => `${k.key}:${v}` === text))}
        // All filters hold at once, so an attribute has one value: a second one takes the place of the first.
        onPick={(w) => onChange([...where.filter((x) => keyOf(x) !== keyOf(w)), w])}
      >
        <Button variant="outline" size="sm"><Plus /> Filter</Button>
      </Finder>
    </>
  )
}

/** How a metric's values become one line, as a pill in a row of filters. */
export function AggregationPick({ options, value = '', onChange }: { options: string[]; value?: string; onChange: (agg: string) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm">
          <span className="text-muted-foreground">Show</span>
          {AGGREGATIONS[value]?.label ?? value}
          <ChevronDown className="size-3 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-60">
        {options.map((a) => (
          <DropdownMenuCheckboxItem key={a} checked={a === value} onSelect={() => onChange(a)}>
            <span className="flex-1">{AGGREGATIONS[a]?.label ?? a}</span>
            <span className="text-xs text-muted-foreground">{AGGREGATIONS[a]?.hint}</span>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
