import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { ArrowDown, Filter, Plus, X } from '@/components/icons'
import { Fragment, useState } from 'react'
import { EventPicker, useEventNames } from '@/components/event-picker'
import { Empty, ErrorBox, Loading, Panel, Stat, StatStrip } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { type Funnel, RESERVED, useApi } from '@/lib/api'
import { compact, duration, fmt, percent } from '@/lib/format'
import { cn } from '@/lib/utils'
import { iso } from '@/lib/time'

const WINDOWS = { '30m': '30 minutes', '1h': '1 hour', '1d': '1 day', '7d': '7 days', '30d': '30 days' } as const

export function FunnelsPage() {
  const search = useSearch({ from: '/funnels' })
  const navigate = useNavigate({ from: '/funnels' })
  const set = (patch: Partial<typeof search>) => navigate({ search: (s) => ({ ...s, ...patch }), replace: true })
  const range = useTimeRange('7d')
  const names = useEventNames()
  const steps = search.steps ?? []
  const window = (search.window && search.window in WINDOWS ? search.window : '1d') as keyof typeof WINDOWS
  const complete = steps.length >= 2 && steps.every(Boolean)
  const { data, error, isLoading } = useApi<Funnel>(complete ? '/v1/funnels' : null, { steps, window, from: iso(range.from), to: iso(range.to) })
  const result = data?.steps ?? []
  const first = result[0]?.people ?? 0
  const last = result.at(-1)?.people ?? 0
  const worst = result.slice(1).map((s, i) => ({ after: result[i]!.event_name, drop: 1 - s.conversion_from_previous })).sort((a, b) => b.drop - a.drop)[0]
  // The step whose leavers are explained below: the one chosen, else the biggest drop.
  const worstStep = result.length > 1 ? result.slice(1).reduce((best, s, i) => (1 - s.conversion_from_previous > 1 - result[best]!.conversion_from_previous ? i + 1 : best), 1) : 1
  const [picked, setPicked] = useState<number | null>(null)
  const why = picked !== null && picked < result.length ? picked : worstStep
  const setStep = (i: number, v: string | undefined) => set({ steps: steps.map((s, j) => (j === i ? (v ?? '') : s)) })

  return (
    <>
      <PageBar title="Funnels">
        <TimeRangePicker fallback="7d" />
      </PageBar>
      <div className="grid items-start gap-3 p-4 lg:grid-cols-[300px_minmax(0,1fr)]">
        <Panel title="Steps" bodyClassName="p-3">
          {steps.length === 0 ? (
            <Empty icon={<Filter className="size-5" />} title="Build a funnel">
              <Button size="sm" className="mt-2 h-7 rounded-md text-[12px]" onClick={() => {
                const common = (names.data?.events ?? []).map((e) => e.event_name).filter((n) => !RESERVED.has(n)).slice(0, 3)
                set({ steps: common.length >= 2 ? common : ['', ''] })
              }}>Start from your top events</Button>
            </Empty>
          ) : (
            <div className="flex flex-col">
              {steps.map((step, i) => (
                <Fragment key={i}>
                  {i > 0 && <ArrowDown className="mx-auto my-1 size-3 text-faint" />}
                  <div className="flex items-center gap-1.5">
                    <span className="num w-4 text-center text-[11px] text-faint">{i + 1}</span>
                    <EventPicker label={`Step ${i + 1}`} value={step || undefined} onChange={(v) => setStep(i, v)} className="min-w-0 flex-1" />
                    <Button variant="ghost" size="icon" className="size-7" aria-label={`Remove step ${i + 1}`} disabled={steps.length <= 2} onClick={() => set({ steps: steps.filter((_, j) => j !== i) })}><X className="size-3.5" /></Button>
                  </div>
                </Fragment>
              ))}
              {steps.length < 10 && <Button variant="outline" size="sm" className="mt-3 h-7 rounded-md border-dashed text-[12px]" onClick={() => set({ steps: [...steps, ''] })}><Plus className="size-3.5" /> Add step</Button>}
              <div className="mt-4 flex flex-col gap-1 border-t pt-3">
                <span className="text-[11px] text-faint">Finish within</span>
                <Select value={window} onValueChange={(v) => set({ window: v })}>
                  <SelectTrigger size="sm" className="h-7 rounded-md text-[12px]" aria-label="Finish within"><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(WINDOWS).map(([v, l]) => <SelectItem key={v} value={v} className="text-[12.5px]">{l} of step 1</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
          )}
        </Panel>
        <div className="flex min-w-0 flex-col gap-3">
          <ErrorBox error={error} />
          {!complete ? (
            <Panel><Empty title="Choose at least two steps">People who did step 1, then step 2, within the window, count as converting. People are followed across login.</Empty></Panel>
          ) : (
            <>
              <StatStrip>
                <Stat label="Entered" value={compact(first)} />
                <Stat label="Completed" value={compact(last)} />
                <Stat label="Conversion" value={percent(first ? last / first : 0)} />
                <Stat label="Biggest drop-off" value={worst ? percent(worst.drop) : '–'} hint={worst && `after ${worst.after}`} tone={worst && worst.drop > 0.5 ? 'error' : undefined} />
              </StatStrip>
              <Panel title="Conversion by step" bodyClassName="p-4">
                {isLoading ? <Loading rows={steps.length * 2} /> : first === 0 ? <Empty title="Nobody did the first step in this range" /> : (
                  <ol aria-label="Funnel steps" className="flex flex-col">
                    {result.map((s, i) => (
                      <Fragment key={i}>
                        {i > 0 && (
                          <li aria-hidden className="num flex items-center gap-2 py-1.5 pl-1.5 text-[11.5px] text-faint">
                            <span className="h-3 w-px bg-border" />
                            <span className={1 - s.conversion_from_previous > 0.5 ? 'text-error' : ''}>{percent(1 - s.conversion_from_previous)}</span> dropped off
                            <button type="button" onClick={() => setPicked(i)} className={cn('rounded-[3px] px-1.5 hover:bg-secondary hover:text-foreground', why === i && 'bg-primary/10 text-primary')}>why?</button>
                          </li>
                        )}
                        <li className="flex flex-col gap-1.5">
                          <div className="flex items-baseline justify-between gap-4 text-[12.5px]">
                            <span className="num truncate"><span className="mr-2 text-faint">{i + 1}</span>{s.event_name}</span>
                            <span className="num shrink-0"><span className="font-medium">{fmt(s.people)}</span><span className="ml-3 inline-block w-14 text-right text-muted-foreground">{percent(s.conversion_from_start)}</span></span>
                          </div>
                          <div className="h-5 rounded-[3px] bg-muted">
                            <div className="h-full rounded-[3px] bg-primary" style={{ width: `${Math.max(s.conversion_from_start * 100, s.people ? 0.5 : 0)}%`, opacity: 1 - i * (0.45 / Math.max(result.length - 1, 1)) }} />
                          </div>
                        </li>
                      </Fragment>
                    ))}
                  </ol>
                )}
              </Panel>
              {first > 0 && result.length > 1 && <Dropoff steps={steps} window={window} from={range.from} to={range.to} step={why} names={result.map((r) => r.event_name)} onStep={setPicked} />}
            </>
          )}
        </div>
      </div>
    </>
  )
}

type Group = { people: number; traced: number; failed_share: number | null; exception_share: number | null; p95_ms: number | null }
type Dropoff = {
  from_step: string
  to_step: string
  left: Group
  went_on: Group
  exceptions: { type: string; fingerprint: string; service: string; left: number; went_on: number }[]
  failing: { service: string; name: string; left: number; went_on: number }[]
  slow: { service: string; name: string; left_median_ms: number; went_on_median_ms: number }[]
}

/** Why people left after a step: what they ran into, beside the people who went on. */
function Dropoff({ steps, window, from, to, step, names, onStep }: { steps: string[]; window: string; from: number; to: number; step: number; names: string[]; onStep: (k: number) => void }) {
  const { data, error, isLoading } = useApi<Dropoff>('/v1/funnels/dropoff', { steps, window, step, from: iso(from), to: iso(to) })
  const d = data
  const covered = d && d.left.traced > 0 && d.went_on.traced > 0
  return (
    <Panel
      title={<span className="flex items-center gap-2">Why people left <span className="font-normal text-muted-foreground">after {names[step - 1]}</span></span>}
      actions={
        <span className="flex gap-1">
          {names.slice(1).map((n, i) => (
            <button key={n + i} type="button" onClick={() => onStep(i + 1)} title={`${names[i]} → ${n}`} className={cn('num rounded-md border px-2 py-0.5 text-[11.5px]', step === i + 1 ? 'border-primary/50 bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-secondary')}>
              {i + 1} → {i + 2}
            </button>
          ))}
        </span>
      }
      bodyClassName="grid gap-4 p-4"
    >
      <ErrorBox error={error} />
      {isLoading || !d ? (
        <Loading rows={5} />
      ) : !covered ? (
        <Empty title="No requests to compare yet">
          These people sent product events, but no requests carry their id. Set <span className="num">enduser.id</span> (or <span className="num">user.id</span>) on your server spans to the same id your app sends as user_id, and this shows what those who left ran into.
        </Empty>
      ) : (
        <>
          <p className="text-[12.5px] text-muted-foreground">
            Of the {compact(d.left.people)} who did <span className="num text-foreground">{d.from_step}</span> and never <span className="num text-foreground">{d.to_step}</span>, {compact(d.left.traced)} have requests to look at; of the {compact(d.went_on.people)} who went on, {compact(d.went_on.traced)}.
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            <Compare label="Hit a failed request" left={d.left.failed_share} went={d.went_on.failed_share} format={percent} worse="higher" />
            <Compare label="Hit an exception" left={d.left.exception_share} went={d.went_on.exception_share} format={percent} worse="higher" />
            <Compare label="Typical p95 latency" left={d.left.p95_ms} went={d.went_on.p95_ms} format={duration} worse="higher" />
          </div>
          <div className="grid gap-3 xl:grid-cols-3">
            <Ranked title="Exceptions they hit" empty="None among those who left.">
              {d.exceptions.map((e) => (
                <Line key={e.type} left={e.left} went={e.went_on} of={d.left.traced} wentOf={d.went_on.traced}>
                  <Link to="/exceptions/$fingerprint" params={{ fingerprint: e.fingerprint }} className="num truncate hover:text-primary hover:underline">{e.type}</Link>
                  <span className="truncate text-[11px] text-faint">{e.service}</span>
                </Line>
              ))}
            </Ranked>
            <Ranked title="Requests that failed for them" empty="No failed requests among those who left.">
              {d.failing.map((f) => (
                <Line key={f.service + f.name} left={f.left} went={f.went_on} of={d.left.traced} wentOf={d.went_on.traced}>
                  <span className="num truncate">{f.name}</span>
                  <span className="truncate text-[11px] text-faint">{f.service}</span>
                </Line>
              ))}
            </Ranked>
            <Ranked title="Slower for those who left" empty="Nothing was notably slower for them.">
              {d.slow.map((s) => (
                <div key={s.service + s.name} className="grid gap-0.5 py-1.5">
                  <span className="flex items-baseline gap-2 text-[12px]"><span className="num min-w-0 flex-1 truncate">{s.name}</span><span className="num text-error">{duration(s.left_median_ms)}</span></span>
                  <span className="flex items-baseline gap-2 text-[11px] text-faint"><span className="min-w-0 flex-1 truncate">{s.service}</span><span className="num">median, against {duration(s.went_on_median_ms)} for those who went on</span></span>
                </div>
              ))}
            </Ranked>
          </div>
        </>
      )}
    </Panel>
  )
}

/** One measure for those who left beside those who went on, and how many times worse it is. */
function Compare({ label, left, went, format, worse }: { label: string; left: number | null; went: number | null; format: (v: number) => string; worse: 'higher' }) {
  const ratio = left !== null && went ? left / went : left ? Infinity : null
  const bad = ratio !== null && (worse === 'higher' ? ratio >= 1.5 : ratio <= 0.67)
  const max = Math.max(left ?? 0, went ?? 0, 1e-9)
  return (
    <div className="grid gap-2 rounded-md border bg-background p-3">
      <span className="flex items-center justify-between text-[11.5px] text-muted-foreground">
        {label}
        {ratio !== null && Number.isFinite(ratio) && ratio >= 1.15 && <span className={cn('num rounded-[3px] px-1 text-[11px]', bad ? 'bg-error/10 text-error' : 'text-muted-foreground')}>{ratio.toFixed(1)}×</span>}
        {ratio === Infinity && <span className="num rounded-[3px] bg-error/10 px-1 text-[11px] text-error">only them</span>}
      </span>
      {(
        [
          ['Left', left, bad ? 'var(--error)' : 'var(--s3)'],
          ['Went on', went, 'var(--ok)'],
        ] as const
      ).map(([who, v, color]) => (
        <div key={who} className="grid grid-cols-[56px_1fr_64px] items-center gap-2 text-[11.5px]">
          <span className="text-muted-foreground">{who}</span>
          <span className="h-1.5 rounded-full bg-secondary"><span className="block h-full rounded-full" style={{ width: `${((v ?? 0) / max) * 100}%`, background: color }} /></span>
          <span className="num text-right">{v === null ? '–' : format(v)}</span>
        </div>
      ))}
    </div>
  )
}

function Ranked({ title, empty, children }: { title: string; empty: string; children: React.ReactNode[] }) {
  return (
    <div className="grid content-start gap-1 rounded-md border bg-background p-3">
      <span className="text-[12px] font-medium">{title}</span>
      {children.length ? <div className="grid divide-y">{children}</div> : <span className="py-3 text-[12px] text-muted-foreground">{empty}</span>}
    </div>
  )
}

/** A thing they hit: its name, then the share of those who left and of those who went on who hit it. */
function Line({ left, went, of, wentOf, children }: { left: number; went: number; of: number; wentOf: number; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5 py-1.5">
      <span className="flex min-w-0 items-baseline gap-2 text-[12px]">{children}</span>
      <span className="flex items-baseline gap-3 text-[11px]">
        <span className="text-error">{percent(of ? left / of : 0)} of those who left</span>
        <span className="text-faint">{percent(wentOf ? went / wentOf : 0)} of those who went on</span>
      </span>
    </div>
  )
}
