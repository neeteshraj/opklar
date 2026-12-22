// The steps of a multi-step API check, edited in the uptime check dialog: each request, its assertions, and the
// values it takes for later steps ({{name}}).
import { ArrowDown, ArrowUp, Plus, Trash2 } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useApi } from '@/lib/api'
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
  ['duration_ms', 'Time (ms)'],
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

function Pick<T extends string>({ value, options, onChange, label, className }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string; className?: string }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as T)}>
      <SelectTrigger size="sm" className={cn('h-8 text-[12px]', className)} aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([v, l]) => (
          <SelectItem key={v} value={v} className="text-[12px]">{l}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

const small = 'h-8 text-[12px]'
const label = 'text-[11px] font-medium uppercase tracking-wide text-faint'

/** One step's editor. */
function StepEditor({ step, index, count, taken, onChange, onRemove, onMove }: { step: Step; index: number; count: number; taken: string[]; onChange: (s: Step) => void; onRemove: () => void; onMove: (by: -1 | 1) => void }) {
  const set = (c: Partial<Step>) => onChange({ ...step, ...c })
  const headers = Object.entries(step.headers)
  const sendsBody = step.method !== 'GET' && step.method !== 'HEAD'
  return (
    <div className="grid gap-3 rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="num w-5 text-[12px] text-faint">{index + 1}</span>
        <Input value={step.name} onChange={(e) => set({ name: e.target.value })} maxLength={100} aria-label="Step name" className={cn(small, 'w-48')} />
        <Pick value={step.method} options={METHODS.map((m) => [m, m])} onChange={(method) => set({ method })} label="Method" className="w-24" />
        <span className="ml-auto flex items-center">
          <Button variant="ghost" size="sm" className="h-8 px-2" disabled={index === 0} onClick={() => onMove(-1)} aria-label="Move up"><ArrowUp className="size-3.5" /></Button>
          <Button variant="ghost" size="sm" className="h-8 px-2" disabled={index === count - 1} onClick={() => onMove(1)} aria-label="Move down"><ArrowDown className="size-3.5" /></Button>
          <Button variant="ghost" size="sm" className="h-8 px-2 text-muted-foreground hover:text-error" disabled={count === 1} onClick={onRemove} aria-label="Remove this step"><Trash2 className="size-3.5" /></Button>
        </span>
      </div>
      <div className="pl-7">
        <Input value={step.url} onChange={(e) => set({ url: e.target.value.trim() })} placeholder="https://api.example.com/orders/{{order_id}}" aria-label="URL" className={cn(small, 'num w-full')} />
      </div>

      <div className="grid gap-1.5 pl-7">
        <span className={label}>Headers</span>
        {headers.map(([k, v], i) => (
          <div key={i} className="flex gap-2">
            <Input value={k} onChange={(e) => set({ headers: Object.fromEntries(headers.map(([a, b], j) => (j === i ? [e.target.value, b] : [a, b]))) })} placeholder="Authorization" aria-label="Header name" className={cn(small, 'w-48')} />
            <Input value={v} onChange={(e) => set({ headers: Object.fromEntries(headers.map(([a, b], j) => (j === i ? [a, e.target.value] : [a, b]))) })} placeholder="Bearer {{token}}" aria-label="Header value" className={cn(small, 'num flex-1')} />
            <Button variant="ghost" size="sm" className="h-8 px-2 text-muted-foreground hover:text-error" onClick={() => set({ headers: Object.fromEntries(headers.filter((_, j) => j !== i)) })} aria-label="Remove header"><Trash2 className="size-3.5" /></Button>
          </div>
        ))}
        <Button variant="ghost" size="sm" className="h-7 w-fit gap-1 text-[12px] text-muted-foreground" onClick={() => set({ headers: { ...step.headers, [headers.some(([k]) => k === 'content-type') ? `x-header-${headers.length}` : 'content-type']: headers.some(([k]) => k === 'content-type') ? '' : 'application/json' } })}>
          <Plus className="size-3" /> Header
        </Button>
        {sendsBody && (
          <>
            <span className={label}>Body</span>
            <Textarea value={step.body} onChange={(e) => set({ body: e.target.value })} placeholder={'{"user": "probe", "password": "…"}'} className="num min-h-16 text-[12px]" />
          </>
        )}
      </div>

      <div className="grid gap-1.5 pl-7">
        <span className={label}>Passes when</span>
        <div className="flex items-center gap-2 text-[12px]">
          <span className="w-24 text-muted-foreground">Status is</span>
          <Input value={step.expect_status} onChange={(e) => set({ expect_status: e.target.value })} placeholder="2xx" aria-label="Expected status" className={cn(small, 'num w-32')} />
        </div>
        {step.assertions.map((a, i) => {
          const put = (c: Partial<Assertion>) => set({ assertions: step.assertions.map((x, j) => (j === i ? { ...x, ...c } : x)) })
          return (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <Pick value={a.source} options={SOURCES} onChange={(source) => put({ source, path: source === 'json' || source === 'header' ? (a.path ?? '') : undefined })} label="What" className="w-32" />
              {(a.source === 'json' || a.source === 'header') && <Input value={a.path ?? ''} onChange={(e) => put({ path: e.target.value })} placeholder={a.source === 'json' ? 'data.items[0].id' : 'content-type'} aria-label="Path" className={cn(small, 'num w-48')} />}
              <Pick value={a.op} options={OPS} onChange={(op) => put({ op })} label="Test" className="w-28" />
              {a.op !== 'exists' && <Input value={a.value ?? ''} onChange={(e) => put({ value: e.target.value })} aria-label="Value" className={cn(small, 'num min-w-0 flex-1')} />}
              <Button variant="ghost" size="sm" className="h-8 px-2 text-muted-foreground hover:text-error" onClick={() => set({ assertions: step.assertions.filter((_, j) => j !== i) })} aria-label="Remove assertion"><Trash2 className="size-3.5" /></Button>
            </div>
          )
        })}
        <Button variant="ghost" size="sm" className="h-7 w-fit gap-1 text-[12px] text-muted-foreground" onClick={() => set({ assertions: [...step.assertions, { source: 'json', path: '', op: 'exists' }] })}>
          <Plus className="size-3" /> Assertion
        </Button>
      </div>

      <div className="grid gap-1.5 pl-7">
        <span className={label}>Takes, for later steps</span>
        {step.extract.map((x, i) => {
          const put = (c: Partial<Extraction>) => set({ extract: step.extract.map((y, j) => (j === i ? { ...y, ...c } : y)) })
          return (
            <div key={i} className="flex flex-wrap items-center gap-2 text-[12px]">
              <Input value={x.name} onChange={(e) => put({ name: e.target.value.replace(/[^\w-]/g, '') })} placeholder="token" aria-label="Name" className={cn(small, 'num w-32')} />
              <span className="text-muted-foreground">from</span>
              <Pick value={x.from} options={[['json', 'JSON value'], ['header', 'header']]} onChange={(from) => put({ from })} label="From" className="w-32" />
              <Input value={x.path} onChange={(e) => put({ path: e.target.value })} placeholder={x.from === 'json' ? 'data.token' : 'location'} aria-label="Path" className={cn(small, 'num min-w-0 flex-1')} />
              <Button variant="ghost" size="sm" className="h-8 px-2 text-muted-foreground hover:text-error" onClick={() => set({ extract: step.extract.filter((_, j) => j !== i) })} aria-label="Remove"><Trash2 className="size-3.5" /></Button>
            </div>
          )
        })}
        <Button variant="ghost" size="sm" className="h-7 w-fit gap-1 text-[12px] text-muted-foreground" onClick={() => set({ extract: [...step.extract, { name: `value${step.extract.length + 1}`, from: 'json', path: '' }] })}>
          <Plus className="size-3" /> Take a value
        </Button>
        {taken.length > 0 && <span className="text-[11.5px] text-faint">From earlier steps: {taken.map((t) => `{{${t}}}`).join(', ')}</span>}
      </div>
    </div>
  )
}

/** Every step, in order; each sees the values the steps before it take. */
export function StepsEditor({ steps, onChange }: { steps: Step[]; onChange: (steps: Step[]) => void }) {
  const secrets = useApi<{ secrets: { name: string }[] }>('/v1/secrets').data?.secrets ?? []
  return (
    <div className="grid gap-2">
      {steps.map((s, i) => (
        <StepEditor
          // biome-ignore lint/suspicious/noArrayIndexKey: steps have no id; their position is their identity while editing.
          key={i}
          step={s}
          index={i}
          count={steps.length}
          taken={steps.slice(0, i).flatMap((p) => p.extract.map((x) => x.name))}
          onChange={(next) => onChange(steps.map((x, j) => (j === i ? next : x)))}
          onRemove={() => onChange(steps.filter((_, j) => j !== i))}
          onMove={(by) => {
            const to = i + by
            const copy = [...steps]
            ;[copy[i], copy[to]] = [copy[to]!, copy[i]!]
            onChange(copy)
          }}
        />
      ))}
      <Button variant="outline" size="sm" className="h-7 w-fit gap-1.5 text-[12px]" disabled={steps.length >= 10} onClick={() => onChange([...steps, newStep(steps.length + 1)])}>
        <Plus className="size-3.5" /> Add a step
      </Button>
      <p className="text-[11.5px] text-faint">
        {'{{name}}'} puts in a value an earlier step took; {'{{$uuid}}'} and {'{{$timestamp}}'} are made fresh each run; {'{{secret.name}}'} puts in a secret
        {secrets.length ? ` (${secrets.map((s) => s.name).join(', ')})` : ''}, set under Settings, Secrets. Every step must pass for the check to be up.
      </p>
    </div>
  )
}

/** What each step did when tried. */
export function StepResults({ steps }: { steps: StepResult[] }) {
  return (
    <ol className="grid gap-1 text-[12px]">
      {steps.map((s, i) => (
        <li key={i} className="flex items-start gap-2">
          <i className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', s.ok ? 'bg-ok' : 'bg-error')} />
          <span className="min-w-0">
            <span className="font-medium">{s.name}</span>{' '}
            <span className="num text-muted-foreground">
              {s.status || '–'} · {Math.round(s.duration_ms)} ms
            </span>
            {s.error && <span className="block text-error">{s.error}</span>}
          </span>
        </li>
      ))}
    </ol>
  )
}

// ---------- browser journeys ----------

export type BrowserAction = { action: 'goto' | 'click' | 'type' | 'press' | 'wait_for' | 'expect_text' | 'wait_ms'; selector?: string; value?: string }
export type ActionResult = { action: string; target: string; ok: boolean; duration_ms: number; error: string }

const ACTIONS: [BrowserAction['action'], string][] = [
  ['click', 'Click'],
  ['type', 'Type into'],
  ['press', 'Press key'],
  ['wait_for', 'Wait for'],
  ['expect_text', 'Expect text'],
  ['goto', 'Go to'],
  ['wait_ms', 'Pause (ms)'],
]
const needsSelector = (a: BrowserAction['action']) => a === 'click' || a === 'type' || a === 'wait_for'
const needsValue = (a: BrowserAction['action']) => a !== 'click' && a !== 'wait_for'
const PLACEHOLDER: Partial<Record<BrowserAction['action'], string>> = { type: 'ann@acme.example, or {{secret.password}}', goto: 'https://shop.example/cart', expect_text: 'Order confirmed', press: 'Enter', wait_ms: '500' }

/** A browser check's journey after the page loads: what a person does, in order. */
export function JourneyEditor({ actions, onChange }: { actions: BrowserAction[]; onChange: (a: BrowserAction[]) => void }) {
  const put = (i: number, c: Partial<BrowserAction>) => onChange(actions.map((x, j) => (j === i ? { ...x, ...c } : x)))
  return (
    <div className="grid gap-2">
      {actions.map((a, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: actions have no id; their position is their identity while editing.
        <div key={i} className="flex flex-wrap items-center gap-2">
          <span className="num w-5 text-[12px] text-faint">{i + 1}</span>
          <Pick value={a.action} options={ACTIONS} onChange={(action) => put(i, { action, selector: needsSelector(action) ? (a.selector ?? '') : undefined, value: needsValue(action) ? (a.value ?? (action === 'press' ? 'Enter' : '')) : undefined })} label="Action" className="w-32" />
          {needsSelector(a.action) && <Input value={a.selector ?? ''} onChange={(e) => put(i, { selector: e.target.value })} placeholder="#email, button[type=submit]" aria-label="Element" className={cn(small, 'num w-56')} />}
          {needsValue(a.action) && <Input value={a.value ?? ''} onChange={(e) => put(i, { value: e.target.value })} placeholder={PLACEHOLDER[a.action]} aria-label="Value" className={cn(small, 'min-w-0 flex-1')} />}
          <span className="ml-auto flex items-center">
            <Button variant="ghost" size="sm" className="h-8 px-2" disabled={i === 0} onClick={() => onChange(actions.map((x, j) => (j === i - 1 ? actions[i]! : j === i ? actions[i - 1]! : x)))} aria-label="Move up"><ArrowUp className="size-3.5" /></Button>
            <Button variant="ghost" size="sm" className="h-8 px-2 text-muted-foreground hover:text-error" onClick={() => onChange(actions.filter((_, j) => j !== i))} aria-label="Remove this action"><Trash2 className="size-3.5" /></Button>
          </span>
        </div>
      ))}
      <Button variant="ghost" size="sm" className="h-7 w-fit gap-1 text-[12px] text-muted-foreground" disabled={actions.length >= 20} onClick={() => onChange([...actions, { action: 'click', selector: '' }])}>
        <Plus className="size-3" /> Action
      </Button>
    </div>
  )
}

/** What each action did when tried. */
export function ActionResults({ actions }: { actions: ActionResult[] }) {
  return (
    <ol className="grid gap-1 text-[12px]">
      {actions.map((a, i) => (
        <li key={i} className="flex items-start gap-2">
          <i className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', a.ok ? 'bg-ok' : 'bg-error')} />
          <span className="min-w-0">
            <span className="font-medium">{ACTIONS.find(([v]) => v === a.action)?.[1] ?? a.action}</span> <span className="num text-muted-foreground">{a.target}</span>{' '}
            <span className="num text-faint">{a.duration_ms} ms</span>
            {a.error && <span className="block text-error">{a.error}</span>}
          </span>
        </li>
      ))}
    </ol>
  )
}
