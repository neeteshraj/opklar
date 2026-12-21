import { useNavigate, useSearch } from '@tanstack/react-router'
import { ArrowDown, Filter, Plus, X } from '@/components/icons'
import { Fragment } from 'react'
import { EventPicker, useEventNames } from '@/components/event-picker'
import { Empty, ErrorBox, Loading, Panel, Stat, StatStrip } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { type Funnel, RESERVED, useApi } from '@/lib/api'
import { compact, fmt, percent } from '@/lib/format'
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
            </>
          )}
        </div>
      </div>
    </>
  )
}
