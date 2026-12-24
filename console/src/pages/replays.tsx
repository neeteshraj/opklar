import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { AddToDashboard } from '@/components/add-to-dashboard'
import { type ChartSeries, TimeSeries } from '@/components/chart'
import { FilterBar, SearchBox } from '@/components/filters'
import { BellRing, MonitorPlay, Play } from '@/components/icons'
import { ChartSkeleton, type Column, DataTable, Empty, ErrorBox, Lamp, Once, Panel, Segmented, seriesColor, State, type Tone } from '@/components/kit'
import { useMetric } from '@/components/metric-chart'
import { browserOf, INK, many, mmss, standOfVisits, Wrongs, wrongsOf } from '@/components/replay-kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { type PanelQuery, useApi } from '@/lib/api'
import { ago, clock, compact, percent, signedPercent } from '@/lib/format'
import { activity, pathOf } from '@/lib/replay'
import { useCan } from '@/lib/session'
import { iso } from '@/lib/time'

type Visit = { session_id: string; started_at: string; user_id: string; anonymous_id: string; url: string; user_agent: string; clicks: number; errors: number; requests: number; rage_clicks: number; dead_clicks: number; duration_ms: number }
type Fought = { kind: 'rage' | 'dead'; target: string; text: string; path: string; n: number; sessions: number; last_at: string; session_id: string; at: string }
type Release = { service: string; release: string; sessions: number; people: number; errors: number; free_sessions: number; free_people: number; change: number | null; first_seen: string }
type Range = { from: number; to: number }
type Stand = { tone: Tone; words: string } | null

/** The server sends no more visits than this, and does not say that there were. */
const MOST = 300
const wrongsIn = (v: Visit) => wrongsOf({ rage: v.rage_clicks, errors: v.errors, dead: v.dead_clicks })
const KIND = { rage: { what: 'rage click', tone: 'red' }, dead: { what: 'dead click', tone: 'amber' } } as const

export function ReplaysPage() {
  const search = useSearch({ from: '/replays' })
  const navigate = useNavigate({ from: '/replays' })
  const range = useTimeRange('24h', '30d')
  const window = { from: iso(range.from), to: iso(range.to) }
  const view = search.view ?? 'sessions'
  const set = (patch: Partial<typeof search>) => navigate({ search: (s) => ({ ...s, ...patch }) })
  const visits = useApi<{ sessions: Visit[] }>(view === 'sessions' ? '/v1/replays' : null, { ...window, person: search.person ?? '', errors: String(!!search.errors), frustrated: String(!!search.frustrated) })
  const fought = useApi<{ elements: Fought[] }>(view === 'releases' ? null : '/v1/replays/frustration', window)
  const releases = useApi<{ releases: Release[] }>(view === 'releases' ? '/v1/replays/releases' : null, window)
  const filtered = !!(search.person || search.errors || search.frustrated)
  const stand = view === 'sessions' ? standOfVisits((visits.data?.sessions ?? []).map(wrongsIn), MOST) : view === 'frustration' ? ofFought(fought.data?.elements) : ofReleases(releases.data?.releases)

  return (
    <>
      <PageBar title="Replays" state={stand && <State tone={stand.tone}>{stand.words}</State>}>
        <TimeRangePicker fallback="24h" max="30d" />
      </PageBar>
      <div className="page gap-6">
        <FilterBar>
          <Segmented label="View" value={view} onChange={(v) => set({ view: v === 'sessions' ? undefined : v })} options={[{ value: 'sessions', label: 'Visits' }, { value: 'frustration', label: 'Frustration' }, { value: 'releases', label: 'Releases' }]} />
          {view === 'sessions' && (
            <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
              <SearchBox value={search.person} onCommit={(person) => set({ person })} placeholder="User or device id" label="Filter by person" className="w-60" />
              <Toggle on={!!search.errors} onChange={(on) => set({ errors: on || undefined })}>With errors</Toggle>
              <Toggle on={!!search.frustrated} onChange={(on) => set({ frustrated: on || undefined })}>With rage or dead clicks</Toggle>
            </div>
          )}
        </FilterBar>
        {view === 'sessions' ? (
          <>
            {!filtered && <MostFought elements={fought.data?.elements ?? []} onAll={() => set({ view: 'frustration' })} />}
            <Once of={[visits]} rows={10}><Visits visits={visits.data?.sessions ?? []} filtered={filtered} /></Once>
          </>
        ) : view === 'frustration' ? (
          <Once of={[fought]} rows={6}><Frustration elements={fought.data?.elements ?? []} range={range} /></Once>
        ) : (
          <Once of={[releases]} rows={3}><Releases releases={releases.data?.releases ?? []} range={range} /></Once>
        )}
      </div>
    </>
  )
}

const Toggle = ({ on, onChange, children }: { on: boolean; onChange: (on: boolean) => void; children: ReactNode }) => (
  <Button variant={on ? 'default' : 'outline'} size="sm" aria-pressed={on} onClick={() => onChange(!on)}>{children}</Button>
)

// ---------- the visits ----------

const RANK = { red: 0, amber: 1 }
const rankOf = (v: Visit) => RANK[wrongsIn(v)[0]?.tone ?? 'amber'] + (wrongsIn(v).length ? 0 : 1)

function Visits({ visits, filtered }: { visits: Visit[]; filtered: boolean }) {
  const navigate = useNavigate()
  const columns: Column<Visit>[] = [
    {
      key: 'who',
      header: 'Person',
      cell: (v) => (
        <Named tone={wrongsIn(v)[0]?.tone ?? 'grey'} says={wrongsIn(v).length ? 'went wrong' : undefined} under={<span title={v.url}>{pathOf(v.url)}</span>}>
          <Link to="/replays/$id" params={{ id: v.session_id }} tabIndex={-1} onClick={(e) => e.stopPropagation()} title={v.user_id ? undefined : v.anonymous_id}>{v.user_id || 'Someone'}</Link>
        </Named>
      ),
      sort: (v) => v.user_id || 'Someone',
    },
    {
      key: 'wrong',
      header: 'What went wrong',
      cell: (v) => <Wrongs of={wrongsIn(v)} />,
      sort: (v) => wrongsIn(v).reduce((n, w) => n + w.n * (w.tone === 'red' ? 1000 : 1), 0),
    },
    {
      key: 'activity',
      header: 'Activity',
      cell: (v) => (
        <span className="block h-2 w-24" role="img" aria-label={`Activity ${activity(v)} of 10`} title={[many(v.clicks, 'click'), many(v.requests, 'request'), many(v.errors, 'error')].join(', ')}>
          <span className="block h-full rounded-[3px] bg-bar" style={{ width: `${activity(v) * 10}%` }} />
        </span>
      ),
      sort: activity,
    },
    { key: 'length', header: 'Length', cell: (v) => mmss(v.duration_ms), sort: (v) => v.duration_ms, align: 'right' },
    { key: 'device', header: 'Device', cell: (v) => browserOf(v.user_agent), sort: (v) => browserOf(v.user_agent) },
    { key: 'when', header: 'When', cell: (v) => <span title={clock(v.started_at)}>{ago(v.started_at)}</span>, sort: (v) => v.started_at, align: 'right' },
  ]
  return (
    <DataTable
      // What went wrong first; the server sends the newest first, and that order stays.
      rows={[...visits].sort((a, b) => rankOf(a) - rankOf(b))}
      columns={columns}
      rowKey={(v) => v.session_id}
      onRowClick={(v) => navigate({ to: '/replays/$id', params: { id: v.session_id } })}
      empty={
        filtered ? (
          <Empty icon={<MonitorPlay />} title="No visit matches">Widen the time range or take a filter off.</Empty>
        ) : (
          <Empty icon={<MonitorPlay />} title="No recordings in this period">
            Add Opklar&apos;s replay script to your web app (Settings, Connect data, Session replay) and each visit is recorded, with form fields masked unless you choose otherwise, and linked to the traces of the requests it made.
          </Empty>
        )
      }
    />
  )
}

/** What a row is about: its light, its name, and under it what it is. */
const Named = ({ tone, says, under, children }: { tone: Tone; says?: string; under: ReactNode; children: ReactNode }) => (
  <span className="flex items-center gap-3 py-2">
    <Lamp tone={tone} says={says} />
    <span className="max-w-[24ch] leading-tight sm:max-w-[34ch]">
      <span className="block truncate font-semibold">{children}</span>
      <span className="block truncate text-sm font-normal text-muted-foreground">{under}</span>
    </span>
  </span>
)

/** Above the visits: what people pressed in anger the most, and what they pressed in vain, each with the moment to watch. */
function MostFought({ elements, onAll }: { elements: Fought[]; onAll: () => void }) {
  const top = (['rage', 'dead'] as const).flatMap((kind) => elements.find((e) => e.kind === kind) ?? [])
  if (!top.length) return null
  return (
    <section aria-label="What people fought with" className="num flex flex-wrap items-center gap-x-8 gap-y-1 rounded-xl bg-panel py-2 pr-3 pl-4">
      {top.map((e) => (
        <p key={e.kind} className="flex max-w-full min-w-0 items-center gap-2.5">
          <Lamp tone={KIND[e.kind].tone} />
          <span className="line-clamp-2" title={e.target}><span className="font-semibold">{many(e.n, KIND[e.kind].what)}</span> on {e.text ? `“${e.text}”` : <code className="font-mono text-xs">{e.target}</code>}, {e.path || '/'}</span>
          <Watch moment={e} />
        </p>
      ))}
      {elements.length > top.length && <Button variant="ghost" size="sm" className="ml-auto text-muted-foreground hover:bg-foreground/5" onClick={onAll}>Show all {elements.length}</Button>}
    </section>
  )
}

const Watch = ({ moment: { session_id, at } }: { moment: Fought }) => (
  <Button asChild variant="outline" size="sm"><Link to="/replays/$id" params={{ id: session_id }} search={{ at }}><Play className="size-3" /> Watch</Link></Button>
)
const AlertMe = (rule: { name: string; query: PanelQuery }) => (
  <Button asChild variant="ghost" size="sm" className="text-muted-foreground"><Link to="/alerts" search={{ create: true, ...rule }}><BellRing /> Alert me</Link></Button>
)

// ---------- what they fought with ----------

function ofFought(all: Fought[] = []): Stand {
  const clicks = (['rage', 'dead'] as const).map((kind) => ({ ...KIND[kind], n: all.filter((e) => e.kind === kind).reduce((n, e) => n + e.n, 0) })).filter((c) => c.n)
  return clicks.length ? { tone: clicks[0]!.tone, words: clicks.map((c) => many(c.n, c.what)).join(', ') } : null
}

/** The elements people fought with, those they were angry at first, each with a replay to watch; then when it was. */
function Frustration({ elements, range }: { elements: Fought[]; range: Range }) {
  const canAlert = useCan('alerts:write')
  const columns: Column<Fought>[] = [
    {
      key: 'element',
      header: 'Element',
      cell: (e) => <Named tone={KIND[e.kind].tone} under={<code className="font-mono text-xs" title={e.target}>{e.target}</code>}>{e.text ? `“${e.text}”` : <span className="font-normal text-muted-foreground">no text</span>}</Named>,
      sort: (e) => e.text || e.target,
    },
    { key: 'n', header: 'Clicks', cell: (e) => <span className="num"><span className={INK[KIND[e.kind].tone]}>{compact(e.n)}</span> {KIND[e.kind].what}{e.n === 1 ? '' : 's'}</span>, sort: (e) => e.n },
    { key: 'sessions', header: 'Visits', cell: (e) => compact(e.sessions), sort: (e) => e.sessions, align: 'right' },
    { key: 'page', header: 'Page', cell: (e) => <span className="block max-w-[32ch] truncate" title={e.path || '/'}>{e.path || '/'}</span>, sort: (e) => e.path || '/' },
    { key: 'last', header: 'Last', cell: (e) => <span title={clock(e.last_at)}>{ago(e.last_at)}</span>, sort: (e) => e.last_at, align: 'right' },
    {
      key: 'do',
      header: '',
      cell: (e) => (
        <span className="flex justify-end gap-1">
          {canAlert && <AlertMe name={`${e.kind === 'rage' ? 'Rage' : 'Dead'} clicks on ${e.text || e.target}`} query={{ source: 'replays', measure: 'clicks', kind: e.kind, element: e.target, page: e.path || '/' }} />}
          <Watch moment={e} />
        </span>
      ),
      align: 'right',
      width: '1%',
    },
  ]
  if (!elements.length)
    return (
      <Empty icon={<MonitorPlay />} title="No rage or dead clicks in this period">
        Rage clicks are three or more quick clicks in one spot; dead clicks are clicks on a button or link after which nothing changes. The replay script finds both as they happen.
      </Empty>
    )
  return (
    <>
      <DataTable rows={[...elements].sort((a, b) => RANK[KIND[a.kind].tone] - RANK[KIND[b.kind].tone])} columns={columns} rowKey={(e) => `${e.kind}${e.target}${e.path}`} />
      <Over title="When it happened" query={CLICKS} range={range} bars paint={(all) => all.map((k) => ({ ...k, color: /rage/i.test(k.label) ? 'var(--red)' : 'var(--amber)' }))} />
    </>
  )
}

const CLICKS = { source: 'replays', measure: 'clicks', group_by: 'kind' } as const
const FREE = { source: 'replays', measure: 'error_free', group_by: 'release' } as const
const STEPS = [300, 900, 3600, 21_600, 86_400]

/** What the page lists, over time, to keep on a dashboard. The step still filling is in it: what it holds so far did happen. */
function Over({ title, query, range, bars = false, paint }: { title: string; query: typeof CLICKS | typeof FREE; range: Range; bars?: boolean; paint: (series: ChartSeries[]) => ChartSeries[] }) {
  const m = useMetric({ ...query, step: STEPS.find((s) => (range.to - range.from) / 1000 / s <= 48) }, range)
  const series = paint((m.result.data?.series ?? []).map(({ labels, points }, i) => {
    const at = new Map(points)
    return { label: Object.values(labels).join(', '), color: seriesColor(i), values: m.times.map((t) => at.get(t) ?? null) }
  }))
  return (
    <Panel title={title} className="mt-5" actions={<AddToDashboard panel={{ title: bars ? 'Rage and dead clicks' : title, view: bars ? 'bar' : 'line', width: 6, query }} />}>
      {m.result.data ? <TimeSeries bars={bars} sums={bars} times={m.times} series={series} height={180} format={(v) => m.format(v)} label={series.length === 1 ? series[0]!.label : undefined} /> : m.result.error ? <ErrorBox error={m.result.error} /> : <ChartSkeleton height={180} />}
    </Panel>
  )
}

// ---------- the releases ----------

/** Of fewer visits than this a share says little: the server compares two releases, and a rule judges one, from here on. */
const ENOUGH = 20
/** A share of visits without an error: below 95% broken, below 99% worth a look. */
const toneOf = (free: number): Tone => (free < 0.95 ? 'red' : free < 0.99 ? 'amber' : 'green')

/** How the newest release of each app does, once it has visits enough to tell; the worst of them when there are several. */
function ofReleases(all: Release[] = []): Stand {
  const newest = new Map<string, Release>()
  for (const r of all.filter((r) => r.sessions >= ENOUGH).sort((a, b) => a.first_seen.localeCompare(b.first_seen))) newest.set(r.service, r)
  const worst = [...newest.values()].sort((a, b) => a.free_sessions - b.free_sessions)[0]
  return worst ? { tone: toneOf(worst.free_sessions), words: `${percent(worst.free_sessions)} of visits to ${worst.release || 'the page'} ran without an error` } : null
}

/** Each release of each app: how many visits, and how many people, got through without an error in the page. */
function Releases({ releases, range }: { releases: Release[]; range: Range }) {
  const canAlert = useCan('alerts:write')
  const share = (v: number) => <span className={toneOf(v) === 'green' ? undefined : INK[toneOf(v) as 'red']}>{percent(v)}</span>
  const columns: Column<Release>[] = [
    {
      key: 'release',
      header: 'Release',
      cell: (r) => <Named tone={toneOf(r.free_sessions)} says={toneOf(r.free_sessions) === 'green' ? 'working' : 'needs a look'} under={r.service || 'unknown app'}>{r.release || <span className="font-normal text-muted-foreground">no release named</span>}</Named>,
      sort: (r) => r.release,
    },
    { key: 'free', header: 'Error-free visits', cell: (r) => share(r.free_sessions), sort: (r) => r.free_sessions, align: 'right' },
    {
      key: 'change',
      header: 'Since the last',
      cell: (r) => (r.change === null ? '–' : <span className={r.change <= -0.01 ? 'text-error' : r.change >= 0.01 ? 'text-ok' : undefined}>{signedPercent(r.change)}</span>),
      sort: (r) => r.change ?? 0,
      align: 'right',
    },
    { key: 'people', header: 'Error-free people', cell: (r) => share(r.free_people), sort: (r) => r.free_people, align: 'right' },
    { key: 'sessions', header: 'Visits', cell: (r) => compact(r.sessions), sort: (r) => r.sessions, align: 'right' },
    { key: 'who', header: 'People', cell: (r) => compact(r.people), sort: (r) => r.people, align: 'right' },
    {
      key: 'errors',
      header: 'Errors',
      cell: (r) => (r.errors ? <Link to="/exceptions" search={{ service: [r.service], from: iso(range.from), to: iso(range.to) }} className="text-primary">{compact(r.errors)}</Link> : 0),
      sort: (r) => r.errors,
      align: 'right',
    },
    { key: 'first', header: 'First seen', cell: (r) => <span title={clock(r.first_seen)}>{ago(r.first_seen)}</span>, sort: (r) => r.first_seen, align: 'right' },
    ...(canAlert
      ? [{
          key: 'alert',
          header: '',
          // The app's releases, each on its own: a bad new one is not hidden behind the visits still on the old.
          cell: (r: Release) => <AlertMe name={`Errors in ${r.service || 'the page'}`} query={{ source: 'replays', measure: 'error_free', service: r.service ? [r.service] : undefined, group_by: 'release', min_visits: ENOUGH }} />,
          align: 'right' as const,
          width: '1%',
        }]
      : []),
  ]
  if (!releases.length)
    return (
      <Empty icon={<MonitorPlay />} title="No recordings in this period">
        Name your app&apos;s version with <code className="font-mono text-sm">data-release</code> on the replay script, and each release shows here with the share of visits that ran without an error.
      </Empty>
    )
  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <DataTable rows={releases} columns={columns} rowKey={(r) => `${r.service} ${r.release}`} initialSort={{ key: 'first', desc: true }} />
        <p className="text-sm text-muted-foreground">A release is compared with the one before it once both have {ENOUGH} visits.</p>
      </div>
      {/* The newest release has the first colour. */}
      <Over title="Visits free of errors" query={FREE} range={range} paint={(all) => all.reverse().map((r, i) => ({ ...r, color: seriesColor(i) }))} />
    </>
  )
}
