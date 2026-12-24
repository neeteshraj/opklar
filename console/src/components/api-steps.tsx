// The requests of a check that makes several, and the click path of one in a browser. Each is a numbered line that says
// what is done and, once it was tried, how long it took; a request opens for its fields.
import { type ReactNode, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, Plus, Trash2, X } from '@/components/icons'
import { Field } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useApi } from '@/lib/api'
import { duration } from '@/lib/format'
import { cn } from '@/lib/utils'

export type Assertion = { source: 'status' | 'body' | 'json' | 'header' | 'duration_ms'; path?: string; op: 'equals' | 'not_equals' | 'contains' | 'exists' | 'less_than' | 'greater_than' | 'matches'; value?: string }
export type Extraction = { name: string; from: 'json' | 'header'; path: string }
export type Step = { name: string; method: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; url: string; headers: Record<string, string>; body: string; expect_status: string; assertions: Assertion[]; extract: Extraction[] }
export type StepResult = { name: string; ok: boolean; status: number; duration_ms: number; error: string }

export const newStep = (n: number, url = 'https://'): Step => ({ name: `Step ${n}`, method: 'GET', url, headers: {}, body: '', expect_status: '2xx', assertions: [], extract: [] })

const METHODS: Step['method'][] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']
const SOURCES: [Assertion['source'], string][] = [
  ['json', 'JSON value'],
  ['status', 'Status'],
  ['body', 'Body'],
  ['header', 'Header'],
  ['duration_ms', 'Time in ms'],
]
const OPS: [Assertion['op'], string][] = [
  ['equals', 'is'],
  ['not_equals', 'is not'],
  ['contains', 'contains'],
  ['exists', 'exists'],
  ['less_than', 'is under'],
  ['greater_than', 'is over'],
  ['matches', 'matches'],
]
const hasPath = (a: Assertion) => a.source === 'json' || a.source === 'header'
const nameOf = <T extends string>(list: [T, string][], value: T) => list.find(([v]) => v === value)?.[1] ?? value

/** What must be true for a step to pass: "2xx, data.token exists, time is under 500 ms". */
const demands = (s: Step) => {
  const says = (a: Assertion) => {
    if (a.source === 'duration_ms') return ['time', nameOf(OPS, a.op), a.op !== 'exists' && `${a.value} ms`]
    return [hasPath(a) && a.path ? a.path : nameOf(SOURCES, a.source).toLowerCase(), nameOf(OPS, a.op), a.op !== 'exists' && a.value]
  }
  return [s.expect_status, ...s.assertions.map((a) => says(a).filter(Boolean).join(' '))].join(', ')
}

function Pick<T extends string>({ value, options, onChange, label, className }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string; className?: string }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as T)}>
      <SelectTrigger className={cn('h-8 text-sm', className)} aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

const small = 'h-8 text-sm'
const Remove = ({ label, onClick }: { label: string; onClick: () => void }) => <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={label} onClick={onClick}><X /></Button>

/** One line of a numbered list: what is done, how long it took at the end, and under it the rest and what went wrong. */
function Line({ n, title, note, end, error }: { n: number; title: ReactNode; note?: ReactNode; end?: ReactNode; error?: string }) {
  return (
    <span className="grid min-w-0 flex-1 grid-cols-[1.25rem_minmax(0,1fr)_auto] gap-x-2 text-left">
      <span className="num text-muted-foreground">{n}</span>
      <span className="min-w-0 truncate">{title}</span>
      <span className="num text-muted-foreground">{end}</span>
      {note && <span className="col-span-2 col-start-2 flex gap-x-4 text-sm text-muted-foreground max-sm:flex-wrap">{note}</span>}
      {error && <span className="col-span-2 col-start-2 text-sm text-pretty text-error">{error}</span>}
    </span>
  )
}

/** What is known of a step's last run. Of one it broke off at, that may be only what went wrong. */
export type Outcome = { duration_ms?: number; error?: string }
const tookOf = (r?: Outcome) => r?.duration_ms !== undefined && duration(r.duration_ms)

function StepLine({ step, n, result }: { step: Step; n: number; result?: Outcome }) {
  return (
    <Line
      n={n}
      title={<b className="font-semibold">{step.name}</b>}
      note={<><span className="min-w-0 flex-1 truncate max-sm:basis-full" title={step.url}>{step.method} {step.url}</span><span className="truncate sm:max-w-1/2" title={demands(step)}>{demands(step)}</span></>}
      end={tookOf(result)}
      error={result?.error}
    />
  )
}

/** The steps of a check, to read; with what each did when it was last tried. */
export function StepList({ steps, results }: { steps: Step[]; results?: (Outcome | undefined)[] }) {
  return <ol className="divide-y">{steps.map((s, i) => <li key={`${i}${s.name}`} className="flex py-2.5"><StepLine step={s} n={i + 1} result={results?.[i]} /></li>)}</ol>
}

/** The fields of one step. What it does not use yet is only a button. */
function StepFields({ step, taken, onChange, children }: { step: Step; taken: string[]; onChange: (s: Step) => void; children: ReactNode }) {
  const set = (c: Partial<Step>) => onChange({ ...step, ...c })
  const headers = Object.entries(step.headers)
  const setHeader = (i: number, to?: [string, string]) => set({ headers: Object.fromEntries(headers.flatMap((h, j) => (j !== i ? [h] : to ? [to] : []))) })
  const setTest = (i: number, c?: Partial<Assertion>) => set({ assertions: step.assertions.flatMap((a, j) => (j !== i ? [a] : c ? [{ ...a, ...c }] : [])) })
  const setTaken = (i: number, c?: Partial<Extraction>) => set({ extract: step.extract.flatMap((x, j) => (j !== i ? [x] : c ? [{ ...x, ...c }] : [])) })
  const addHeader = () => {
    const free = ['content-type', 'authorization'].find((h) => !headers.some(([k]) => k.toLowerCase() === h)) ?? `x-header-${headers.length}`
    set({ headers: { ...step.headers, [free]: free === 'content-type' ? 'application/json' : '' } })
  }
  const row = 'flex flex-wrap items-center gap-2'
  const add = 'text-muted-foreground hover:bg-foreground/5'
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-3 pt-1 pb-3">
      <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
        <Field label="Name"><Input value={step.name} onChange={(e) => set({ name: e.target.value })} maxLength={100} aria-label="Step name" className={small} /></Field>
        <Field label="Address">
          <div className="flex gap-2">
            <Pick value={step.method} options={METHODS.map((m) => [m, m])} onChange={(method) => set({ method })} label="Method" className="w-26 shrink-0" />
            <Input value={step.url} onChange={(e) => set({ url: e.target.value.trim() })} placeholder="https://api.example.com/orders/{{order_id}}" aria-label="Address of the step" className={small} />
          </div>
        </Field>
      </div>
      <Field label="Passes when">
        <div className={row}>
          <span className="w-32 pl-0.5 text-sm">the status is</span>
          <Input value={step.expect_status} onChange={(e) => set({ expect_status: e.target.value })} placeholder="2xx" aria-label="Expected status" className={cn(small, 'w-28')} />
        </div>
        {step.assertions.map((a, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: they have no id; the position is their identity while editing.
          <div key={i} className={row}>
            <Pick value={a.source} options={SOURCES} onChange={(source) => setTest(i, { source, path: hasPath({ ...a, source }) ? (a.path ?? '') : undefined })} label="What is tested" className="w-32" />
            {hasPath(a) && <Input value={a.path ?? ''} onChange={(e) => setTest(i, { path: e.target.value })} placeholder={a.source === 'json' ? 'data.items[0].id' : 'content-type'} aria-label="Path" className={cn(small, 'w-40')} />}
            <Pick value={a.op} options={OPS} onChange={(op) => setTest(i, { op })} label="Test" className="w-28" />
            {a.op !== 'exists' && <Input value={a.value ?? ''} onChange={(e) => setTest(i, { value: e.target.value })} aria-label="Value" className={cn(small, 'w-auto flex-1')} />}
            <Remove label="Remove this condition" onClick={() => setTest(i)} />
          </div>
        ))}
      </Field>
      {step.method !== 'GET' && step.method !== 'HEAD' && (
        <Field label="Body"><Textarea value={step.body} onChange={(e) => set({ body: e.target.value })} placeholder={'{"user": "probe", "password": "{{secret.password}}"}'} aria-label="Body" className="min-h-16 font-mono text-sm" /></Field>
      )}
      {headers.length > 0 && (
        <Field label="Headers">
          {headers.map(([k, v], i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: its name changes while one types it.
            <div key={i} className={row}>
              <Input value={k} onChange={(e) => setHeader(i, [e.target.value, v])} placeholder="authorization" aria-label="Header name" className={cn(small, 'w-40')} />
              <Input value={v} onChange={(e) => setHeader(i, [k, e.target.value])} placeholder="Bearer {{token}}" aria-label="Header value" className={cn(small, 'w-auto flex-1')} />
              <Remove label="Remove this header" onClick={() => setHeader(i)} />
            </div>
          ))}
        </Field>
      )}
      {step.extract.length > 0 && (
        <Field label="Keeps for later steps">
          {step.extract.map((x, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: its name changes while one types it.
            <div key={i} className={row}>
              <Input value={x.name} onChange={(e) => setTaken(i, { name: e.target.value.replace(/[^\w-]/g, '') })} placeholder="token" aria-label="Name of the value" className={cn(small, 'w-32')} />
              <span className="text-sm text-muted-foreground">from</span>
              <Pick value={x.from} options={[['json', 'JSON value'], ['header', 'Header']]} onChange={(from) => setTaken(i, { from })} label="Where it is" className="w-32" />
              <Input value={x.path} onChange={(e) => setTaken(i, { path: e.target.value })} placeholder={x.from === 'json' ? 'data.token' : 'location'} aria-label="Path of the value" className={cn(small, 'w-auto flex-1')} />
              <Remove label="Remove this value" onClick={() => setTaken(i)} />
            </div>
          ))}
        </Field>
      )}
      {taken.length > 0 && <p className="text-sm text-muted-foreground">From the steps before: {taken.map((t) => `{{${t}}}`).join(', ')}</p>}
      <div className="-ml-2.5 flex flex-wrap items-center gap-1">
        <Button variant="ghost" size="xs" className={add} onClick={() => set({ assertions: [...step.assertions, { source: 'json', path: '', op: 'exists' }] })}><Plus /> Condition</Button>
        <Button variant="ghost" size="xs" className={add} onClick={addHeader}><Plus /> Header</Button>
        <Button variant="ghost" size="xs" className={add} onClick={() => set({ extract: [...step.extract, { name: `value${step.extract.length + 1}`, from: 'json', path: '' }] })}><Plus /> Value for later steps</Button>
        <span className="ml-auto flex">{children}</span>
      </div>
    </div>
  )
}

/** The steps to edit, one of them open; each may use the values the steps before it keep. */
export function StepsEditor({ steps, onChange, results }: { steps: Step[]; onChange: (steps: Step[]) => void; results?: StepResult[] }) {
  const secrets = useApi<{ secrets: { name: string }[] }>('/v1/secrets').data?.secrets ?? []
  // A first step nobody has filled in stands open.
  const [open, setOpen] = useState(steps.length === 1 && steps[0]!.name === 'Step 1' ? 0 : -1)
  const move = (i: number, to: number) => {
    onChange(steps.map((s, j) => (j === i ? steps[to]! : j === to ? steps[i]! : s)))
    setOpen(to)
  }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <ol className="grid grid-cols-[minmax(0,1fr)] gap-1">
        {steps.map((s, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: steps have no id; their position is their identity while editing.
          <li key={i} className="rounded-xl bg-panel">
            <button type="button" aria-expanded={open === i} onClick={() => setOpen(open === i ? -1 : i)} className="flex w-full items-start gap-2 rounded-xl px-3 py-2.5 hover:bg-foreground/4">
              <StepLine step={s} n={i + 1} result={results?.[i]} />
              <ChevronDown className={cn('mt-0.5 text-muted-foreground transition-transform', open === i && 'rotate-180')} />
            </button>
            {open === i && (
              <StepFields step={s} taken={steps.slice(0, i).flatMap((p) => p.extract.map((x) => x.name))} onChange={(next) => onChange(steps.map((x, j) => (j === i ? next : x)))}>
                <Button variant="ghost" size="icon-sm" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label="Move up"><ArrowUp /></Button>
                <Button variant="ghost" size="icon-sm" disabled={i === steps.length - 1} onClick={() => move(i, i + 1)} aria-label="Move down"><ArrowDown /></Button>
                <Button variant="ghost" size="icon-sm" disabled={steps.length === 1} onClick={() => { onChange(steps.filter((_, j) => j !== i)); setOpen(-1) }} aria-label="Remove this step"><Trash2 /></Button>
              </StepFields>
            )}
          </li>
        ))}
      </ol>
      <Button variant="outline" size="sm" className="w-fit" disabled={steps.length >= 10} onClick={() => { onChange([...steps, newStep(steps.length + 1)]); setOpen(steps.length) }}><Plus /> Add a step</Button>
      <p className="text-sm text-pretty text-muted-foreground">
        Every step must pass. {'{{name}}'} puts in a value an earlier step kept, {'{{$uuid}}'} and {'{{$timestamp}}'} are new each time, {'{{secret.name}}'} puts in a secret from Settings{secrets.length > 0 && `: ${secrets.map((s) => s.name).join(', ')}`}.
      </p>
    </div>
  )
}

// ---------- click paths in a browser ----------

export type BrowserAction = { action: 'goto' | 'click' | 'type' | 'press' | 'wait_for' | 'expect_text' | 'wait_ms'; selector?: string; value?: string }
export type ActionResult = { action: string; target: string; ok: boolean; duration_ms: number; error: string }

const ACTIONS: [BrowserAction['action'], string][] = [
  ['click', 'Click'],
  ['type', 'Type into'],
  ['press', 'Press key'],
  ['wait_for', 'Wait for'],
  ['expect_text', 'Must show'],
  ['goto', 'Go to'],
  ['wait_ms', 'Pause (ms)'],
]
const needsSelector = (a: BrowserAction['action']) => a === 'click' || a === 'type' || a === 'wait_for'
const needsValue = (a: BrowserAction['action']) => a !== 'click' && a !== 'wait_for'
const PLACEHOLDER: Partial<Record<BrowserAction['action'], string>> = { type: 'ann@acme.example, or {{secret.password}}', goto: 'https://shop.example/cart', expect_text: 'Order confirmed', press: 'Enter', wait_ms: '500' }

/** An action as one says it: "Type Oslo into #from". */
function Sentence({ a }: { a: BrowserAction }) {
  const element = <code className="font-mono text-xs">{a.selector}</code>
  const [verb, rest] = {
    click: ['Click', element],
    type: ['Type', <>{a.value} into {element}</>],
    press: ['Press', a.value],
    wait_for: ['Wait for', element],
    expect_text: ['Must show', a.value],
    goto: ['Open', a.value],
    wait_ms: ['Wait', `${a.value} ms`],
  }[a.action]!
  return <span className="[overflow-wrap:anywhere] whitespace-normal"><b className="font-semibold">{verb}</b> {rest}</span>
}

/** A click path to read; with what each action did when it was last tried. */
export function ActionList({ actions, results }: { actions: BrowserAction[]; results?: (Outcome | undefined)[] }) {
  return (
    <ol className="grid max-w-[46rem] grid-cols-[minmax(0,1fr)] gap-2.5">
      {actions.map((a, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: actions have no id; their position is their identity.
        <li key={i} className="flex"><Line n={i + 1} title={<Sentence a={a} />} end={tookOf(results?.[i])} error={results?.[i]?.error} /></li>
      ))}
    </ol>
  )
}

/** What a browser check does after the page has loaded, in order, to edit; `children` stand beside the button for one more. */
export function JourneyEditor({ actions, onChange, results, children }: { actions: BrowserAction[]; onChange: (a: BrowserAction[]) => void; results?: ActionResult[]; children?: ReactNode }) {
  const put = (i: number, c: Partial<BrowserAction>) => onChange(actions.map((x, j) => (j === i ? { ...x, ...c } : x)))
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <ol className="grid grid-cols-[minmax(0,1fr)] gap-2 empty:hidden">
        {actions.map((a, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: actions have no id; their position is their identity while editing.
          <li key={i} className="flex gap-2">
            <span className="num w-4 text-sm leading-8 text-muted-foreground">{i + 1}</span>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1.5">
              <Pick value={a.action} options={ACTIONS} onChange={(action) => put(i, { action, selector: needsSelector(action) ? (a.selector ?? '') : undefined, value: needsValue(action) ? (a.value ?? (action === 'press' ? 'Enter' : '')) : undefined })} label="What to do" className="w-28" />
              {needsSelector(a.action) && <Input value={a.selector ?? ''} onChange={(e) => put(i, { selector: e.target.value })} placeholder="#email, button[type=submit]" aria-label="Element" className={cn(small, 'w-auto min-w-24 flex-1')} />}
              {needsValue(a.action) && <Input value={a.value ?? ''} onChange={(e) => put(i, { value: e.target.value })} placeholder={PLACEHOLDER[a.action]} aria-label="Value" className={cn(small, 'w-auto min-w-24 flex-1')} />}
              {results?.[i] && <span className="num text-sm text-muted-foreground">{duration(results[i].duration_ms)}</span>}
              <span className="flex">
                <Button variant="ghost" size="icon-sm" className="text-muted-foreground" disabled={i === 0} onClick={() => onChange(actions.map((x, j) => (j === i - 1 ? a : j === i ? actions[i - 1]! : x)))} aria-label="Move up"><ArrowUp /></Button>
                <Remove label="Remove this action" onClick={() => onChange(actions.filter((_, j) => j !== i))} />
              </span>
              {results?.[i]?.error && <span className="w-full text-sm text-error">{results[i].error}</span>}
            </div>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <Button variant="outline" size="sm" disabled={actions.length >= 20} onClick={() => onChange([...actions, { action: 'click', selector: '' }])}><Plus /> Add an action</Button>
      </div>
    </div>
  )
}
