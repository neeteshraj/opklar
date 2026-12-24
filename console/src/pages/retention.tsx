import { useNavigate, useSearch } from '@tanstack/react-router'
import { EventPicker, useEventNames } from '@/components/event-picker'
import { Repeat2 } from '@/components/icons'
import { Empty, ErrorBox, Segmented } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { type Retention, RESERVED, useApi } from '@/lib/api'
import { compact, fmt, percent } from '@/lib/format'
import { cn } from '@/lib/utils'

type Unit = Retention['unit']
const UNITS: Record<Unit, string> = { day: 'Daily', week: 'Weekly', month: 'Monthly' }
const PERIODS: Record<Unit, number> = { day: 14, week: 8, month: 6 }

const whole = (v: number) => percent(v > 0.01 && v < 0.99 ? Math.round(v * 100) / 100 : v)

/** Whether the nth period after a cohort's own is over. Cohorts begin at midnight UTC. */
function isOver(cohort: string, unit: Unit, n: number) {
  const end = new Date(`${cohort}T00:00:00Z`)
  if (unit === 'month') end.setUTCMonth(end.getUTCMonth() + n + 1)
  else end.setUTCDate(end.getUTCDate() + (n + 1) * (unit === 'week' ? 7 : 1))
  return end.getTime() <= Date.now()
}

/** The share that came back in each period, over the cohorts for which it is over: one that still runs reads too low. */
function averages({ cohorts, periods, unit }: Retention) {
  return Array.from({ length: periods }, (_, k) => {
    const over = cohorts.filter((c) => c.returned[k] !== null && isOver(c.cohort, unit, k + 1))
    const people = over.reduce((s, c) => s + c.people, 0)
    return people ? over.reduce((s, c) => s + (c.returned[k] ?? 0), 0) / people : null
  })
}

export function RetentionPage() {
  const search = useSearch({ from: '/retention' })
  const navigate = useNavigate({ from: '/retention' })
  const set = (patch: Partial<typeof search>) => navigate({ search: (s) => ({ ...s, ...patch }), replace: true })
  const names = useEventNames()
  const start = search.start ?? names.data?.events.find((e) => !RESERVED.has(e.event_name))?.event_name
  const unit = search.unit ?? 'week'
  const periods = search.periods ?? PERIODS[unit]
  const { data, error, isPlaceholderData } = useApi<Retention>(start ? '/v1/retention' : null, { start_event: start, return_event: search.back, unit, periods })
  const next = data && averages(data)[0]

  return (
    <>
      <PageBar title="Retention" state={typeof next === 'number' && <span className="num">{whole(next)} come back the next {data!.unit}</span>}>
        <Segmented label="Period" value={unit} onChange={(v) => set({ unit: v, periods: undefined })} options={(Object.keys(UNITS) as Unit[]).map((u) => ({ value: u, label: UNITS[u] }))} />
      </PageBar>
      {names.data && !start ? (
        <Empty icon={<Repeat2 />} title="No events yet">Send events to <code className="font-mono text-sm">/v1/events/batch</code>, and this shows how many of the people who did something come back.</Empty>
      ) : (
        <div className="page @container">
          <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
            People who did
            <EventPicker label="Start event" value={start} onChange={(v) => set({ start: v })} className="text-foreground" />
            for the first time, and later did
            <EventPicker label="Return event" value={search.back} onChange={(v) => set({ back: v })} anyLabel="anything" className="text-foreground" />
          </div>
          <ErrorBox error={names.error ?? error} />
          {data ? <div className={cn('transition-opacity', isPlaceholderData && 'opacity-50 delay-200')}><Cohorts data={data} start={start!} /></div> : !error && !names.error && (
            <div className="grid gap-[5px]" aria-busy aria-label="Loading">
              {Array.from({ length: 9 }, (_, i) => <div key={i} className={cn('placeholder rounded-lg', i ? 'h-9' : 'h-14')} style={{ width: `${100 - i * 8}%` }} />)}
            </div>
          )}
        </div>
      )}
    </>
  )
}

// The more came back, the stronger the green; in the dark never so strong that light words fade on it.
const SHADE = 'bg-[color-mix(in_oklab,var(--green)_calc(12%_+_77%_*_var(--share)),var(--background))] dark:bg-[color-mix(in_oklab,var(--green)_calc(9%_+_44%_*_var(--share)),var(--background))]'
const shade = (share: number) => ({ '--share': Math.min(1, share) }) as React.CSSProperties

/** Everyone who began in the same day, week or month in one row, and how many of them came back in each one after it. */
function Cohorts({ data, start }: { data: Retention; start: string }) {
  const { unit, cohorts } = data
  if (!cohorts.length) return <Empty slim title={`Nobody did ${start} for the first time`}>Not in the last {data.periods + 1} {unit}s. Choose another event, or a longer period.</Empty>
  const people = cohorts.reduce((s, c) => s + c.people, 0)
  const name = (cohort: string) => new Date(`${cohort}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short', ...(unit === 'month' ? { year: 'numeric' } : { day: 'numeric' }) })
  const running = cohorts.some((c) => c.returned.some((r, k) => r !== null && !isOver(c.cohort, unit, k + 1)))
  return (
    <>
      <div className="scrollbar-thin -mx-[5px] overflow-x-auto">
        <table className="num w-full table-fixed border-separate border-spacing-[5px] text-left [--name:5.25rem] @2xl:[--name:8rem]" style={{ minWidth: `calc(var(--name) + ${(data.periods + 1) * 4.2}rem)` }}>
          <thead>
            <tr>
              <th className="sticky left-0 z-10 w-(--name) bg-background font-semibold">On average</th>
              {[people, ...averages(data)].map((v, k) => (
                <th key={k} scope="col" className={cn('h-14 rounded-lg px-2.5 font-normal whitespace-nowrap @2xl:px-3', v === null ? 'bg-panel text-muted-foreground' : SHADE)} style={shade(k ? (v ?? 0) : 1)}>
                  <span className="block text-sm">{k ? `${unit} ${k}` : 'people'}</span>
                  <span className="block text-lg leading-5 font-semibold">{v === null ? '–' : k ? whole(v) : compact(v)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cohorts.map((c) => (
              <tr key={c.cohort}>
                <th scope="row" className="sticky left-0 z-10 bg-background font-normal whitespace-nowrap text-muted-foreground">{unit === 'week' && <span className="@max-2xl:hidden">week of </span>}{name(c.cohort)}</th>
                <td className={cn('h-9 rounded-lg px-2.5 @2xl:px-3', SHADE)} style={shade(1)}>{fmt(c.people)}</td>
                {c.returned.map((r, k) => {
                  if (r === null) return <td key={k} />
                  const share = c.people ? r / c.people : 0
                  const over = isOver(c.cohort, unit, k + 1)
                  return (
                    <td key={k} title={`${fmt(r)} of ${fmt(c.people)}${over ? '' : ` so far, the ${unit} is not over`}`} className={cn('h-9 rounded-lg px-2.5 @2xl:px-3', !over ? 'shadow-[inset_0_0_0_1.5px_color-mix(in_oklab,var(--green)_45%,var(--background))]' : r ? SHADE : 'bg-panel text-muted-foreground')} style={shade(share)}>
                      {whole(share)}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {running && <p className="pt-3 text-sm text-muted-foreground">Outlined: that {unit} is not over yet, so it is left out of the average.</p>}
    </>
  )
}
