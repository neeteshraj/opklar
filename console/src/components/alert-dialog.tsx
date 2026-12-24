// Adding or changing an alert: what to watch, when it is wrong, and who is told. Beside it the chart with the line that
// one is drawing, and at the bottom the whole rule as one sentence.
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { type ComponentProps, type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { Channels, channelLabel } from '@/components/alert-channels'
import { AlertChart } from '@/components/alert-chart'
import { usePeople, useUnits } from '@/components/alert-lookups'
import { and, capital, isCount, isNone, isScore, nameFor, or, printOf, ruleWords, subject, wrongWords } from '@/components/alert-words'
import { Field, Segmented, State, type Tone } from '@/components/kit'
import { isReady, QueryEditor, START } from '@/components/query-fields'
import { useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { type AlertCondition, type AlertResult, type AlertRule, type AlertSpec, api, type PanelQuery, useApi } from '@/lib/api'
import { clock, isNum } from '@/lib/format'
import { isShare } from '@/lib/query'
import { cn } from '@/lib/utils'
import { aboutOf, type Oncall, routesFor } from '@/pages/oncall-shifts'

export type Draft = Omit<AlertSpec, 'description'> & { description?: string }
type Threshold = Extract<AlertCondition, { type: 'threshold' }>
/** A line that nobody has drawn yet: the chart shows what is normal, and one says where it is. */
const THRESHOLD: Threshold = { type: 'threshold', reduce: 'avg', window_minutes: 5, op: 'above', threshold: Number.NaN }
const ANOMALY: Extract<AlertCondition, { type: 'anomaly' }> = { type: 'anomaly', reduce: 'avg', window_minutes: 10, direction: 'both', sensitivity: 3, baseline_hours: 6 }
/** What switching an alert's source starts from: the common case for each. */
const ALERT_START: Record<PanelQuery['source'], PanelQuery> = {
  ...START,
  traces: { source: 'traces', measure: 'p95', group_by: 'service' },
  logs: { source: 'logs', measure: 'count', level: ['error'] },
  exceptions: { source: 'exceptions', measure: 'count', origin: true },
  replays: { source: 'replays', measure: 'clicks', kind: 'rage' },
}

/** The rule that a link asks for: /alerts?create=true with a query, or a metric and what goes with it. */
export function draftFrom(s: { query?: PanelQuery; name?: string; deploy?: boolean; metric?: string; agg?: string; group_by?: string[]; where?: string[] }): Draft {
  const query: PanelQuery = s.query ?? (s.metric ? { source: 'metrics', metric: s.metric, agg: s.agg, group_by: s.group_by, where: s.where } : ALERT_START.traces)
  return { name: s.name ?? '', enabled: true, severity: 'warning', query, condition: s.deploy && query.source === 'traces' ? { type: 'deploy', window_minutes: 60 } : startCondition(query), channels: [] }
}

/** The condition a source starts with: whenever a new kind of exception appears, else a line. */
const startCondition = (q: PanelQuery): AlertCondition => (q.source === 'exceptions' && !q.fingerprint ? { type: 'new', window_minutes: 5 } : startLine(q))
/** The line it starts with, where there is one that suits most. */
function startLine(q: PanelQuery): Threshold {
  // A function's share: a quarter of the whole, held for ten minutes, is a start most services want to hear about.
  if (q.source === 'profiles' && q.function && q.measure !== 'value') return { ...THRESHOLD, window_minutes: 10, threshold: 0.25 }
  // Of an hour's visits, more than one in a hundred met an error.
  if (isShare(q)) return { ...THRESHOLD, window_minutes: 60, op: 'below', threshold: 0.99 }
  // Few and far between next to requests: five in a quarter of an hour is worth a look.
  if (q.source === 'replays') return { ...THRESHOLD, window_minutes: 15, reduce: 'sum', threshold: 5 }
  // Counting things: the total in the window is what people mean by "more than 10 errors". Of one search or one group, any is.
  if (isCount(q) && 'measure' in q && q.measure !== 'rate') return { ...THRESHOLD, reduce: 'sum', threshold: ('q' in q && q.q) || ('fingerprint' in q && q.fingerprint) ? 0 : Number.NaN }
  return THRESHOLD
}

/** What stands behind the number of the line. */
function unitOf(q: PanelQuery, c: Threshold, metricUnit = '') {
  if (printOf(q, metricUnit).limit(1) === '100%') return '%'
  if (isScore(q)) return 'a score, up to 0.1 is good'
  if (q.source === 'vitals' || q.source === 'uptime') return 'ms'
  if (q.source === 'traces') return q.measure === 'rate' ? 'requests a second' : q.measure === 'errors' ? 'failed requests a second' : 'ms'
  // The names that units have in OpenTelemetry: By is bytes, 1 is none, and {connection} says what is counted.
  if (q.source === 'metrics') return `${metricUnit.replace(/^1$/, '').replace(/^By/, 'bytes').replace(/\{(.+?)\}/, '$1s')}${q.agg === 'rate' ? ' a second' : ''}`.trim()
  const what = q.source === 'profiles' ? (/space|bytes/.test(q.type ?? '') ? 'bytes' : (q.type ?? 'cpu') === 'cpu' ? 'ms of CPU' : '') : q.source === 'logs' ? 'logs' : q.source === 'exceptions' ? 'exceptions' : q.measure === 'sessions' ? 'sessions' : 'clicks'
  if (q.measure === 'rate') return `${what} a second`
  // The server judges minute by minute, and logs and exceptions of a short time in tens of seconds.
  return c.reduce === 'sum' ? what : `${what} ${c.window_minutes < 5 && (q.source === 'logs' || q.source === 'exceptions') ? 'in 10 seconds' : 'a minute'}`
}

const Part = ({ title, children }: { title?: string; children: ReactNode }) => (
  <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
    {title && <h3 className="text-lg font-semibold tracking-[-0.012em]">{title}</h3>}
    {children}
  </section>
)

export function RuleDialog({ initial, id, onClose, onSaved }: { initial: Draft; id?: string; onClose: () => void; onSaved: (r: AlertRule) => void }) {
  const [d, setD] = useState<Draft>(initial)
  const [more, setMore] = useState(!!initial.description)
  const [saving, setSaving] = useState(false)
  const range = useTimeRange('6h')
  const metricUnit = useUnits()(d.query)
  // Says whether this server can send email.
  const email = useApi<{ email: boolean }>('/v1/alerts').data?.email
  const { query: q, condition: c } = d
  const print = printOf(q, metricUnit)
  const percent = print.limit(1) === '100%'
  const ready = isReady(q)
  // Every number is there: only then it can be tried, and saved.
  const whole = ready && Object.values(c).every((v) => typeof v !== 'number' || isNum(v))
  const name = d.name.trim() || nameFor(q, c, print.limit)
  // What the rule would say right now, asked again as it is changed. A channel half typed has no part in it.
  const spec = { name: 'preview', enabled: true, query: q, condition: c, channels: [] }
  const now = useQuery({ queryKey: ['alert-preview', spec], queryFn: () => api<AlertResult>('/v1/alerts/preview', {}, { method: 'POST', body: spec }), enabled: whole, retry: false, placeholderData: keepPreviousData })
  const setQuery = (query: PanelQuery) =>
    setD((x) => {
      // A new source starts with the condition that suits it, and so does a line on something else: 2% is no 2 ms.
      const kept = query.source === x.query.source && isShare(query) === isShare(x.query) && (x.condition.type !== 'threshold' || printOf(query).limit(1) === printOf(x.query).limit(1))
      return { ...x, query, condition: kept ? x.condition : startCondition(query) }
    })
  const setCond = (change: object) => setD((x) => ({ ...x, condition: { ...x.condition, ...change } as AlertCondition }))
  const setType = (type: AlertCondition['type']) => type !== c.type && setD({ ...d, condition: type === 'threshold' ? startLine(q) : type === 'anomaly' ? ANOMALY : { type, window_minutes: type === 'deploy' ? 60 : 5 } })
  const save = async () => {
    setSaving(true)
    try {
      const saved = await api<AlertRule>(id ? `/v1/alerts/${id}` : '/v1/alerts', {}, { method: id ? 'PUT' : 'POST', body: { ...d, name } })
      toast.success(id ? 'Saved' : 'Added: it is checked every minute')
      onSaved(saved)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSaving(false)
    }
  }
  const number = (label: string, value: number, set: (v: number) => void, unit?: ReactNode, props?: Pick<ComponentProps<'input'>, 'min' | 'max' | 'step'>) => (
    <Field label={label}>
      <span className="flex h-9 items-center gap-2 text-muted-foreground">
        <Input type="number" inputMode="decimal" aria-label={label} value={Number.isFinite(value) ? value : ''} onChange={(e) => set(e.target.valueAsNumber)} className="num w-24 text-foreground" {...props} />
        <span className="num whitespace-nowrap">{unit}</span>
      </span>
    </Field>
  )
  const judged = c.type === 'threshold' || c.type === 'anomaly'

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-6 pb-0 sm:max-w-[72rem]">
        <DialogHeader><DialogTitle>{id ? 'Edit the alert' : 'Add an alert'}</DialogTitle></DialogHeader>
        <div className="@container">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-9 @4xl:grid-cols-[minmax(0,1fr)_25rem]">
            <Part>
              <QueryEditor query={q} range={range} onChange={setQuery} start={ALERT_START} />
            </Part>

            <Part title="When it is wrong">
              <Segmented
                label="Condition"
                value={c.type}
                onChange={setType}
                options={[
                  { value: 'threshold', label: 'Threshold' },
                  { value: 'anomaly', label: 'Anomaly' },
                  ...(q.source === 'exceptions' ? [{ value: 'new' as const, label: 'New exception' }, { value: 'regression' as const, label: 'Regression' }] : []),
                  ...(q.source === 'traces' ? [{ value: 'deploy' as const, label: 'Deploy made it worse' }] : []),
                ]}
              />
              <div className="flex flex-wrap gap-x-6 gap-y-4">
                {c.type === 'threshold' && (
                  <>
                    <Field label="It is"><span className="flex h-9 items-center"><Segmented label="Direction" value={c.op} onChange={(op) => setCond({ op })} options={[{ value: 'above', label: 'Above' }, { value: 'below', label: 'Below' }]} /></span></Field>
                    {/* A share is kept as a part of one, and typed as one says it: 5 is 5%. */}
                    {number('This line', percent ? Number((c.threshold * 100).toPrecision(12)) : c.threshold, (v) => setCond({ threshold: percent ? v / 100 : v }), unitOf(q, c, metricUnit), { step: 'any' })}
                  </>
                )}
                {c.type === 'anomaly' && (
                  <Field label="It is"><span className="flex min-h-9 items-center"><Segmented label="Direction" value={c.direction} onChange={(direction) => setCond({ direction })} options={[{ value: 'both', label: 'Unusual' }, { value: 'above', label: 'Unusually high' }, { value: 'below', label: 'Unusually low' }]} /></span></Field>
                )}
                {number(judged ? 'Judged over' : 'Looks back', c.window_minutes, (window_minutes) => setCond({ window_minutes }), 'minutes', { min: 1, max: c.type === 'anomaly' ? 120 : 1440 })}
              </div>
              {c.type === 'new' && <Hint>Fires when a kind of exception appears that was never seen before, and again for each further one.</Hint>}
              {c.type === 'regression' && <Hint>Fires when an exception you marked as solved happens again.</Hint>}
              {c.type === 'deploy' && <Hint>Compares the half hour after each deployment with the time before it. Worse is an error rate up by at least half and a whole point, or a p95 up by a quarter and 50 ms. Of the fields above only the service counts, the others pick the chart.</Hint>}
              {more ? (
                <>
                  <div className="flex flex-wrap gap-x-6 gap-y-4 empty:hidden">
                    {judged && !isShare(q) && (
                      <Field label="Of the values in that time, take">
                        <span className="flex min-h-9 items-center">
                          {/* Normal is known for a minute, not for the total of many: anomalies are not summed. */}
                          <Segmented label="Reduce" value={c.reduce} onChange={(reduce) => setCond({ reduce })} options={([['avg', 'Average'], ['max', 'Highest'], ['min', 'Lowest'], ['last', 'Latest'], ['sum', 'Total']] as const).filter(([v]) => v !== 'sum' || c.type === 'threshold' || c.reduce === 'sum').map(([value, label]) => ({ value, label }))} />
                        </span>
                      </Field>
                    )}
                    {c.type === 'anomaly' && (
                      <>
                        {number('How far from normal', c.sensitivity, (sensitivity) => setCond({ sensitivity }), 'σ, a higher number fires less', { min: 1, max: 10, step: 0.5 })}
                        {number('Normal is what it was', c.baseline_hours, (baseline_hours) => setCond({ baseline_hours }), 'hours before', { min: 1, max: 24 })}
                      </>
                    )}
                  </div>
                  <Field label="What to do about it" hint="Shown on the page of the alert.">
                    <Textarea value={d.description ?? ''} aria-label="What to do about it" maxLength={2000} placeholder="Look at the latest release first, then at the mail server" onChange={(e) => setD({ ...d, description: e.target.value })} />
                  </Field>
                </>
              ) : (
                <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setMore(true)}>More options</Button>
              )}
            </Part>

            {/* Beside all three on a wide screen, and under the line that one draws on a narrow one. */}
            <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-5 self-start rounded-xl bg-panel p-5 @4xl:sticky @4xl:top-6 @4xl:col-start-2 @4xl:row-span-3 @4xl:row-start-1">
              {ready ? <AlertChart query={q} condition={c} range={range} height={220} limit={print.limit} label={capital(subject(q))} services={q.source === 'traces' ? q.service : undefined} /> : <p className="text-muted-foreground">The chart appears once there is something to watch.</p>}
              {ready && !whole && <p className="text-muted-foreground">{c.type === 'threshold' && !isNum(c.threshold) ? 'Set the line, and it is drawn here.' : 'A number is missing.'}</p>}
              {whole && (now.error ? <p className="text-muted-foreground">It cannot be tried yet: {now.error.message}</p> : <Now result={now.data} quiet={isNone(q, c, now.data ?? null)} old={now.isPlaceholderData} words={(state) => wrongWords({ ...d, description: '', id: '', silenced_until: null, state }, print, (s) => s)} />)}
              {whole && c.type === 'threshold' && <Replay spec={spec} />}
            </div>

            <Part title="Who is told, and how loudly">
              <Field label="Severity" hint={<OnCallNow d={d} />}>
                <Segmented label="Severity" value={d.severity ?? 'warning'} onChange={(severity) => setD({ ...d, severity })} options={[{ value: 'critical', label: 'Critical' }, { value: 'warning', label: 'Warning' }, { value: 'info', label: 'Info' }]} />
              </Field>
              <Field label="Channels"><Channels channels={d.channels} email={email} onChange={(channels) => setD({ ...d, channels })} /></Field>
              <Field label="Name"><Input value={d.name} aria-label="Name" onChange={(e) => setD({ ...d, name: e.target.value })} placeholder={ready ? nameFor(q, c, print.limit) : 'Checkout takes too long'} maxLength={200} /></Field>
            </Part>
          </div>
        </div>
        <DialogFooter className="sticky bottom-0 -mx-6 border-t bg-menu px-6 py-4 max-sm:flex-row max-sm:flex-wrap max-sm:justify-end">
          <p className="min-w-0 flex-1 text-pretty max-sm:basis-full sm:pr-6">{ready && <>Fires for <span className="font-semibold">{ruleWords(q, c, print.limit)}</span></>}</p>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={saving || !whole} onClick={save}>{id ? 'Save alert' : 'Add alert'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const Hint = ({ children }: { children: ReactNode }) => <p className="max-w-[62ch] text-sm text-pretty text-muted-foreground">{children}</p>

/** Whether it would fire at this moment, and what for. `quiet` where there was nothing to count; `old` while a change is tried. */
function Now({ result, quiet, old, words }: { result?: AlertResult; quiet: boolean; old: boolean; words: (s: AlertRule['state']) => string }) {
  const say = (tone: Tone, text: ReactNode) => <State tone={tone} className={cn('items-baseline transition-opacity', old && 'opacity-50')}><span className="whitespace-normal">{text}</span></State>
  if (!result) return say('grey', 'Checked against what comes in now')
  if (quiet || result.state === 'ok') return say('green', 'It would be quiet now')
  if (result.state === 'nodata') return say('grey', result.message)
  const others = result.breaches.length - 1
  return say('red', <>It would fire now: {words({ ...result, since: '', evaluated_at: '' })}{others > 0 && `, and ${others} more`}</>)
}

/** Who the routes under On-call bring it to, beside the rule's own channels. */
function OnCallNow({ d }: { d: Draft }) {
  const person = usePeople()
  const oncall = useApi<Oncall>('/v1/oncall').data
  if (!oncall) return null
  const about = aboutOf(d)
  const routes = routesFor(oncall.routes, d.severity ?? 'warning', about)
  const told = new Set(routes.flatMap((r) => {
    const s = oncall.schedules.find((x) => x.id === r.schedule_id)
    return [...(s ? [person(s.now.current).first] : []), ...r.channels.map(channelLabel)]
  }))
  if (!told.size) return `No route under On-call takes it, so ${d.channels.length ? 'only the channels below are told' : 'nobody is told until you add a channel below'}.`
  const byService = !about && routes.some((r) => r.services.length)
  return `Through On-call it goes to ${(byService ? or : and)([...told])}${byService ? ', by the service it fires for' : ''}.`
}

type Replayed = { days: number; firings: number; short: number; firing_share: number; spans: { from: number; to: number | null }[] }
const REPLAY_DAYS = 14

/**
 * The rule as written, replayed on the last two weeks: how often it would have fired, how long, and when. Run on
 * request (it reads two weeks of data); a change to the rule clears the result, which no longer describes it.
 */
function Replay({ spec }: { spec: object }) {
  const key = JSON.stringify(spec)
  const [ran, setRan] = useState<{ key: string; to: number; data?: Replayed; error?: string }>()
  const mine = ran?.key === key ? ran : undefined
  const run = async () => {
    const at = { key, to: Date.now() }
    setRan(at)
    try {
      setRan({ ...at, data: await api<Replayed>('/v1/alerts/backtest', {}, { method: 'POST', body: { rule: spec, days: REPLAY_DAYS } }) })
    } catch (e) {
      setRan({ ...at, error: (e as Error).message })
    }
  }
  const { data, to = 0 } = mine ?? {}
  const from = to - REPLAY_DAYS * 86_400_000
  const place = (t: number) => ((t - from) / (to - from)) * 100
  return (
    <div className="grid gap-3">
      {data && (
        <>
          <p>
            Would have fired <span className="font-semibold">{data.firings === 1 ? 'once' : `${data.firings || 'no'} times`}</span> in two weeks
            {data.firings > 0 && `, ${Math.round(data.firing_share * 1000) / 10}% of the time${data.short ? `, ${data.short} of them over within ten minutes` : ''}`}
          </p>
          <div className="grid gap-1">
            <div className="relative h-3 overflow-hidden rounded-sm bg-foreground/8" role="img" aria-label={`Firings over the last ${REPLAY_DAYS} days`}>
              {data.spans.map((s) => (
                <i
                  key={s.from}
                  className="absolute inset-y-0 min-w-0.5 bg-red"
                  title={`${clock(new Date(s.from).toISOString())}${s.to ? ` for ${Math.max(1, Math.round((s.to - s.from) / 60_000))} min` : ', still firing'}`}
                  style={{ left: `${place(s.from)}%`, width: `${place(s.to ?? to) - place(s.from)}%` }}
                />
              ))}
            </div>
            <div className="flex justify-between text-xs text-muted-foreground"><span>{REPLAY_DAYS} days ago</span><span>now</span></div>
          </div>
        </>
      )}
      {mine?.error && <p className="text-sm text-muted-foreground">Could not replay it: {mine.error}</p>}
      {!data && (
        <Button variant="outline" size="sm" className="justify-self-start hover:bg-foreground/10" disabled={!!mine && !mine.error} onClick={run} title="How often it would have fired, on its own data">
          {mine && !mine.error ? 'Replaying…' : `Replay on the last ${REPLAY_DAYS} days`}
        </Button>
      )}
    </div>
  )
}
