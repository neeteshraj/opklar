import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { type ReactNode, useMemo, useState } from 'react'
import { FilterBar, SearchField } from '@/components/filters'
import { BellRing, ChevronDown, Fire } from '@/components/icons'
import { Chip, type Column, DataTable, Empty, ErrorBox, Meter, Panel } from '@/components/kit'
import { type Fn, follow, type Frame, functionsOf, heaviest, layout, leadingTo, shortName, under } from '@/components/profile-tree'
import { CodeBlock } from '@/components/setup'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { api, type Params, useApi } from '@/lib/api'
import { between, bytes, compact, duration, percent } from '@/lib/format'
import { useCan } from '@/lib/session'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

type Types = { services: { service: string; types: { type: string; unit: string; total: number }[] }[] }
type Profile = { unit: string; truncated: boolean; root: Frame }

/** What a profile measures, in words, in the order they are opened first. One not listed keeps the name it was sent with. */
const MEASURES: Record<string, string> = {
  cpu: 'CPU time',
  process_cpu: 'CPU time',
  itimer: 'CPU time',
  samples: 'CPU samples',
  wall: 'time with waiting',
  alloc_space: 'memory allocated',
  inuse_space: 'memory in use',
  alloc_objects: 'objects allocated',
  inuse_objects: 'objects in use',
  goroutine: 'goroutines',
  goroutines: 'goroutines',
  delay: 'time waiting for locks',
  mutex_duration: 'time waiting for locks',
  lock_duration: 'time waiting for locks',
  contentions: 'waits for locks',
  mutex_count: 'waits for locks',
  lock_count: 'waits for locks',
  block_duration: 'time blocked',
  block_count: 'times blocked',
}
const ORDER = Object.keys(MEASURES)
const rank = (type: string) => (type in MEASURES ? ORDER.indexOf(type) : ORDER.length)
const measured = (type: string) => MEASURES[type] ?? type
const titled = (words: string) => words.charAt(0).toUpperCase() + words.slice(1)

const formatOf = (unit: string): ((v: number) => string) =>
  unit === 'nanoseconds' ? (v) => duration(v / 1e6) : unit === 'bytes' ? bytes : unit === 'samples' ? (v) => `${compact(v)} ${v === 1 ? 'sample' : 'samples'}` : compact

/** What a profile is about, whatever the time: only then may the last answer stand in for the next. */
const about = ({ from, to, ...rest }: Params = {}) => JSON.stringify(rest)

export function ProfilesPage() {
  const search = useSearch({ from: '/profiles' })
  const navigate = useNavigate({ from: '/profiles' })
  const set = (patch: Partial<typeof search>) => navigate({ search: (s) => ({ ...s, ...patch }) })
  const range = useTimeRange('1h', '7d')
  const window = { from: iso(range.from), to: iso(range.to) }
  const [find, setFind] = useState('')

  const types = useApi<Types>('/v1/profiles/types', window)
  const services = types.data?.services ?? []
  // One that was asked for stays, also when it sent nothing in this time: never another one's profile instead.
  const service = search.service ?? services[0]?.service
  const measures = services.find((s) => s.service === service)?.types ?? []
  const type = measures.find((t) => t.type === search.type) ?? [...measures].sort((a, b) => rank(a.type) - rank(b.type))[0]
  const what = measured(type?.type ?? '')

  // Compared with another time, such as the one before it or the half hour before a deploy.
  const base = search.base_from && search.base_to ? { base_from: search.base_from, base_to: search.base_to } : undefined
  const asked: Params = { ...window, service, type: type?.type, ...(base ?? { spans: search.spans }) }
  const profile = useApi<Profile>(type ? (base ? '/v1/profiles/diff' : '/v1/profiles/flame') : null, asked, {
    placeholderData: (was, query) => (about(query?.queryKey[1] as Params) === about(asked) ? was : undefined),
  })
  const root = profile.data?.root
  const format = formatOf(profile.data?.unit ?? type?.unit ?? '')
  const fns = useMemo(() => (root ? functionsOf(root) : []), [root])
  const compared = !!base && !!root?.base

  return (
    <>
      <PageBar title="Profiles" state={!!root?.total && <span className="truncate">{compared ? <Moved root={root} fns={fns} what={what} /> : <Most root={root} fns={fns} what={what} />}</span>}>
        <TimeRangePicker fallback="1h" max="7d" />
      </PageBar>
      <div className="page @container gap-9">
        <ErrorBox error={types.error ?? profile.error} />
        {types.data && !service ? (
          <Setup />
        ) : (
          <>
            {types.data && (
              <FilterBar>
                <Choice name="Service" value={service!} options={services.map((s) => ({ value: s.service }))} onChange={(v) => set({ service: v, type: undefined })}>
                  <span className="text-muted-foreground">Service</span> {service}
                </Choice>
                {type && (
                  <Choice name="What is measured" value={type.type} options={measures.map((t) => ({ value: t.type, label: titled(measured(t.type)) }))} onChange={(v) => set({ type: v })}>
                    {titled(what)}
                  </Choice>
                )}
                {base ? (
                  <Chip label="Stop comparing" onRemove={() => set({ base_from: undefined, base_to: undefined })}>Compared with {between(base.base_from, base.base_to)}</Chip>
                ) : (
                  <>
                    {search.spans && (
                      <Chip label="Show the whole service" onRemove={() => set({ spans: undefined, trace: undefined })}>
                        Only in {search.trace ? <Link to="/traces/$traceId" params={{ traceId: search.trace }} className="hover:underline">trace <code>{search.trace.slice(0, 8)}</code></Link> : search.spans.includes(',') ? `${search.spans.split(',').length} spans` : 'one span'}
                      </Chip>
                    )}
                    {type && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => set({ from: iso(range.from), to: iso(range.to), range: undefined, base_from: iso(2 * range.from - range.to), base_to: iso(range.from), spans: undefined, trace: undefined })}
                      >
                        Compare with the period before
                      </Button>
                    )}
                  </>
                )}
                {type && <SearchField value={find} onChange={setFind} placeholder="Find a function" className="max-sm:w-full sm:ml-auto" />}
              </FilterBar>
            )}
            {types.isLoading || (profile.isLoading && type) ? (
              <Shape />
            ) : types.data && !type ? (
              <Empty icon={<Fire />} title={`No profiles of ${service} in this time range`}>{services.length ? <>Widen it, or pick another service: {services.map((s) => s.service).join(', ')}.</> : 'Widen it: no other service sent any either.'}</Empty>
            ) : root?.total ? (
              <>
                <section aria-label="Flame graph">
                  <FlameGraph key={about(asked)} root={root} fns={fns} compared={compared} service={service!} find={find} format={format} />
                  {base && !compared && <p className="pt-3 text-sm text-muted-foreground">There is nothing to compare with: {service} sent no such profiles from {between(base.base_from, base.base_to)}.</p>}
                  {profile.data!.truncated && <p className="pt-3 text-sm text-muted-foreground">These are the 20,000 heaviest stacks. A shorter time range shows the rest.</p>}
                </section>
                <Functions key={`${about(asked)}${compared}`} root={root} fns={fns} compared={compared} find={find} format={format} alert={{ service: service!, type: type!.type }} />
              </>
            ) : root && (
              search.spans && !base ? (
                <Empty icon={<Fire />} title="Nothing measured in this trace">
                  A profiler looks about a hundred times a second, so what is over sooner may never be seen.
                  <div className="pt-4"><Button variant="outline" size="sm" onClick={() => set({ spans: undefined, trace: undefined })}>Show the whole service</Button></div>
                </Empty>
              ) : (
                <Empty icon={<Fire />} title="Nothing measured in this time range">Widen it, or pick something else that was measured.</Empty>
              )
            )}
          </>
        )}
      </div>
    </>
  )
}

const largest = (fns: Fn[], by: (f: Fn) => number) => fns.reduce((a, b) => (by(b) > by(a) ? b : a))
/** How much larger a share of the whole something takes than before, from -1 to 1. */
const change = (now: number, before = 0, root: Frame) => now / root.total - before / root.base!
const signed = (d: number) => `${d < 0 ? '−' : '+'}${Math.abs(d * 100).toFixed(Math.abs(d) < 0.1 ? 1 : 0)}`
/** Less than this is no change to speak of; and only from the second on has it a colour, for a profile is a sample. */
const SLIGHT = 0.005
const CLEAR = 0.02

/** The page in a sentence: what takes the most. */
function Most({ root, fns, what }: { root: Frame; fns: Fn[]; what: string }) {
  const f = largest(fns, (x) => x.self)
  return <>{shortName(f.name)} takes {percent(f.self / root.total)} of the {what}</>
}
/** And when it is compared: what changed the most. */
function Moved({ root, fns, what }: { root: Frame; fns: Fn[]; what: string }) {
  const f = largest(fns, (x) => Math.abs(change(x.self, x.baseSelf, root)))
  if (Math.abs(change(f.self, f.baseSelf, root)) < SLIGHT) return <>Every function takes the share of the {what} it took before</>
  return <>{shortName(f.name)} went from {percent(f.baseSelf / root.base!)} to {percent(f.self / root.total)} of the {what}</>
}

/** One of a few things, always chosen: a pill, and the list under it. The name a value was sent with stands beside its words. */
function Choice({ name, value, options, onChange, children }: { name: string; value: string; options: { value: string; label?: string }[]; onChange: (v: string) => void; children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" title={name} className="max-w-full"><span className="truncate">{children}</span><ChevronDown className="size-3 text-muted-foreground" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-72">
        {options.map((o) => (
          <DropdownMenuCheckboxItem key={o.value} checked={o.value === value} onSelect={() => onChange(o.value)}>
            <span className="min-w-0 flex-1 truncate">{o.label ?? o.value}</span>
            {o.label && <code className="text-xs text-muted-foreground">{o.value}</code>}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The graph's place while it loads. */
const Shape = () => (
  <div className="grid gap-[3px] pt-11" aria-busy aria-label="Loading">
    {[100, 92, 90, 71, 66].map((w) => <div key={w} className="placeholder h-[30px] rounded-sm" style={{ width: `${w}%` }} />)}
  </div>
)

const HOT = 'bg-red text-foreground dark:text-background'
const COOLER = 'bg-green text-foreground dark:text-background'

/**
 * Who called whom, from the whole at the top down, each as wide as what it takes with all it calls. What takes the most
 * by itself is red, with the way there in a darker grey. Compared, what itself takes more or less is red or green, and
 * what does so through its calls softly so. Pressing a frame gives it the whole width; those above it lead back out.
 */
function FlameGraph({ root, fns, compared, service, find, format }: { root: Frame; fns: Fn[]; compared: boolean; service: string; find: string; format: (v: number) => string }) {
  // Kept as names, so that it holds when a newer profile comes in.
  const [zoom, setZoom] = useState<string[]>([])
  const [over, setOver] = useState<Frame>()
  const way = useMemo(() => follow(root, zoom), [root, zoom])
  const placed = useMemo(() => layout(way), [way])
  const hot = useMemo(() => heaviest(fns, root.total), [fns, root])
  const leading = useMemo(() => leadingTo(root, hot), [root, hot])
  const rows = placed.reduce((n, p) => Math.max(n, p.path.length), 0) + 1
  const row = rows <= 12 ? 33 : rows <= 24 ? 27 : 22
  const needle = find.trim().toLowerCase()
  const focus = way.at(-1)!

  const look = (n: Frame, depth: number): [className: string, note?: string] => {
    if (depth < way.length - 1) return ['bg-fill text-muted-foreground']
    if (compared) {
      const own = change(n.self, n.baseSelf, root)
      if (Math.abs(own) >= CLEAR) return [own > 0 ? HOT : COOLER, signed(own)]
      const all = change(n.total, n.base, root)
      return Math.abs(all) < CLEAR ? ['bg-fill text-muted-foreground'] : [all > 0 ? 'bg-red-soft' : 'bg-green-soft', signed(all)]
    }
    if (hot.has(n.name) && n.self) return [HOT, percent(n.self / root.total)]
    return [leading.has(n) || !hot.size ? 'bg-fill-hover' : 'bg-fill text-muted-foreground']
  }
  const facts = (n: Frame) => {
    const inner = n.children.length > 0
    if (!compared) return `${format(n.total)}, ${percent(n.total / root.total)} of it all${inner ? `, ${format(n.self)} on its own` : ''}`
    const shares = (now: number, before = 0) => `${percent(before / root.base!)} of it all before, ${percent(now / root.total)} now`
    return `${shares(n.total, n.base)}${inner && (n.self || n.baseSelf) ? `, on its own ${shares(n.self, n.baseSelf)}` : ''}`
  }

  const shown = over ?? (needle ? undefined : focus)
  const matched = needle ? under(focus, needle) : 0
  return (
    <>
      <div className="flex min-h-11 items-start justify-between gap-4 text-muted-foreground max-sm:min-h-14">
        <p className="line-clamp-2 min-w-0 sm:line-clamp-1" aria-live="polite">
          {shown && shown !== root ? (
            <><span className="font-semibold text-foreground">{shortName(shown.name)}</span> {facts(shown)}</>
          ) : needle ? (
            matched ? <>What is found takes <span className="font-semibold text-foreground">{percent(matched / focus.total)}</span> of {focus === root ? 'it all' : shortName(focus.name)} with what it calls: {format(matched)}</> : 'No function has that in its name'
          ) : compared ? (
            'Red takes a larger share than before, green a smaller one. Press a function to zoom in.'
          ) : (
            `Wider takes more${hot.size ? ', red takes the most on its own' : ''}. Press a function to zoom in.`
          )}
        </p>
        {way.length > 1 && <Button variant="outline" size="sm" className="-mt-1.5" onClick={() => setZoom([])}>Zoom out</Button>}
      </div>
      <div className="relative" style={{ height: rows * row - 3 }} onPointerLeave={() => setOver(undefined)}>
        {placed.map(({ frame: n, path, x, w }) => {
          const [className, note] = look(n, path.length)
          return (
            <button
              type="button"
              key={path.join('\n')}
              title={n === root ? undefined : `${n.name}: ${facts(n)}`}
              aria-label={n === root ? 'All of it' : undefined}
              onPointerEnter={() => setOver(n)}
              onFocus={() => setOver(n)}
              onBlur={() => setOver(undefined)}
              onClick={() => setZoom(path)}
              className={cn('absolute rounded-sm text-left whitespace-nowrap transition-opacity hover:opacity-75 focus-visible:z-10', row < 27 ? 'text-xs' : 'text-sm', className, needle && !n.name.toLowerCase().includes(needle) && 'opacity-25')}
              style={{ top: path.length * row, height: row - 3, lineHeight: `${row - 3}px`, left: `${x * 100}%`, width: `max(1px, ${w * 100}% - 2px)` }}
            >
              {/* A name without room for a few of its letters wraps out of sight. */}
              {w > 0.01 && (
                <span className="flex h-full flex-wrap overflow-hidden">
                  <span className="-mr-px h-full w-px" />
                  <span className="num h-full min-w-14 flex-1 basis-0 truncate px-2.5">
                    {n === root ? `${service}, ${format(root.total)}${compared ? ` now, ${format(root.base!)} before` : ''}` : (
                      // Compared, the sign comes first: it says what the colour says, also where the name has no room.
                      <span className={cn('inline-flex max-w-full gap-2', !compared && 'flex-row-reverse')}>{note && <span className="font-semibold">{note}</span>}<span className="truncate">{shortName(n.name)}</span></span>
                    )}
                  </span>
                </span>
              )}
            </button>
          )
        })}
      </div>
    </>
  )
}

const FEW = 15
/** The functions behind the graph, wherever they were called from: the heaviest on their own and with what they call. */
function Functions({ root, fns, compared, find, format, alert }: { root: Frame; fns: Fn[]; compared: boolean; find: string; format: (v: number) => string; alert: { service: string; type: string } }) {
  const canAlert = useCan('alerts:write')
  const [more, setMore] = useState(false)
  const hot = useMemo(() => heaviest(fns, root.total), [fns, root])
  const own = (f: Fn) => (compared ? change(f.self, f.baseSelf, root) : f.self / root.total)
  const all = (f: Fn) => (compared ? change(f.total, f.base, root) : f.total / root.total)
  const needle = find.trim().toLowerCase()
  const found = fns.filter((f) => f.name.toLowerCase().includes(needle))
  // Whichever way it is sorted, the heaviest are among them.
  const heaviestOf = (n: number) => [...new Set([own, all].flatMap((by) => [...found].sort((a, b) => Math.abs(by(b)) - Math.abs(by(a))).slice(0, n)))]
  const [some, most] = [heaviestOf(FEW), heaviestOf(150)]

  const share = (v: number) => percent(v / root.total)
  const before = (v: number) => percent(v / root.base!)
  const moved = (d: number) => (Math.abs(d) < SLIGHT ? 'as before' : <span className={Math.abs(d) < CLEAR ? undefined : cn('font-semibold', d > 0 ? 'text-error' : 'text-ok')}>{signed(d)} points</span>)
  const itself = (f: Fn) => f.self > 0 || f.baseSelf > 0
  const columns: Column<Fn>[] = [
    {
      key: 'name',
      header: 'Function',
      cell: (f) => {
        const short = shortName(f.name)
        const place = f.name.slice(0, f.name.length - short.length)
        return (
          <span className="block min-w-44 py-1.5 font-semibold break-words whitespace-normal">
            {short}
            {place && <span className="block text-xs font-normal text-muted-foreground">{place}</span>}
          </span>
        )
      },
    },
    ...(compared
      ? ([
          { key: 'before', header: 'On its own before', cell: (f) => itself(f) && before(f.baseSelf), sort: (f) => f.baseSelf, align: 'right' },
          { key: 'self', header: 'Now', cell: (f) => itself(f) && <span className="text-foreground">{share(f.self)}</span>, sort: (f) => f.self, align: 'right' },
          { key: 'self_change', header: 'Change', cell: (f) => itself(f) && moved(own(f)), sort: (f) => Math.abs(own(f)), align: 'right' },
          { key: 'total_before', header: 'With its calls before', cell: (f) => before(f.base), sort: (f) => f.base, align: 'right' },
          { key: 'total', header: 'Now', cell: (f) => <span className="text-foreground">{share(f.total)}</span>, sort: (f) => f.total, align: 'right' },
          { key: 'total_change', header: 'Change', cell: (f) => moved(all(f)), sort: (f) => Math.abs(all(f)), align: 'right' },
        ] satisfies Column<Fn>[])
      : ([
          { key: 'self', header: 'On its own', cell: (f) => itself(f) && <span className={hot.has(f.name) ? 'font-semibold text-error' : 'text-foreground'}>{format(f.self)}</span>, sort: (f) => f.self, align: 'right' },
          {
            key: 'self_share',
            header: 'Share',
            cell: (f) => itself(f) && <span className="flex items-center justify-end gap-3"><Meter value={own(f)} tone={hot.has(f.name) ? 'red' : undefined} className="w-24 max-sm:hidden @4xl:w-40" /><span className="w-12">{share(f.self)}</span></span>,
            align: 'right',
          },
          { key: 'total', header: 'With its calls', cell: (f) => format(f.total), sort: (f) => f.total, align: 'right' },
          { key: 'total_share', header: 'Share', cell: (f) => share(f.total), align: 'right' },
        ] satisfies Column<Fn>[])),
    ...(canAlert
      ? ([
          {
            key: 'alert',
            header: <span className="sr-only">Alert</span>,
            cell: (f) => (
              <Button asChild variant="ghost" size="icon-sm" className="-mr-2 text-muted-foreground">
                <Link
                  to="/alerts"
                  search={{ create: true, name: `${shortName(f.name)} takes more of the ${measured(alert.type)}`, query: { source: 'profiles', ...alert, function: f.name, measure: 'total_share' } }}
                  aria-label={`New alert on ${shortName(f.name)}`}
                  title="Alert when its share rises"
                >
                  <BellRing />
                </Link>
              </Button>
            ),
            align: 'right',
            width: '52px',
          },
        ] satisfies Column<Fn>[])
      : []),
  ]
  return (
    <Panel title="Functions">
      <DataTable
        rows={more ? most : some}
        columns={columns}
        rowKey={(f) => f.name}
        initialSort={{ key: compared ? 'self_change' : 'self', desc: true }}
        empty={<Empty slim title="No function by that name">Try a part of it.</Empty>}
      />
      {most.length > some.length && <Button variant="ghost" size="sm" className="mt-1 -ml-3.5 text-muted-foreground" onClick={() => setMore(!more)}>{more ? 'Show fewer' : `Show ${most.length} functions`}</Button>}
    </Panel>
  )
}

/** Nothing here yet: how to send profiles. */
function Setup() {
  const config = useQuery({ queryKey: ['auth-config'], queryFn: () => api<{ ingest_url: string }>('/v1/auth/config') })
  const url = config.data?.ingest_url ?? 'http://localhost:8080'
  return (
    <div className="mx-auto grid w-full max-w-[46rem] gap-5">
      <Empty icon={<Fire />} title="No profiles in this time range">Widen it, or send the first ones: they show which functions take the CPU time and the memory of a service.</Empty>
      <p>Start a Pyroscope SDK in the service and point it at this server with an ingest key. There is one for Go, Java, Python, Ruby, .NET, Node.js and Rust. In Go:</p>
      <CodeBlock
        code={`pyroscope.Start(pyroscope.Config{
  ApplicationName: "checkout",
  ServerAddress:   "${url}/pyroscope",
  AuthToken:       os.Getenv("OPKLAR_INGEST_KEY"),
  ProfileTypes:    []pyroscope.ProfileType{pyroscope.ProfileCPU, pyroscope.ProfileAllocSpace, pyroscope.ProfileInuseSpace},
})`}
      />
      <p className="text-muted-foreground">With OpenTelemetry&apos;s span profiles on top, every trace shows its own profile.</p>
      <p>Profiles in OpenTelemetry&apos;s format, such as those the eBPF profiler takes of a whole host without a change to the code, go from a Collector to this address, with the key in <code>x-api-key</code>:</p>
      <CodeBlock code={`${url}/v1development/profiles`} />
    </div>
  )
}
