// How much this project sends, per day and by service, and how long each kind of data is kept.
import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { FlowArrow } from '@/components/icons'
import { DataTable, Empty, ErrorBox, Loading, Meter, Panel, Segmented } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { useApi } from '@/lib/api'
import { compact, fmt, percent } from '@/lib/format'
import { cn } from '@/lib/utils'

type Signal = 'spans' | 'logs' | 'metric_points' | 'events'
type Sender = { service: string; count: number }
type Usage = { days: ({ day: string } & Record<Signal, number>)[]; services: { spans: Sender[]; logs: Sender[] } }
/** Days each kind is kept, as the server's owner set it; null is until it is deleted. */
type Kept = Record<'traces' | 'logs' | 'metrics' | 'events', number | null>

/** What is counted, what it is called, and what its retention is called. */
const SIGNALS: [Signal, string, keyof Kept][] = [['spans', 'Spans', 'traces'], ['logs', 'Log lines', 'logs'], ['metric_points', 'Metric points', 'metrics'], ['events', 'Events', 'events']]
/** The answer never lists more services than this. */
const MOST = 20

export function UsagePage() {
  const [days, setDays] = useState('14')
  const { data: u, error, isPlaceholderData } = useApi<Usage>('/v1/usage', { days: Number(days) })
  const kept = useApi<{ retention: Kept }>('/v1/server/retention', {}, { staleTime: 5 * 60_000 }).data?.retention
  const navigate = useNavigate()
  const total = (k: Signal) => (u?.days ?? []).reduce((n, d) => n + d[k], 0)
  const first = u?.services.spans[0] ?? u?.services.logs[0]
  return (
    <>
      <PageBar title="Usage" state={first && <span><span className="font-medium text-foreground">{first.service}</span> sends the most</span>}>
        <Segmented label="Days" value={days} onChange={setDays} options={['7', '14', '30'].map((value) => ({ value, label: `${value} days` }))} />
      </PageBar>
      <div className={cn('page @container transition-opacity', isPlaceholderData && 'opacity-50 delay-200')}>
        <ErrorBox error={error} />
        {u && SIGNALS.every(([k]) => !total(k)) ? (
          <Empty icon={<FlowArrow />} title={`Nothing arrived in the last ${days} days`}>
            <p>Once your services send something, this shows how much, and which of them sends the most.</p>
            <Button asChild className="mt-5"><Link to="/settings" search={{ section: 'connect' }}>Connect data</Link></Button>
          </Empty>
        ) : !error && (
          <>
            <section className="grid gap-5">
              <h2 className="sr-only">What arrives each day</h2>
              <div className="grid grid-cols-2 gap-x-8 gap-y-9 @4xl:grid-cols-4">
                {SIGNALS.map(([k, name, keep]) => <Arrived key={k} name={name} days={u?.days.map((d) => ({ day: d.day, n: d[k] }))} kept={kept?.[keep]} />)}
              </div>
              <p className="text-sm text-muted-foreground">A day is counted from midnight to midnight UTC. How long each is kept is set in <Link to="/settings" search={{ section: 'retention' }} className="text-primary">Data retention</Link>.</p>
            </section>
            {u ? (
              <div className="grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-11 @4xl:grid-cols-2">
                <Senders title="Who sends the most spans" rows={u.services.spans} total={total('spans')} onOpen={(service) => navigate({ to: '/services/$service', params: { service } })} />
                <Senders title="Who writes the most logs" rows={u.services.logs} total={total('logs')} onOpen={(service) => navigate({ to: '/logs', search: { service: [service] } })} />
              </div>
            ) : (
              <Loading rows={8} />
            )}
          </>
        )}
      </div>
    </>
  )
}

const dayName = (day: string, weekday?: 'short') => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', weekday, month: 'short', day: 'numeric' })

/** One kind of data: how much of it came, and each day as a bar, on a scale of its own. The day under the pointer takes the place of the sum. */
function Arrived({ name, days, kept }: { name: string; days?: { day: string; n: number }[]; kept?: number | null }) {
  const [at, setAt] = useState<number>()
  if (!days) {
    return (
      <div aria-busy aria-label="Loading">
        <p className="text-sm text-muted-foreground">{name}</p>
        <div className="placeholder mt-2.5 h-5 w-24 rounded-md" />
        <div className="placeholder mt-3 h-2.5 w-32 rounded-full" />
        <div className="placeholder mt-5 h-28 rounded-lg" />
      </div>
    )
  }
  const total = days.reduce((s, d) => s + d.n, 0)
  const most = Math.max(...days.map((d) => d.n))
  // Over the days that got any: a project that began yesterday is not averaged over two weeks.
  const perDay = total / Math.max(1, days.filter((d) => d.n > 0).length)
  const last = days.length - 1
  const pointed = at === undefined ? undefined : days[at]
  const facts = [total > 0 && `${compact(Math.round(perDay))} a day`, kept !== undefined && `kept ${kept === null ? 'until deleted' : `${kept} ${kept === 1 ? 'day' : 'days'}`}`].filter(Boolean).join(', ').replace(/^k/, 'K')
  return (
    <div>
      <p className="text-sm text-muted-foreground">{name}</p>
      <p className="num mt-1 text-2xl font-semibold tracking-[-0.03em]">{pointed ? fmt(pointed.n) : compact(total)}</p>
      <p className="num mt-0.5 min-h-9 text-sm text-pretty text-muted-foreground @4xl:min-h-0">{pointed ? (at === last ? 'today so far' : dayName(pointed.day, 'short')) : facts}</p>
      <div role="img" aria-label={`${name} a day since ${dayName(days[0]!.day)}: ${compact(most)} at most`} className="mt-4 flex h-28 items-end border-b border-input" onPointerLeave={() => setAt(undefined)}>
        {days.map((d, i) => (
          <span key={d.day} className="flex h-full flex-1 items-end px-px" onPointerEnter={() => setAt(i)}>
            {d.n > 0 && <span className={cn('min-h-0.5 w-full rounded-t-[3px] bg-foreground transition-opacity', at !== undefined && at !== i && 'opacity-30')} style={{ height: `${(d.n / most) * 100}%` }} />}
          </span>
        ))}
      </div>
      <p className="num mt-1.5 flex justify-between text-xs text-faint"><span>{dayName(days[0]!.day)}</span><span>today</span></p>
    </div>
  )
}

/** The services that send the most of one kind, each with its share of all of it. */
function Senders({ title, rows, total, onOpen }: { title: string; rows: Sender[]; total: number; onOpen: (service: string) => void }) {
  return (
    <Panel title={title}>
      <DataTable
        rows={rows}
        rowKey={(r) => r.service}
        onRowClick={(r) => onOpen(r.service)}
        initialSort={{ key: 'count', desc: true }}
        empty={<Empty slim title="Nobody">None arrived in these days.</Empty>}
        columns={[
          { key: 'service', header: 'Service', cell: (r) => <span className="block max-w-[20ch] truncate" title={r.service}>{r.service}</span>, sort: (r) => r.service },
          { key: 'bar', header: '', width: '50%', cell: (r) => <Meter value={r.count / total} className="min-w-16" /> },
          { key: 'share', header: 'Share', align: 'right', cell: (r) => percent(r.count / total) },
          { key: 'count', header: 'Received', align: 'right', cell: (r) => compact(r.count), sort: (r) => r.count },
        ]}
      />
      {rows.length === MOST && <p className="pt-3 text-sm text-muted-foreground">The {MOST} that send the most.</p>}
    </Panel>
  )
}
