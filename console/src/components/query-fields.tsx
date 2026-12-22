// The fields that define a query, for each source: a metric, a trace measure, or a count of logs. Used by
// dashboard panels and alert rules, which hold the same queries.
import { ChevronDown } from '@/components/icons'
import { type ReactNode, useEffect, useId, useState } from 'react'
import { Segmented, WhereChips } from '@/components/kit'
import { GroupBy } from '@/components/metric-chart'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  isShare,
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
  type TraceMeasure,
  type TracePanelQuery,
  useApi,
} from '@/lib/api'
import { iso } from '@/lib/time'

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

/** The source switch and that source's fields. Switching source starts from `start`. */
export function QueryEditor({
  query,
  range,
  onChange,
  start = START,
}: { query: PanelQuery; range: { from: number; to: number }; onChange: (q: PanelQuery) => void; start?: Record<PanelQuery['source'], PanelQuery> }) {
  return (
    <>
      <Field label="Source">
        <Segmented label="Source" value={query.source} onChange={(source) => onChange(start[source])} options={SOURCES} />
      </Field>
      {query.source === 'metrics' && <MetricFields query={query} range={range} onChange={onChange} />}
      {query.source === 'traces' && <TraceFields query={query} range={range} onChange={onChange} />}
      {query.source === 'logs' && <LogFields query={query} range={range} onChange={onChange} />}
      {query.source === 'exceptions' && <ExceptionFields query={query} range={range} onChange={onChange} />}
      {query.source === 'vitals' && <VitalsFields query={query} range={range} onChange={onChange} />}
      {query.source === 'profiles' && <ProfileFields query={query} range={range} onChange={onChange} />}
      {query.source === 'uptime' && <UptimeFields query={query} range={range} onChange={onChange} />}
      {query.source === 'replays' && <ReplaysFields query={query} range={range} onChange={onChange} />}
    </>
  )
}

type FieldsProps<Q> = { query: Q; range: { from: number; to: number }; onChange: (q: Q) => void }
// Segmented controls need a value for "none"; the query leaves the field out.
const orNone = <T extends string>(v: T | '') => (v === '' ? undefined : v)

function MetricFields({ query: q, range, onChange }: FieldsProps<MetricPanelQuery>) {
  const catalog = useApi<{ metrics: MetricInfo[] }>('/v1/metrics')
  const info = catalog.data?.metrics.find((m) => m.metric === q.metric)
  const keys = useApi<MetricKeys>(q.metric ? `/v1/metrics/${encodeURIComponent(q.metric)}/attributes` : null, { from: iso(range.from), to: iso(range.to) })
  // A new panel opens on the first metric, and a metric starts on its default aggregation, so the preview has something to show.
  useEffect(() => {
    if (!q.metric && catalog.data?.metrics[0]) onChange({ ...q, metric: catalog.data.metrics[0].metric })
    else if (info && !(q.agg && info.aggregations.includes(q.agg))) onChange({ ...q, agg: info.aggregations[0] })
  }, [catalog.data, info, q.metric, q.agg])
  return (
    <>
      <Field label="Metric">
        <Select value={q.metric} onValueChange={(metric) => onChange({ source: 'metrics', metric })}>
          <SelectTrigger className="num h-8 w-full rounded-md text-[12.5px]" aria-label="Metric">
            <SelectValue placeholder={catalog.isLoading ? 'Loading…' : 'No metrics yet'} />
          </SelectTrigger>
          <SelectContent>
            {(catalog.data?.metrics ?? []).map((m) => (
              <SelectItem key={m.metric} value={m.metric} className="num text-[12.5px]">
                {m.metric}
                <span className="ml-2 font-sans text-[11px] text-faint">{m.kind}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {info && (
        <div className="flex flex-wrap items-center gap-2">
          <Segmented label="Aggregation" value={q.agg ?? ''} onChange={(agg) => onChange({ ...q, agg })} options={info.aggregations.map((a) => ({ value: a, label: a }))} />
          <GroupBy keys={keys.data?.keys ?? []} value={q.group_by ?? []} onChange={(g) => onChange({ ...q, group_by: g.length ? g : undefined })} />
          <WhereChips where={q.where ?? []} onChange={(w) => onChange({ ...q, where: w.length ? w : undefined })} />
        </div>
      )}
    </>
  )
}

const TRACE_MEASURES: { value: TraceMeasure; label: string }[] = [
  { value: 'rate', label: 'Requests/s' },
  { value: 'errors', label: 'Errors/s' },
  { value: 'error_rate', label: 'Error rate' },
  { value: 'p50', label: 'p50' },
  { value: 'p95', label: 'p95' },
  { value: 'p99', label: 'p99' },
]

function TraceFields({ query: q, range, onChange }: FieldsProps<TracePanelQuery>) {
  const services = useApi<{ services: ServiceSummary[] }>('/v1/services', { from: iso(range.from), to: iso(range.to) })
  return (
    <>
      <Field label="Measure">
        <Segmented label="Measure" value={q.measure} onChange={(measure) => onChange({ ...q, measure })} options={TRACE_MEASURES} />
      </Field>
      <div className="flex flex-wrap items-end gap-2">
        <MultiPick label="Services" all="all services" options={(services.data?.services ?? []).map((s) => s.service)} value={q.service ?? []} onChange={(service) => onChange({ ...q, service: service.length ? service : undefined })} />
        <Input
          value={q.operation ?? ''}
          onChange={(e) => onChange({ ...q, operation: e.target.value || undefined })}
          placeholder="Operation, e.g. POST /checkout"
          aria-label="Operation"
          className="num h-8 w-56 rounded-md text-[12px]"
        />
        <Segmented
          label="Group by"
          value={q.group_by ?? ''}
          onChange={(g) => onChange({ ...q, group_by: orNone(g) })}
          options={[
            { value: '', label: 'Together' },
            { value: 'service', label: 'By service' },
            { value: 'operation', label: 'By operation' },
          ]}
        />
        <Segmented
          label="Spans"
          value={q.kind ?? 'entry'}
          onChange={(kind) => onChange({ ...q, kind: kind === 'entry' ? undefined : kind })}
          options={[
            { value: 'entry', label: 'Requests received' },
            { value: 'all', label: 'All spans' },
          ]}
        />
      </div>
      <WhereChips where={q.where ?? []} onChange={(w) => onChange({ ...q, where: w.length ? w : undefined })} />
    </>
  )
}

const LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace']

function LogFields({ query: q, range, onChange }: FieldsProps<LogPanelQuery>) {
  const facets = useApi<LogFacets>('/v1/logs/facets', { from: iso(range.from), to: iso(range.to) })
  const [text, setText] = useState(q.q ?? '')
  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <Segmented
          label="Measure"
          value={q.measure}
          onChange={(measure) => onChange({ ...q, measure })}
          options={[
            { value: 'count', label: 'Count' },
            { value: 'rate', label: 'Per second' },
          ]}
        />
        <MultiPick label="Levels" all="all levels" options={LEVELS} value={q.level ?? []} onChange={(level) => onChange({ ...q, level: level.length ? level : undefined })} />
        <MultiPick label="Services" all="all services" options={(facets.data?.services ?? []).map((s) => s.value)} value={q.service ?? []} onChange={(service) => onChange({ ...q, service: service.length ? service : undefined })} />
        <Segmented
          label="Group by"
          value={q.group_by ?? ''}
          onChange={(g) => onChange({ ...q, group_by: orNone(g) })}
          options={[
            { value: '', label: 'Together' },
            { value: 'level', label: 'By level' },
            { value: 'service', label: 'By service' },
          ]}
        />
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onChange({ ...q, q: text.trim() || undefined })
        }}
      >
        <Input value={text} onChange={(e) => setText(e.target.value)} onBlur={() => onChange({ ...q, q: text.trim() || undefined })} placeholder="Only logs containing this text (Enter to apply)" aria-label="Log text" className="num h-8 rounded-md text-[12px]" />
      </form>
      <WhereChips where={q.where ?? []} onChange={(w) => onChange({ ...q, where: w.length ? w : undefined })} />
    </>
  )
}

function ExceptionFields({ query: q, range, onChange }: FieldsProps<ExceptionPanelQuery>) {
  const services = useApi<{ services: ServiceSummary[] }>('/v1/services', { from: iso(range.from), to: iso(range.to) })
  const [type, setType] = useState(q.type ?? '')
  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <Segmented
          label="Measure"
          value={q.measure}
          onChange={(measure) => onChange({ ...q, measure })}
          options={[
            { value: 'count', label: 'Count' },
            { value: 'rate', label: 'Per second' },
          ]}
        />
        <MultiPick label="Services" all="all services" options={(services.data?.services ?? []).map((s) => s.service)} value={q.service ?? []} onChange={(service) => onChange({ ...q, service: service.length ? service : undefined })} />
        <Input
          value={type}
          onChange={(e) => setType(e.target.value)}
          onBlur={() => onChange({ ...q, type: type.trim() || undefined })}
          onKeyDown={(e) => e.key === 'Enter' && onChange({ ...q, type: type.trim() || undefined })}
          placeholder="Exception type, e.g. TimeoutError"
          aria-label="Exception type"
          className="num h-8 w-56 rounded-md text-[12px]"
        />
        <Segmented
          label="Group by"
          value={q.group_by ?? ''}
          onChange={(g) => onChange({ ...q, group_by: orNone(g) })}
          options={[
            { value: '', label: 'Together' },
            { value: 'type', label: 'By type' },
            { value: 'service', label: 'By service' },
            { value: 'group', label: 'By group' },
          ]}
        />
      </div>
      <label className="flex w-fit cursor-pointer items-center gap-2 text-[12px]" title="Leave out the same failure recorded again by each caller it passed through">
        <Checkbox checked={!!q.origin} onCheckedChange={(on) => onChange({ ...q, origin: on ? true : undefined })} />
        Only where they started
        {q.fingerprint && <span className="num text-faint">· one group ({q.fingerprint.slice(0, 8)}…)</span>}
      </label>
    </>
  )
}

/** Pick any number of values; none picked means all. */
function MultiPick({ label, all, options, value, onChange }: { label: string; all: string; options: string[]; value: string[]; onChange: (v: string[]) => void }) {
  const shown = [...new Set([...value, ...options])]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 max-w-72 gap-1.5 rounded-md text-[12px] font-normal">
          <span className="text-muted-foreground">{label}</span>
          <span className="num truncate">{value.length ? value.join(', ') : all}</span>
          <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-60 overflow-y-auto">
        {shown.length === 0 && <div className="px-2 py-1.5 text-[12px] text-faint">Nothing in this time range</div>}
        {shown.map((o) => (
          <DropdownMenuCheckboxItem
            key={o}
            className="num text-[12px]"
            checked={value.includes(o)}
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={(on) => onChange(on ? [...value, o] : value.filter((v) => v !== o))}
          >
            {o}
          </DropdownMenuCheckboxItem>
        ))}
        {value.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-[12px]" onSelect={() => onChange([])}>
              Clear: {all}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1">
      <span className="text-[11px] font-medium tracking-[0.04em] text-faint uppercase">{label}</span>
      {children}
    </div>
  )
}

function VitalsFields({ query: q, range, onChange }: FieldsProps<VitalsPanelQuery>) {
  // The pages that report, to pick from.
  const pages = useApi<{ pages: { page: string }[] }>('/v1/web-vitals', { from: iso(range.from), to: iso(range.to) })
  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <Segmented label="Metric" value={q.metric} onChange={(metric) => onChange({ ...q, metric })} options={(['LCP', 'INP', 'CLS', 'FCP', 'TTFB'] as const).map((m) => ({ value: m, label: m }))} />
        <Segmented
          label="Statistic"
          value={q.stat ?? 'p75'}
          onChange={(stat) => onChange({ ...q, stat })}
          options={[
            { value: 'p75', label: 'p75' },
            { value: 'p90', label: 'p90' },
            { value: 'p50', label: 'p50' },
            { value: 'poor_share', label: 'Poor visits' },
          ]}
        />
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Suggested label="Page" placeholder="Every page, or one: /checkout" value={q.page} options={(pages.data?.pages ?? []).map((p) => p.page)} onCommit={(page) => onChange({ ...q, page })} />
        <Segmented
          label="Device"
          value={q.device ?? ''}
          onChange={(d) => onChange({ ...q, device: orNone(d) })}
          options={[
            { value: '', label: 'All devices' },
            { value: 'mobile', label: 'Mobile' },
            { value: 'tablet', label: 'Tablet' },
            { value: 'desktop', label: 'Desktop' },
          ]}
        />
        <Segmented
          label="Group by"
          value={q.group_by ?? ''}
          onChange={(g) => onChange({ ...q, group_by: orNone(g) })}
          options={[
            { value: '', label: 'Together' },
            { value: 'page', label: 'By page' },
            { value: 'device', label: 'By device' },
          ]}
        />
      </div>
    </>
  )
}

function ProfileFields({ query: q, range, onChange }: FieldsProps<ProfilesPanelQuery>) {
  // Profiles are kept 15 days: the services and types that sent within that.
  const types = useApi<{ services: { service: string; types: { type: string }[] }[] }>('/v1/profiles/types', { from: iso(Math.max(range.from, range.to - 14 * 86_400_000)), to: iso(range.to) })
  const services = types.data?.services ?? []
  const service = services.find((s) => s.service === q.service)
  const [fn, setFn] = useState(q.function ?? '')
  const commit = () => onChange({ ...q, function: fn.trim() || undefined })
  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <Select value={q.service || undefined} onValueChange={(service) => onChange({ ...q, service })}>
          <SelectTrigger size="sm" className="h-8 w-56 text-[12px]" aria-label="Service">
            <SelectValue placeholder={services.length ? 'Choose a service' : 'No profiles yet'} />
          </SelectTrigger>
          <SelectContent>
            {services.map((s) => (
              <SelectItem key={s.service} value={s.service} className="text-[12.5px]">{s.service}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={q.type ?? 'cpu'} onValueChange={(type) => onChange({ ...q, type })}>
          <SelectTrigger size="sm" className="h-8 w-44 text-[12px]" aria-label="Profile type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[...new Set([q.type ?? 'cpu', ...(service?.types ?? []).map((t) => t.type)])].map((t) => (
              <SelectItem key={t} value={t} className="text-[12.5px]">{t}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Input
          value={fn}
          onChange={(e) => setFn(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && commit()}
          placeholder="A function, as the flame graph names it; or none for the whole service"
          aria-label="Function"
          className="num h-8 w-96 rounded-md text-[12px]"
        />
        <Segmented
          label="Measure"
          value={q.function ? (q.measure ?? 'total_share') : 'value'}
          onChange={(measure) => onChange({ ...q, measure })}
          options={[
            { value: 'total_share', label: 'Share with callees' },
            { value: 'self_share', label: 'Share on its own' },
            { value: 'value', label: 'Amount' },
          ]}
        />
      </div>
    </>
  )
}

/** Rage and dead clicks, or the share of visits or people that met no error in the page. */
function ReplaysFields(props: FieldsProps<ReplaysPanelQuery>) {
  const { query: q, onChange } = props
  return (
    <>
      <Segmented
        label="Measure"
        value={q.measure ?? 'clicks'}
        onChange={(measure) => {
          const next: ReplaysPanelQuery = { source: 'replays', measure }
          // Clicks and shares have nothing in common to keep.
          onChange(isShare(next) === isShare(q) ? { ...q, measure } : isShare(next) ? { ...next, group_by: 'release', min_visits: 20 } : { ...next, group_by: 'kind' })
        }}
        options={[
          { value: 'clicks', label: 'Rage and dead clicks' },
          { value: 'sessions', label: 'Sessions with one' },
          { value: 'error_free', label: 'Visits free of errors' },
          { value: 'error_free_people', label: 'People free of errors' },
        ]}
      />
      {isShare(q) ? <ShareFields {...props} /> : <ClickFields {...props} />}
    </>
  )
}

/** Whose visits: an app's or a release's, as the page's script tag names them, and how many it takes to judge. */
function ShareFields({ query: q, range, onChange }: FieldsProps<ReplaysPanelQuery>) {
  const releases = useApi<{ releases: { service: string; release: string }[] }>('/v1/replays/releases', { from: iso(range.from), to: iso(range.to) }).data?.releases ?? []
  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <Suggested label="App" placeholder="Every app, or one: shop-web" value={q.service?.[0]} options={releases.map((r) => r.service).filter(Boolean)} onCommit={(app) => onChange({ ...q, service: app ? [app] : undefined })} />
        <Suggested label="Release" placeholder="Every release, or one: 1.5.0" value={q.release} options={releases.map((r) => r.release).filter(Boolean)} onCommit={(release) => onChange({ ...q, release })} />
        <Segmented
          label="Group by"
          value={q.group_by ?? ''}
          onChange={(g) => onChange({ ...q, group_by: orNone(g) })}
          options={[
            { value: '', label: 'Together' },
            { value: 'release', label: 'By release' },
            { value: 'service', label: 'By app' },
          ]}
        />
      </div>
      <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
        Only with at least
        <Input type="number" inputMode="numeric" min={1} step={1} value={q.min_visits ?? 1} onChange={(e) => onChange({ ...q, min_visits: Math.max(1, Math.round(e.target.valueAsNumber) || 1) })} className="num h-8 w-20 rounded-md text-[12.5px]" />
        {q.measure === 'error_free' ? 'visits' : 'people'}: with fewer, one bad visit would decide the figure.
      </label>
    </>
  )
}

function ClickFields({ query: q, range, onChange }: FieldsProps<ReplaysPanelQuery>) {
  // What people clicked in vain or in anger in this period, to pick from.
  const elements = useApi<{ elements: { target: string; path: string }[] }>('/v1/replays/frustration', { from: iso(range.from), to: iso(range.to) }).data?.elements ?? []
  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <Segmented
          label="Clicks"
          value={q.kind ?? ''}
          onChange={(kind) => onChange({ ...q, kind: orNone(kind) })}
          options={[
            { value: '', label: 'Rage and dead' },
            { value: 'rage', label: 'Rage clicks' },
            { value: 'dead', label: 'Dead clicks' },
          ]}
        />
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Suggested label="Page" placeholder="Every page, or one: /checkout" value={q.page} options={elements.map((e) => e.path || '/')} onCommit={(page) => onChange({ ...q, page })} />
        <Suggested label="Element" placeholder="Every element, or one: button#pay" value={q.element} options={elements.map((e) => e.target)} onCommit={(element) => onChange({ ...q, element })} />
        <Segmented
          label="Group by"
          value={q.group_by ?? ''}
          onChange={(g) => onChange({ ...q, group_by: orNone(g) })}
          options={[
            { value: '', label: 'Together' },
            { value: 'kind', label: 'By kind' },
            { value: 'page', label: 'By page' },
            { value: 'element', label: 'By element' },
          ]}
        />
      </div>
    </>
  )
}

/** Free text with suggestions, taken on Enter or on leaving the field; empty means any. */
function Suggested({ label, placeholder, value, options, onCommit }: { label: string; placeholder: string; value?: string; options: string[]; onCommit: (v: string | undefined) => void }) {
  const [text, setText] = useState(value ?? '')
  const id = useId()
  const commit = () => onCommit(text.trim() || undefined)
  return (
    <>
      <Input value={text} list={id} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} placeholder={placeholder} aria-label={label} className="num h-8 w-60 rounded-md text-[12px]" />
      <datalist id={id}>
        {[...new Set(options)].map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
    </>
  )
}

/** Which uptime checks, how long they took or how often they failed, or a browser check's vitals. */
function UptimeFields({ query: q, onChange }: FieldsProps<UptimePanelQuery>) {
  const checks = useApi<{ checks: { id: string; name: string; tags?: string[] }[] }>('/v1/uptime').data?.checks ?? []
  const tags = [...new Set(checks.flatMap((c) => c.tags ?? []))].sort()
  // One choice for whose results: every check, one check, or a tag's.
  const scope = q.tag ? `tag:${q.tag}` : q.check?.length === 1 ? `check:${q.check[0]}` : 'all'
  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <Segmented
          label="Measure"
          value={q.measure}
          onChange={(measure) => onChange({ ...q, measure })}
          options={[
            { value: 'duration_ms', label: 'Time taken' },
            { value: 'failed_share', label: 'Failed' },
            { value: 'lcp_ms', label: 'LCP' },
            { value: 'ttfb_ms', label: 'TTFB' },
            { value: 'load_ms', label: 'Load' },
            { value: 'cls', label: 'CLS' },
          ]}
        />
        {q.measure !== 'failed_share' && (
          <Segmented
            label="Statistic"
            value={q.stat ?? 'avg'}
            onChange={(stat) => onChange({ ...q, stat })}
            options={(['avg', 'p50', 'p95', 'max'] as const).map((s) => ({ value: s, label: s }))}
          />
        )}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Select
          value={scope}
          onValueChange={(v) => onChange({ ...q, check: v.startsWith('check:') ? [v.slice(6)] : undefined, tag: v.startsWith('tag:') ? v.slice(4) : undefined })}
        >
          <SelectTrigger size="sm" className="h-8 w-64 text-[12.5px]" aria-label="Checks">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="text-[12.5px]">Every check</SelectItem>
            {tags.map((t) => (
              <SelectItem key={`tag:${t}`} value={`tag:${t}`} className="text-[12.5px]">Tagged {t}</SelectItem>
            ))}
            {checks.map((c) => (
              <SelectItem key={c.id} value={`check:${c.id}`} className="text-[12.5px]">{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Segmented
          label="Group by"
          value={q.group_by ?? ''}
          onChange={(g) => onChange({ ...q, group_by: orNone(g) })}
          options={[
            { value: '', label: 'Together' },
            { value: 'check', label: 'By check' },
            { value: 'location', label: 'By place' },
          ]}
        />
      </div>
      {['lcp_ms', 'ttfb_ms', 'load_ms', 'cls'].includes(q.measure) && <p className="text-[11.5px] text-faint">Measured by browser checks only.</p>}
    </>
  )
}
