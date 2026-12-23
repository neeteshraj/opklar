import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useState } from 'react'
import { BellRing, Play } from '@/components/icons'
import { type Column, DataTable, Empty, ErrorBox, Loading, Panel, Segmented } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Switch } from '@/components/kit'
import { AddToDashboard } from '@/components/add-to-dashboard'
import { Input } from '@/components/ui/input'
import { useApi } from '@/lib/api'
import { Avatar, browserOf, mmss } from '@/components/replay-kit'
import { ago, clock, compact, percent, signedPercent } from '@/lib/format'
import { activity, pathOf } from '@/lib/replay'
import { useCan } from '@/lib/session'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

type Session = { session_id: string; started_at: string; ended_at: string; user_id: string; anonymous_id: string; url: string; user_agent: string; chunks: number; clicks: number; errors: number; requests: number; rage_clicks: number; dead_clicks: number; bytes: number; duration_ms: number }
type FrustratedElement = { kind: 'rage' | 'dead'; target: string; text: string; path: string; n: number; sessions: number; last_at: string; session_id: string; at: string }

type Release = { service: string; release: string; sessions: number; people: number; errors: number; free_sessions: number; free_people: number; change: number | null; first_seen: string; last_seen: string }

// ---------- the list ----------

export function ReplaysPage() {
  const search = useSearch({ from: '/replays' })
  const navigate = useNavigate({ from: '/replays' })
  const range = useTimeRange('24h', '30d')
  const [person, setPerson] = useState(search.person ?? '')
  const errorsOnly = !!search.errors
  const frustratedOnly = !!search.frustrated
  const view = search.view ?? 'sessions'
  const { data, error, isLoading } = useApi<{ sessions: Session[] }>(view === 'sessions' ? '/v1/replays' : null, { from: iso(range.from), to: iso(range.to), person: search.person ?? '', errors: String(errorsOnly), frustrated: String(frustratedOnly) })
  const sessions = data?.sessions ?? []

  const count = (n: number, tone: string) => <span className={cn('num', n ? tone : 'text-faint')}>{n}</span>
  const columns: Column<Session>[] = [
    {
      key: 'who',
      header: 'Replay',
      cell: (s) => (
        <span className="flex min-w-0 items-center gap-2.5 py-1.5">
          <Avatar name={s.user_id || s.anonymous_id} known={!!s.user_id} />
          <span className="grid min-w-0">
            <span className="truncate font-medium">{s.user_id || 'Anonymous visitor'}</span>
            <span className="truncate text-[11.5px] text-faint" title={s.url}>
              <span title={clock(s.started_at)}>{ago(s.started_at)}</span> · <span className="num">{pathOf(s.url)}</span>
            </span>
          </span>
        </span>
      ),
      sort: (s) => s.started_at,
    },
    { key: 'browser', header: 'Browser', cell: (s) => <span className="text-muted-foreground">{browserOf(s.user_agent)}</span>, sort: (s) => browserOf(s.user_agent), width: '160px' },
    { key: 'length', header: 'Duration', cell: (s) => <span className="num">{mmss(s.duration_ms)}</span>, sort: (s) => s.duration_ms, align: 'right', width: '90px' },
    { key: 'dead', header: 'Dead clicks', cell: (s) => count(s.dead_clicks, 'text-foreground'), sort: (s) => s.dead_clicks, align: 'right', width: '100px' },
    { key: 'rage', header: 'Rage clicks', cell: (s) => count(s.rage_clicks, 'text-warn'), sort: (s) => s.rage_clicks, align: 'right', width: '100px' },
    { key: 'errors', header: 'Errors', cell: (s) => count(s.errors, 'text-error'), sort: (s) => s.errors, align: 'right', width: '80px' },
    {
      key: 'activity',
      header: 'Activity',
      cell: (s) => {
        const n = activity(s)
        return (
          <span className="flex justify-end gap-[3px]" role="img" aria-label={`Activity ${n} of 10`} title={`${s.clicks} clicks, ${s.requests} requests, ${s.errors} errors`}>
            {Array.from({ length: 10 }, (_, i) => (
              <span key={i} className={cn('h-3 w-[3px] rounded-full', i < n ? 'bg-primary' : 'bg-secondary')} />
            ))}
          </span>
        )
      },
      sort: activity,
      align: 'right',
      width: '110px',
    },
  ]

  return (
    <>
      <PageBar title="Replays">
        <TimeRangePicker fallback="24h" max="30d" />
      </PageBar>
      <div className="grid gap-4 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented label="View" value={view} onChange={(v) => navigate({ search: (s) => ({ ...s, view: v === 'sessions' ? undefined : v }) })} options={[{ value: 'sessions', label: 'Sessions' }, { value: 'frustration', label: 'Frustration' }, { value: 'releases', label: 'Releases' }]} />
          {view === 'sessions' && (
          <>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              navigate({ search: (s) => ({ ...s, person: person.trim() || undefined }) })
            }}
          >
            <Input value={person} onChange={(e) => setPerson(e.target.value)} placeholder="A person: user or device id" className="h-8 w-64 text-[12.5px]" aria-label="Filter by person" />
          </form>
          <label className="flex items-center gap-2 text-[12.5px]">
            <Switch on={errorsOnly} onChange={(v) => navigate({ search: (s) => ({ ...s, errors: v || undefined }) })} label="Only sessions with errors" />
            Only sessions with errors
          </label>
          <label className="flex items-center gap-2 text-[12.5px]">
            <Switch on={frustratedOnly} onChange={(v) => navigate({ search: (s) => ({ ...s, frustrated: v || undefined }) })} label="Only sessions with rage or dead clicks" />
            Only rage or dead clicks
          </label>
          </>
          )}
        </div>
        {view === 'releases' ? <ReleasesView from={range.from} to={range.to} /> : view === 'frustration' ? <FrustrationView from={range.from} to={range.to} /> : (
        <>
        <ErrorBox error={error} />
        <div className="grid gap-4 md:grid-cols-2">
          <MostFought kind="dead" from={range.from} to={range.to} onAll={() => navigate({ search: (s) => ({ ...s, view: 'frustration' }) })} />
          <MostFought kind="rage" from={range.from} to={range.to} onAll={() => navigate({ search: (s) => ({ ...s, view: 'frustration' }) })} />
        </div>
        <Panel bodyClassName="p-0">
          {isLoading ? (
            <Loading rows={8} />
          ) : (
            <DataTable
              rows={sessions}
              columns={columns}
              rowKey={(s) => s.session_id}
              onRowClick={(s) => navigate({ to: '/replays/$id', params: { id: s.session_id } })}
              empty={
                <Empty icon={<Play className="size-5" />} title="No recordings in this period">
                  Add Opklar&apos;s replay script to your web app (Settings, Connect data, Session replay) and each visit is recorded, with form fields masked unless you choose otherwise, and linked to the traces of the requests it made.
                </Empty>
              }
            />
          )}
        </Panel>
        </>
        )}
      </div>
    </>
  )
}

/** Beside the sessions: the three elements most often clicked in vain, or in anger. */
function MostFought({ kind, from, to, onAll }: { kind: 'rage' | 'dead'; from: number; to: number; onAll: () => void }) {
  const { data, isLoading } = useApi<{ elements: FrustratedElement[] }>('/v1/replays/frustration', { from: iso(from), to: iso(to) })
  const top = (data?.elements ?? []).filter((e) => e.kind === kind).slice(0, 3)
  return (
    <Panel
      title={kind === 'rage' ? 'Most rage clicks' : 'Most dead clicks'}
      actions={
        <button type="button" onClick={onAll} className="text-[11.5px] text-muted-foreground hover:text-foreground">
          Show all
        </button>
      }
      bodyClassName="grid min-h-[104px] content-start"
    >
      {isLoading ? (
        <Loading rows={3} />
      ) : top.length ? (
        top.map((e) => (
          <Link key={`${e.target}${e.path}`} to="/replays/$id" params={{ id: e.session_id }} search={{ at: e.at }} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-border/60 px-3 py-2 text-[12.5px] last:border-0 hover:bg-row-hover">
            <span className="truncate" title={e.target}>
              {e.text ? `“${e.text}”` : <span className="num text-[11.5px]">{e.target}</span>} <span className="num text-[11.5px] text-faint">{e.path || '/'}</span>
            </span>
            <span className={cn('num', kind === 'rage' ? 'text-warn' : 'text-muted-foreground')}>{e.n}</span>
          </Link>
        ))
      ) : (
        <p className="px-3 py-3 text-[12.5px] text-faint">{kind === 'rage' ? 'Nobody clicked one spot again and again in this period.' : 'Every click on a button or link did something in this period.'}</p>
      )}
    </Panel>
  )
}

/** The elements people fought with: rage clicks and dead clicks, most first, each with a replay to watch. */
function FrustrationView({ from, to }: { from: number; to: number }) {
  const { data, error, isLoading } = useApi<{ elements: FrustratedElement[] }>('/v1/replays/frustration', { from: iso(from), to: iso(to) })
  const canAlert = useCan('alerts:write')
  const columns: Column<FrustratedElement>[] = [
    {
      key: 'kind',
      header: 'What',
      cell: (e) => <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', e.kind === 'rage' ? 'bg-warn/15 text-warn' : 'bg-secondary text-muted-foreground')}>{e.kind === 'rage' ? 'Rage clicks' : 'Dead clicks'}</span>,
      sort: (e) => e.kind,
      width: '120px',
    },
    {
      key: 'element',
      header: 'Element',
      cell: (e) => (
        <span className="grid min-w-0">
          <span className="truncate">{e.text ? `“${e.text}”` : <span className="text-muted-foreground">no text</span>}</span>
          <span className="num truncate text-[11.5px] text-faint" title={e.target}>{e.target}</span>
        </span>
      ),
    },
    { key: 'page', header: 'Page', cell: (e) => <span className="num truncate text-muted-foreground">{e.path || '/'}</span>, width: '220px' },
    { key: 'n', header: 'Clicks', cell: (e) => <span className="num">{e.n}</span>, sort: (e) => e.n, align: 'right', width: '80px' },
    { key: 'sessions', header: 'Sessions', cell: (e) => <span className="num text-muted-foreground">{e.sessions}</span>, sort: (e) => e.sessions, align: 'right', width: '90px' },
    { key: 'last', header: 'Last', cell: (e) => <span className="text-muted-foreground">{clock(e.last_at)}</span>, sort: (e) => e.last_at, align: 'right', width: '170px' },
    {
      key: 'watch',
      header: '',
      cell: (e) => (
        <Link to="/replays/$id" params={{ id: e.session_id }} search={{ at: e.at }} className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11.5px] text-muted-foreground hover:text-foreground">
          <Play className="size-3" /> Watch
        </Link>
      ),
      width: '90px',
    },
    ...(canAlert
      ? [{
          key: 'alert',
          header: '',
          cell: (e: FrustratedElement) => (
            <Link
              to="/alerts"
              search={{ create: true, name: `${e.kind === 'rage' ? 'Rage' : 'Dead'} clicks on ${e.text || e.target}`, query: { source: 'replays', measure: 'clicks', kind: e.kind, element: e.target, page: e.path || '/' } }}
              className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11.5px] text-muted-foreground hover:text-foreground"
            >
              <BellRing className="size-3" /> Alert me
            </Link>
          ),
          width: '100px',
        }]
      : []),
  ]
  return (
    <>
      <ErrorBox error={error} />
      <Panel
        title="Elements"
        actions={<AddToDashboard panel={{ title: 'Rage and dead clicks', view: 'bar', width: 6, query: { source: 'replays', measure: 'clicks', group_by: 'kind' } }} />}
        bodyClassName="p-0"
      >
        {isLoading ? (
          <Loading rows={6} />
        ) : (
          <DataTable
            rows={data?.elements ?? []}
            columns={columns}
            rowKey={(e) => `${e.kind}${e.target}${e.path}`}
            initialSort={{ key: 'n', desc: true }}
            empty={
              <Empty icon={<Play className="size-5" />} title="No rage or dead clicks in this period">
                Rage clicks are three or more quick clicks in one spot; dead clicks are clicks on a button or link after which nothing changes. The replay script finds both as they happen.
              </Empty>
            }
          />
        )}
      </Panel>
    </>
  )
}

/** Each release of each app: how many visits, and how many people, got through without an error in the page. */
function ReleasesView({ from, to }: { from: number; to: number }) {
  const { data, error, isLoading } = useApi<{ releases: Release[] }>('/v1/replays/releases', { from: iso(from), to: iso(to) })
  const canAlert = useCan('alerts:write')
  const share = (v: number) => <span className={cn('num', v < 0.95 ? 'text-error' : v < 0.99 ? 'text-warn' : 'text-ok')}>{percent(v)}</span>
  const columns: Column<Release>[] = [
    {
      key: 'release',
      header: 'Release',
      cell: (r) => (
        <span className="grid min-w-0 py-1.5">
          <span className="num truncate font-medium">{r.release || <span className="text-muted-foreground">no release named</span>}</span>
          <span className="truncate text-[11.5px] text-faint">{r.service || 'unknown app'}</span>
        </span>
      ),
      sort: (r) => r.release,
    },
    { key: 'free', header: 'Error-free visits', cell: (r) => share(r.free_sessions), sort: (r) => r.free_sessions, align: 'right', width: '140px' },
    {
      key: 'change',
      header: 'Since the last',
      cell: (r) => (r.change === null ? <span className="text-faint">–</span> : <span className={cn('num', r.change <= -0.01 ? 'text-error' : r.change >= 0.01 ? 'text-ok' : 'text-muted-foreground')}>{signedPercent(r.change)}</span>),
      sort: (r) => r.change ?? 0,
      align: 'right',
      width: '120px',
    },
    { key: 'people', header: 'Error-free people', cell: (r) => share(r.free_people), sort: (r) => r.free_people, align: 'right', width: '140px' },
    { key: 'sessions', header: 'Visits', cell: (r) => <span className="num">{compact(r.sessions)}</span>, sort: (r) => r.sessions, align: 'right', width: '90px' },
    { key: 'who', header: 'People', cell: (r) => <span className="num text-muted-foreground">{compact(r.people)}</span>, sort: (r) => r.people, align: 'right', width: '90px' },
    {
      key: 'errors',
      header: 'Errors',
      cell: (r) =>
        r.errors ? (
          <Link to="/exceptions" search={{ service: [r.service], from: iso(from), to: iso(to) }} className="num text-primary hover:underline">
            {compact(r.errors)}
          </Link>
        ) : (
          <span className="num text-faint">0</span>
        ),
      sort: (r) => r.errors,
      align: 'right',
      width: '90px',
    },
    { key: 'first', header: 'First seen', cell: (r) => <span className="text-muted-foreground" title={clock(r.first_seen)}>{ago(r.first_seen)}</span>, sort: (r) => r.first_seen, align: 'right', width: '120px' },
    ...(canAlert
      ? [{
          key: 'alert',
          header: '',
          // The app's releases, each on its own: a bad new one is not hidden behind the visits still on the old.
          cell: (r: Release) => (
            <Link
              to="/alerts"
              search={{ create: true, name: `Errors in ${r.service || 'the page'}`, query: { source: 'replays', measure: 'error_free', service: r.service ? [r.service] : undefined, group_by: 'release', min_visits: 20 } }}
              className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11.5px] text-muted-foreground hover:text-foreground"
            >
              <BellRing className="size-3" /> Alert me
            </Link>
          ),
          width: '100px',
        }]
      : []),
  ]
  return (
    <>
      <ErrorBox error={error} />
      <Panel
        title="Releases"
        actions={
          <>
            <span className="text-[11.5px] text-faint">compared once both releases have 20 visits</span>
            <AddToDashboard panel={{ title: 'Visits free of errors', view: 'line', width: 6, query: { source: 'replays', measure: 'error_free', group_by: 'release' } }} />
          </>
        }
        bodyClassName="p-0"
      >
        {isLoading ? (
          <Loading rows={6} />
        ) : (
          <DataTable
            rows={data?.releases ?? []}
            columns={columns}
            rowKey={(r) => `${r.service} ${r.release}`}
            initialSort={{ key: 'first', desc: true }}
            empty={
              <Empty icon={<Play className="size-5" />} title="No recordings in this period">
                Name your app&apos;s version with <span className="num">data-release</span> on the replay script, and each release shows here with the share of visits that ran without an error.
              </Empty>
            }
          />
        )}
      </Panel>
    </>
  )
}
