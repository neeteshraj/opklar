// How much this project sends: per day and per service, and how long each kind of data is kept.
import { DataTable, ErrorBox, Loading, Panel, Segmented, ServiceName, Stat, StatStrip } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { useApi } from '@/lib/api'
import { compact } from '@/lib/format'
import { useState } from 'react'

type Day = { day: string; spans: number; logs: number; metric_points: number; events: number }
type Usage = {
  retention_days: { spans: number; logs: number; metric_points: number; events: number | null }
  days: Day[]
  services: { spans: { service: string; count: number }[]; logs: { service: string; count: number }[] }
}

const SIGNALS = [
  { key: 'spans', label: 'Spans', color: 'var(--s1)', retention: 'spans' },
  { key: 'logs', label: 'Logs', color: 'var(--s2)', retention: 'logs' },
  { key: 'metric_points', label: 'Metric points', color: 'var(--s3)', retention: 'metric_points' },
  { key: 'events', label: 'Events', color: 'var(--s4)', retention: 'events' },
] as const

const kept = (days: number | null) => (days === null ? 'kept until deleted' : `kept ${days} days`)

export function UsagePage() {
  const [days, setDays] = useState('14')
  const usage = useApi<Usage>('/v1/usage', { days: Number(days) })
  const u = usage.data
  const total = (k: (typeof SIGNALS)[number]['key']) => (u?.days ?? []).reduce((n, d) => n + d[k], 0)
  // Per day over the days that received any: a project started yesterday is not averaged over two weeks.
  const perDay = (k: (typeof SIGNALS)[number]['key']) => total(k) / Math.max(1, (u?.days ?? []).filter((d) => d[k] > 0).length)
  return (
    <>
      <PageBar title="Usage">
        <Segmented
          label="Days"
          value={days}
          onChange={setDays}
          options={[
            { value: '7', label: '7 days' },
            { value: '14', label: '14 days' },
            { value: '30', label: '30 days' },
          ]}
        />
      </PageBar>
      <div className="grid gap-3 p-4">
        <ErrorBox error={usage.error} />
        {!u ? (
          <Loading rows={8} />
        ) : (
          <>
            <StatStrip>
              {SIGNALS.map((s) => (
                <Stat key={s.key} label={s.label} value={compact(total(s.key))} hint={`${compact(Math.round(perDay(s.key)))} a day · ${kept(u.retention_days[s.retention])}`} />
              ))}
            </StatStrip>
            <Panel title="Received per day (UTC)" bodyClassName="grid gap-x-6 gap-y-4 p-4 sm:grid-cols-2">
              {SIGNALS.map((s) => (
                <DailyBars key={s.key} label={s.label} color={s.color} days={u.days.map((d) => ({ day: d.day, value: d[s.key] }))} />
              ))}
            </Panel>
            <div className="grid gap-3 xl:grid-cols-2">
              <ByService title="Spans by service" rows={u.services.spans} total={total('spans')} />
              <ByService title="Logs by service" rows={u.services.logs} total={total('logs')} />
            </div>
          </>
        )}
      </div>
    </>
  )
}

function ByService({ title, rows, total }: { title: string; rows: { service: string; count: number }[]; total: number }) {
  return (
    <Panel title={title} bodyClassName="p-1">
      <DataTable
        rows={rows}
        rowKey={(r) => r.service}
        initialSort={{ key: 'count', desc: true }}
        columns={[
          { key: 'service', header: 'Service', cell: (r) => <ServiceName name={r.service} />, sort: (r) => r.service },
          {
            key: 'share',
            header: 'Share',
            cell: (r) => (
              <span className="flex items-center gap-2">
                <span className="h-1.5 w-28 overflow-hidden rounded-full bg-secondary">
                  <span className="block h-full bg-primary/70" style={{ width: `${total ? (r.count / total) * 100 : 0}%` }} />
                </span>
                <span className="num text-[11.5px] text-muted-foreground">{total ? `${Math.round((r.count / total) * 100)}%` : '–'}</span>
              </span>
            ),
          },
          { key: 'count', header: 'Received', align: 'right', cell: (r) => <span className="num">{compact(r.count)}</span>, sort: (r) => r.count },
        ]}
      />
    </Panel>
  )
}

/** One signal per day as bars, on its own scale: spans would flatten everything else on a shared one. */
function DailyBars({ label, color, days }: { label: string; color: string; days: { day: string; value: number }[] }) {
  const max = Math.max(1, ...days.map((d) => d.value))
  const short = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  return (
    <figure className="grid gap-1.5">
      <figcaption className="flex items-baseline justify-between text-[12px]">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <span className="size-2 rounded-[2px]" style={{ background: color }} />
          {label}
        </span>
        <span className="num text-faint">peak {compact(max)}</span>
      </figcaption>
      <div className="flex h-20 items-end gap-[3px] border-b border-border/70">
        {days.map((d) => (
          <div
            key={d.day}
            title={`${short(d.day)}: ${d.value.toLocaleString()}`}
            className="min-w-0 flex-1 rounded-t-[2px] transition-opacity hover:opacity-75"
            style={{ height: d.value ? `${Math.max(3, (d.value / max) * 100)}%` : '1px', background: d.value ? color : 'var(--border)' }}
          />
        ))}
      </div>
      <div className="num flex justify-between text-[10.5px] text-faint">
        <span>{short(days[0]?.day ?? '')}</span>
        <span>{short(days.at(-1)?.day ?? '')}</span>
      </div>
    </figure>
  )
}
