import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { Fragment, useRef, useState } from 'react'
import { EventPicker, Pick, useEventNames } from '@/components/event-picker'
import { Funnel as FunnelIcon, Plus, X } from '@/components/icons'
import { DataTable, Empty, ErrorBox, Loading, Meter, Panel } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { type Funnel, RESERVED, useApi } from '@/lib/api'
import { duration, fmt, percent } from '@/lib/format'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

/** Whole numbers: of a few hundred people a tenth of a percent says nothing. */
const share = (v: number) => percent(v > 0.01 && v < 0.99 ? Math.round(v * 100) / 100 : v)
const WINDOWS = { '30m': '30 minutes', '1h': '1 hour', '1d': '1 day', '7d': '7 days', '30d': '30 days' } as const

export function FunnelsPage() {
  const search = useSearch({ from: '/funnels' })
  const navigate = useNavigate({ from: '/funnels' })
  const range = useTimeRange('7d')
  const names = useEventNames()
  const steps = search.steps ?? []
  const window = search.window && search.window in WINDOWS ? search.window : '1d'
  // A step without an event yet is left out of the question, so the others keep their answer.
  const asked = steps.filter(Boolean)
  const period = { from: iso(range.from), to: iso(range.to) }
  const { data, error } = useApi<Funnel>(asked.length >= 2 ? '/v1/funnels' : null, { steps: asked, window, ...period })
  // How many reached a step does not depend on the steps after it: what is known stays while the rest is asked for.
  const known = asked.map((_, i) => (asked.slice(0, i + 1).every((x, j) => data?.steps[j]?.event_name === x) ? data!.steps[i]! : undefined))
  const first = known[0]?.people
  const last = known.at(-1)
  const [picked, setPicked] = useState<number>()
  const losses = known.map((s, i) => (i && s && first ? 1 - s.conversion_from_previous : 0))
  // Why people left is told for the step one asked about, else for the one that loses most.
  const why = picked && losses[picked] ? picked : losses.indexOf(Math.max(...losses))
  const reasons = useRef<HTMLDivElement>(null)

  const setSteps = (next: string[]) => {
    setPicked(undefined)
    navigate({ search: (s) => ({ ...s, steps: next }), replace: true })
  }

  if (steps.length === 0) {
    const common = (names.data?.events ?? []).map((e) => e.event_name).filter((n) => !RESERVED.has(n)).slice(0, 3)
    return (
      <>
        <PageBar title="Funnels" />
        {names.error ? (
          <div className="page"><ErrorBox error={names.error} /></div>
        ) : names.data?.events.length === 0 ? (
          <Empty icon={<FunnelIcon />} title="No events yet">Send events to <code className="font-mono text-sm">/v1/events/batch</code>, and this shows how many people get from one to the next, and why the others left.</Empty>
        ) : (
          <Empty icon={<FunnelIcon />} title="See where people leave">
            Choose what people do one after the other, such as search, choose, pay. You see how many get to each step, and what those who left ran into. People are followed across sign-in.
            <div className="pt-5"><Button disabled={!names.data} onClick={() => setSteps(common.length >= 2 ? common : ['', ''])}>Start from your most frequent events</Button></div>
          </Empty>
        )}
      </>
    )
  }

  let n = 0
  return (
    <>
      <PageBar title="Funnels" state={first && last ? <span className="num">{share(last.conversion_from_start)} get to the end</span> : undefined}>
        <TimeRangePicker fallback="7d" />
      </PageBar>
      <div className="page @container">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
            People who did this, one after the other, within
            <Pick label="Finish within" value={window} options={Object.entries(WINDOWS).map(([value, label]) => ({ value, label }))} onChange={(v) => navigate({ search: (s) => ({ ...s, window: v }), replace: true })} className="text-foreground" />
            of the first step
          </div>
          <ErrorBox error={names.error ?? error} />
          <ol aria-label="Funnel steps" className="grid grid-cols-[minmax(0,1fr)_auto_auto] @2xl:grid-cols-[fit-content(18rem)_minmax(0,1fr)_auto_auto]">
            {steps.map((step, i) => {
              const at = step ? n++ : -1
              const s = known[at]
              const left = s && at > 0 ? known[at - 1]!.people - s.people : 0
              return (
                <Fragment key={i}>
                  {i > 0 && (
                    <li className="col-span-full flex min-h-9 items-center gap-1.5 text-muted-foreground @2xl:col-start-2 @2xl:pl-3">
                      {s && at > 0 && !!first && (left ? <span className="num">{fmt(left)} left here, {share(losses[at]!)}</span> : 'Nobody left here')}
                      {left > 0 && <Button variant={why === at ? 'outline' : 'ghost'} size="xs" aria-pressed={why === at} aria-label={`Why? ${fmt(left)} left before ${step}`} onClick={() => { setPicked(at); reasons.current?.scrollIntoView({ block: 'nearest' }) }}>Why?</Button>}
                    </li>
                  )}
                  <li className="group col-span-full grid grid-cols-subgrid items-center gap-y-1.5">
                    <span className="-ml-3.5 flex min-w-0 items-center">
                      <EventPicker label={`Step ${i + 1}`} value={step} onChange={(v) => setSteps(steps.map((x, j) => (j === i ? v! : x)))} className="bg-transparent text-base font-semibold hover:bg-fill" />
                      {steps.length > 2 && <Button variant="ghost" size="icon-xs" className="-ml-1.5 text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100" aria-label={`Remove step ${i + 1}`} onClick={() => setSteps(steps.filter((_, j) => j !== i))}><X /></Button>}
                    </span>
                    <span className={cn('h-5 @max-2xl:order-last @max-2xl:col-span-full @2xl:ml-3 @2xl:h-[38px]', step && !s && !error && asked.length > 1 && 'placeholder rounded-lg')} aria-busy={step && !s && !error && asked.length > 1 ? true : undefined}>
                      {!!s?.people && <span className="block h-full min-w-1 rounded-md bg-foreground transition-[width] duration-300 motion-reduce:transition-none @2xl:rounded-lg" style={{ width: `${s.conversion_from_start * 100}%` }} />}
                    </span>
                    <span className="num pl-5 text-right text-muted-foreground">{s && fmt(s.people)}</span>
                    <span className="num pl-5 text-right text-muted-foreground">{s && share(s.conversion_from_start)}</span>
                  </li>
                </Fragment>
              )
            })}
          </ol>
          {steps.length < 10 && <Button variant="ghost" size="sm" className="-ml-3.5 justify-self-start text-muted-foreground" onClick={() => setSteps([...steps, ''])}><Plus /> Add a step</Button>}
          {asked.length < 2 && <Empty slim title="Choose at least two events">Whoever did the first and then the second counts as having gone on.</Empty>}
          {first === 0 && <Empty slim title={`Nobody did ${asked[0]} in this range`}>Choose a longer one, or another first step.</Empty>}
        </div>
        {!!first && why > 0 && losses[why]! > 0 && (
          <div ref={reasons} className="scroll-my-6">
            <Dropoff steps={asked} window={window} period={period} step={why} />
          </div>
        )}
      </div>
    </>
  )
}

type Side = { people: number; traced: number; failed_share: number | null; exception_share: number | null; p95_ms: number | null }
type Answer = {
  from_step: string
  to_step: string
  left: Side
  went_on: Side
  exceptions: { type: string; fingerprint: string; service: string; left: number; went_on: number }[]
  failing: { service: string; name: string; left: number; went_on: number }[]
  slow: { service: string; name: string; left_median_ms: number; went_on_median_ms: number }[]
}
/** One thing people ran into, for those who left and those who went on: a share of the people, or with `ms` a time. */
type Reason = { kind: 'exception' | 'request' | 'any' | 'time'; name: string; note: string; left: number; went: number; ms?: boolean; fingerprint?: string }

/** What they ran into, what those who left had more often first; then what was slower for them. */
function reasonsOf(d: Answer): Reason[] {
  const parts: Reason[] = [
    ...d.exceptions.map((e): Reason => ({ kind: 'exception', name: e.type, note: `exception in ${e.service}`, left: e.left / d.left.traced, went: e.went_on / d.went_on.traced, fingerprint: e.fingerprint })),
    ...d.failing.map((f): Reason => ({ kind: 'request', name: f.name, note: `failed in ${f.service}`, left: f.left / d.left.traced, went: f.went_on / d.went_on.traced })),
    { kind: 'any', name: 'Any failed request', note: '', left: d.left.failed_share ?? 0, went: d.went_on.failed_share ?? 0 },
    { kind: 'any', name: 'Any exception', note: '', left: d.left.exception_share ?? 0, went: d.went_on.exception_share ?? 0 },
  ]
  return [
    ...parts.sort((a, b) => b.left - b.went - (a.left - a.went)),
    ...d.slow.map((s): Reason => ({ kind: 'time', name: s.name, note: `median time in ${s.service}`, left: s.left_median_ms, went: s.went_on_median_ms, ms: true })),
    { kind: 'time', name: 'Their slowest requests', note: 'p95', left: d.left.p95_ms ?? 0, went: d.went_on.p95_ms ?? 0, ms: true },
  ]
}
/** Far enough apart to be the reason. */
const apart = (r: Reason) => r.left >= 1.5 * r.went && (r.ms || r.left - r.went >= 0.1)

/** The one thing that tells those who left from those who went on, in a sentence. */
function sentence(r: Reason | undefined) {
  const of = (part: number) => (part === 1 ? 'everyone' : part === 0 ? 'none of those' : `${share(part)} of those`)
  if (!r) return 'Those who left ran into much the same as those who went on'
  if (r.ms) return `${r.name} took ${duration(r.left)} for those who left, against ${duration(r.went)} for those who went on`
  if (r.kind === 'request') return `${r.name} failed for ${of(r.left)} who left, against ${of(r.went)} who went on`
  const who = of(r.left)
  return `${who[0]!.toUpperCase()}${who.slice(1)} who left ran into ${r.kind === 'any' ? `${r.name[0]!.toLowerCase()}${r.name.slice(1)}` : r.name}, against ${of(r.went)} who went on`
}

const some = (s: Side) => (s.traced === s.people ? `all ${fmt(s.people)}` : `${fmt(s.traced)} of the ${fmt(s.people)}`)

/** Why people left after a step: what they ran into, beside the people who went on. */
function Dropoff({ steps, window, period, step }: { steps: string[]; window: string; period: { from: string; to: string }; step: number }) {
  const { data, error } = useApi<Answer>('/v1/funnels/dropoff', { steps, window, step, ...period })
  const [all, setAll] = useState(false)
  const d = data?.from_step === steps[step - 1] && data?.to_step === steps[step] ? data : undefined
  const reasons = d && d.left.traced > 0 && d.went_on.traced > 0 ? reasonsOf(d) : undefined
  // What those who went on had just as often explains nothing: it waits behind a button.
  const telling = reasons?.filter((r) => r.left > r.went).sort((a, b) => +apart(b) - +apart(a)).slice(0, 8) ?? []
  const shown = all ? (reasons ?? []) : telling
  const more = (reasons?.length ?? 0) - telling.length
  const side = (r: Reason, value: number, bad: boolean) => (
    <span className="flex items-center gap-3">
      <Meter value={r.ms ? value / Math.max(r.left, r.went, 1) : value} tone={bad ? 'red' : undefined} className="w-28 @max-2xl:hidden @5xl:w-44" />
      <span className={cn('num', bad && 'font-semibold text-error')}>{r.ms ? duration(value) : share(value)}</span>
    </span>
  )
  return (
    <Panel title={d ? `Why ${fmt(d.left.people)} left after ${d.from_step}` : `Why they left after ${steps[step - 1]}`}>
      {error ? (
        <ErrorBox error={error} />
      ) : !d ? (
        <Loading rows={5} />
      ) : !reasons ? (
        d.went_on.people ? (
          <Empty slim title="No requests to compare yet">
            They sent product events, but no request carries their id. Set <code className="font-mono text-sm">enduser.id</code> or <code className="font-mono text-sm">user.id</code> on your server spans to the id your app sends as <code className="font-mono text-sm">user_id</code>, and this shows what those who left ran into.
          </Empty>
        ) : (
          <Empty slim title="Nobody went on">So there is nobody to compare them with.</Empty>
        )
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          <div className="grid gap-1.5">
            <p className="max-w-[52ch] text-2xl font-semibold tracking-[-0.025em] text-balance [overflow-wrap:anywhere]">{sentence(reasons.find((r) => r.kind !== 'any' && apart(r)) ?? reasons.find(apart))}</p>
            <p className="num text-muted-foreground">From the requests of {some(d.left)} who left, and {some(d.went_on)} who went on.</p>
          </div>
          <DataTable
            rows={shown}
            rowKey={(r) => `${r.kind} ${r.name} ${r.note}`}
            columns={[
              {
                key: 'what',
                header: 'What they ran into',
                cell: (r) => (
                  <span className="flex max-w-[44vw] items-baseline gap-2.5 @2xl:max-w-[28rem]">
                    {r.fingerprint ? <Link to="/exceptions/$fingerprint" params={{ fingerprint: r.fingerprint }} className="truncate hover:underline">{r.name}</Link> : <span className="truncate">{r.name}</span>}
                    <span className="shrink-0 text-sm font-normal text-muted-foreground @max-2xl:hidden">{r.note}</span>
                  </span>
                ),
              },
              { key: 'left', header: <Who>left</Who>, cell: (r) => side(r, r.left, apart(r)) },
              { key: 'went', header: <Who>went on</Who>, cell: (r) => side(r, r.went, false) },
              { key: 'apart', header: '', align: 'right', cell: (r) => <span className="@max-2xl:hidden">{difference(r)}</span> },
            ]}
          />
          {more > 0 && <Button variant="ghost" size="sm" className="-ml-3.5 justify-self-start text-muted-foreground" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : `${fmt(more)} more that ${more === 1 ? 'does' : 'do'} not tell them apart`}</Button>}
        </div>
      )}
    </Panel>
  )
}

const Who = ({ children }: { children: string }) => <span className="inline-block first-letter:uppercase"><span className="@max-2xl:hidden">those who </span>{children}</span>

function difference(r: Reason) {
  if (!r.went) return r.left ? 'only them' : ''
  const times = r.left / r.went
  if (times < 1.15) return times > 0.87 ? `about as ${r.ms ? 'long' : 'often'}` : r.ms ? 'shorter' : 'less often'
  return `${times >= 10 ? fmt(Math.round(times)) : times.toFixed(1)} times as ${r.ms ? 'long' : 'often'}`
}
