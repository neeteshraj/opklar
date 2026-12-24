import { useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { usePeople } from '@/components/alert-lookups'
import { and } from '@/components/alert-words'
import { Avatar } from '@/components/avatar'
import { confirmed } from '@/components/confirm'
import { ArrowDown, ArrowUp, Calendar, MoreHorizontal, Pencil, Plus, Trash2, Users } from '@/components/icons'
import { Empty, Lamp, Once, Panel, State, type Tone } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { api, useApi } from '@/lib/api'
import { formatTime } from '@/lib/display'
import { between, until } from '@/lib/format'
import { useCan } from '@/lib/session'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'
import { CalendarDialog, CoverDialog, RouteDialog, RouteWords, save, ScheduleDialog } from './oncall-dialogs'
import { BLANK_ROUTE, BLANK_SCHEDULE, type Oncall, type Route, type RouteSpec, type Schedule, type ScheduleSpec, shiftsOf, specOf } from './oncall-shifts'

const DAY = 86_400_000
type Dialog = { schedule: ScheduleSpec; id?: string } | { route: RouteSpec; id?: string } | { calendar: Schedule } | 'cover'
const strip = ({ id: _, ...rest }: Route): RouteSpec => rest

/** Who answers alerts now and in the days to come, and the routes that bring alerts to them. */
export function OncallPage() {
  const oncall = useApi<Oncall>('/v1/oncall', {}, { refetchInterval: 60_000 })
  const email = useApi<{ email: boolean }>('/v1/alerts').data?.email
  const canEdit = useCan('alerts:write')
  const person = usePeople()
  const queryClient = useQueryClient()
  const [dialog, setDialog] = useState<Dialog>()
  const { schedules, routes } = oncall.data ?? { schedules: [], routes: [] }
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['/v1/oncall'] })
  const done = () => {
    setDialog(undefined)
    void refresh()
  }
  const remove = async (kind: 'schedules' | 'routes', { id, name }: { id: string; name: string }, body: string) => {
    if (!(await confirmed({ title: `Delete “${name}”?`, body, action: 'Delete' }))) return
    await api(`/v1/oncall/${kind}/${id}`, {}, { method: 'DELETE' }).then(refresh, (e: Error) => toast.error(e.message))
  }
  const move = async (i: number, by: -1 | 1) => {
    const next = [...routes]
    next.splice(i + by, 0, ...next.splice(i, 1))
    await Promise.all(next.map((r, position) => r.position !== position && api(`/v1/oncall/routes/${r.id}`, {}, { method: 'PUT', body: { ...strip(r), position } }))).catch((e: Error) => toast.error(e.message))
    await refresh()
  }
  const addSchedule = () => setDialog({ schedule: BLANK_SCHEDULE })

  const state = ((): { tone: Tone; words: string } | undefined => {
    if (!oncall.data) return
    if (!schedules.length) return { tone: 'grey', words: 'Nobody is on call' }
    if (!routes.some((r) => r.schedule_id)) return { tone: 'amber', words: 'No route calls anyone' }
    const names = [...new Set(schedules.map((s) => person(s.now.current).first))]
    const ends = new Set(schedules.map((s) => (s.now.next === s.now.current ? '' : s.now.until)))
    const [end] = ends
    return { tone: 'green', words: `${and(names)} ${names.length === 1 ? 'is' : 'are'} on call${end && ends.size === 1 ? ` until ${until(end)}` : ''}` }
  })()

  return (
    <>
      <PageBar title="On-call" state={state && <State tone={state.tone}>{state.words}</State>}>
        {canEdit && schedules.length > 0 && (
          <>
            <Button size="sm" onClick={() => setDialog('cover')}>Cover a shift</Button>
            <Menu label="More"><DropdownMenuItem onSelect={addSchedule}><Plus /> Add a schedule</DropdownMenuItem></Menu>
          </>
        )}
      </PageBar>
      <div className="page @container">
        <Once of={[oncall]} rows={7}>
          {email === false && schedules.length > 0 && (
            <p className="flex max-w-[72ch] gap-2.5 text-pretty"><Lamp tone="amber" className="mt-[5.5px]" /><span>Whoever is on call is told by email, and this server cannot send any yet: set <code className="font-mono text-xs">SMTP_URL</code> on the query API.</span></p>
          )}
          {schedules.length ? (
            <section aria-label="On call now" className="grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-12 @5xl:has-[article:nth-child(2)]:grid-cols-2">
              {schedules.map((s) => (
                <Rota key={s.id} s={s} called={routes.some((r) => r.schedule_id === s.id)} onUncover={canEdit ? (i) => void save('/v1/oncall/schedules', s.id, { ...specOf(s), overrides: s.overrides!.filter((_, j) => j !== i) }).then((ok) => { if (ok) void refresh() }) : undefined}>
                  {canEdit && (
                    <>
                      <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Calendar link" title="A link for your calendar" onClick={() => setDialog({ calendar: s })}><Calendar /></Button>
                      <Menu label={`More for ${s.name}`} quiet>
                        <DropdownMenuItem onSelect={() => setDialog({ schedule: specOf(s), id: s.id })}><Pencil /> Edit</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem variant="destructive" onSelect={() => remove('schedules', s, 'Nobody is on call by it any more, and its calendar link stops.')}><Trash2 /> Delete</DropdownMenuItem>
                      </Menu>
                    </>
                  )}
                </Rota>
              ))}
            </section>
          ) : (
            <Empty icon={<Users />} title="Nobody is on call yet">
              <p>A schedule says who answers alerts, turn by turn, and routes bring the alerts to them.</p>
              {canEdit && <Button size="sm" className="mt-5" onClick={addSchedule}>Add a schedule</Button>}
            </Empty>
          )}
          <Panel title="Routes" actions={canEdit && <Button variant="outline" size="sm" onClick={() => setDialog({ route: BLANK_ROUTE })}>Add a route</Button>}>
            {routes.length ? (
              <>
                <p className="-mt-2 max-w-[72ch] pb-3 text-pretty text-muted-foreground">An alert goes down this list and stops at the first route that takes it. A down uptime check does the same, with its tags in place of services.</p>
                <ol className="divide-y">
                  {routes.map((r, i) => (
                    <li key={r.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 py-3">
                      <span className="num grid size-7 place-items-center rounded-full bg-fill text-sm font-semibold">{i + 1}</span>
                      <span className="pt-1 font-semibold text-pretty">{r.name}</span>
                      {canEdit && (
                        <span className="flex @3xl:row-span-2">
                          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
                          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Move down" disabled={i === routes.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
                          <Menu label={`More for ${r.name}`} quiet>
                            <DropdownMenuItem onSelect={() => setDialog({ route: strip(r), id: r.id })}><Pencil /> Edit</DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem variant="destructive" onSelect={() => remove('routes', r, 'What it takes now goes on to the routes after it.')}><Trash2 /> Delete</DropdownMenuItem>
                          </Menu>
                        </span>
                      )}
                      <p className="col-start-2 col-end-4 max-w-[110ch] text-pretty text-muted-foreground @3xl:col-end-3"><RouteWords r={r} schedules={schedules} /></p>
                    </li>
                  ))}
                </ol>
              </>
            ) : (
              <Empty slim title="No routes yet">Each alert goes only to the channels it names itself. A route brings alerts to whoever is on call.</Empty>
            )}
          </Panel>
        </Once>
      </div>
      {dialog === 'cover' ? (
        <CoverDialog schedules={schedules} onClose={() => setDialog(undefined)} onSaved={done} />
      ) : !dialog ? null : 'calendar' in dialog ? (
        <CalendarDialog schedule={dialog.calendar} onClose={() => setDialog(undefined)} onChanged={refresh} />
      ) : 'schedule' in dialog ? (
        <ScheduleDialog initial={dialog.schedule} id={dialog.id} onClose={() => setDialog(undefined)} onSaved={done} />
      ) : (
        <RouteDialog initial={dialog.route} id={dialog.id} schedules={schedules} email={email} onClose={() => setDialog(undefined)} onSaved={done} />
      )}
    </>
  )
}

const Menu = ({ label, quiet = false, children }: { label: string; quiet?: boolean; children: ReactNode }) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild><Button variant={quiet ? 'ghost' : 'outline'} size="icon-sm" className={cn(quiet && 'text-muted-foreground')} aria-label={label}><MoreHorizontal /></Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end">{children}</DropdownMenuContent>
  </DropdownMenu>
)

/** One schedule: who is on call, large, whose turn comes when, and who covers for whom. */
function Rota({ s, called, onUncover, children }: { s: Schedule; called: boolean; onUncover?: (i: number) => void; children: ReactNode }) {
  const person = usePeople()
  const { current, next, until: ends, override } = s.now
  const covers = (s.overrides ?? []).map((o, i) => ({ ...o, i })).filter((o) => Date.parse(o.to) > Date.now())
  return (
    <article className="grid grid-cols-[minmax(0,1fr)] content-start gap-5">
      <header className="flex items-center gap-4">
        <Avatar user={person(current)} className="size-16 text-2xl" />
        <div className="grid min-w-0 flex-1">
          <h2 className="truncate text-sm text-muted-foreground" title={s.name}>{s.name}</h2>
          <p className="truncate text-2xl font-semibold tracking-[-0.025em]" title={current}>{person(current).name}</p>
          <p className="text-pretty text-muted-foreground">{override && `In place of ${person(override.standing_in_for).first}, `}{next === current && !override ? 'Nobody else takes turns' : `${override ? 'until' : 'Until'} ${until(ends)}, then ${person(next).first}${next === current ? ' again' : ''}`}</p>
        </div>
        <span className="flex self-start">{children}</span>
      </header>
      <Turns s={s} />
      {covers.length > 0 && (
        <ul className="grid gap-1">
          {covers.map((o) => (
            <li key={o.i} className="flex items-baseline gap-3">
              <span className="min-w-0 flex-1 text-pretty text-muted-foreground"><Cover s={s} {...o} />, {between(o.from, o.to)}{o.reason && `: ${o.reason}`}</span>
              {onUncover && <Button variant="ghost" size="xs" className="-mr-2.5" onClick={() => onUncover(o.i)}>Take it back</Button>}
            </li>
          ))}
        </ul>
      )}
      {!called && <p className="flex gap-2.5 text-pretty"><Lamp tone="amber" className="mt-[5.5px]" />No route leads here, so nobody on it is called.</p>}
    </article>
  )
}

/** "Ida covers for Jonas": whoever would have been on call then. */
function Cover({ s, who, from, to }: { s: Schedule; who: string; from: string; to: string }) {
  const person = usePeople()
  const away = [...new Set(shiftsOf({ ...s, overrides: [] }, Date.parse(from), Date.parse(to)).map((t) => t.who))].filter((x) => x !== who)
  return <><span className="font-semibold text-foreground">{person(who).first}</span> covers{away.length > 0 && ` for ${and(away.map((x) => person(x).first))}`}</>
}

/** Whose turn it is in the days to come, each as wide as it is long. The one on now is ink, like the picture above it. */
function Turns({ s }: { s: Schedule }) {
  const person = usePeople()
  const now = Date.now()
  const daily = s.rotation === 'daily'
  const turns = shiftsOf(s, now, now + (daily ? 7 : 28) * DAY)
  const later = s.members.filter((m) => !turns.some((t) => t.who === m || t.instead === m)).map((m) => person(m).first)
  return (
    <div className="grid gap-2">
      <ol className="flex gap-0.5" aria-label="The coming turns">
        {turns.map((t, i) => {
          const { first } = person(t.who)
          // A turn too short for the name shows its letter, and one too short for its day none.
          const [name, letter] = first.length < 4 ? ['@max-[2rem]:hidden', '@[2rem]:hidden'] : ['@max-[2.7rem]:hidden', '@[2.7rem]:hidden']
          return (
            <li key={t.from} className="@container grid min-w-0 basis-0 gap-1.5 first:min-w-8" style={{ flexGrow: t.to - Math.max(t.from, now) }} title={`${first}${t.instead ? ` for ${person(t.instead).first}` : ''}, ${between(iso(t.from), iso(t.to))}`}>
              <span className={cn('num overflow-hidden text-sm whitespace-nowrap text-muted-foreground', i && (daily ? '@max-[2.1rem]:invisible' : '@max-[2.75rem]:invisible'))}>
                {!i ? 'Now' : daily ? <>{formatTime(t.from, { weekday: 'short' })}<span className="@max-[3.25rem]:hidden"> {formatTime(t.from, { day: 'numeric' })}</span></> : formatTime(t.from, { month: 'short', day: 'numeric' })}
              </span>
              <span className={cn('grid h-11 content-center overflow-hidden rounded-lg px-0.5 text-center text-sm leading-tight', i ? 'bg-fill' : 'bg-foreground text-background')}>
                <span className={cn('truncate font-medium', name)}>{first}</span>
                <span className={cn('font-medium', letter)} aria-hidden>{first.slice(0, 1).toUpperCase()}</span>
                {t.instead && <span className="truncate text-xs opacity-75 @max-[4rem]:hidden">for {person(t.instead).first}</span>}
              </span>
            </li>
          )
        })}
      </ol>
      {later.length > 0 && <p className="text-sm text-muted-foreground">{and(later)} {later.length === 1 ? 'takes a turn' : 'take their turns'} later.</p>}
    </div>
  )
}
