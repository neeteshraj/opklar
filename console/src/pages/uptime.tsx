import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import { useState } from 'react'
import { toast } from 'sonner'
import { TimeSeries } from '@/components/chart'
import { ArrowLeft, Globe, Pencil, Play, Plus, Trash2 } from '@/components/icons'
import { type Column, DataTable, Empty, ErrorBox, Loading, Panel, Segmented, Stat, StatStrip, Switch } from '@/components/kit'
import { Field } from '@/components/query-fields'
import { PageBar } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { type AlertChannel, api, type Severity, useApi } from '@/lib/api'
import { ago, clock, duration, percent } from '@/lib/format'
import { useCan } from '@/lib/session'
import { cn } from '@/lib/utils'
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
  failures: number
  cert_warn_days: number
  severity: Severity
  channels: AlertChannel[]
  enabled: boolean
}
type Bar = { t: number; n: number; failed: number; avg_ms: number | null }
type Check = Spec & {
  id: string
  state: { status: 'up' | 'down' | 'unknown'; since: string; fails: number; last_at?: string; last_error?: string }
  uptime: { day: number | null; week: number | null; month: number | null }
  response: { avg_ms: number | null; p95_ms: number | null }
  cert_expires_at: string | null
  bars: Bar[]
}
type Probe = { ok: boolean; status: number; duration_ms: number; error: string; cert_expires_at?: string | null }
type Detail = Check & { recent: (Probe & { at: string })[] }

const BLANK: Spec = { name: '', url: 'https://', method: 'GET', interval_seconds: 60, timeout_ms: 10_000, expect_status: '2xx', body_contains: '', follow_redirects: true, failures: 2, cert_warn_days: 14, severity: 'critical', channels: [], enabled: true }
const INTERVALS = [30, 60, 300, 600, 3600]
const every = (s: number) => (s < 60 ? `${s}s` : s < 3600 ? `${s / 60}m` : `${s / 3600}h`)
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
  const [editing, setEditing] = useState<{ id?: string; spec: Spec } | null>(null)
  const checks = data?.checks ?? []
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
            <span className="truncate font-medium">{c.name}{!c.enabled && <span className="ml-2 text-[11px] font-normal text-faint">paused</span>}</span>
            <span className="num truncate text-[11.5px] text-faint">{c.method} {c.url}</span>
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
        {canEdit && (
          <Button size="sm" className="h-7 gap-1.5" onClick={() => setEditing({ spec: BLANK })}>
            <Plus className="size-3.5" /> New check
          </Button>
        )}
      </PageBar>
      <div className="grid gap-4 p-4">
        <ErrorBox error={error} />
        <StatStrip loading={isLoading}>
          <Stat label="Checks" value={checks.length} />
          <Stat label="Down now" value={down} tone={down ? 'error' : 'ok'} />
          <Stat label="Up, last 24 hours" value={percent(overall)} tone={overall === null ? undefined : overall >= 0.999 ? 'ok' : overall >= 0.99 ? undefined : 'warn'} />
          <Stat label="Certificates expiring" value={checks.filter((c) => (certDays(c.cert_expires_at) ?? 999) <= Math.max(c.cert_warn_days, 1)).length} />
        </StatStrip>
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
                <Empty icon={<Globe className="size-5" />} title="No uptime checks yet">
                  Oriel probes an address on an interval from this server, records whether it answered and how fast, warns before its TLS certificate expires, and tells your channels when it goes down.
                </Empty>
              }
            />
          )}
        </Panel>
        <StatusPages checks={checks} canEdit={canEdit} />
      </div>
      {editing && <CheckDialog id={editing.id} initial={editing.spec} onClose={() => setEditing(null)} />}
    </>
  )
}

// ---------- public status pages ----------

type PageSpec = { title: string; slug: string; description: string; components: { check_id: string; name: string }[] }
type StatusPage = PageSpec & { id: string }
const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50)

function StatusPages({ checks, canEdit }: { checks: Check[]; canEdit: boolean }) {
  const { data } = useApi<{ pages: StatusPage[] }>('/v1/status-pages')
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<{ id?: string; spec: PageSpec } | null>(null)
  const pages = data?.pages ?? []
  const address = (slug: string) => `${location.origin}/status/${slug}`
  return (
    <Panel
      title="Status pages"
      actions={
        canEdit && checks.length > 0 ? (
          <Button size="sm" variant="outline" className="h-7 gap-1.5" onClick={() => setEditing({ spec: { title: '', slug: '', description: '', components: [] } })}>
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
              </span>
              <span className="text-[12px] text-muted-foreground">{p.components.length} {p.components.length === 1 ? 'component' : 'components'}</span>
              {canEdit && (
                <span className="ml-auto flex gap-1">
                  <Button size="sm" variant="ghost" className="h-7 gap-1.5" onClick={() => setEditing({ id: p.id, spec: { title: p.title, slug: p.slug, description: p.description, components: p.components } })}>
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
      {editing && <PageDialog id={editing.id} initial={editing.spec} checks={checks} onClose={() => setEditing(null)} />}
    </Panel>
  )
}

function PageDialog({ id, initial, checks, onClose }: { id?: string; initial: PageSpec; checks: Check[]; onClose: () => void }) {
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
          <Field label="Description (optional)">
            <Input value={p.description} maxLength={500} placeholder="Live status of the Acme API and website" onChange={(e) => setP({ ...p, description: e.target.value })} className="h-8 text-[12.5px]" />
          </Field>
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
            <Button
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
            </Button>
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
          <span className="num ml-auto text-muted-foreground">
            {c.method} {c.url} · every {every(c.interval_seconds)}
            {c.state.last_at && ` · last checked ${ago(c.state.last_at)}`}
          </span>
        </div>
        <StatStrip>
          <Stat label="Up, 24 hours" value={<span className={uptimeTone(c.uptime.day)}>{percent(c.uptime.day)}</span>} />
          <Stat label="Up, 7 days" value={<span className={uptimeTone(c.uptime.week)}>{percent(c.uptime.week)}</span>} />
          <Stat label="Up, 30 days" value={<span className={uptimeTone(c.uptime.month)}>{percent(c.uptime.month)}</span>} />
          <Stat label="Response, average" value={duration(c.response.avg_ms)} hint={`p95 ${duration(c.response.p95_ms)}`} />
          <Stat label="Certificate" value={<CertTag iso={c.cert_expires_at} warn={c.cert_warn_days} />} hint={c.cert_expires_at ? `expires ${c.cert_expires_at.slice(0, 10)}` : 'not HTTPS, or not checked yet'} />
        </StatStrip>
        <Panel title="Availability, last 7 days" bodyClassName="grid gap-2 p-4">
          <Availability bars={c.bars} hours={24 * 7} segments={168} className="h-8" />
          <div className="flex justify-between text-[11px] text-faint">
            <span>7 days ago</span>
            <span>now</span>
          </div>
        </Panel>
        <Panel title="Response time" bodyClassName="p-3">
          {c.bars.length ? <TimeSeries times={times} series={[{ label: 'average', color: 'var(--s1)', values: times.map((t) => byTime.get(t) ?? null) }]} format={(v) => duration(v)} area height={200} /> : <Empty title="No checks yet" />}
        </Panel>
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
              { key: 'status', header: 'Status', cell: (r) => <span className="num">{r.status || '–'}</span>, width: '80px' },
              { key: 'time', header: 'Time', cell: (r) => <span className="num">{duration(r.duration_ms)}</span>, sort: (r) => r.duration_ms, align: 'right', width: '90px' },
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
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState<Probe | null>(null)
  const queryClient = useQueryClient()
  const email = useApi<{ email: boolean }>('/v1/alerts').data?.email ?? false
  const set = (change: Partial<Spec>) => setS({ ...s, ...change })
  const num = (label: string, value: number, onChange: (v: number) => void, min: number, max: number) => (
    <Field label={label}>
      <Input type="number" min={min} max={max} value={value} onChange={(e) => onChange(Math.min(max, Math.max(min, Number(e.target.value) || min)))} className="num h-8 text-[12.5px]" />
    </Field>
  )
  const valid = s.name.trim() && /^https?:\/\/[^/\s]+/.test(s.url)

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
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{id ? 'Edit uptime check' : 'New uptime check'}</DialogTitle>
          <DialogDescription>This server requests the address on an interval. A check is down after the failures in a row you choose, and up again on its first pass.</DialogDescription>
        </DialogHeader>
        <div className="grid max-h-[65vh] gap-4 overflow-y-auto pr-1">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <Field label="Name">
              <Input value={s.name} onChange={(e) => set({ name: e.target.value })} placeholder="Checkout API" maxLength={200} className="h-8 text-[12.5px]" autoFocus />
            </Field>
            <Field label="Address">
              <div className="flex gap-2">
                <Segmented label="Method" value={s.method} onChange={(method) => set({ method })} options={[{ value: 'GET', label: 'GET' }, { value: 'HEAD', label: 'HEAD' }]} />
                <Input value={s.url} onChange={(e) => set({ url: e.target.value.trim() })} placeholder="https://api.example.com/health" className="num h-8 flex-1 text-[12.5px]" />
              </div>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Every">
              <Segmented label="Interval" value={String(s.interval_seconds)} onChange={(v) => set({ interval_seconds: Number(v) })} options={INTERVALS.map((i) => ({ value: String(i), label: every(i) }))} />
            </Field>
            {num('Timeout, ms', s.timeout_ms, (timeout_ms) => set({ timeout_ms }), 1000, 30_000)}
            {num('Down after failures', s.failures, (failures) => set({ failures }), 1, 10)}
            {num('Certificate warning, days', s.cert_warn_days, (cert_warn_days) => set({ cert_warn_days }), 0, 90)}
          </div>
          <div className="grid gap-3 sm:grid-cols-[180px_minmax(0,1fr)_auto]">
            <Field label="Expected status">
              <Input value={s.expect_status} onChange={(e) => set({ expect_status: e.target.value })} placeholder="2xx, 301" className="num h-8 text-[12.5px]" />
            </Field>
            <Field label="Response contains (optional)">
              <Input value={s.body_contains} onChange={(e) => set({ body_contains: e.target.value })} placeholder="ok" maxLength={200} disabled={s.method === 'HEAD'} className="h-8 text-[12.5px]" />
            </Field>
            <Field label="Follow redirects">
              <div className="flex h-8 items-center"><Switch on={s.follow_redirects} onChange={(follow_redirects) => set({ follow_redirects })} label="Follow redirects" /></div>
            </Field>
          </div>
          <Field label="Severity">
            <Segmented label="Severity" value={s.severity} onChange={(severity) => set({ severity })} options={[{ value: 'critical', label: 'Critical' }, { value: 'warning', label: 'Warning' }, { value: 'info', label: 'Info' }]} />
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
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            className="mr-auto"
            disabled={!valid || busy}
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
