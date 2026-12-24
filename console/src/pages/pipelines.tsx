import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { confirmed } from '@/components/confirm'
import { Choices, focusList } from '@/components/event-picker'
import { FilterBar, FilterMenu, FilterPill, SearchField } from '@/components/filters'
import { ArrowDown, ArrowUp, FlowArrow, MoreHorizontal, Plus, X } from '@/components/icons'
import { Empty, ErrorBox, Field, Level, Loading, Panel, State, Switch } from '@/components/kit'
import { changesOf, type Filter, LEVELS, linesOf, namesIn, type Pipeline, problemOf, ready, type Shown, type Spec, type Step, stepsOf } from '@/components/pipelines'
import { PageBar } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, type LogFacets, queryKeyOf, useApi } from '@/lib/api'
import { formatTime } from '@/lib/display'
import { fmt } from '@/lib/format'
import { useCan } from '@/lib/session'
import { cn } from '@/lib/utils'

type Sample = { before: Shown; after: Shown | null }
type Preview = { scanned: number; samples: Sample[] }

const NO_FILTER: Filter = { services: [], levels: [], contains: '', attribute: null }
const from = (name: string, processors: Step[], contains = ''): Spec => ({ name, enabled: true, position: 0, filter: { ...NO_FILTER, contains }, processors })
const BLANK = from('', [])
/** Common ones to start from. */
const PRESETS = [
  from('Read JSON logs', [{ type: 'parse_json', from: 'body' }, { type: 'set_level', from: 'level' }, { type: 'set_body', from: 'message' }], '{'),
  from('Drop health checks', [{ type: 'drop' }], '/health'),
  from('Hide email addresses', [{ type: 'mask', pattern: '[\\w.+-]+@[\\w-]+\\.[\\w.-]+', replacement: '[email]' }]),
  from('Read access logs', [{ type: 'regex', from: 'body', pattern: '"(?<method>[A-Z]+) (?<path>\\S+) HTTP/[\\d.]+" (?<status>\\d{3})' }]),
]

/** Log pipelines: rules that reshape logs before they are stored, in order. */
export function PipelinesPage() {
  const { edit } = useSearch({ from: '/pipelines' })
  const navigate = useNavigate({ from: '/pipelines' })
  const canWrite = useCan('pipelines:write')
  const queryClient = useQueryClient()
  const { data, error } = useApi<{ pipelines: Pipeline[] }>('/v1/pipelines')
  const list = data?.pipelines ?? []
  const [draft, setDraft] = useState(BLANK)
  const [saving, setSaving] = useState(false)

  const start = (spec: Spec) => {
    setDraft(spec)
    navigate({ search: { edit: 'new' } })
  }
  const close = () => navigate({ search: {} })
  /** Makes a change on the server, then shows what holds there now, also when only a part of it went through. */
  const change = async (what: Promise<unknown>) => {
    setSaving(true)
    const done = await what.then(() => true, (e: Error) => void toast.error(e.message))
    await queryClient.invalidateQueries({ queryKey: ['/v1/pipelines'] })
    setSaving(false)
    return done
  }
  const put = ({ id, ...spec }: Pipeline) => api(`/v1/pipelines/${id}`, {}, { method: 'PUT', body: spec })
  // Every pipeline gets a new number, so that no two have the same one.
  const move = (p: Pipeline, by: number) => {
    const next = list.filter((x) => x !== p)
    next.splice(list.indexOf(p) + by, 0, p)
    return change(Promise.all(next.map((x, position) => x.position !== position && put({ ...x, position }))))
  }
  const remove = async (p: Pipeline) =>
    (await confirmed({ title: `Delete “${p.name}”?`, body: 'Lines that are stored already stay as they are.', action: 'Delete' })) && change(api(`/v1/pipelines/${p.id}`, {}, { method: 'DELETE' }))

  if (edit) {
    const saved = list.find((p) => p.id === edit)
    if (edit === 'new' || saved) {
      const save = (spec: Spec) => change(saved ? put({ ...spec, id: saved.id }) : api('/v1/pipelines', {}, { method: 'POST', body: spec }))
      return <Editor key={edit} saved={saved} initial={saved ?? draft} canWrite={canWrite} onClose={close} onSave={async (spec) => (await save(spec)) && close()} />
    }
    return (
      <>
        <PageBar title="Log pipelines" back={close} />
        <div className="page">
          <ErrorBox error={error} />
          {data ? <Empty icon={<FlowArrow />} title="No pipeline with this id">It was deleted, or belongs to another project.</Empty> : !error && <Loading />}
        </div>
      </>
    )
  }

  const on = list.filter((p) => p.enabled).length
  return (
    <>
      <PageBar title="Log pipelines" state={list.length > 0 && <State tone={on ? 'green' : 'grey'}>{on ? `${on} on${on > 1 ? ', in this order' : ''}` : 'None is on'}</State>}>
        {canWrite && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="sm"><Plus /> New pipeline</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem onSelect={() => start(BLANK)}>An empty one</DropdownMenuItem>
              <DropdownMenuSeparator />
              {PRESETS.map((p) => <DropdownMenuItem key={p.name} onSelect={() => start(p)}>{p.name}</DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </PageBar>
      <div className="page gap-5">
        <ErrorBox error={error} />
        {!data ? !error && <Loading rows={4} /> : list.length === 0 ? (
          <Empty icon={<FlowArrow />} title="Logs are stored as they come">
            <p>A pipeline changes them on the way: it reads JSON, takes the level from a field, hides what is private or drops what nobody reads.</p>
            {canWrite ? (
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {PRESETS.map((p) => <Button key={p.name} variant="outline" size="sm" onClick={() => start(p)}>{p.name}</Button>)}
              </div>
            ) : (
              <p className="mt-2">Someone who may change pipelines can add one here.</p>
            )}
          </Empty>
        ) : (
          <>
            <ol>
              {list.map((p, i) => (
                <li key={p.id} className="group relative border-b last:border-0">
                  <div className="-mx-3 flex items-center gap-4 rounded-lg px-3 py-4 group-hover:bg-row-hover">
                    <Place n={i + 1} on={p.enabled} />
                    <div className="min-w-0 flex-1">
                      <Link to="/pipelines" search={{ edit: p.id }} className={cn('font-semibold after:absolute after:inset-0', !p.enabled && 'text-muted-foreground')}>{p.name}</Link>
                      <p className="text-pretty text-muted-foreground [overflow-wrap:anywhere]">{linesOf(p.filter)}: {stepsOf(p.processors)}</p>
                    </div>
                    <div className="relative flex shrink-0 items-center gap-1">
                      {canWrite && (
                        <>
                          <Order what={p.name} at={i} of={list.length} busy={saving} onMove={(by) => move(p, by)} className="max-sm:hidden" />
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={`More for ${p.name}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onSelect={() => navigate({ search: { edit: p.id } })}>Edit</DropdownMenuItem>
                              <DropdownMenuItem disabled={!i || saving} onSelect={() => move(p, -1)} className="sm:hidden">Move up</DropdownMenuItem>
                              <DropdownMenuItem disabled={i === list.length - 1 || saving} onSelect={() => move(p, 1)} className="sm:hidden">Move down</DropdownMenuItem>
                              <DropdownMenuItem variant="destructive" onSelect={() => remove(p)}>Delete</DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </>
                      )}
                      <Switch label={`Run ${p.name}`} on={p.enabled} disabled={!canWrite} onChange={(enabled) => change(put({ ...p, enabled }))} />
                    </div>
                  </div>
                </li>
              ))}
            </ol>
            <p className="text-sm text-muted-foreground">Every line goes through them before it is stored. A change counts for lines that come in half a minute later or after that.</p>
          </>
        )}
      </div>
    </>
  )
}

/** Where a pipeline or a step stands in the order. One that is off has an empty circle. */
const Place = ({ n, on = true }: { n: number; on?: boolean }) => <span className={cn('num grid size-[26px] shrink-0 place-items-center rounded-full text-sm font-semibold', on ? 'bg-fill' : 'border border-input text-muted-foreground')}>{n}</span>

/** Moves one thing of an ordered list up or down, and with `onRemove` takes it out. Quiet until the pointer or the keyboard comes near. */
function Order({ what, at, of, busy, onMove, onRemove, className }: { what: string; at: number; of: number; busy?: boolean; onMove: (by: -1 | 1) => void; onRemove?: () => void; className?: string }) {
  const button = (label: string, glyph: ReactNode, onClick: () => void, disabled = false) => <Button type="button" variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={`${label} ${what}`} title={label} disabled={disabled} onClick={onClick}>{glyph}</Button>
  return (
    <span className={cn('flex shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100', className)}>
      {button('Move up', <ArrowUp />, () => onMove(-1), !at || busy)}
      {button('Move down', <ArrowDown />, () => onMove(1), at === of - 1 || busy)}
      {onRemove && button('Remove', <X />, onRemove)}
    </span>
  )
}

/** The steps there are, by what one wants to do. */
const KINDS: [string, [string, Step][]][] = [
  ['Read', [
    ['JSON', { type: 'parse_json', from: 'body' }],
    ['What a pattern finds', { type: 'regex', from: 'body', pattern: '' }],
  ]],
  ['Take from a field', [
    ['The level', { type: 'set_level', from: 'level' }],
    ['The message', { type: 'set_body', from: 'message' }],
    ['The service', { type: 'set_service', from: 'service' }],
  ]],
  ['Attributes', [
    ['Set one', { type: 'add', key: '', value: '' }],
    ['Rename one', { type: 'rename', from: '', to: '' }],
    ['Remove some', { type: 'remove', keys: [] }],
  ]],
  ['Keep out', [
    ['Hide what a pattern finds', { type: 'mask', pattern: '', replacement: '[hidden]' }],
    ['Drop the whole line', { type: 'drop' }],
  ]],
]
/** A preview needs a step. This one does nothing, and so shows lines as they come. */
const IDLE: Step = { type: 'remove', keys: ['-'] }

/** One pipeline: which lines it is for and what happens to them, and beside it what that does to lines of the last hour. */
function Editor({ saved, initial, canWrite, onClose, onSave }: { saved?: Pipeline; initial: Spec; canWrite: boolean; onClose: () => void; onSave: (spec: Spec) => Promise<unknown> }) {
  const [{ name, enabled, position, filter, processors: steps }, setSpec] = useState(initial)
  const [busy, setBusy] = useState(false)
  const list = useRef<HTMLOListElement>(null)
  const added = useRef(false)
  const setFilter = (part: Partial<Filter>) => setSpec((s) => ({ ...s, filter: { ...s.filter, ...part } }))
  const setSteps = (f: (steps: Step[]) => Step[]) => setSpec((s) => ({ ...s, processors: f(s.processors) }))
  const spec: Spec = { name: name.trim(), enabled, position, filter, processors: steps }

  // Tried half a second after the last change, with the steps that are filled in.
  const filled = steps.flatMap((s, i) => (ready(s) ? [i] : []))
  const body = JSON.stringify({ ...spec, name: 'preview', processors: filled.length ? filled.map((i) => steps[i]) : [IDLE] })
  const [asked, setAsked] = useState(body)
  useEffect(() => {
    const timer = setTimeout(() => setAsked(body), 500)
    return () => clearTimeout(timer)
  }, [body])
  const tried = useQuery({
    queryKey: queryKeyOf('/v1/pipelines/preview', { asked }),
    queryFn: () => api<Preview>('/v1/pipelines/preview', {}, { method: 'POST', body: JSON.parse(asked) }),
    placeholderData: keepPreviousData,
    retry: false,
  })
  const problem = tried.error && asked === body ? problemOf(tried.error.message) : undefined
  const wrong = problem?.at === undefined ? undefined : filled[problem.at]
  const services = useApi<LogFacets>('/v1/logs/facets').data?.services ?? []
  const known = [...services, ...filter.services.filter((s) => !services.some((x) => x.value === s)).map((value) => ({ value }))]

  return (
    <>
      <PageBar back={onClose} title={name || 'New pipeline'} state={saved ? <State tone={enabled ? 'green' : 'grey'}>{enabled ? 'On' : 'Off'}</State> : 'Not saved yet'}>
        <Button variant="ghost" size="sm" onClick={onClose}>{canWrite ? 'Cancel' : 'Close'}</Button>
        {canWrite && (
          <Button
            size="sm"
            disabled={busy || !spec.name || !steps.length || filled.length < steps.length || !!problem}
            onClick={async () => {
              setBusy(true)
              await onSave(spec)
              setBusy(false)
            }}
          >
            {saved ? 'Save' : 'Add pipeline'}
          </Button>
        )}
      </PageBar>
      <div className="page @container">
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-14 gap-y-11 @4xl:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
          <fieldset disabled={!canWrite} className="grid min-w-0 gap-9">
            <Field label="Name"><Input value={name} onChange={(e) => setSpec((s) => ({ ...s, name: e.target.value }))} placeholder="Hide email addresses" aria-label="Name" maxLength={120} autoFocus={!saved && !name} /></Field>
            <Panel title="Which lines">
              <FilterBar>
                <FilterPill label="Service" on={filter.services.join(', ')} onClear={() => setFilter({ services: [] })} onOpenAutoFocus={focusList}>
                  <Choices
                    value={filter.services}
                    options={known}
                    find="Find, or type another name"
                    empty="Type a name."
                    other={(t) => (t && !known.some((s) => s.value === t) ? { value: t } : undefined)}
                    onPick={(v) => setFilter({ services: filter.services.includes(v) ? filter.services.filter((s) => s !== v) : [...filter.services, v] })}
                  />
                </FilterPill>
                <FilterMenu label="Level" value={filter.levels} options={Object.entries(LEVELS).map(([value, label]) => ({ value, label }))} onChange={(v) => setFilter({ levels: v ?? [] })} />
                <FilterPill label="Attribute" on={filter.attribute && `${filter.attribute.key} is ${filter.attribute.value || 'set'}`} onClear={() => setFilter({ attribute: null })} className="w-72 gap-3 p-4">
                  <Field label="Name"><Input value={filter.attribute?.key ?? ''} onChange={(e) => setFilter({ attribute: e.target.value ? { key: e.target.value, value: filter.attribute?.value ?? '' } : null })} placeholder="user.id" aria-label="Name of the attribute" /></Field>
                  <Field label="Value" hint="Left empty, any value will do"><Input value={filter.attribute?.value ?? ''} disabled={!filter.attribute} onChange={(e) => filter.attribute && setFilter({ attribute: { ...filter.attribute, value: e.target.value } })} aria-label="Value of the attribute" /></Field>
                </FilterPill>
                <SearchField value={filter.contains} onChange={(contains) => setFilter({ contains })} placeholder="With this in the message" maxLength={256} className="min-w-48 flex-1" />
              </FilterBar>
            </Panel>
            <Panel title="What happens to them">
              <ol ref={list}>
                {steps.map((s, i) => (
                  // A step has no name of its own: its place is who it is.
                  <li key={i} className="group flex items-start gap-4 border-b py-3.5 first:pt-0">
                    <Place n={i + 1} />
                    <div className="grid min-w-0 flex-1 gap-1.5">
                      <div className="-my-0.5 flex min-h-[30px] flex-wrap items-center gap-x-2 gap-y-1.5"><StepFields step={s} onChange={(next) => setSteps((all) => all.with(i, next))} /></div>
                      {wrong === i ? <p role="alert" className="text-sm text-pretty text-error">{problem!.says}</p> : <Hint step={s} />}
                    </div>
                    {canWrite && <Order what={`step ${i + 1}`} at={i} of={steps.length} onMove={(by) => setSteps((all) => all.with(i, all[i + by]!).with(i + by, s))} onRemove={() => setSteps((all) => all.filter((x) => x !== s))} className="-my-0.5 -mr-2" />}
                  </li>
                ))}
              </ol>
              {canWrite && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><Button variant="outline" size="sm" className={cn(steps.length > 0 && 'mt-4')}><Plus /> Add a step</Button></DropdownMenuTrigger>
                  <DropdownMenuContent
                    className="w-60"
                    // The keyboard goes on in the new step, not on the button that made it.
                    onCloseAutoFocus={(e) => {
                      if (!added.current) return
                      added.current = false
                      e.preventDefault()
                      ;[...(list.current?.lastElementChild?.querySelectorAll<HTMLElement>('input') ?? [])].find((x) => !(x as HTMLInputElement).value)?.focus()
                    }}
                  >
                    {KINDS.map(([title, kinds]) => (
                      <div key={title} role="group" aria-label={title}>
                        <DropdownMenuLabel>{title}</DropdownMenuLabel>
                        {kinds.map(([label, step]) => <DropdownMenuItem key={label} onSelect={() => { added.current = true; setSteps((all) => [...all, { ...step }]) }}>{label}</DropdownMenuItem>)}
                      </div>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </Panel>
          </fieldset>
          <Tried answer={tried} error={wrong === undefined ? problem?.says : undefined} wrong={wrong} left={steps.length - filled.length} idle={!filled.length} on={!!saved?.enabled} />
        </div>
      </div>
    </>
  )
}

/** Names in one field, with commas between them. What was typed stays as long as it means the same: a comma at its end is where the next name begins. */
function Names({ value, onChange, ...props }: { value: string[]; onChange: (v: string[]) => void } & Omit<React.ComponentProps<'input'>, 'value' | 'onChange'>) {
  const [typed, setTyped] = useState('')
  const split = (t: string) => t.split(',').map((s) => s.trim()).filter(Boolean)
  return <Input {...props} value={split(typed).join() === value.join() ? typed : value.join(', ')} onChange={(e) => { setTyped(e.target.value); onChange(split(e.target.value)) }} />
}

/** A step as a sentence, with fields for the words one chooses. */
function StepFields({ step: s, onChange }: { step: Step; onChange: (s: Step) => void }) {
  const text = (value: string, set: (v: string) => void, label: string, placeholder: string, className = 'w-36') => <Input value={value} onChange={(e) => set(e.target.value)} aria-label={label} placeholder={placeholder} className={cn('h-8', className)} />
  const pattern = (value: string, set: (v: string) => void, placeholder: string) => text(value, set, 'Pattern', placeholder, 'min-w-0 flex-1 basis-64 font-mono text-xs')
  const source = (from: string, set: (from: string) => void) => (
    <>
      <Select value={from === 'body' ? 'body' : 'attribute'} onValueChange={(v) => set(v === 'body' ? v : '')}>
        <SelectTrigger className="h-8" aria-label="Read from"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="body">the message</SelectItem>
          <SelectItem value="attribute">the attribute</SelectItem>
        </SelectContent>
      </Select>
      {from !== 'body' && text(from, set, 'Name of the attribute', 'its name')}
    </>
  )
  switch (s.type) {
    case 'parse_json': return <>Read {source(s.from, (from) => onChange({ ...s, from }))} as JSON</>
    case 'regex': return <>Take out of {source(s.from, (from) => onChange({ ...s, from }))} what this finds {pattern(s.pattern, (pattern) => onChange({ ...s, pattern }), '(?<method>[A-Z]+) (?<path>\\S+)')}</>
    case 'set_level': return <>Take the level from {source(s.from, (from) => onChange({ ...s, from }))}</>
    case 'set_body': return <>Take the message from {source(s.from, (from) => onChange({ ...s, from }))}</>
    case 'set_service': return <>Take the service from {source(s.from, (from) => onChange({ ...s, from }))}</>
    case 'add': return <>Set {text(s.key, (key) => onChange({ ...s, key }), 'Name of the attribute', 'team')} to {text(s.value, (value) => onChange({ ...s, value }), 'Value', 'payments')}</>
    case 'rename': return <>Rename {text(s.from, (from) => onChange({ ...s, from }), 'Name now', 'usr')} to {text(s.to, (to) => onChange({ ...s, to }), 'New name', 'user.id')}</>
    case 'remove': return <>Remove <Names value={s.keys} onChange={(keys) => onChange({ ...s, keys })} aria-label="Names of the attributes" placeholder="password, authorization" className="h-8 min-w-0 flex-1 basis-52" /></>
    case 'mask': return <>Write {text(s.replacement, (replacement) => onChange({ ...s, replacement }), 'Written instead', 'nothing', 'w-28')} over what this finds {pattern(s.pattern, (pattern) => onChange({ ...s, pattern }), '\\d{4} \\d{4} \\d{4} \\d{4}')}</>
    case 'drop': return 'Never store the line'
  }
}

/** What one cannot see from the step itself. */
function Hint({ step }: { step: Step }) {
  const names = step.type === 'regex' ? namesIn(step.pattern) : []
  const says = {
    parse_json: 'Its keys become attributes, nested ones with a dot between them',
    regex: names.length ? `Becomes the ${names.length > 1 ? 'attributes' : 'attribute'} ${names.join(', ')}` : <>What a named group finds becomes an attribute: <code className="font-mono text-xs">(?&lt;status&gt;\d+)</code></>,
    set_level: 'Reads fatal, critical, error, warning, warn, info, debug and trace',
    mask: 'In the message and in the values of its attributes',
    remove: 'Attributes by name, with commas between them',
    drop: 'It takes no space, and no search finds it',
  }[step.type as string]
  return says && <p className="text-sm text-pretty text-muted-foreground">{says}</p>
}

/** As many of a kind as show at first. */
const FEW = 3

/** What the steps do to the latest lines that match: as they came and as they are stored, then those that never are, then those that stay as they were. */
function Tried({ answer, error, wrong, left, idle, on }: { answer: { data?: Preview; isPlaceholderData: boolean }; error?: string; wrong?: number; left: number; idle: boolean; on: boolean }) {
  const [all, setAll] = useState(false)
  const samples = answer.data?.samples ?? []
  const same = samples.filter((s) => s.after && JSON.stringify(s.after) === JSON.stringify(s.before))
  const gone = samples.filter((s) => !s.after)
  const changed = samples.filter((s) => s.after && !same.includes(s))
  const few = <T,>(list: T[]) => (all ? list : list.slice(0, FEW))
  const cut = [changed, gone, same].some((l) => l.length > FEW)
  const plain = (title: string, list: Sample[], className?: string) =>
    list.length > 0 && (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <h3 className="text-sm text-muted-foreground">{title}</h3>
        {few(list).map((s, i) => <div key={i} className="flex items-baseline justify-between gap-4"><Line line={s.before} className={className} /><Where line={s.before} /></div>)}
      </div>
    )
  return (
    <section aria-label="What it does" className={cn('grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6 rounded-xl bg-panel p-5 transition-opacity @4xl:sticky @4xl:top-[5.25rem]', answer.isPlaceholderData && 'opacity-60 delay-200')}>
      {error && <ErrorBox error={error} />}
      {left > 0 && <p className="text-sm text-muted-foreground">{left === 1 ? 'One step is' : `${left} steps are`} not filled in yet, and left out here.</p>}
      {wrong !== undefined && <Empty slim title={`Step ${wrong + 1} cannot run as it is written`}>Once it can, this shows what becomes of the lines.</Empty>}
      {!answer.data ? !error && wrong === undefined && <Loading rows={5} /> : samples.length === 0 ? (
        <Empty slim title={answer.data.scanned ? `None of the ${fmt(answer.data.scanned)} lines of the last hour matches` : 'No lines in the last hour'}>
          {on && 'This pipeline is on: lines it has changed or dropped already cannot be tried again.'}
        </Empty>
      ) : (
        <>
          {few(changed).map((s, i) => <Pair key={i} {...s} />)}
          {plain('Never stored', gone, 'text-muted-foreground line-through')}
          {plain(idle ? 'As they come' : on && !changed.length && !gone.length ? 'Nothing changes here: these have been through it already' : 'Stored as they came', same)}
          {cut && !all && <Button variant="outline" size="sm" className="justify-self-start bg-foreground/6 hover:bg-foreground/10" onClick={() => setAll(true)}>Show all {samples.length}</Button>}
        </>
      )}
    </section>
  )
}

/** One line before and after. */
function Pair({ before, after }: Sample) {
  if (!after) return null
  const moved = after.service !== before.service && `now from ${after.service}`
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5 border-b border-foreground/8 pb-6 last:border-0 last:pb-0">
      <h3 className="flex items-baseline justify-between gap-4 text-sm text-muted-foreground">As it came <Where line={before} /></h3>
      <Line line={before} />
      <h3 className="mt-2.5 flex items-baseline justify-between gap-4 text-sm text-muted-foreground">As it is stored {moved && <span className="text-xs">{moved}</span>}</h3>
      {after.body === before.body && after.level === before.level ? <p className="text-sm">The same message</p> : <Line line={after} />}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs leading-5 empty:hidden">
        {Object.entries(changesOf(before, after)).map(([what, attributes]) => attributes.length > 0 && (
          <div key={what} className="contents">
            <dt className="text-muted-foreground">{what}</dt>
            <dd className="flex flex-wrap gap-x-3 font-mono [overflow-wrap:anywhere]">
              {attributes.slice(0, 24).map(([k, v]) => <span key={k}>{what === 'Gone' ? k : `${k}=${v}`}</span>)}
              {attributes.length > 24 && <span className="font-sans text-muted-foreground">and {attributes.length - 24} more</span>}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

const Line = ({ line, className }: { line: Shown; className?: string }) => (
  <p className={cn('line-clamp-6 min-w-0 font-mono text-xs leading-5 [overflow-wrap:anywhere]', className)}><Level level={line.level} className="mr-2" />{line.body}</p>
)
/** Where and when it was written. The API gives the time in UTC, without saying so. */
const Where = ({ line }: { line: Shown }) => <span className="num shrink-0 text-xs text-muted-foreground">{line.service}, {formatTime(new Date(`${line.time.slice(0, 23).replace(' ', 'T')}Z`), { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
