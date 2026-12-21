import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ArrowDown, ArrowLeft, ArrowUp, Filter, Pencil, Plus, Trash2 } from '@/components/icons'
import { Empty, ErrorBox, Loading, Panel } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, useApi } from '@/lib/api'
import { LEVEL_COLOR } from '@/lib/format'
import { useCan } from '@/lib/session'
import { cn } from '@/lib/utils'

// The same shapes as the API's (services/shared/log-pipeline.ts).
type Processor =
  | { type: 'parse_json'; from: string }
  | { type: 'regex'; from: string; pattern: string }
  | { type: 'set_level'; from: string }
  | { type: 'set_body'; from: string }
  | { type: 'set_service'; from: string }
  | { type: 'add'; key: string; value: string }
  | { type: 'rename'; from: string; to: string }
  | { type: 'remove'; keys: string[] }
  | { type: 'mask'; pattern: string; replacement: string }
  | { type: 'drop' }
type Filter = { services: string[]; levels: string[]; contains: string; attribute: { key: string; value: string } | null }
type Spec = { name: string; enabled: boolean; position: number; filter: Filter; processors: Processor[] }
type Pipeline = Spec & { id: string }
type Shown = { time: string; service: string; level: string; body: string; attributes: Record<string, string> }
type Preview = { scanned: number; samples: { before: Shown; after: Shown | null }[] }

const LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal']
const NO_FILTER: Filter = { services: [], levels: [], contains: '', attribute: null }

/** Each processor: what it is called, what it does, and a new one to start from. */
const KINDS: { type: Processor['type']; label: string; help: string; make: () => Processor }[] = [
  { type: 'parse_json', label: 'Parse JSON', help: 'Adds the keys of a JSON object as attributes; nested keys are joined with dots.', make: () => ({ type: 'parse_json', from: 'body' }) },
  { type: 'regex', label: 'Extract with a pattern', help: 'Named groups, (?<name>...), become attributes.', make: () => ({ type: 'regex', from: 'body', pattern: '' }) },
  { type: 'set_level', label: 'Set level from', help: 'Reads error, warn, warning, info, debug, trace, fatal or critical.', make: () => ({ type: 'set_level', from: 'level' }) },
  { type: 'set_body', label: 'Set message from', help: 'The field becomes the log message.', make: () => ({ type: 'set_body', from: 'message' }) },
  { type: 'set_service', label: 'Set service from', help: 'The field becomes the service the log belongs to.', make: () => ({ type: 'set_service', from: 'service' }) },
  { type: 'add', label: 'Add attribute', help: 'Sets an attribute to a fixed value.', make: () => ({ type: 'add', key: '', value: '' }) },
  { type: 'rename', label: 'Rename attribute', help: 'Moves an attribute to a new key.', make: () => ({ type: 'rename', from: '', to: '' }) },
  { type: 'remove', label: 'Remove attributes', help: 'Deletes attributes by key, separated by commas.', make: () => ({ type: 'remove', keys: [] }) },
  { type: 'mask', label: 'Mask', help: 'Replaces every match, in the message and in attribute values.', make: () => ({ type: 'mask', pattern: '', replacement: '[redacted]' }) },
  { type: 'drop', label: 'Drop the log', help: 'Matching logs are not stored. They do not count toward storage.', make: () => ({ type: 'drop' }) },
]
const kindOf = (t: Processor['type']) => KINDS.find((k) => k.type === t)!

/** Common starting points. */
const PRESETS: { label: string; spec: Spec }[] = [
  { label: 'Parse JSON logs', spec: { name: 'Parse JSON logs', enabled: true, position: 0, filter: { ...NO_FILTER, contains: '{' }, processors: [{ type: 'parse_json', from: 'body' }, { type: 'set_level', from: 'level' }, { type: 'set_body', from: 'message' }] } },
  { label: 'Drop health checks', spec: { name: 'Drop health checks', enabled: true, position: 0, filter: { ...NO_FILTER, contains: '/health' }, processors: [{ type: 'drop' }] } },
  { label: 'Mask email addresses', spec: { name: 'Mask email addresses', enabled: true, position: 0, filter: NO_FILTER, processors: [{ type: 'mask', pattern: '[\\w.+-]+@[\\w-]+\\.[\\w.-]+', replacement: '[email]' }] } },
  { label: 'Parse access logs', spec: { name: 'Parse access logs', enabled: true, position: 0, filter: NO_FILTER, processors: [{ type: 'regex', from: 'body', pattern: '"(?<method>[A-Z]+) (?<path>\\S+) HTTP/[\\d.]+" (?<status>\\d{3})' }] } },
]
const BLANK: Spec = { name: '', enabled: true, position: 0, filter: NO_FILTER, processors: [] }

/** One line about what a processor does, for the list. */
function describe(p: Processor) {
  switch (p.type) {
    case 'parse_json': return `parse JSON in ${p.from}`
    case 'regex': return `extract from ${p.from}`
    case 'set_level': return `level from ${p.from}`
    case 'set_body': return `message from ${p.from}`
    case 'set_service': return `service from ${p.from}`
    case 'add': return `add ${p.key || '…'}`
    case 'rename': return `rename ${p.from || '…'} to ${p.to || '…'}`
    case 'remove': return `remove ${p.keys.join(', ') || '…'}`
    case 'mask': return 'mask matches'
    case 'drop': return 'drop'
  }
}
function filterText(f: Filter) {
  const parts = [
    f.services.length ? `service ${f.services.join(', ')}` : '',
    f.levels.length ? `level ${f.levels.join(', ')}` : '',
    f.contains ? `message contains “${f.contains}”` : '',
    f.attribute ? (f.attribute.value ? `${f.attribute.key} = ${f.attribute.value}` : `has ${f.attribute.key}`) : '',
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'every log'
}

/** Log pipelines: rules that reshape logs before they are stored, in order. */
export function PipelinesPage() {
  const { edit } = useSearch({ from: '/pipelines' })
  const navigate = useNavigate({ from: '/pipelines' })
  const canWrite = useCan('pipelines:write')
  const queryClient = useQueryClient()
  const { data, error, isLoading } = useApi<{ pipelines: Pipeline[] }>('/v1/pipelines')
  const list = data?.pipelines ?? []
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['/v1/pipelines'] })
  const [draft, setDraft] = useState<Spec | null>(null)

  const open = (id: string, spec?: Spec) => {
    setDraft(spec ?? null)
    navigate({ search: { edit: id } })
  }
  const close = () => navigate({ search: {} })

  const save = async (id: string, spec: Spec) => {
    try {
      await api(id === 'new' ? '/v1/pipelines' : `/v1/pipelines/${id}`, {}, { method: id === 'new' ? 'POST' : 'PUT', body: spec })
      await refresh()
      return true
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save')
      return false
    }
  }
  // Swaps a pipeline with its neighbour, by renumbering every pipeline so positions stay distinct.
  const move = async (i: number, by: -1 | 1) => {
    const next = [...list]
    const [p] = next.splice(i, 1)
    next.splice(i + by, 0, p!)
    await Promise.all(next.map((x, position) => (x.position === position ? null : api(`/v1/pipelines/${x.id}`, {}, { method: 'PUT', body: { ...strip(x), position } }))))
    await refresh()
  }
  const remove = async (p: Pipeline) => {
    if (!window.confirm(`Delete the pipeline “${p.name}”? Logs already stored are not changed.`)) return
    await api(`/v1/pipelines/${p.id}`, {}, { method: 'DELETE' })
    await refresh()
  }

  if (edit) {
    const existing = list.find((p) => p.id === edit)
    if (edit !== 'new' && !existing) return isLoading ? <Loading /> : <Empty title="No pipeline with this id" />
    return <Editor key={edit} initial={existing ? strip(existing) : (draft ?? BLANK)} canWrite={canWrite} onCancel={close} onSave={async (spec) => (await save(edit, spec)) && close()} />
  }

  return (
    <>
      <PageBar title="Log pipelines">
        {canWrite && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" className="h-7 gap-1.5 text-[12px]"><Plus className="size-3.5" /> New pipeline</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem onSelect={() => open('new', BLANK)}>Blank</DropdownMenuItem>
              <DropdownMenuSeparator />
              {PRESETS.map((p) => (
                <DropdownMenuItem key={p.label} onSelect={() => open('new', p.spec)}>{p.label}</DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </PageBar>
      <div className="grid gap-3 p-4">
        <p className="max-w-3xl text-[12.5px] text-muted-foreground">
          Pipelines run on every log before it is stored, top to bottom. Each one picks logs with its filter, then runs its steps in order: parse JSON or a pattern into attributes, take the level or message from a field, rename, remove or mask fields, or drop the log. Changes reach the workers within 30 seconds and apply to logs that arrive after that.
        </p>
        <ErrorBox error={error} />
        {isLoading ? (
          <Loading rows={4} />
        ) : list.length === 0 ? (
          <Panel>
            <Empty icon={<Filter className="size-5" />} title="No pipelines yet">
              {canWrite ? 'Start from a preset in New pipeline: parse JSON logs, drop health checks, mask email addresses or parse access logs.' : 'Someone allowed to change pipelines can add them here.'}
            </Empty>
          </Panel>
        ) : (
          <ol className="grid gap-2">
            {list.map((p, i) => (
              <li key={p.id} className={cn('grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-3 rounded-md border bg-card px-3 py-2.5', !p.enabled && 'opacity-60')}>
                <span className="num text-[12px] text-faint">{String(i + 1).padStart(2, '0')}</span>
                <div className="grid min-w-0 gap-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-[13px] font-medium">{p.name}</span>
                    {!p.enabled && <span className="rounded-[3px] border px-1.5 text-[10.5px] text-muted-foreground">off</span>}
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground">
                    <span className="truncate">{filterText(p.filter)}</span>
                    <span className="text-faint">→</span>
                    {p.processors.map((x, k) => (
                      // steps are shown in their saved order
                      <span key={k} className={cn('num rounded-[3px] border px-1.5 py-px text-[11px]', x.type === 'drop' && 'border-error/40 text-error')}>{describe(x)}</span>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {canWrite && (
                    <>
                      <label className="mr-2 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                        <input type="checkbox" checked={p.enabled} onChange={async (e) => save(p.id, { ...strip(p), enabled: e.target.checked })} aria-label={`Run ${p.name}`} className="accent-[var(--primary)]" />
                        On
                      </label>
                      <IconButton label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="size-3.5" /></IconButton>
                      <IconButton label="Move down" disabled={i === list.length - 1} onClick={() => move(i, 1)}><ArrowDown className="size-3.5" /></IconButton>
                      <IconButton label="Delete" onClick={() => remove(p)}><Trash2 className="size-3.5" /></IconButton>
                    </>
                  )}
                  <Button variant="outline" size="sm" className="h-7 gap-1.5 text-[12px]" onClick={() => open(p.id)}>
                    <Pencil className="size-3.5" /> {canWrite ? 'Edit' : 'View'}
                  </Button>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </>
  )
}

const strip = ({ id: _, ...spec }: Pipeline): Spec => spec

function IconButton({ label, children, ...props }: { label: string; children: React.ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" aria-label={label} title={label} {...props} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-30">
      {children}
    </button>
  )
}

/** A pipeline's filter and steps on the left; what it does to recent logs on the right, as you type. */
function Editor({ initial, canWrite, onCancel, onSave }: { initial: Spec; canWrite: boolean; onCancel: () => void; onSave: (spec: Spec) => void }) {
  const [spec, setSpec] = useState<Spec>(initial)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (change: Partial<Spec>) => setSpec((s) => ({ ...s, ...change }))
  const setFilter = (change: Partial<Filter>) => setSpec((s) => ({ ...s, filter: { ...s.filter, ...change } }))
  const setStep = (i: number, p: Processor) => setSpec((s) => ({ ...s, processors: s.processors.map((x, k) => (k === i ? p : x)) }))

  // Preview half a second after the last change, on what the API would accept.
  useEffect(() => {
    if (!spec.processors.length) {
      setPreview(null)
      setProblem(null)
      return
    }
    const timer = setTimeout(async () => {
      try {
        setPreview(await api<Preview>('/v1/pipelines/preview', {}, { method: 'POST', body: { ...spec, name: spec.name || 'preview' } }))
        setProblem(null)
      } catch (e) {
        setProblem(e instanceof Error ? e.message : 'The pipeline cannot run as it is')
      }
    }, 500)
    return () => clearTimeout(timer)
  }, [spec])

  return (
    <>
      <PageBar
        back={
          <button type="button" onClick={onCancel} aria-label="All pipelines" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground">
            <ArrowLeft className="size-4" />
          </button>
        }
        title={spec.name || 'New pipeline'}
      >
        <Button variant="outline" size="sm" className="h-7 text-[12px]" onClick={onCancel}>Cancel</Button>
        {canWrite && (
          <Button
            size="sm"
            className="h-7 text-[12px]"
            disabled={busy || !spec.name.trim() || !spec.processors.length || !!problem}
            onClick={async () => {
              setBusy(true)
              await onSave(spec)
              setBusy(false)
            }}
          >
            Save pipeline
          </Button>
        )}
      </PageBar>
      <fieldset disabled={!canWrite} className="grid min-w-0 gap-3 p-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="grid content-start gap-3">
          <Panel title="Name" bodyClassName="p-3">
            <Input value={spec.name} onChange={(e) => set({ name: e.target.value })} placeholder="Parse checkout JSON" aria-label="Pipeline name" className="h-8 text-[13px]" />
          </Panel>
          <Panel title="Applies to" bodyClassName="grid gap-3 p-3 text-[12.5px]">
            <Row label="Services">
              <Input value={spec.filter.services.join(', ')} onChange={(e) => setFilter({ services: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} placeholder="every service" className="h-7 text-[12.5px]" />
            </Row>
            <Row label="Levels">
              <div className="flex flex-wrap gap-1">
                {LEVELS.map((l) => {
                  const on = spec.filter.levels.includes(l)
                  return (
                    <button key={l} type="button" aria-pressed={on} onClick={() => setFilter({ levels: on ? spec.filter.levels.filter((x) => x !== l) : [...spec.filter.levels, l] })}
                      className={cn('rounded-md border px-2 py-0.5 text-[11.5px]', on ? 'border-primary/50 bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-secondary')}>
                      {l}
                    </button>
                  )
                })}
              </div>
            </Row>
            <Row label="Message contains">
              <Input value={spec.filter.contains} onChange={(e) => setFilter({ contains: e.target.value })} placeholder="any text" className="h-7 text-[12.5px]" />
            </Row>
            <Row label="Attribute">
              <div className="grid grid-cols-2 gap-2">
                <Input value={spec.filter.attribute?.key ?? ''} onChange={(e) => setFilter({ attribute: e.target.value ? { key: e.target.value, value: spec.filter.attribute?.value ?? '' } : null })} placeholder="key" className="num h-7 text-[12.5px]" />
                <Input value={spec.filter.attribute?.value ?? ''} disabled={!spec.filter.attribute} onChange={(e) => spec.filter.attribute && setFilter({ attribute: { ...spec.filter.attribute, value: e.target.value } })} placeholder="any value" className="num h-7 text-[12.5px]" />
              </div>
            </Row>
          </Panel>
          <Panel
            title="Steps"
            actions={
              canWrite && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm" className="h-6 gap-1 text-[11.5px]"><Plus className="size-3" /> Add step</Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-60">
                    {KINDS.map((k) => (
                      <DropdownMenuItem key={k.type} onSelect={() => set({ processors: [...spec.processors, k.make()] })} className="grid gap-0.5">
                        <span className="text-[12.5px]">{k.label}</span>
                        <span className="text-[11px] text-muted-foreground">{k.help}</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )
            }
            bodyClassName="grid gap-2 p-3"
          >
            {spec.processors.length === 0 && <p className="py-4 text-center text-[12.5px] text-muted-foreground">Add a step: parse, extract, set, rename, remove, mask or drop.</p>}
            {spec.processors.map((p, i) => (
              // steps have no ids; their place is who they are
              <div key={i} className="grid gap-2 rounded-md border bg-background p-2.5">
                <div className="flex items-center gap-2">
                  <span className="num text-[11px] text-faint">{i + 1}</span>
                  <span className="text-[12.5px] font-medium">{kindOf(p.type).label}</span>
                  <span className="ml-auto flex">
                    <IconButton label="Move step up" disabled={i === 0} onClick={() => set({ processors: swap(spec.processors, i, i - 1) })}><ArrowUp className="size-3" /></IconButton>
                    <IconButton label="Move step down" disabled={i === spec.processors.length - 1} onClick={() => set({ processors: swap(spec.processors, i, i + 1) })}><ArrowDown className="size-3" /></IconButton>
                    <IconButton label="Remove step" onClick={() => set({ processors: spec.processors.filter((_, k) => k !== i) })}><Trash2 className="size-3" /></IconButton>
                  </span>
                </div>
                <StepFields p={p} onChange={(next) => setStep(i, next)} />
              </div>
            ))}
          </Panel>
        </div>

        <Panel title={<>Preview <span className="ml-1 font-normal text-muted-foreground">on logs from the last hour</span></>} bodyClassName="grid content-start gap-2 p-3">
          {problem && <p className="rounded-md border border-error/40 bg-error/5 px-3 py-2 text-[12.5px] text-error">{problem}</p>}
          {!spec.processors.length && <p className="py-10 text-center text-[12.5px] text-muted-foreground">Add a step to see what it does to recent logs.</p>}
          {preview && spec.processors.length > 0 && preview.samples.length === 0 && (
            <p className="py-10 text-center text-[12.5px] text-muted-foreground">None of the last {preview.scanned.toLocaleString()} logs match the filter.</p>
          )}
          {preview?.samples.map((s, i) => (
            // samples are replaced as a whole
            <Sample key={i} before={s.before} after={s.after} />
          ))}
        </Panel>
      </fieldset>
    </>
  )
}

const swap = <T,>(list: T[], a: number, b: number) => {
  const next = [...list]
  ;[next[a], next[b]] = [next[b]!, next[a]!]
  return next
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-3">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}

/** A field a step reads: the message, or an attribute named by key. */
function FieldInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const isBody = value === 'body'
  return (
    <div className="flex gap-2">
      <Select value={isBody ? 'body' : 'attr'} onValueChange={(v) => onChange(v === 'body' ? 'body' : '')}>
        <SelectTrigger size="sm" className="h-7 w-32 text-[12px]" aria-label="Read from"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="body" className="text-[12.5px]">the message</SelectItem>
          <SelectItem value="attr" className="text-[12.5px]">an attribute</SelectItem>
        </SelectContent>
      </Select>
      {!isBody && <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder="attribute key" className="num h-7 text-[12.5px]" />}
    </div>
  )
}

function StepFields({ p, onChange }: { p: Processor; onChange: (p: Processor) => void }) {
  const text = (value: string, set: (v: string) => void, placeholder: string, mono = true) => (
    <Input value={value} onChange={(e) => set(e.target.value)} placeholder={placeholder} className={cn('h-7 text-[12.5px]', mono && 'num')} />
  )
  switch (p.type) {
    case 'parse_json':
    case 'set_level':
    case 'set_body':
    case 'set_service':
      return <FieldInput value={p.from} onChange={(from) => onChange({ ...p, from })} />
    case 'regex':
      return (
        <div className="grid gap-2">
          <FieldInput value={p.from} onChange={(from) => onChange({ ...p, from })} />
          {text(p.pattern, (pattern) => onChange({ ...p, pattern }), '(?<method>[A-Z]+) (?<path>\\S+)')}
        </div>
      )
    case 'add':
      return <div className="grid grid-cols-2 gap-2">{text(p.key, (key) => onChange({ ...p, key }), 'key')}{text(p.value, (value) => onChange({ ...p, value }), 'value')}</div>
    case 'rename':
      return <div className="grid grid-cols-2 gap-2">{text(p.from, (from) => onChange({ ...p, from }), 'from key')}{text(p.to, (to) => onChange({ ...p, to }), 'to key')}</div>
    case 'remove':
      return text(p.keys.join(', '), (v) => onChange({ ...p, keys: v.split(',').map((k) => k.trim()).filter(Boolean) }), 'password, authorization')
    case 'mask':
      return <div className="grid grid-cols-[minmax(0,1fr)_140px] gap-2">{text(p.pattern, (pattern) => onChange({ ...p, pattern }), 'pattern to hide')}{text(p.replacement, (replacement) => onChange({ ...p, replacement }), 'replace with')}</div>
    case 'drop':
      return <p className="text-[12px] text-muted-foreground">Logs that reach this step are not stored.</p>
  }
}

/** One log before and after: the message, the level, and attributes added, changed or removed. */
function Sample({ before, after }: { before: Shown; after: Shown | null }) {
  const keys = after ? [...new Set([...Object.keys(before.attributes), ...Object.keys(after.attributes)])] : []
  const changed = keys.filter((k) => before.attributes[k] !== after?.attributes[k])
  return (
    <div className="grid gap-1.5 rounded-md border bg-background p-2.5 text-[12px]">
      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
        <span className="num">{before.time.slice(11, 19)}</span>
        <span>{before.service}{after && after.service !== before.service && <> → <span className="text-ok">{after.service}</span></>}</span>
        <span className="ml-auto flex items-center gap-1">
          <span style={{ color: LEVEL_COLOR[before.level] }}>{before.level}</span>
          {after && after.level !== before.level && <>→ <span style={{ color: LEVEL_COLOR[after.level] }}>{after.level}</span></>}
        </span>
      </div>
      {after === null ? (
        <>
          <p className="num truncate text-muted-foreground line-through">{before.body}</p>
          <p className="text-[11.5px] text-error">Dropped: not stored</p>
        </>
      ) : (
        <>
          {after.body !== before.body && <p className="num truncate text-muted-foreground line-through">{before.body}</p>}
          <p className="num break-words">{after.body}</p>
          {changed.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {changed.slice(0, 24).map((k) => {
                const gone = after.attributes[k] === undefined
                return (
                  <span key={k} className={cn('num max-w-full truncate rounded-[3px] border px-1.5 py-px text-[11px]', gone ? 'border-error/40 text-error line-through' : 'border-ok/40 text-ok')} title={`${k} = ${gone ? before.attributes[k] : after.attributes[k]}`}>
                    {k}={gone ? before.attributes[k] : after.attributes[k]}
                  </span>
                )
              })}
              {changed.length > 24 && <span className="text-[11px] text-faint">+{changed.length - 24} more</span>}
            </div>
          )}
          {after.body === before.body && changed.length === 0 && <p className="text-[11px] text-faint">No change</p>}
        </>
      )}
    </div>
  )
}
