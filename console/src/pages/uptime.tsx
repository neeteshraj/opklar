import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { TimeSeries } from '@/components/chart'
import { ArrowLeft, Download, FileUp, Globe, BellRing, Pencil, Play, Plus, Trash2 } from '@/components/icons'
import { download } from '@/lib/dashboard-json'
import { type Column, DataTable, Empty, ErrorBox, Loading, Panel, Segmented, Stat, StatStrip, Switch } from '@/components/kit'
import { Field } from '@/components/query-fields'
import { CodeBlock } from '@/components/setup'
import { PageBar } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { type AlertChannel, api, type Severity, useApi } from '@/lib/api'
import { ago, clock, duration, percent } from '@/lib/format'
import { useCan, useProjectId } from '@/lib/session'
import { cn } from '@/lib/utils'
import { JourneyRecorder } from '@/components/journey-recorder'
import { type ActionResult, ActionResults, type BrowserAction, JourneyEditor, newStep, type Step, type StepResult, StepResults, StepsEditor } from '@/components/api-steps'
import { ChannelRow } from './alerts'

type Spec = {
  name: string
  url: string
  method: 'GET' | 'HEAD'
  interval_seconds: number
  timeout_ms: number
  expect_status: string
  body_contains: string
  follow_redirects: boolean
  /** A multi-step API check: these requests in order instead of one to the URL. */
  steps?: Step[]
  /** A browser check: a real browser loads the page. */
  browser?: { wait_for: string; text_contains: string; max_load_ms: number; actions?: BrowserAction[] } | null
  /** A heartbeat's leeway before a late ping counts as missed. */
  grace_seconds?: number
  /** A DNS check's lookup (dns://name). */
  dns?: { type: DnsType; expect: string; resolver: string } | null
  failures: number
  cert_warn_days: number
  severity: Severity
  channels: AlertChannel[]
  enabled: boolean
  locations: string[]
  quorum: 'any' | 'majority' | 'all'
  /** Labels to filter and pause checks by together. */
  tags?: string[]
}
type DnsType = 'A' | 'AAAA' | 'CNAME' | 'MX' | 'TXT' | 'NS'
type ProbeLocation = { id: string; name: string; created_at: string; last_seen?: string; version?: string }
type Bar = { t: number; n: number; failed: number; avg_ms: number | null }
type Check = Spec & {
  id: string
  state: { status: 'up' | 'down' | 'unknown'; since: string; fails: number; last_at?: string; last_error?: string; acked_at?: string; acked_by?: string; escalated?: boolean }
  uptime: { day: number | null; week: number | null; month: number | null }
  response: { avg_ms: number | null; p95_ms: number | null }
  cert_expires_at: string | null
  bars: Bar[]
}
type Timings = { ttfb_ms: number | null; dom_ms: number | null; load_ms: number | null; lcp_ms: number | null; console_errors: number; failed_requests: number }
type Probe = { ok: boolean; status: number; duration_ms: number; error: string; cert_expires_at?: string | null; steps?: StepResult[]; timings?: Timings | null; screenshot?: string | null; actions?: ActionResult[] }
type Detail = Check & {
  /** A heartbeat's ping token (null for people who cannot edit checks) and last ping, in ms. */
  heartbeat?: { token: string | null; last_ping: number | null }
  recent: (Probe & { at: string; location: string })[]
  by_location: { location: string; at: string; ok: boolean; status: number; duration_ms: number | null; error: string; avg_ms: number | null; n: number; failed: number; fails: number }[]
}

const BLANK: Spec = { name: '', url: 'https://', method: 'GET', interval_seconds: 60, timeout_ms: 10_000, expect_status: '2xx', body_contains: '', follow_redirects: true, failures: 2, cert_warn_days: 14, severity: 'critical', channels: [], enabled: true, locations: ['server'], quorum: 'majority' }
const INTERVALS = [30, 60, 300, 600, 3600]
/** What a check probes, as it reads: "GET https://…", "MX dns://…", "tcp://…". */
const target = (c: Spec) => (c.url.startsWith('heartbeat:') ? 'heartbeat' : c.url.startsWith('tcp:') ? c.url : c.url.startsWith('dns:') ? `${c.dns?.type ?? 'A'} ${c.url}` : `${c.method} ${c.url}`)
const every = (s: number) => (s < 60 ? `${s}s` : s < 3600 ? `${s / 60}m` : s < 86_400 ? `${s / 3600}h` : s % 604_800 === 0 ? `${s / 604_800}w` : `${s / 86_400}d`)
/** How often a heartbeat's job runs: from every 5 minutes to weekly. */
const BEAT_INTERVALS = [300, 900, 3600, 6 * 3600, 86_400, 604_800]
const specOf = ({ id: _, state: _s, uptime: _u, response: _r, cert_expires_at: _c, bars: _b, ...spec }: Check): Spec => spec
/** How long since a time, as a duration whatever the times preference: "4m", "3h 12m", "2d 5h". */
function lasted(iso: string) {
  const m = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000))
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`
}
const certDays = (iso: string | null) => (iso ? Math.floor((Date.parse(iso) - Date.now()) / 86_400_000) : null)

const STATUS_TONE = { up: 'bg-ok', down: 'bg-error', unknown: 'bg-muted-foreground/40' }
function StatusDot({ status }: { status: Check['state']['status'] }) {
  return (
    <span className="relative grid size-2.5 shrink-0 place-items-center" aria-label={status}>
      {status === 'down' && <span className="absolute size-2.5 animate-ping rounded-full bg-error/60" />}
      <span className={cn('size-2.5 rounded-full', STATUS_TONE[status])} />
    </span>
  )
}

function uptimeTone(v: number | null) {
  return v === null ? 'text-faint' : v >= 0.999 ? 'text-ok' : v >= 0.99 ? 'text-foreground' : v >= 0.95 ? 'text-warn' : 'text-error'
}

/** Availability as a row of segments, one per bucket: green all passed, red any failed, grey no probes. */
function Availability({ bars, hours, segments, className }: { bars: Bar[]; hours: number; segments: number; className?: string }) {
  const step = (hours * 3_600_000) / segments
  const start = Date.now() - hours * 3_600_000
  const slots = Array.from({ length: segments }, (_, i) => {
    const from = start + i * step
    // A bar belongs to the slot its bucket starts in; the last slot runs up to now.
    const inside = bars.filter((b) => b.t >= from && (b.t < from + step || i === segments - 1))
    const n = inside.reduce((a, b) => a + b.n, 0)
    const failed = inside.reduce((a, b) => a + b.failed, 0)
    return { from, n, failed }
  })
  return (
    <div className={cn('flex h-6 items-stretch gap-px', className)} role="img" aria-label={`Availability over the last ${hours} hours`}>
      {slots.map((s) => (
        <span
          key={s.from}
          title={`${clock(new Date(s.from).toISOString())}: ${s.n ? `${s.n - s.failed} of ${s.n} passed` : 'no checks'}`}
          className={cn('min-w-0 flex-1 rounded-[2px]', !s.n ? 'bg-muted-foreground/15' : s.failed === 0 ? 'bg-ok/80' : s.failed < s.n ? 'bg-warn/80' : 'bg-error/85')}
        />
      ))}
    </div>
  )
}

function CertTag({ iso, warn }: { iso: string | null; warn: number }) {
  const days = certDays(iso)
  if (days === null) return <span className="text-faint">–</span>
  return <span className={cn('num', days < 0 ? 'text-error' : warn && days <= warn ? 'text-warn' : 'text-muted-foreground')}>{days < 0 ? 'expired' : `${days}d`}</span>
}

// ---------- the list ----------

export function UptimePage() {
  const { data, error, isLoading } = useApi<{ checks: Check[] }>('/v1/uptime', {}, { refetchInterval: 15_000 })
  const canEdit = useCan('alerts:write')
  const navigate = useNavigate()
  const search = useSearch({ from: '/uptime' })
  const [editing, setEditing] = useState<{ id?: string; spec: Spec } | null>(null)
  const queryClient = useQueryClient()
  const all = data?.checks ?? []
  const tags = [...new Set(all.flatMap((c) => c.tags ?? []))].sort((a, b) => a.localeCompare(b))
  const q = (search.q ?? '').trim().toLowerCase()
  // The list as filtered: by a tag, and by name or address.
  const checks = all.filter((c) => (!search.tag || (c.tags ?? []).includes(search.tag)) && (!q || c.name.toLowerCase().includes(q) || c.url.toLowerCase().includes(q)))
  const filter = (change: { q?: string; tag?: string }) => navigate({ to: '/uptime', search: { ...search, ...change }, replace: true })
  const setAll = async (enabled: boolean) => {
    try {
      const { changed } = await api<{ changed: number }>('/v1/uptime/enabled', {}, { method: 'POST', body: { tag: search.tag, enabled } })
      toast.success(`${changed} ${changed === 1 ? 'check' : 'checks'} ${enabled ? 'resumed' : 'paused'}`)
      await queryClient.invalidateQueries({ queryKey: ['/v1/uptime'] })
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  const down = checks.filter((c) => c.state.status === 'down').length
  const known = checks.filter((c) => c.uptime.day !== null)
  const overall = known.length ? known.reduce((a, c) => a + c.uptime.day!, 0) / known.length : null

  const columns: Column<Check>[] = [
    {
      key: 'name',
      header: 'Check',
      cell: (c) => (
        <span className="flex min-w-0 items-center gap-3">
          <StatusDot status={c.enabled ? c.state.status : 'unknown'} />
          <span className="grid min-w-0">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-medium">{c.name}</span>
              {!c.enabled && <span className="text-[11px] text-faint">paused</span>}
              {(c.tags ?? []).map((t) => (
                <span key={t} className="shrink-0 rounded-[4px] bg-secondary px-1.5 text-[11px] text-muted-foreground">{t}</span>
              ))}
            </span>
            <span className="num truncate text-[11.5px] text-faint">{target(c)}</span>
          </span>
        </span>
      ),
      sort: (c) => `${c.state.status === 'down' ? 0 : 1}${c.name}`,
    },
    { key: 'bar', header: 'Last 24 hours', cell: (c) => <Availability bars={c.bars} hours={24} segments={48} className="h-5 w-[min(320px,28vw)]" />, width: '340px' },
    { key: 'day', header: '24h', cell: (c) => <span className={cn('num', uptimeTone(c.uptime.day))}>{percent(c.uptime.day)}</span>, sort: (c) => c.uptime.day ?? -1, align: 'right', width: '80px' },
    { key: 'month', header: '30d', cell: (c) => <span className={cn('num', uptimeTone(c.uptime.month))}>{percent(c.uptime.month)}</span>, sort: (c) => c.uptime.month ?? -1, align: 'right', width: '80px' },
    { key: 'avg', header: 'Response', cell: (c) => <span className="num text-muted-foreground">{duration(c.response.avg_ms)}</span>, sort: (c) => c.response.avg_ms ?? 0, align: 'right', width: '90px' },
    { key: 'cert', header: 'Certificate', cell: (c) => <CertTag iso={c.cert_expires_at} warn={c.cert_warn_days} />, sort: (c) => certDays(c.cert_expires_at) ?? 9999, align: 'right', width: '100px' },
    { key: 'every', header: 'Every', cell: (c) => <span className="num text-muted-foreground">{every(c.interval_seconds)}</span>, align: 'right', width: '70px' },
  ]

  return (
    <>
      <PageBar title="Uptime">
        {canEdit && <Transfer onImported={() => queryClient.invalidateQueries({ queryKey: ['/v1/uptime'] })} />}
        {canEdit && (
          <Button size="sm" className="h-7 gap-1.5" onClick={() => setEditing({ spec: BLANK })}>
            <Plus className="size-3.5" /> New check
          </Button>
        )}
      </PageBar>
      <div className="grid gap-4 p-4">
        <ErrorBox error={error} />
        <StatStrip loading={isLoading}>
          <Stat label="Checks" value={checks.length} hint={checks.length !== all.length ? `of ${all.length}` : undefined} />
          <Stat label="Down now" value={down} tone={down ? 'error' : 'ok'} />
          <Stat label="Up, last 24 hours" value={percent(overall)} tone={overall === null ? undefined : overall >= 0.999 ? 'ok' : overall >= 0.99 ? undefined : 'warn'} />
          <Stat label="Certificates expiring" value={checks.filter((c) => (certDays(c.cert_expires_at) ?? 999) <= Math.max(c.cert_warn_days, 1)).length} />
        </StatStrip>
        {all.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <Input value={search.q ?? ''} onChange={(e) => filter({ q: e.target.value || undefined })} placeholder="Find a check by name or address" aria-label="Find a check" className="h-7 w-64 text-[12.5px]" />
            {tags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Tags">
                {['', ...tags].map((t) => {
                  const on = (search.tag ?? '') === t
                  return (
                    <button key={t || '*'} type="button" aria-pressed={on} onClick={() => filter({ tag: t || undefined })} className={cn('h-7 rounded-full border px-3 text-[12px] text-muted-foreground', on && 'border-primary/60 bg-accent/60 text-foreground')}>
                      {t || 'All'} <span className="num text-faint">{t ? all.filter((c) => (c.tags ?? []).includes(t)).length : all.length}</span>
                    </button>
                  )
                })}
              </div>
            )}
            {canEdit && search.tag && checks.length > 0 && (
              <span className="ml-auto flex items-center gap-2">
                {checks.some((c) => c.enabled) && <Button size="sm" variant="outline" className="h-7" onClick={() => setAll(false)}>Pause all tagged {search.tag}</Button>}
                {checks.some((c) => !c.enabled) && <Button size="sm" variant="outline" className="h-7" onClick={() => setAll(true)}>Resume all tagged {search.tag}</Button>}
              </span>
            )}
          </div>
        )}
        <Panel bodyClassName="p-0">
          {isLoading ? (
            <Loading rows={6} />
          ) : (
            <DataTable
              rows={checks}
              columns={columns}
              rowKey={(c) => c.id}
              onRowClick={(c) => navigate({ to: '/uptime/$id', params: { id: c.id } })}
              empty={
                all.length ? <Empty title="No checks match">Clear the search or choose another tag.</Empty> :
                <Empty icon={<Globe className="size-5" />} title="No uptime checks yet">
                  Oriel probes an address on an interval from this server, records whether it answered and how fast, warns before its TLS certificate expires, and tells your channels when it goes down.
                </Empty>
              }
            />
          )}
        </Panel>
        <StatusPages checks={checks} canEdit={canEdit} />
        <Locations canEdit={canEdit} />
      </div>
      {editing && <CheckDialog id={editing.id} initial={editing.spec} onClose={() => setEditing(null)} />}
    </>
  )
}

// ---------- probe locations ----------

/** A location is alive if its agent was heard from in the last three minutes. */
const alive = (l: ProbeLocation) => !!l.last_seen && Date.now() - Date.parse(l.last_seen) < 3 * 60_000

function Locations({ canEdit }: { canEdit: boolean }) {
  const { data } = useApi<{ locations: ProbeLocation[] }>('/v1/uptime/locations', {}, { refetchInterval: 30_000 })
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [fresh, setFresh] = useState<(ProbeLocation & { token: string }) | null>(null)
  const locations = data?.locations ?? []
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['/v1/uptime/locations'] })
  const command = fresh ? ['docker run -d --restart unless-stopped --name oriel-probe \\', `  -e ORIEL_URL=${location.origin} \\`, `  -e ORIEL_PROBE_TOKEN=${fresh.token} \\`, '  ghcr.io/neeteshraj/oriel node dist/services/probe-agent/main.js'].join('\n') : ''
  return (
    <Panel title="Probe locations" bodyClassName="grid gap-3 p-4">
      <p className="max-w-3xl text-[12.5px] text-muted-foreground">
        Checks run from this server. Add places for them to run from as well (another region, another cloud, your office), so one network&apos;s trouble does not look like an outage. Each location runs a small probe agent that needs to reach this server and the addresses it checks, nothing else.
      </p>
      <ul className="grid gap-1.5">
        <li className="flex items-center gap-3 text-[13px]">
          <span className="size-2 rounded-full bg-ok" />
          <span className="font-medium">This server</span>
          <span className="num text-[12px] text-faint">server</span>
        </li>
        {locations.map((l) => (
          <li key={l.id} className="flex items-center gap-3 text-[13px]">
            <span className={cn('size-2 rounded-full', alive(l) ? 'bg-ok' : 'bg-muted-foreground/40')} />
            <span className="font-medium">{l.name}</span>
            <span className="num text-[12px] text-faint">{l.id}</span>
            <span className="text-[12px] text-muted-foreground">
              {l.last_seen ? `${alive(l) ? 'reporting' : 'silent'} · last heard ${ago(l.last_seen)}` : 'waiting for its agent'}
              {l.version?.includes('+browser') && ' · runs browser checks'}
            </span>
            {canEdit && (
              <Button
                size="icon"
                variant="ghost"
                className="ml-auto size-7 text-faint hover:text-error"
                aria-label={`Remove ${l.name}`}
                onClick={async () => {
                  if (!window.confirm(`Remove ${l.name}? Its agent's token stops working, and checks stop counting it.`)) return
                  await api(`/v1/uptime/locations/${l.id}`, {}, { method: 'DELETE' }).then(refresh, (e: Error) => toast.error(e.message))
                }}
              >
                <Trash2 className="size-3.5" />
              </Button>
            )}
          </li>
        ))}
      </ul>
      {canEdit && (
        <form
          className="flex max-w-md gap-2"
          onSubmit={async (e) => {
            e.preventDefault()
            try {
              setFresh(await api<ProbeLocation & { token: string }>('/v1/uptime/locations', {}, { method: 'POST', body: { name } }))
              setName('')
              await refresh()
            } catch (err) {
              toast.error((err as Error).message)
            }
          }}
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Frankfurt, AWS us-east-1, Office…" maxLength={60} className="h-8 text-[12.5px]" aria-label="New location name" />
          <Button type="submit" size="sm" variant="outline" className="h-8 shrink-0 gap-1.5" disabled={!name.trim()}><Plus className="size-3.5" /> Add location</Button>
        </form>
      )}
      {fresh && (
        <div className="grid gap-2 rounded-lg border border-primary/40 bg-accent/40 p-3">
          <p className="text-[12.5px]">
            <strong>{fresh.name}</strong> is ready. Its token is shown <strong>this once</strong>; run the agent there with it:
          </p>
          <CodeBlock code={command} />
          <p className="text-[12px] text-muted-foreground">Then choose this location in each check that should run there.</p>
          <Button size="sm" variant="ghost" className="h-7 w-fit" onClick={() => setFresh(null)}>Done</Button>
        </div>
      )}
    </Panel>
  )
}

// ---------- public status pages ----------

/** domain: a host name of the user's own serving the page at its root; empty for none. */
type PageSpec = { title: string; slug: string; description: string; components: { check_id: string; name: string }[]; subscriptions: boolean; domain?: string }
type StatusPage = PageSpec & { id: string; subscribers: number }
const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50)

function StatusPages({ checks, canEdit }: { checks: Check[]; canEdit: boolean }) {
  const { data } = useApi<{ pages: StatusPage[]; can_email: boolean }>('/v1/status-pages')
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<{ id?: string; spec: PageSpec } | null>(null)
  const [noticesFor, setNoticesFor] = useState<StatusPage | null>(null)
  const pages = data?.pages ?? []
  const address = (slug: string) => `${location.origin}/status/${slug}`
  return (
    <Panel
      title="Status pages"
      actions={
        canEdit && checks.length > 0 ? (
          <Button size="sm" variant="outline" className="h-7 gap-1.5" onClick={() => setEditing({ spec: { title: '', slug: '', description: '', components: [], subscriptions: false } })}>
            <Plus className="size-3.5" /> New status page
          </Button>
        ) : undefined
      }
      bodyClassName="p-0"
    >
      {pages.length === 0 ? (
        <p className="px-4 py-5 text-[12.5px] text-muted-foreground">
          A public page anyone can open, with chosen checks under names you pick, their state now and 90 days of availability. Addresses, errors and response times stay private.
        </p>
      ) : (
        <ul className="divide-y">
          {pages.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
              <span className="grid min-w-0">
                <span className="text-[13px] font-medium">{p.title}</span>
                <a href={address(p.slug)} target="_blank" rel="noopener" className="num truncate text-[12px] text-primary hover:underline">{address(p.slug)}</a>
                {p.domain && <a href={`https://${p.domain}`} target="_blank" rel="noopener" className="num truncate text-[12px] text-primary hover:underline">https://{p.domain}</a>}
              </span>
              <span className="text-[12px] text-muted-foreground">
                {p.components.length} {p.components.length === 1 ? 'component' : 'components'}
                {p.subscriptions && ` · ${p.subscribers} ${p.subscribers === 1 ? 'subscriber' : 'subscribers'}`}
              </span>
              {canEdit && (
                <span className="ml-auto flex gap-1">
                  <Button size="sm" variant="outline" className="h-7 gap-1.5" onClick={() => setNoticesFor(p)}>
                    <BellRing className="size-3.5" /> Incidents and maintenance
                  </Button>
                  <Button size="sm" variant="ghost" className="h-7 gap-1.5" onClick={() => setEditing({ id: p.id, spec: { title: p.title, slug: p.slug, description: p.description, components: p.components, subscriptions: p.subscriptions, domain: p.domain ?? '' } })}>
                    <Pencil className="size-3.5" /> Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-error hover:text-error"
                    aria-label={`Delete ${p.title}`}
                    onClick={async () => {
                      if (!window.confirm(`Delete the status page “${p.title}”? Its address stops working.`)) return
                      await api(`/v1/status-pages/${p.id}`, {}, { method: 'DELETE' }).then(() => queryClient.invalidateQueries({ queryKey: ['/v1/status-pages'] }), (e: Error) => toast.error(e.message))
                    }}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && <PageDialog id={editing.id} initial={editing.spec} checks={checks} canEmail={data?.can_email ?? false} onClose={() => setEditing(null)} />}
      {noticesFor && <NoticesDialog page={noticesFor} onClose={() => setNoticesFor(null)} />}
    </Panel>
  )
}

function PageDialog({ id, initial, checks, canEmail, onClose }: { id?: string; initial: PageSpec; checks: Check[]; canEmail: boolean; onClose: () => void }) {
  const [p, setP] = useState<PageSpec>(initial)
  const [slugTouched, setSlugTouched] = useState(!!id)
  const [busy, setBusy] = useState(false)
  const queryClient = useQueryClient()
  const chosen = new Map(p.components.map((c) => [c.check_id, c.name]))
  const toggle = (c: Check) =>
    setP({ ...p, components: chosen.has(c.id) ? p.components.filter((x) => x.check_id !== c.id) : [...p.components, { check_id: c.id, name: c.name }] })
  const rename = (checkId: string, name: string) => setP({ ...p, components: p.components.map((x) => (x.check_id === checkId ? { ...x, name } : x)) })
  const save = async () => {
    setBusy(true)
    try {
      await api(id ? `/v1/status-pages/${id}` : '/v1/status-pages', {}, { method: id ? 'PUT' : 'POST', body: p })
      await queryClient.invalidateQueries({ queryKey: ['/v1/status-pages'] })
      toast.success(id ? 'Status page saved' : `Status page live at /status/${p.slug}`)
      onClose()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{id ? 'Edit status page' : 'New status page'}</DialogTitle>
          <DialogDescription>Anyone with the address can open it, without signing in. It shows the names you give here, never the checks' addresses or errors.</DialogDescription>
        </DialogHeader>
        <div className="grid max-h-[65vh] gap-4 overflow-y-auto pr-1">
          <Field label="Title">
            <Input value={p.title} autoFocus maxLength={120} placeholder="Acme status" onChange={(e) => setP({ ...p, title: e.target.value, slug: slugTouched ? p.slug : slugOf(e.target.value) })} className="h-8 text-[12.5px]" />
          </Field>
          <Field label="Address">
            <div className="flex items-center gap-1.5">
              <span className="num shrink-0 text-[12px] text-muted-foreground">{location.origin}/status/</span>
              <Input value={p.slug} maxLength={50} placeholder="acme" onChange={(e) => { setSlugTouched(true); setP({ ...p, slug: slugOf(e.target.value) }) }} className="num h-8 text-[12.5px]" />
            </div>
          </Field>
          <Field label="Your own domain (optional)">
            <Input value={p.domain ?? ''} maxLength={253} placeholder="status.example.com" onChange={(e) => setP({ ...p, domain: e.target.value.trim().toLowerCase() })} className="num h-8 text-[12.5px]" />
            {p.domain && (
              <span className="text-[11.5px] text-faint">
                Point it at this server (a CNAME to {location.hostname}) and give it HTTPS where Oriel&apos;s own address gets it, at your proxy or load balancer. Visitors there see this page and nothing else of Oriel.
              </span>
            )}
          </Field>
          <Field label="Description (optional)">
            <Input value={p.description} maxLength={500} placeholder="Live status of the Acme API and website" onChange={(e) => setP({ ...p, description: e.target.value })} className="h-8 text-[12.5px]" />
          </Field>
          <label className="flex items-start gap-3">
            <Switch on={p.subscriptions} disabled={!canEmail} onChange={(subscriptions) => setP({ ...p, subscriptions })} label="Let visitors subscribe by email" />
            <span className="grid gap-0.5">
              <span className="text-[12.5px] font-medium">Let visitors subscribe by email</span>
              <span className="text-[12px] text-muted-foreground">
                {canEmail
                  ? 'A form on the page; each address confirms first, and every email has a one-click unsubscribe. Subscribers hear about incidents and maintenance you post, not every failed check.'
                  : 'Needs email on this server: set SMTP_URL and ORIEL_PUBLIC_URL on the query API.'}
              </span>
            </span>
          </label>
          <Field label="Components">
            <ul className="grid gap-1.5">
              {checks.map((c) => (
                <li key={c.id} className="flex items-center gap-2.5">
                  <Switch on={chosen.has(c.id)} onChange={() => toggle(c)} label={`Show ${c.name}`} />
                  {chosen.has(c.id) ? (
                    <Input value={chosen.get(c.id)} maxLength={120} onChange={(e) => rename(c.id, e.target.value)} aria-label={`Public name for ${c.name}`} className="h-8 flex-1 text-[12.5px]" />
                  ) : (
                    <span className="text-[12.5px] text-muted-foreground">{c.name}</span>
                  )}
                </li>
              ))}
            </ul>
          </Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy || !p.title.trim() || p.slug.length < 3 || !p.components.length}>{id ? 'Save page' : 'Publish page'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

type IncidentStatus = 'investigating' | 'identified' | 'monitoring' | 'resolved'
type Notice = {
  id: string
  kind: 'incident' | 'maintenance'
  title: string
  impact?: 'minor' | 'major'
  components: string[]
  starts_at?: string
  ends_at?: string
  created_at: string
  updates: { at: string; status?: IncidentStatus; message: string }[]
}
const STATUSES: { value: IncidentStatus; label: string }[] = [
  { value: 'investigating', label: 'Investigating' },
  { value: 'identified', label: 'Identified' },
  { value: 'monitoring', label: 'Monitoring' },
  { value: 'resolved', label: 'Resolved' },
]
const latest = (n: Notice) => [...n.updates].reverse().find((u) => u.status)?.status ?? 'investigating'
const isOpen = (n: Notice) => (n.kind === 'incident' ? latest(n) !== 'resolved' : Date.parse(n.ends_at!) > Date.now())
/** A datetime-local value for a time, in the browser's zone. */
const localInput = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

/** What a status page tells the public beyond its checks: incidents with their updates, and planned maintenance. */
function NoticesDialog({ page, onClose }: { page: StatusPage; onClose: () => void }) {
  const path = `/v1/status-pages/${page.id}/notices`
  const { data } = useApi<{ notices: Notice[] }>(path)
  const queryClient = useQueryClient()
  const [mode, setMode] = useState<'list' | 'incident' | 'maintenance'>('list')
  const [busy, setBusy] = useState(false)
  const names = new Map(page.components.map((c) => [c.check_id, c.name]))
  const blank = { title: '', impact: 'minor' as 'minor' | 'major', status: 'investigating' as IncidentStatus, message: '', components: [] as string[], starts: localInput(Date.now() + 86_400_000), ends: localInput(Date.now() + 86_400_000 + 3_600_000) }
  const [form, setForm] = useState(blank)
  const notices = [...(data?.notices ?? [])].sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || b.created_at.localeCompare(a.created_at))
  const refresh = () => queryClient.invalidateQueries({ queryKey: [path] })
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await fn()
      await refresh()
      toast.success(done)
      return true
    } catch (e) {
      toast.error((e as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }
  const create = () =>
    run(
      () =>
        api(path, {}, {
          method: 'POST',
          body:
            mode === 'incident'
              ? { kind: 'incident', title: form.title, impact: form.impact, status: form.status, message: form.message, components: form.components }
              : { kind: 'maintenance', title: form.title, message: form.message, components: form.components, starts_at: new Date(form.starts).toISOString(), ends_at: new Date(form.ends).toISOString() },
        }),
      mode === 'incident' ? 'Incident posted on the status page' : 'Maintenance scheduled',
    ).then((ok) => {
      if (ok) {
        setForm(blank)
        setMode('list')
      }
    })

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Incidents and maintenance · {page.title}</DialogTitle>
          <DialogDescription>What you post here shows on the public page at once. During planned maintenance, its checks' outages wait until the window ends before anyone is notified.</DialogDescription>
        </DialogHeader>
        {mode === 'list' ? (
          <div className="grid max-h-[60vh] gap-3 overflow-y-auto pr-1">
            <div className="flex gap-2">
              <Button size="sm" className="h-7 gap-1.5" onClick={() => setMode('incident')}><Plus className="size-3.5" /> Declare an incident</Button>
              <Button size="sm" variant="outline" className="h-7 gap-1.5" onClick={() => setMode('maintenance')}><Plus className="size-3.5" /> Plan maintenance</Button>
            </div>
            {notices.length === 0 && <p className="py-6 text-center text-[12.5px] text-muted-foreground">Nothing posted yet.</p>}
            {notices.map((n) => (
              <NoticeCard key={n.id} notice={n} names={names} busy={busy} onUpdate={(status, message) => run(() => api(`${path}/${n.id}/updates`, {}, { method: 'POST', body: { status, message } }), 'Update posted')} onDelete={() => window.confirm(`Remove “${n.title}” from the page?`) && run(() => api(`${path}/${n.id}`, {}, { method: 'DELETE' }), 'Removed')} />
            ))}
          </div>
        ) : (
          <div className="grid max-h-[60vh] gap-3 overflow-y-auto pr-1">
            <Field label="Title">
              <Input value={form.title} autoFocus maxLength={200} placeholder={mode === 'incident' ? 'Payments are failing for some cards' : 'Database upgrade'} onChange={(e) => setForm({ ...form, title: e.target.value })} className="h-8 text-[12.5px]" />
            </Field>
            {mode === 'incident' ? (
              <div className="flex flex-wrap gap-4">
                <Field label="Impact"><Segmented label="Impact" value={form.impact} onChange={(impact) => setForm({ ...form, impact })} options={[{ value: 'minor', label: 'Minor: degraded' }, { value: 'major', label: 'Major: outage' }]} /></Field>
                <Field label="Status"><Segmented label="Status" value={form.status} onChange={(status) => setForm({ ...form, status })} options={STATUSES.filter((s) => s.value !== 'resolved')} /></Field>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Starts (your time)"><Input type="datetime-local" value={form.starts} onChange={(e) => setForm({ ...form, starts: e.target.value })} className="h-8 text-[12.5px]" /></Field>
                <Field label="Ends (your time)"><Input type="datetime-local" value={form.ends} onChange={(e) => setForm({ ...form, ends: e.target.value })} className="h-8 text-[12.5px]" /></Field>
              </div>
            )}
            <Field label="Affected components">
              <div className="flex flex-wrap gap-1.5">
                {page.components.map((c) => {
                  const on = form.components.includes(c.check_id)
                  return (
                    <button key={c.check_id} type="button" aria-pressed={on} onClick={() => setForm({ ...form, components: on ? form.components.filter((x) => x !== c.check_id) : [...form.components, c.check_id] })} className={cn('h-7 rounded-full border px-3 text-[12px] text-muted-foreground', on && 'border-primary/60 bg-accent/60 text-foreground')}>
                      {c.name}
                    </button>
                  )
                })}
              </div>
            </Field>
            <Field label={mode === 'incident' ? 'What is happening' : 'What will happen'}>
              <Textarea value={form.message} maxLength={2000} rows={4} placeholder={mode === 'incident' ? 'We are looking into failed card payments. Other payment methods work.' : 'The database moves to a new version. Payments may be slow for a few minutes.'} onChange={(e) => setForm({ ...form, message: e.target.value })} className="text-[12.5px]" />
            </Field>
          </div>
        )}
        {mode !== 'list' && (
          <DialogFooter>
            <Button variant="ghost" onClick={() => setMode('list')}>Back</Button>
            <Button onClick={create} disabled={busy || !form.title.trim() || !form.message.trim()}>{mode === 'incident' ? 'Post incident' : 'Schedule maintenance'}</Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}

function NoticeCard({ notice: n, names, busy, onUpdate, onDelete }: { notice: Notice; names: Map<string, string>; busy: boolean; onUpdate: (status: IncidentStatus | undefined, message: string) => Promise<boolean>; onDelete: () => void }) {
  const open = isOpen(n)
  const [status, setStatus] = useState<IncidentStatus>(latest(n) === 'investigating' ? 'identified' : latest(n) === 'identified' ? 'monitoring' : 'resolved')
  const [message, setMessage] = useState('')
  const tone = n.kind === 'maintenance' ? 'bg-[#2f6fd0]/12 text-[#2f6fd0] dark:text-[#6ea8ff]' : !open ? 'bg-ok/12 text-ok' : n.impact === 'major' ? 'bg-error/12 text-error' : 'bg-warn/15 text-warn'
  const tag = n.kind === 'maintenance' ? (Date.now() < Date.parse(n.starts_at!) ? 'Scheduled' : open ? 'In progress' : 'Completed') : STATUSES.find((s) => s.value === latest(n))?.label
  return (
    <div className="grid gap-2 rounded-lg border bg-card px-3.5 py-3">
      <div className="flex items-center gap-2">
        <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', tone)}>{tag}</span>
        <span className="text-[13px] font-medium">{n.title}</span>
        <Button size="icon" variant="ghost" className="ml-auto size-6 text-faint hover:text-error" aria-label={`Remove ${n.title}`} onClick={onDelete}><Trash2 className="size-3" /></Button>
      </div>
      {n.kind === 'maintenance' && <p className="text-[12px] text-muted-foreground">{clock(n.starts_at!)} to {clock(n.ends_at!)}</p>}
      {n.components.length > 0 && <p className="text-[12px] text-muted-foreground">Affects {n.components.map((c) => names.get(c) ?? 'a removed component').join(', ')}</p>}
      <ol className="grid gap-1.5 border-t pt-2">
        {[...n.updates].reverse().map((u) => (
          <li key={u.at} className="text-[12.5px]">
            <span className="font-medium">{u.status ? STATUSES.find((s) => s.value === u.status)?.label : 'Update'}</span> <span className="text-faint">{ago(u.at)}</span>
            <p className="whitespace-pre-wrap text-muted-foreground">{u.message}</p>
          </li>
        ))}
      </ol>
      {open && (
        <div className="grid gap-2 border-t pt-2">
          {n.kind === 'incident' && <div className="justify-self-start"><Segmented label="New status" value={status} onChange={setStatus} options={STATUSES} /></div>}
          <div className="flex gap-2">
            <Input value={message} maxLength={2000} placeholder={n.kind === 'incident' ? 'What changed' : 'An update on the work'} onChange={(e) => setMessage(e.target.value)} className="h-8 flex-1 text-[12.5px]" />
            <Button size="sm" className="h-8" disabled={busy || !message.trim()} onClick={async () => { if (await onUpdate(n.kind === 'incident' ? status : undefined, message)) setMessage('') }}>Post update</Button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------- one check ----------

export function CheckPage() {
  const { id } = useParams({ from: '/uptime/$id' })
  const { data, error, isLoading } = useApi<Detail>(`/v1/uptime/${id}`, {}, { refetchInterval: 15_000 })
  const canEdit = useCan('alerts:write')
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [running, setRunning] = useState(false)
  if (isLoading) return <Loading rows={8} />
  if (!data) return <div className="p-4"><ErrorBox error={error} /></div>
  const c = data
  const beat = c.url.startsWith('heartbeat:')
  const refresh = () => queryClient.invalidateQueries({ queryKey: [`/v1/uptime/${id}`] })
  // Every half hour of the week, so the axis spans the week however few probes there are yet.
  const STEP = 1800
  const end = Math.floor(Date.now() / 1000 / STEP) * STEP
  const times = Array.from({ length: 7 * 48 + 1 }, (_, i) => end - (7 * 48 - i) * STEP)
  const byTime = new Map(c.bars.map((b) => [Math.floor(b.t / 1000 / STEP) * STEP, b.avg_ms]))

  return (
    <>
      <PageBar
        back={
          <Link to="/uptime" aria-label="All uptime checks" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground">
            <ArrowLeft className="size-4" />
          </Link>
        }
        title={
          <span className="flex items-center gap-2.5">
            <StatusDot status={c.enabled ? c.state.status : 'unknown'} />
            {c.name}
          </span>
        }
      >
        {canEdit && (
          <>
            {!beat && <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1.5"
              disabled={running}
              onClick={async () => {
                setRunning(true)
                try {
                  const r = await api<Probe>(`/v1/uptime/${id}/run`, {}, { method: 'POST' })
                  if (r.ok) toast.success(`Up: ${r.status} in ${duration(r.duration_ms)}`)
                  else toast.error(`Failed: ${r.error}`)
                  await refresh()
                } catch (e) {
                  toast.error((e as Error).message)
                } finally {
                  setRunning(false)
                }
              }}
            >
              <Play className="size-3.5" /> {running ? 'Checking…' : 'Check now'}
            </Button>}
            <Link
              to="/alerts"
              search={{ create: true, name: `${c.name} is slow`, query: { source: 'uptime', measure: 'duration_ms', stat: 'p95', check: [id] } }}
              title="An alert rule on how long this check takes, beside its own up and down"
              className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12px] hover:bg-secondary"
            >
              <BellRing className="size-3.5" /> Alert on time taken
            </Link>
            <Button size="sm" variant="outline" className="h-7 gap-1.5" onClick={() => setEditing(true)}>
              <Pencil className="size-3.5" /> Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-error hover:text-error"
              aria-label="Delete check"
              onClick={async () => {
                if (!window.confirm(`Delete “${c.name}” and stop checking it?`)) return
                await api(`/v1/uptime/${id}`, {}, { method: 'DELETE' }).then(() => navigate({ to: '/uptime' }), (e: Error) => toast.error(e.message))
              }}
            >
              <Trash2 className="size-3.5" />
            </Button>
          </>
        )}
      </PageBar>
      <div className="grid gap-4 p-4">
        <div className={cn('flex flex-wrap items-center gap-x-6 gap-y-1 rounded-lg border px-4 py-3 text-[13px]', c.state.status === 'down' ? 'border-error/40 bg-error/5' : 'bg-card')}>
          <span className="font-medium">
            {!c.enabled ? 'Paused' : c.state.status === 'down' ? 'Down' : c.state.status === 'up' ? 'Up' : 'Not checked yet'}
            {c.enabled && c.state.since && <span className="font-normal text-muted-foreground"> for {lasted(c.state.since)}</span>}
          </span>
          {c.state.last_error && <span className="text-error">{c.state.last_error}</span>}
          {c.enabled && c.state.status === 'down' &&
            (c.state.acked_at ? (
              <span className="text-muted-foreground">{c.state.acked_by} is on it, {ago(c.state.acked_at)}</span>
            ) : (
              canEdit && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7"
                  title="Stops escalation to the next person on call until it is up again"
                  onClick={() => api(`/v1/uptime/${id}/ack`, {}, { method: 'PUT' }).then(refresh, (e: Error) => toast.error(e.message))}
                >
                  I&apos;m on it
                </Button>
              )
            ))}
          {c.state.escalated && !c.state.acked_at && <span className="text-[12px] text-warn">escalated to the next on call</span>}
          <span className="num ml-auto text-muted-foreground">
            {target(c)} · every {every(c.interval_seconds)}
            {c.state.last_at && ` · last checked ${ago(c.state.last_at)}`}
          </span>
        </div>
        <StatStrip>
          <Stat label="Up, 24 hours" value={<span className={uptimeTone(c.uptime.day)}>{percent(c.uptime.day)}</span>} />
          <Stat label="Up, 7 days" value={<span className={uptimeTone(c.uptime.week)}>{percent(c.uptime.week)}</span>} />
          <Stat label="Up, 30 days" value={<span className={uptimeTone(c.uptime.month)}>{percent(c.uptime.month)}</span>} />
          <Stat label={beat ? 'Run time, average' : 'Response, average'} value={duration(c.response.avg_ms)} hint={beat ? 'when the job calls /start first' : `p95 ${duration(c.response.p95_ms)}`} />
          {beat ? <Stat label="Last ping" value={c.heartbeat?.last_ping ? ago(new Date(c.heartbeat.last_ping).toISOString()) : 'never'} hint={`expected every ${every(c.interval_seconds)}${c.grace_seconds ? `, ${every(c.grace_seconds)} grace` : ''}`} /> : <Stat label="Certificate" value={<CertTag iso={c.cert_expires_at} warn={c.cert_warn_days} />} hint={c.cert_expires_at ? `expires ${c.cert_expires_at.slice(0, 10)}` : 'not HTTPS, or not checked yet'} />}
        </StatStrip>
        <Panel title="Availability, last 7 days" bodyClassName="grid gap-2 p-4">
          <Availability bars={c.bars} hours={24 * 7} segments={168} className="h-8" />
          <div className="flex justify-between text-[11px] text-faint">
            <span>7 days ago</span>
            <span>now</span>
          </div>
        </Panel>
        <Panel title={beat ? 'Run time' : 'Response time'} bodyClassName="p-3">
          {c.bars.length ? <TimeSeries times={times} series={[{ label: 'average', color: 'var(--s1)', values: times.map((t) => byTime.get(t) ?? null) }]} format={(v) => duration(v)} area height={200} /> : <Empty title="No checks yet" />}
        </Panel>
        {c.by_location.length > 1 && (
          <Panel title={`By location · down when ${c.quorum === 'any' ? 'any location fails' : c.quorum === 'all' ? 'every location fails' : 'most locations fail'}`} bodyClassName="p-0">
            <DataTable
              rows={c.by_location}
              rowKey={(l) => l.location}
              columns={[
                { key: 'location', header: 'Location', cell: (l) => <span className="font-medium">{l.location === 'server' ? 'This server' : l.location}</span>, sort: (l) => l.location },
                { key: 'now', header: 'Latest', cell: (l) => <span className={cn('inline-flex items-center gap-2', l.ok ? 'text-muted-foreground' : 'text-error')}><span className={cn('size-1.5 rounded-full', l.ok ? 'bg-ok' : 'bg-error')} />{l.ok ? 'Passing' : l.error || 'Failing'}</span> },
                { key: 'fails', header: 'Failures in a row', cell: (l) => <span className="num">{l.fails}</span>, align: 'right', width: '140px' },
                { key: 'day', header: 'Up, 24 hours', cell: (l) => <span className={cn('num', uptimeTone(l.n ? (l.n - l.failed) / l.n : null))}>{percent(l.n ? (l.n - l.failed) / l.n : null)}</span>, align: 'right', width: '120px' },
                { key: 'avg', header: 'Response', cell: (l) => <span className="num text-muted-foreground">{duration(l.avg_ms)}</span>, sort: (l) => l.avg_ms ?? 0, align: 'right', width: '110px' },
                { key: 'at', header: 'Last heard', cell: (l) => <span className="text-muted-foreground">{ago(l.at)}</span>, align: 'right', width: '120px' },
              ]}
            />
          </Panel>
        )}
        {beat && <PingAddress token={c.heartbeat?.token ?? null} />}
        {c.browser && <CheckVitals id={id} />}
        {c.browser && <LastFailure id={id} />}
        <Panel title="Recent checks" bodyClassName="p-0">
          <DataTable
            rows={c.recent}
            rowKey={(r) => r.at}
            initialSort={{ key: 'at', desc: true }}
            columns={[
              { key: 'at', header: 'When', cell: (r) => <span className="num text-muted-foreground">{clock(r.at)}</span>, sort: (r) => r.at, width: '160px' },
              {
                key: 'ok',
                header: 'Result',
                cell: (r) => (
                  <span className={cn('inline-flex items-center gap-2', r.ok ? 'text-muted-foreground' : 'text-error')}>
                    <span className={cn('size-1.5 rounded-full', r.ok ? 'bg-ok' : 'bg-error')} />
                    {r.ok ? 'Passed' : 'Failed'}
                  </span>
                ),
                width: '110px',
              },
              { key: 'location', header: 'From', cell: (r) => <span className="text-muted-foreground">{r.location === 'server' ? 'this server' : r.location}</span>, width: '130px' },
              { key: 'status', header: 'Status', cell: (r) => <span className="num">{r.status || '–'}</span>, width: '80px' },
              { key: 'time', header: 'Time', cell: (r) => <span className="num">{beat && !r.duration_ms ? '–' : duration(r.duration_ms)}</span>, sort: (r) => r.duration_ms, align: 'right', width: '90px' },
              { key: 'error', header: 'Why it failed', cell: (r) => <span className="truncate text-error">{r.error}</span> },
            ]}
            empty={<Empty title="Not checked yet" />}
          />
        </Panel>
      </div>
      {editing && <CheckDialog id={id} initial={specOf(c)} onClose={() => setEditing(false)} />}
    </>
  )
}

// ---------- creating and changing ----------

function CheckDialog({ id, initial, onClose }: { id?: string; initial: Spec; onClose: () => void }) {
  const [s, setS] = useState<Spec>(initial)
  // Typed as text, so a comma can start the next tag; the tags are what it splits into.
  const [tagText, setTagText] = useState((initial.tags ?? []).join(', '))
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState<Probe | null>(null)
  const [recording, setRecording] = useState(false)
  const queryClient = useQueryClient()
  const email = useApi<{ email: boolean }>('/v1/alerts').data?.email ?? false
  const places = [{ id: 'server', name: 'This server' }, ...(useApi<{ locations: ProbeLocation[] }>('/v1/uptime/locations').data?.locations ?? [])]
  const set = (change: Partial<Spec>) => setS({ ...s, ...change })
  const num = (label: string, value: number, onChange: (v: number) => void, min: number, max: number) => (
    <Field label={label}>
      <Input type="number" min={min} max={max} value={value} onChange={(e) => onChange(Math.min(max, Math.max(min, Number(e.target.value) || min)))} className="num h-8 text-[12.5px]" />
    </Field>
  )
  const multi = !!s.steps?.length
  const inBrowser = !!s.browser
  const tcp = s.url.startsWith('tcp:')
  const dns = s.url.startsWith('dns:')
  const beat = s.url.startsWith('heartbeat:')
  const web = !tcp && !dns && !beat
  const hasBrowser = useApi<{ browser: boolean }>('/v1/uptime').data?.browser ?? false
  const address = beat ? /^heartbeat:\/\/[^/\s]+/ : tcp ? /^tcp:\/\/[^/\s:]+:\d+\/?$/ : dns ? /^dns:\/\/[^/\s:]+\/?$/ : /^https?:\/\/[^/\s]+/
  const valid = s.name.trim() && address.test(s.url) && s.locations.length > 0 && (!multi || s.steps!.every((x) => x.name.trim() && x.url.trim()))
  // The host of whatever address is typed, to carry over when the kind changes.
  const host = /^[a-z]+:\/\/([^/:\s]+)/.exec(s.url)?.[1] ?? ''

  const save = async () => {
    setBusy(true)
    try {
      await api(id ? `/v1/uptime/${id}` : '/v1/uptime', {}, { method: id ? 'PUT' : 'POST', body: s })
      await queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/v1/uptime') })
      toast.success(id ? 'Check saved' : 'Check created: the first probe runs within a minute')
      onClose()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={cn(multi ? 'sm:max-w-3xl' : 'sm:max-w-2xl')}>
        <DialogHeader>
          <DialogTitle>{id ? 'Edit uptime check' : 'New uptime check'}</DialogTitle>
          <DialogDescription>{beat ? 'A scheduled job calls this check when it runs.' : multi ? 'Each run makes these requests in order; every step must pass.' : 'This server checks the address on an interval.'} A check is down after the failures in a row you choose, and up again on its first pass.</DialogDescription>
        </DialogHeader>
        <div className="grid max-h-[65vh] gap-4 overflow-y-auto pr-1">
          <Field label="Checks">
            <div className="justify-self-start">
              <Segmented
                label="Kind of check"
                value={beat ? 'beat' : tcp ? 'tcp' : dns ? 'dns' : inBrowser ? 'browser' : multi ? 'steps' : 'one'}
                onChange={(v) => {
                  if (v === 'beat') return set({ url: `heartbeat://${slugOf(s.name) || 'job'}`, steps: [], browser: null, dns: null, interval_seconds: 3600, grace_seconds: s.grace_seconds || 300, failures: 1 })
                  const url = v === 'tcp' ? (tcp ? s.url : `tcp://${host}:443`) : v === 'dns' ? (dns ? s.url : `dns://${host}`) : web ? s.url : `https://${host}`
                  set({
                    url,
                    steps: v === 'steps' ? [newStep(1, /^https?:\/\/[^/\s]+/.test(url) ? url : 'https://')] : [],
                    browser: v === 'browser' ? { wait_for: '', text_contains: '', max_load_ms: 0, actions: [] } : null,
                    dns: v === 'dns' ? (s.dns ?? { type: 'A', expect: '', resolver: '' }) : null,
                    ...(beat ? { interval_seconds: 60, failures: 2 } : {}),
                    ...(v === 'browser' ? { timeout_ms: Math.max(s.timeout_ms, 20_000) } : {}),
                  })
                }}
                options={[
                  { value: 'one', label: 'One address' },
                  { value: 'steps', label: 'API steps' },
                  { value: 'browser', label: 'Browser' },
                  { value: 'tcp', label: 'TCP port' },
                  { value: 'dns', label: 'DNS' },
                  { value: 'beat', label: 'Heartbeat' },
                ]}
              />
            </div>
          </Field>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <Field label="Name">
              <Input value={s.name} onChange={(e) => set({ name: e.target.value, ...(beat && !id ? { url: `heartbeat://${slugOf(e.target.value) || 'job'}` } : {}) })} placeholder={beat ? 'Nightly backup' : 'Checkout API'} maxLength={200} className="h-8 text-[12.5px]" autoFocus />
            </Field>
            {beat ? (
              <p className="self-end pb-1 text-[11.5px] text-faint">Oriel probes nothing: the job calls this check&apos;s own address when it finishes, shown once it is saved. It is down when a call is late or reports a failure.</p>
            ) : (
            <Field label={multi ? 'Address it is known by' : 'Address'}>
              <div className="flex gap-2">
                {web && !multi && !inBrowser && <Segmented label="Method" value={s.method} onChange={(method) => set({ method })} options={[{ value: 'GET', label: 'GET' }, { value: 'HEAD', label: 'HEAD' }]} />}
                <Input value={s.url} onChange={(e) => set({ url: e.target.value.trim() })} placeholder={tcp ? 'tcp://db.example.com:5432' : dns ? 'dns://example.com' : 'https://api.example.com/health'} className="num h-8 flex-1 text-[12.5px]" />
              </div>
            </Field>
            )}
          </div>
          {inBrowser && (
            <div className="grid gap-3 rounded-md border p-3">
              {!hasBrowser && <p className="text-[12px] text-warn">This server has no browser for these checks: set BROWSER_URL to a Chrome DevTools endpoint (a headless Chrome beside Oriel). Until then they fail, saying so.</p>}
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_160px]">
                <Field label="Wait for (CSS selector, optional)">
                  <Input value={s.browser!.wait_for} onChange={(e) => set({ browser: { ...s.browser!, wait_for: e.target.value } })} placeholder="#checkout" className="num h-8 text-[12.5px]" />
                </Field>
                <Field label="Page shows (optional)">
                  <Input value={s.browser!.text_contains} onChange={(e) => set({ browser: { ...s.browser!, text_contains: e.target.value } })} placeholder="Add to cart" maxLength={200} className="h-8 text-[12.5px]" />
                </Field>
                {num('Slow past, ms (0: off)', s.browser!.max_load_ms, (max_load_ms) => set({ browser: { ...s.browser!, max_load_ms } }), 0, 60_000)}
              </div>
              <Field label="Then (optional): a journey through the site">
                <div className="grid gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="outline" size="sm" className="h-7 text-[12px]" disabled={!hasBrowser || !/^https?:\/\/[^/\s]+/.test(s.url)} onClick={() => setRecording(true)}>
                      Record by clicking through it
                    </Button>
                    <span className="text-[11.5px] text-faint">{hasBrowser ? 'Opens the address in this server’s browser; what you do there is written down here.' : 'Needs BROWSER_URL.'}</span>
                  </div>
                  <JourneyEditor actions={s.browser!.actions ?? []} onChange={(actions) => set({ browser: { ...s.browser!, actions } })} />
                </div>
              </Field>
              {recording && (
                <JourneyRecorder
                  url={s.url}
                  onClose={() => setRecording(false)}
                  onDone={(recorded) => {
                    set({ browser: { ...s.browser!, actions: [...(s.browser!.actions ?? []), ...recorded].slice(0, 20) } })
                    setRecording(false)
                    toast.success(`${recorded.length} actions recorded`)
                  }}
                />
              )}
              <p className="text-[11.5px] text-faint">A real browser loads the page as a visitor would. It records how long it took, counts console errors and failed requests, and keeps a screenshot when it fails. Runs from this server only.</p>
            </div>
          )}
          {tcp && <p className="text-[11.5px] text-faint">Passes when the port accepts a connection in time; nothing is sent. For databases, mail servers, queues and anything else that is not a web address.</p>}
          {dns && s.dns && (
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px]">
              <div className="sm:col-span-2">
                <Field label="Record">
                  <div className="justify-self-start">
                    <Segmented label="Record type" value={s.dns.type} onChange={(type) => set({ dns: { ...s.dns!, type } })} options={(['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS'] as const).map((t) => ({ value: t, label: t }))} />
                  </div>
                </Field>
              </div>
              <Field label="An answer contains (optional)">
                <Input value={s.dns.expect} onChange={(e) => set({ dns: { ...s.dns!, expect: e.target.value } })} placeholder={s.dns.type === 'A' ? '203.0.113.10' : s.dns.type === 'TXT' ? 'v=spf1' : 'mail.example.com'} maxLength={200} className="num h-8 text-[12.5px]" />
              </Field>
              <Field label="Resolver (optional)">
                <Input value={s.dns.resolver} onChange={(e) => set({ dns: { ...s.dns!, resolver: e.target.value.trim() } })} placeholder="1.1.1.1" className="num h-8 text-[12.5px]" />
              </Field>
            </div>
          )}
          {multi && (
            <Field label="Steps">
              <StepsEditor steps={s.steps!} onChange={(steps) => set({ steps })} />
            </Field>
          )}
          <Field label={beat ? 'The job runs every' : 'Every'}>
            <div className="justify-self-start">
              <Segmented label="Interval" value={String(s.interval_seconds)} onChange={(v) => set({ interval_seconds: Number(v) })} options={(beat ? BEAT_INTERVALS : INTERVALS).map((i) => ({ value: String(i), label: every(i) }))} />
            </div>
          </Field>
          <div className="grid items-end gap-3 sm:grid-cols-3">
            {beat
              ? num('Grace, minutes', Math.round((s.grace_seconds ?? 0) / 60), (m) => set({ grace_seconds: m * 60 }), 0, 1440)
              : num('Timeout, ms', s.timeout_ms, (timeout_ms) => set({ timeout_ms }), 1000, 30_000)}
            {num('Down after failures', s.failures, (failures) => set({ failures }), 1, 10)}
            {web && num('Cert warning, days', s.cert_warn_days, (cert_warn_days) => set({ cert_warn_days }), 0, 90)}
          </div>
          <div className={cn('grid gap-3 sm:grid-cols-[180px_minmax(0,1fr)_auto]', (multi || !web) && 'hidden')}>
            <Field label="Expected status">
              <Input value={s.expect_status} onChange={(e) => set({ expect_status: e.target.value })} placeholder="2xx, 301" className="num h-8 text-[12.5px]" />
            </Field>
            {!inBrowser && (
            <Field label="Response contains (optional)">
              <Input value={s.body_contains} onChange={(e) => set({ body_contains: e.target.value })} placeholder="ok" maxLength={200} disabled={s.method === 'HEAD'} className="h-8 text-[12.5px]" />
            </Field>
            )}
            {!inBrowser && (
            <Field label="Follow redirects">
              <div className="flex h-8 items-center"><Switch on={s.follow_redirects} onChange={(follow_redirects) => set({ follow_redirects })} label="Follow redirects" /></div>
            </Field>
            )}
          </div>
          {places.length > 1 && !beat && (
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
              <Field label="Run from">
                <div className="flex flex-wrap gap-1.5">
                  {places.map((l) => {
                    const on = s.locations.includes(l.id)
                    return (
                      <button key={l.id} type="button" aria-pressed={on} onClick={() => set({ locations: on ? s.locations.filter((x) => x !== l.id) : [...s.locations, l.id] })} className={cn('h-7 rounded-full border px-3 text-[12px] text-muted-foreground', on && 'border-primary/60 bg-accent/60 text-foreground')}>
                        {l.name}
                      </button>
                    )
                  })}
                </div>
              </Field>
              <Field label="Down when">
                <div className="justify-self-start"><Segmented label="Down when" value={s.quorum} onChange={(quorum) => set({ quorum })} options={[{ value: 'any', label: 'Any fails' }, { value: 'majority', label: 'Most fail' }, { value: 'all', label: 'All fail' }]} /></div>
              </Field>
            </div>
          )}
          {inBrowser && places.some((l) => s.locations.includes(l.id) && 'version' in l && !l.version?.includes('+browser')) && (
            <p className="text-[12px] text-warn">
              Some chosen locations have no browser: their agents skip this check until they run with <code>BROWSER_URL</code> set.
            </p>
          )}
          <Field label="Tags (optional)">
            <Input
              value={tagText}
              onChange={(e) => {
                setTagText(e.target.value)
                set({ tags: [...new Set(e.target.value.split(',').map((t) => t.trim()).filter(Boolean))].slice(0, 10) })
              }}
              placeholder="payments, env:prod"
              className="h-8 text-[12.5px]"
            />
          </Field>
          <Field label="Severity">
            <div className="justify-self-start">
              <Segmented label="Severity" value={s.severity} onChange={(severity) => set({ severity })} options={[{ value: 'critical', label: 'Critical' }, { value: 'warning', label: 'Warning' }, { value: 'info', label: 'Info' }]} />
            </div>
          </Field>
          <Field label="Notify">
            <div className="grid gap-2">
              {s.channels.map((ch, i) => (
                <ChannelRow key={i} channel={ch} email={email} onChange={(c) => set({ channels: s.channels.map((x, j) => (j === i ? c : x)) })} onRemove={() => set({ channels: s.channels.filter((_, j) => j !== i) })} />
              ))}
              <Button variant="outline" size="sm" className="h-7 w-fit gap-1.5 text-[12px]" onClick={() => set({ channels: [...s.channels, email ? { type: 'email', to: [] } : { type: 'slack', url: '' }] })}>
                <Plus className="size-3.5" /> Add channel
              </Button>
            </div>
          </Field>
          <label className="flex items-center gap-3 text-[12.5px]">
            <Switch on={s.enabled} onChange={(enabled) => set({ enabled })} label="Check this address" />
            {s.enabled ? 'Checking' : 'Paused: not checked, history kept'}
          </label>
          {tried && (
            <p className={cn('rounded-md border px-3 py-2 text-[12.5px]', tried.ok ? 'border-ok/40 bg-ok/5' : 'border-error/40 bg-error/5 text-error')}>
              {tried.ok ? `Passed: ${tried.status} in ${duration(tried.duration_ms)}` : `Failed: ${tried.error}`}
              {tried.cert_expires_at && <span className="text-muted-foreground"> · certificate expires {tried.cert_expires_at.slice(0, 10)}</span>}
            </p>
          )}
          {tried?.timings && (
            <p className="num rounded-md border px-3 py-2 text-[12px] text-muted-foreground">
              First byte {tried.timings.ttfb_ms ?? '–'} ms · page ready {tried.timings.dom_ms ?? '–'} ms · loaded {tried.timings.load_ms ?? '–'} ms · largest paint {tried.timings.lcp_ms ?? '–'} ms · {tried.timings.console_errors} console errors · {tried.timings.failed_requests} failed requests
            </p>
          )}
          {tried?.actions && (
            <div className="rounded-md border px-3 py-2">
              <ActionResults actions={tried.actions} />
            </div>
          )}
          {tried?.screenshot && <img src={`data:image/jpeg;base64,${tried.screenshot}`} alt="The page when the check failed" className="w-full rounded-md border" />}
          {tried?.steps && (
            <div className="rounded-md border px-3 py-2">
              <StepResults steps={tried.steps} />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            className={cn('mr-auto', beat && 'invisible')}
            disabled={!valid || busy || beat}
            onClick={async () => {
              setBusy(true)
              setTried(await api<Probe>('/v1/uptime/try', {}, { method: 'POST', body: s }).catch((e: Error) => ({ ok: false, status: 0, duration_ms: 0, error: e.message })))
              setBusy(false)
            }}
          >
            Try it
          </Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={!valid || busy}>{id ? 'Save check' : 'Create check'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** A browser check's latest failure, as the browser saw it: fetched with the project header, shown from a blob. */
function LastFailure({ id }: { id: string }) {
  const project = useProjectId()
  const [shot, setShot] = useState<{ url: string; at: string; from: string } | null | 'none'>(null)
  useEffect(() => {
    let url = ''
    fetch(`/v1/uptime/${id}/screenshot`, { headers: project ? { 'x-oriel-project': project } : {}, credentials: 'same-origin' })
      .then(async (r) => {
        if (!r.ok) return setShot('none')
        url = URL.createObjectURL(await r.blob())
        setShot({ url, at: r.headers.get('x-taken-at') ?? '', from: r.headers.get('x-taken-from') ?? 'server' })
      })
      .catch(() => setShot('none'))
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, project])
  if (shot === null) return null
  return (
    <Panel title={shot === 'none' ? 'Last failure' : `Last failure, ${ago(shot.at)}${shot.from === 'server' ? '' : ` from ${shot.from}`}`} bodyClassName="p-3">
      {shot === 'none' ? <p className="text-[12.5px] text-muted-foreground">It has not failed in the last week.</p> : <img src={shot.url} alt="The page when the check last failed" className="w-full max-w-4xl rounded-md border" />}
    </Panel>
  )
}

type VitalsPoint = { t: number; ttfb_ms: number | null; lcp_ms: number | null; cls: number | null; load_ms: number | null; runs: number }

/** The page's web vitals as this check's browser measured them, the last week: p75 per bucket. */
function CheckVitals({ id }: { id: string }) {
  const { data } = useApi<{ step: number; points: VitalsPoint[] }>(`/v1/uptime/${id}/vitals`)
  const points = data?.points ?? []
  const last = points.at(-1)
  // On the week's grid, so one run does not stretch the axis over years.
  const step = data?.step || 3600
  const end = Math.ceil(Date.now() / 1000 / step) * step
  const times = Array.from({ length: Math.ceil((7 * 86_400) / step) + 1 }, (_, i) => end - (Math.ceil((7 * 86_400) / step) - i) * step)
  const at = new Map(points.map((p) => [p.t, p]))
  const line = (k: 'lcp_ms' | 'ttfb_ms' | 'load_ms') => times.map((t) => at.get(t)?.[k] ?? null)
  return (
    <Panel title="Web vitals from this check, last 7 days" bodyClassName="p-3">
      {points.length ? (
        <>
          <TimeSeries
            times={times}
            series={[
              { label: 'LCP', color: 'var(--s1)', values: line('lcp_ms') },
              { label: 'TTFB', color: 'var(--s2)', values: line('ttfb_ms') },
              { label: 'Load', color: 'var(--s3)', values: line('load_ms') },
            ]}
            format={(v) => duration(v)}
            height={200}
          />
          <p className="px-1 pt-2 text-[11.5px] text-faint">
            Latest CLS {last?.cls == null ? '–' : last.cls.toFixed(3)}. One browser in one place: compare with real visits on the Web vitals page.
          </p>
        </>
      ) : (
        <Empty title="No measurements yet" />
      )}
    </Panel>
  )
}

/** Where a heartbeat's job calls, and how: at the end of a run, with /start and /fail around it if it can. */
function PingAddress({ token }: { token: string | null }) {
  const url = `${location.origin}/v1/heartbeat/${token}`
  return (
    <Panel title="Ping address" bodyClassName="grid gap-3 p-4">
      {token ? (
        <>
          <p className="text-[12.5px] text-muted-foreground">
            Call it when the job finishes; a GET or a POST will do. Call <code>/start</code> as it begins to see how long runs take, and <code>/fail</code> with the error in the body when it fails. Anyone with this address can report for the job: keep it with the job&apos;s secrets.
          </p>
          <CodeBlock code={`# at the end of the job\ncurl -fsS -m 10 --retry 3 ${url}\n\n# around it, with run time and failures\ncurl -fsS -m 10 ${url}/start\nif ./backup.sh 2> err.txt; then curl -fsS -m 10 ${url}\nelse curl -fsS -m 10 --data-binary @err.txt ${url}/fail; fi`} />
        </>
      ) : (
        <p className="text-[12.5px] text-muted-foreground">The job calls a private address; people who can change checks see it here.</p>
      )}
    </Panel>
  )
}

/**
 * Every check as JSON, to review or keep in a repository, and back: an import creates checks, or updates those
 * with the same name, all or none. Heartbeats keep their addresses; new ones get their own.
 */
function Transfer({ onImported }: { onImported: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const exportAll = async () => {
    try {
      download('uptime-checks', JSON.stringify(await api('/v1/uptime/export'), null, 2))
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  const importFile = async (file: File) => {
    try {
      const body = JSON.parse(await file.text())
      const r = await api<{ created: number; updated: number; missing_secrets: string[] }>('/v1/uptime/import', {}, { method: 'POST', body })
      toast.success(`${r.created} created, ${r.updated} updated`)
      if (r.missing_secrets.length) toast.warning(`Add ${r.missing_secrets.length === 1 ? 'this secret' : 'these secrets'} under Settings, Secrets: until then the checks send {{secret.…}} as it is written. ${r.missing_secrets.join(', ')}`)
      onImported()
    } catch (e) {
      toast.error(e instanceof SyntaxError ? `Not valid JSON: ${e.message}` : (e as Error).message, { duration: 12_000 })
    }
  }
  return (
    <>
      <Button size="sm" variant="outline" className="h-7 gap-1.5" onClick={exportAll} title="Every check's settings as JSON">
        <Download className="size-3.5" /> Export
      </Button>
      <Button size="sm" variant="outline" className="h-7 gap-1.5" onClick={() => input.current?.click()} title="Checks from an export: new names are created, the same names updated">
        <FileUp className="size-3.5" /> Import
      </Button>
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void importFile(file)
        }}
      />
    </>
  )
}
