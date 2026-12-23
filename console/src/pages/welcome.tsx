import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { type ReactNode, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { ArrowLeft, ArrowRight, BellRing, Check, LayoutDashboard, LayoutGrid, type LucideIcon, Plus, ScrollText, Search, ShieldCheck, Ship, Trash2, Waypoints } from '@/components/icons'
import { CodeBlock, Secret } from '@/components/setup'
import { Logo } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { compact } from '@/lib/format'
import { type ComingFrom, usePreferences, useSavePreferences, type Watch } from '@/lib/preferences'
import { type FreshKey, takeFreshKeys, useCurrentProject } from '@/lib/session'
import { logoOf } from '@/lib/logos'
import { CATEGORIES, type Category, SOURCES, type Source, type Step } from '@/lib/sources'
import { cn } from '@/lib/utils'

type Config = { ingest_url: string; grpc_url: string }
type Usage = { days: { day: string; spans: number; logs: number; metric_points: number; events: number }[]; services: { spans: { service: string; count: number }[]; logs: { service: string; count: number }[] } }

const STEPS = [
  { label: 'Your project', detail: 'Name it, and say what you want to see' },
  { label: 'Connect data', detail: 'Follow one guide and watch data arrive' },
  { label: 'Invite your team', detail: 'One-use links, each with a role' },
  { label: 'Ready', detail: 'Into the console' },
] as const

const WATCH: { value: Watch; title: string; detail: string; icon: LucideIcon }[] = [
  { value: 'services', title: 'Services and requests', detail: 'Traces, latency, errors, and what calls what.', icon: Waypoints },
  { value: 'logs', title: 'Logs', detail: 'Search, patterns, live tail, linked to their traces.', icon: ScrollText },
  { value: 'infrastructure', title: 'Kubernetes and hosts', detail: 'Nodes, pods, deployments, machines, events.', icon: Ship },
  { value: 'product', title: 'Product analytics', detail: 'Events, funnels and retention, beside the telemetry.', icon: LayoutGrid },
]

const FROM: { value: ComingFrom; label: string }[] = [
  { value: 'none', label: 'Nothing yet' },
  { value: 'datadog', label: 'Datadog' },
  { value: 'new-relic', label: 'New Relic' },
  { value: 'grafana', label: 'Grafana and Prometheus' },
  { value: 'elastic', label: 'Elastic' },
  { value: 'signoz', label: 'SigNoz' },
  { value: 'cloudwatch', label: 'CloudWatch' },
  { value: 'honeycomb', label: 'Honeycomb' },
  { value: 'other', label: 'Something else' },
]

// What moving over looks like from each, in a line: OpenTelemetry is the way in from all of them.
const MOVING: Partial<Record<ComingFrom, string>> = {
  datadog: 'Keep your code: point OpenTelemetry SDKs, or the Datadog Agent\u2019s OTLP output, at Opklar.',
  'new-relic': 'New Relic agents speak OTLP too: change the endpoint and key, or move service by service.',
  grafana: 'Send what your OpenTelemetry Collector already gathers here as well, and compare side by side.',
  elastic: 'Ship logs with Fluent Bit or the Collector instead of Beats; traces with OpenTelemetry SDKs.',
  signoz: 'Your OpenTelemetry instrumentation works as it is: change the endpoint and add the ingest key.',
  cloudwatch: 'Run the OpenTelemetry Collector beside your workloads and send to Opklar over OTLP.',
  honeycomb: 'Your OpenTelemetry exporters work as they are: change the endpoint and the key header.',
}

// Taken once, when the journey opens after sign-up: a reload must not show them again.
let freshKeys: FreshKey[] | null = null

/** The first minutes with Opklar: name the project, connect a source and watch data arrive, bring the team. */
export function WelcomePage() {
  freshKeys ??= takeFreshKeys()
  const navigate = useNavigate()
  const project = useCurrentProject()
  const prefs = usePreferences()
  const save = useSavePreferences()
  const [step, setStep] = useState(0)
  const finish = async (to = '/overview') => {
    await save({ onboarded: true }).catch(() => {})
    navigate({ to })
  }

  return (
    <div className="grid min-h-svh bg-background lg:grid-cols-[300px_minmax(0,1fr)]">
      <aside className="hidden border-r bg-card/50 lg:sticky lg:top-0 lg:flex lg:h-svh lg:flex-col lg:px-7 lg:py-7">
        <div className="flex items-center gap-2">
          <Logo className="size-6" />
          <span className="text-[15px] font-semibold tracking-[-0.02em]">Opklar</span>
        </div>
        <ol className="mt-12 grid gap-1" aria-label="Setup steps">
          {STEPS.map((s, i) => (
            <li key={s.label}>
              <button type="button" onClick={() => i < step && setStep(i)} disabled={i >= step} aria-current={i === step ? 'step' : undefined} className={cn('grid w-full grid-cols-[28px_minmax(0,1fr)] gap-3 rounded-lg px-2 py-2.5 text-left disabled:cursor-default', i < step && 'hover:bg-secondary', i === step && 'bg-secondary')}>
                <span className={cn('num grid size-7 place-items-center rounded-full border text-[12px]', i < step && 'border-primary/60 text-primary', i === step && 'border-primary bg-primary text-primary-foreground', i > step && 'text-faint')}>
                  {i < step ? <Check className="size-3.5" /> : i + 1}
                </span>
                <span className="grid gap-0.5">
                  <span className={cn('text-[13px] font-medium', i > step && 'text-muted-foreground')}>{s.label}</span>
                  <span className="text-[11.5px] text-faint">{s.detail}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
        <div className="mt-auto grid gap-3">
          <div className="flex gap-2.5 rounded-lg border bg-background p-3 text-[11.5px] text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-4 text-primary" />
            <span>Self-hosted: everything you send stays on this server, in your own ClickHouse.</span>
          </div>
          <button type="button" onClick={() => finish()} className="text-left text-[12.5px] text-muted-foreground hover:text-foreground">
            Skip setup and open the console
          </button>
        </div>
      </aside>
      <main className="min-w-0 px-6 pt-6 pb-16 sm:px-10 xl:px-16 xl:pt-14">
        <div className="mb-8 flex items-center gap-2 lg:hidden">
          <Logo className="size-6" />
          <span className="text-[15px] font-semibold tracking-[-0.02em]">Opklar</span>
          <span className="num ml-auto text-[12px] text-muted-foreground">Step {step + 1} of {STEPS.length}</span>
          <button type="button" onClick={() => finish()} className="ml-3 text-[12.5px] text-muted-foreground hover:text-foreground">Skip</button>
        </div>
        {step === 0 && <ProjectStep project={project} prefs={prefs} save={save} onNext={() => setStep(1)} />}
        {step === 1 && <ConnectStep projectId={project?.id} watch={prefs.watch ?? []} from={prefs.coming_from} keys={freshKeys} onBack={() => setStep(0)} onNext={() => setStep(2)} />}
        {step === 2 && <TeamStep projectId={project?.id} onBack={() => setStep(1)} onNext={() => setStep(3)} />}
        {step === 3 && <ReadyStep onDone={finish} />}
      </main>
    </div>
  )
}

function Heading({ title, lead }: { title: string; lead: ReactNode }) {
  return (
    <div className="mb-10">
      <h1 className="text-[32px] font-semibold tracking-[-0.03em]">{title}</h1>
      <p className="mt-2 max-w-3xl text-[14.5px] text-muted-foreground">{lead}</p>
    </div>
  )
}

function Footer({ onBack, onNext, next = 'Continue', busy, disabled }: { onBack?: () => void; onNext: () => void; next?: string; busy?: boolean; disabled?: boolean }) {
  return (
    <div className="mt-12 flex items-center gap-3 border-t pt-6">
      {onBack && (
        <Button variant="ghost" onClick={onBack} className="gap-1.5">
          <ArrowLeft className="size-3.5" /> Back
        </Button>
      )}
      <Button onClick={onNext} disabled={busy || disabled} className="ml-auto h-9 gap-1.5 px-5">
        {busy ? 'Saving…' : next} <ArrowRight className="size-3.5" />
      </Button>
    </div>
  )
}

// ---------- 1: the project, and what matters ----------

function ProjectStep({ project, prefs, save, onNext }: { project: ReturnType<typeof useCurrentProject>; prefs: ReturnType<typeof usePreferences>; save: ReturnType<typeof useSavePreferences>; onNext: () => void }) {
  const queryClient = useQueryClient()
  const [name, setName] = useState(project?.name ?? '')
  const [watch, setWatch] = useState<Watch[]>(prefs.watch ?? ['services', 'logs'])
  const [from, setFrom] = useState<ComingFrom | undefined>(prefs.coming_from)
  const [busy, setBusy] = useState(false)
  const canRename = !!project && project.kind !== 'self' && project.scopes?.includes('project:manage') !== false
  const next = async () => {
    setBusy(true)
    try {
      if (project && canRename && name.trim() && name.trim() !== project.name) {
        await api(`/v1/projects/${project.id}`, {}, { method: 'PUT', body: { name: name.trim() } })
        await queryClient.invalidateQueries({ queryKey: ['account'] })
      }
      await save({ watch, ...(from && { coming_from: from }) })
      onNext()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section>
      <Heading title="Welcome to Opklar" lead="A few questions so the next steps fit what you run. Everything here can be changed later." />
      <div className="grid gap-10">
        {canRename && (
          <label className="grid max-w-xl gap-2">
            <span className="text-[13px] font-medium">Name this project</span>
            <span className="text-[12.5px] text-muted-foreground">One project per product or environment: its data, keys and team are its own.</span>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Checkout (production)" maxLength={80} className="h-9" />
          </label>
        )}
        <fieldset className="grid gap-3">
          <legend className="mb-1 text-[13px] font-medium">What do you want to see?</legend>
          <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-4">
            {WATCH.map((w) => {
              const on = watch.includes(w.value)
              return (
                <button
                  key={w.value}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setWatch(on ? watch.filter((x) => x !== w.value) : [...watch, w.value])}
                  className={cn('group relative grid content-start gap-4 rounded-xl border bg-card p-5 text-left transition-colors hover:border-input', on && 'border-primary/60 bg-accent/60 hover:border-primary/60')}
                >
                  <span className={cn('grid size-10 place-items-center rounded-lg border bg-background text-muted-foreground', on && 'border-primary/40 text-primary')}>
                    <w.icon className="size-5" />
                  </span>
                  <span className={cn('absolute top-5 right-5 grid size-4 place-items-center rounded-[4px] border', on && 'border-primary bg-primary text-primary-foreground')}>{on && <Check className="size-3" />}</span>
                  <span className="grid gap-1">
                    <span className="text-[14px] font-medium">{w.title}</span>
                    <span className="text-[12.5px] text-muted-foreground">{w.detail}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </fieldset>
        <fieldset className="grid gap-3">
          <legend className="mb-1 text-[13px] font-medium">What do you use today?</legend>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5" role="radiogroup">
            {FROM.map((f) => {
              const logo = logoOf(`from-${f.value}`)
              return (
                <button
                  key={f.value}
                  type="button"
                  role="radio"
                  aria-checked={from === f.value}
                  onClick={() => setFrom(f.value)}
                  className={cn('flex h-14 items-center gap-3 rounded-xl border bg-card px-3.5 text-left text-[13px] text-muted-foreground transition-colors hover:border-input hover:text-foreground', from === f.value && 'border-primary/60 bg-accent/60 text-foreground')}
                >
                  {logo ? <LogoTile src={logo} size="size-8" /> : <span className="grid size-8 shrink-0 place-items-center rounded-md border bg-background text-[12px] font-semibold text-faint">{f.value === 'none' ? '—' : f.label[0]}</span>}
                  <span className="truncate">{f.label}</span>
                </button>
              )
            })}
          </div>
          {from && MOVING[from] && <p className="text-[12.5px] text-muted-foreground">{MOVING[from]}</p>}
        </fieldset>
      </div>
      <Footer onNext={next} busy={busy} disabled={watch.length === 0} />
    </section>
  )
}

// ---------- 2: a source, its guide, and the first data arriving ----------

function ConnectStep({ projectId, watch, from, keys, onBack, onNext }: { projectId?: string; watch: Watch[]; from?: ComingFrom; keys: FreshKey[] | null; onBack: () => void; onNext: () => void }) {
  const config = useQuery({ queryKey: ['auth-config'], queryFn: () => api<Config>('/v1/auth/config') })
  const [key, setKey] = useState<string | undefined>(keys?.find((k) => k.scope === 'ingest')?.key)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<Category | 'All'>('All')
  // Sources that fit the answers come first.
  const suggested = useMemo(() => {
    const ids = new Set<string>(['curl'])
    if (watch.includes('services')) for (const id of ['node', 'python', 'java', 'go', 'browser']) ids.add(id)
    if (watch.includes('infrastructure')) for (const id of ['kubernetes', 'host']) ids.add(id)
    if (watch.includes('logs')) ids.add('files')
    if (watch.includes('product')) ids.add('events')
    return ids
  }, [watch])
  const [picked, setPicked] = useState<Source>(() => SOURCES.find((s) => suggested.has(s.id) && s.id !== 'curl') ?? SOURCES[0]!)
  const shown = SOURCES.filter((s) => (category === 'All' || s.category === category) && (!query || `${s.label} ${s.blurb}`.toLowerCase().includes(query.toLowerCase())))
    .sort((a, b) => Number(suggested.has(b.id)) - Number(suggested.has(a.id)))

  const [creating, setCreating] = useState(false)
  const createKey = async () => {
    if (!projectId) return
    setCreating(true)
    try {
      const fresh = await api<FreshKey>(`/v1/projects/${projectId}/keys`, {}, { method: 'POST', body: { name: 'Setup guide', scope: 'ingest' } })
      setKey(fresh.key)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setCreating(false)
    }
  }
  const target = { url: config.data?.ingest_url ?? `${location.protocol}//${location.hostname}:8080`, grpc: config.data?.grpc_url ?? '', key: key ?? '<your ingest key>', consoleUrl: `${location.origin}/console` }

  return (
    <section>
      <Heading title="Connect your first source" lead={<>Pick what you run and follow its steps; the address and key are already filled in. {from && MOVING[from]}</>} />
      {key ? (
        keys?.length ? (
          <div className="mb-6 grid gap-2 rounded-lg border border-primary/30 bg-accent/40 p-4">
            <p className="text-[12.5px] text-muted-foreground">
              Your project's ingest key, shown <strong className="text-foreground">this once</strong>. The steps below use it; keep a copy somewhere safe. Only its hash is stored.
            </p>
            <Secret label="Ingest key" value={key} />
          </div>
        ) : null
      ) : (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-lg border bg-card p-4">
          <p className="flex-1 text-[12.5px] text-muted-foreground">The steps need an ingest key. Keys are shown only when they are made, so make one for this guide.</p>
          <Button size="sm" onClick={createKey} disabled={creating || !projectId}>
            {creating ? 'Creating…' : 'Create an ingest key'}
          </Button>
        </div>
      )}
      <Arrival />
      <div className="mt-8 grid items-start gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,620px)]">
        <div className="grid min-w-0 content-start gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-faint" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search sources" aria-label="Search sources" className="h-9 pl-8" />
            </label>
            <div className="flex flex-wrap gap-1.5">
              {(['All', ...CATEGORIES] as const).map((c) => (
                <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(c)} className={cn('h-7 rounded-full border px-3 text-[12px] text-muted-foreground hover:text-foreground', category === c && 'border-primary/60 bg-accent/60 text-foreground')}>
                  {c}
                </button>
              ))}
            </div>
          </div>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-2.5" aria-label="Sources">
            {shown.map((s) => (
              <li key={s.id}>
                <button type="button" aria-pressed={picked.id === s.id} onClick={() => setPicked(s)} className={cn('flex h-full w-full items-center gap-3.5 rounded-xl border bg-card p-3.5 text-left transition-colors hover:border-input', picked.id === s.id && 'border-primary/60 bg-accent/60 hover:border-primary/60')}>
                  <Mark source={s} size="size-11" />
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate text-[13.5px] font-medium">{s.label}</span>
                    <span className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-faint">
                      {suggested.has(s.id) && s.id !== 'curl' && <span className="shrink-0 rounded-full bg-primary/10 px-1.5 text-[10.5px] text-primary">suggested</span>}
                      <span className="truncate">{s.signals.join(' · ')}</span>
                    </span>
                  </span>
                </button>
              </li>
            ))}
            {shown.length === 0 && <li className="p-2 text-[12.5px] text-faint">Nothing by that name yet: any OpenTelemetry SDK works with the Node.js steps' variables.</li>}
          </ul>
        </div>
        <div className="min-w-0 xl:sticky xl:top-6">
          <Guide source={picked} target={target} />
        </div>
      </div>
      <Footer onBack={onBack} onNext={onNext} />
    </section>
  )
}

/** A brand's logo on a light tile, so dark marks (Rust, Linux, curl) read in either theme. */
function LogoTile({ src, size }: { src: string; size: string }) {
  return (
    <span className={cn('grid shrink-0 place-items-center rounded-lg bg-white ring-1 ring-black/5', size)} aria-hidden>
      <img src={src} alt="" className="size-[66%] object-contain" />
    </span>
  )
}

function Mark({ source, size = 'size-8' }: { source: Source; size?: string }) {
  const logo = logoOf(source.id)
  if (logo) return <LogoTile src={logo} size={size} />
  return (
    <span className={cn('num grid shrink-0 place-items-center rounded-lg text-[12px] font-semibold text-white', size)} style={{ background: source.tint }} aria-hidden>
      {source.mark}
    </span>
  )
}

/** One step, for each framework: a row of names, and the files for the one picked. */
function Choices({ choices }: { choices: NonNullable<Step['choices']> }) {
  const [id, setId] = useState(choices[0]!.id)
  const picked = choices.find((c) => c.id === id)!
  return (
    <div className="grid min-w-0 gap-3">
      <div role="radiogroup" aria-label="Framework" className="flex flex-wrap gap-1.5">
        {choices.map((c) => (
          <button key={c.id} type="button" role="radio" aria-checked={c.id === id} onClick={() => setId(c.id)} className={cn('rounded-md border px-2.5 py-1 text-[12px] text-muted-foreground hover:text-foreground', c.id === id && 'border-primary/60 bg-accent/60 text-foreground')}>
            {c.label}
          </button>
        ))}
      </div>
      <p className="text-[12.5px] text-muted-foreground">{picked.note}</p>
      {picked.files.map((f) => (
        <div key={f.file} className="grid min-w-0 gap-1">
          <span className="num text-[11.5px] text-faint">{f.file}</span>
          <CodeBlock code={f.code} />
        </div>
      ))}
    </div>
  )
}

function Guide({ source, target }: { source: Source; target: Parameters<Source['steps']>[0] }) {
  return (
    <article className="min-w-0 rounded-xl border bg-card p-6">
      <div className="mb-6 flex items-start gap-4 border-b pb-5">
        <Mark source={source} size="size-12" />
        <div className="grid gap-1">
          <h2 className="text-[17px] font-semibold tracking-[-0.01em]">{source.label}</h2>
          <p className="text-[12.5px] text-muted-foreground">{source.blurb}</p>
        </div>
      </div>
      <ol className="grid gap-5">
        {source.steps(target).map((s, i) => (
          <li key={s.title} className="grid grid-cols-[24px_minmax(0,1fr)] gap-3">
            <span className="num grid size-6 place-items-center rounded-full border text-[11px] text-muted-foreground">{i + 1}</span>
            <div className="grid min-w-0 gap-2">
              <h3 className="pt-0.5 text-[13px] font-medium">{s.title}</h3>
              {s.note && <p className="text-[12.5px] text-muted-foreground">{s.note}</p>}
              {s.code && <CodeBlock code={s.code} />}
              {s.choices && <Choices choices={s.choices} />}
            </div>
          </li>
        ))}
      </ol>
    </article>
  )
}

/** Watches for the first data: what has arrived today, each signal turning green with where it came from. */
function Arrival() {
  const usage = useQuery({ queryKey: ['welcome-usage'], queryFn: () => api<Usage>('/v1/usage', { days: 1 }), refetchInterval: 3000 })
  const today = usage.data?.days.at(-1)
  const counts = { traces: today?.spans ?? 0, logs: today?.logs ?? 0, metrics: today?.metric_points ?? 0, events: today?.events ?? 0 }
  const from = (list?: { service: string }[]) => list?.[0]?.service
  const rows = [
    { key: 'traces', label: 'Traces', n: counts.traces, from: from(usage.data?.services.spans) },
    { key: 'logs', label: 'Logs', n: counts.logs, from: from(usage.data?.services.logs) },
    { key: 'metrics', label: 'Metrics', n: counts.metrics },
    { key: 'events', label: 'Product events', n: counts.events },
  ]
  const any = rows.some((r) => r.n > 0)
  return (
    <div role="status" aria-live="polite" className="rounded-xl border bg-card p-4">
      <div className="mb-3 flex items-center gap-2 text-[13px] font-medium">
        {any ? <span className="size-2 rounded-full bg-ok" /> : <span className="size-2 animate-pulse rounded-full bg-primary" />}
        {any ? 'Data is arriving' : 'Waiting for your first data…'}
        <span className="ml-auto text-[11.5px] font-normal text-faint">checked every few seconds</span>
      </div>
      <div className="grid gap-2 sm:grid-cols-4">
        {rows.map((r) => (
          <div key={r.key} className={cn('rounded-lg border px-3 py-2', r.n > 0 && 'border-ok/40 bg-ok/5')}>
            <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
              {r.n > 0 ? <Check className="size-3 text-ok" /> : <span className="size-1.5 rounded-full bg-border" />}
              {r.label}
            </div>
            <div className="num mt-0.5 text-[15px]">{r.n > 0 ? compact(r.n) : '—'}</div>
            {r.from && r.n > 0 && <div className="truncate text-[11px] text-faint">from {r.from}</div>}
          </div>
        ))}
      </div>
    </div>
  )
}

// ---------- 3: the team ----------

const ROLES = [
  { value: 'viewer', label: 'Viewer' },
  { value: 'editor', label: 'Editor' },
  { value: 'admin', label: 'Admin' },
] as const

function TeamStep({ projectId, onBack, onNext }: { projectId?: string; onBack: () => void; onNext: () => void }) {
  const [rows, setRows] = useState([{ email: '', role: 'editor' }])
  const [busy, setBusy] = useState(false)
  const filled = rows.filter((r) => r.email.trim())
  const send = async () => {
    if (!projectId || filled.length === 0) return onNext()
    setBusy(true)
    const results = await Promise.allSettled(filled.map((r) => api(`/v1/projects/${projectId}/invites`, {}, { method: 'POST', body: { email: r.email.trim(), role: r.role } })))
    setBusy(false)
    const failed = results.flatMap((r, i) => (r.status === 'rejected' ? [`${filled[i]!.email}: ${(r.reason as Error).message}`] : []))
    if (failed.length) return toast.error(failed.join('\n'))
    toast.success(filled.length === 1 ? 'Invitation sent' : `${filled.length} invitations sent`)
    onNext()
  }
  return (
    <section>
      <Heading title="Bring your team" lead="Each person gets a one-use link for their address, with the role you choose. Viewers read; editors build dashboards and alerts; admins also manage keys and people." />
      <div className="grid items-start gap-8 xl:grid-cols-[minmax(0,1fr)_400px]">
      <div className="grid gap-2 rounded-xl border bg-card p-6">
        <div className="grid grid-cols-[minmax(0,1fr)_160px_36px] gap-2 text-[12px] text-faint">
          <span>Email address</span>
          <span>Role</span>
        </div>
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[minmax(0,1fr)_160px_36px] gap-2">
            <Input type="email" value={r.email} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)))} placeholder="teammate@company.com" aria-label={`Email address ${i + 1}`} className="h-9" />
            <select aria-label={`Role ${i + 1}`} value={r.role} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)))} className="h-9 rounded-md border bg-background px-2 text-[13px]">
              {ROLES.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
            <button type="button" aria-label={`Remove row ${i + 1}`} onClick={() => setRows(rows.length > 1 ? rows.filter((_, j) => j !== i) : [{ email: '', role: 'editor' }])} className="grid size-9 place-items-center rounded-md text-faint hover:bg-secondary hover:text-error">
              <Trash2 className="size-3.5" />
            </button>
          </div>
        ))}
        <button type="button" onClick={() => setRows([...rows, { email: '', role: 'editor' }])} className="mt-1 flex h-8 w-fit items-center gap-1.5 rounded-md border border-dashed px-3 text-[12.5px] text-muted-foreground hover:text-foreground">
          <Plus className="size-3.5" /> Add another
        </button>
      </div>
      <aside className="grid gap-2 rounded-xl border bg-card p-6" aria-label="What each role may do">
        <h2 className="mb-1 text-[13px] font-medium">What each role may do</h2>
        {[
          { role: 'Viewer', text: 'Reads everything in the project: traces, logs, dashboards, alerts. Changes nothing.' },
          { role: 'Editor', text: 'Also builds dashboards, alerts, SLOs and views, triages exceptions and uploads source maps.' },
          { role: 'Admin', text: 'Also manages API keys, members, roles and the audit trail.' },
        ].map((r) => (
          <div key={r.role} className="grid gap-0.5 rounded-lg border bg-background px-3.5 py-3">
            <span className="text-[13px] font-medium">{r.role}</span>
            <span className="text-[12px] text-muted-foreground">{r.text}</span>
          </div>
        ))}
        <p className="mt-1 text-[11.5px] text-faint">Custom roles can be made later under Settings, Roles and access.</p>
      </aside>
      </div>
      <Footer onBack={onBack} onNext={send} busy={busy} next={filled.length ? `Send ${filled.length === 1 ? 'invitation' : `${filled.length} invitations`}` : 'Skip for now'} />
    </section>
  )
}

// ---------- 4: ready ----------

const NEXT: { to: string; title: string; text: string; icon: LucideIcon }[] = [
  { to: '/overview', title: 'Overview', text: 'Services, errors and latency at a glance, filling in as data arrives.', icon: LayoutGrid },
  { to: '/dashboards', title: 'Dashboards', text: 'Build your own from traces, logs and metrics, or start from a template.', icon: LayoutDashboard },
  { to: '/alerts', title: 'Alerts', text: 'Be told when error rates, latency or a log pattern cross a line.', icon: BellRing },
]

function ReadyStep({ onDone }: { onDone: (to?: string) => void }) {
  return (
    <section>
      <div className="mb-10 flex items-center gap-5">
        <Logo className="size-14" />
        <div>
          <h1 className="text-[32px] font-semibold tracking-[-0.03em]">You're set</h1>
          <p className="mt-1 max-w-3xl text-[14.5px] text-muted-foreground">A short checklist on the overview covers what is left, ticking itself off as you go. Or start somewhere else:</p>
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {NEXT.map((n) => (
          <button key={n.to} type="button" onClick={() => onDone(n.to)} className="group grid content-start gap-4 rounded-xl border bg-card p-6 text-left transition-colors hover:border-primary/50">
            <span className="grid size-10 place-items-center rounded-lg border bg-background text-primary">
              <n.icon className="size-5" />
            </span>
            <span className="grid gap-1">
              <span className="flex items-center gap-1.5 text-[14px] font-medium">
                {n.title} <ArrowRight className="size-3.5 text-faint transition-transform group-hover:translate-x-0.5" />
              </span>
              <span className="text-[12.5px] text-muted-foreground">{n.text}</span>
            </span>
          </button>
        ))}
      </div>
      <div className="mt-12 flex border-t pt-6">
        <Button onClick={() => onDone()} className="ml-auto h-9 gap-1.5 px-5">
          Open Opklar <ArrowRight className="size-3.5" />
        </Button>
      </div>
    </section>
  )
}
