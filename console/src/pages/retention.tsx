import { useNavigate, useSearch } from '@tanstack/react-router'
import { Repeat2 } from '@/components/icons'
import { TimeSeries } from '@/components/chart'
import { EventPicker, useEventNames } from '@/components/event-picker'
import { Empty, ErrorBox, Loading, Panel, Segmented, Stat, StatStrip } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { type Retention, RESERVED, useApi } from '@/lib/api'
import { compact, fmt, percent } from '@/lib/format'

const UNITS = { day: 'Daily', week: 'Weekly', month: 'Monthly' } as const
type Unit = keyof typeof UNITS
const PERIODS: Record<Unit, number> = { day: 14, week: 8, month: 6 }

function averages(data: Retention) {
  return Array.from({ length: data.periods }, (_, k) => {
    const reached = data.cohorts.filter((c) => c.returned[k] !== null && c.people > 0)
    const people = reached.reduce((s, c) => s + c.people, 0)
    return people ? reached.reduce((s, c) => s + (c.returned[k] ?? 0), 0) / people : null
  })
}

export function RetentionPage() {
  const search = useSearch({ from: '/retention' })
  const navigate = useNavigate({ from: '/retention' })
  const set = (patch: Partial<typeof search>) => navigate({ search: (s) => ({ ...s, ...patch }), replace: true })
  const names = useEventNames()
  const start = search.start ?? names.data?.events.find((e) => !RESERVED.has(e.event_name))?.event_name
  const unit: Unit = search.unit ?? 'week'
  const periods = search.periods ?? PERIODS[unit]
  const { data, error, isLoading } = useApi<Retention>(start ? '/v1/retention' : null, { start_event: start, return_event: search.back, unit, periods })
  const avg = data ? averages(data) : []
  const word = unit === 'day' ? 'Day' : unit === 'week' ? 'Week' : 'Month'

  return (
    <>
      <PageBar title="Retention">
        <Segmented label="Period" value={unit} onChange={(v) => set({ unit: v, periods: undefined })} options={(Object.keys(UNITS) as Unit[]).map((u) => ({ value: u, label: UNITS[u] }))} />
      </PageBar>
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-end gap-2 rounded-md border bg-card p-2.5">
          <label className="flex flex-col gap-1"><span className="text-[11px] text-faint">Cohort: first time they did</span><EventPicker label="Start event" value={start} onChange={(v) => set({ start: v })} className="w-56" /></label>
          <label className="flex flex-col gap-1"><span className="text-[11px] text-faint">Returned when they did</span><EventPicker label="Return event" value={search.back} onChange={(v) => set({ back: v })} anyLabel="any event" className="w-56" /></label>
        </div>
        <ErrorBox error={error} />
        {!start ? <Panel><Empty icon={<Repeat2 className="size-5" />} title="Choose the event that starts a cohort" /></Panel> : isLoading || !data ? <Loading /> : (
          <>
            <StatStrip>
              <Stat label="People in cohorts" value={compact(data.cohorts.reduce((s, c) => s + c.people, 0))} />
              <Stat label={`${word} 1`} value={percent(avg[0])} />
              <Stat label={`${word} ${avg.findLastIndex((a) => a !== null) + 1}`} value={percent([...avg].reverse().find((a) => a !== null))} />
              <Stat label="Cohorts" value={data.cohorts.length} />
            </StatStrip>
            <Panel title="Average retention" bodyClassName="p-3">
              <TimeSeries times={avg.map((_, k) => k + 1)} series={[{ label: 'returned', color: 'var(--s1)', values: avg }]} format={(v) => percent(v)} height={160} area />
            </Panel>
            <Panel title="Cohorts" bodyClassName="scrollbar-thin overflow-x-auto p-3">
              <table className="w-full border-separate border-spacing-[3px] text-[12px]">
                <thead>
                  <tr className="text-faint">
                    <th className="px-1 text-left font-normal">Cohort</th>
                    <th className="px-1 text-right font-normal">People</th>
                    {avg.map((_, k) => <th key={k} className="num px-1 font-normal">{word[0]}{k + 1}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {data.cohorts.map((c) => (
                    <tr key={c.cohort}>
                      <td className="num px-1 whitespace-nowrap">{new Date(`${c.cohort}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })}</td>
                      <td className="num px-1 text-right text-muted-foreground">{fmt(c.people)}</td>
                      {c.returned.map((r, k) => {
                        if (r === null) return <td key={k} />
                        const share = c.people ? r / c.people : 0
                        return (
                          <td key={k} title={`${fmt(r)} of ${fmt(c.people)}`} className="num h-7 min-w-12 rounded-[3px] text-center" style={{ background: `color-mix(in oklab, var(--primary) ${Math.round(6 + Math.min(1, share) ** 0.6 * 70)}%, transparent)` }}>
                            {percent(share)}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          </>
        )}
      </div>
    </>
  )
}
