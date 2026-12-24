// Adding and changing a check: what kind it is, then only what that kind needs.
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Channels } from '@/components/alert-channels'
import { JourneyEditor, newStep, StepsEditor } from '@/components/api-steps'
import { JourneyRecorder } from '@/components/journey-recorder'
import { Field, Segmented, State, Switch } from '@/components/kit'
import { Facts } from '@/components/side-sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, useApi } from '@/lib/api'
import { dateOf, duration } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Folded, Frame, Pills, usePlaces } from './uptime-parts'
import { bare, type DnsType, every, type Kind, kindOf, type Probe, slugOf, type Spec, why } from './uptime-words'

const BLANK: Spec = { name: '', url: 'https://', method: 'GET', interval_seconds: 60, timeout_ms: 10_000, expect_status: '2xx', body_contains: '', follow_redirects: true, failures: 2, cert_warn_days: 14, severity: 'critical', channels: [], enabled: true, locations: ['server'], quorum: 'majority' }
const INTERVALS = [30, 60, 300, 600, 3600]
/** How often a job runs: every 5 minutes to every week. */
const BEATS = [300, 900, 3600, 6 * 3600, 86_400, 604_800]
const KINDS: { kind: Kind; name: string; says: string }[] = [
  { kind: 'web', name: 'Web address', says: 'A page or an API answers' },
  { kind: 'browser', name: 'Browser', says: 'Opens the page and uses it' },
  { kind: 'steps', name: 'API steps', says: 'Several requests in a row' },
  { kind: 'beat', name: 'Heartbeat', says: 'A job calls when it has run' },
  { kind: 'tcp', name: 'TCP port', says: 'A database or queue is reachable' },
  { kind: 'dns', name: 'DNS', says: 'A name leads where it should' },
]
const DNS: DnsType[] = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS']
const WEB = /^https?:\/\/[^/\s]+/
/** What an address must look like, by kind. */
const VALID: Record<Kind, RegExp> = { web: WEB, browser: WEB, steps: WEB, beat: /^heartbeat:\/\/[^/\s]+/, tcp: /^tcp:\/\/(\[[^\]\s]+\]|[^/\s:]+):\d+\/?$/, dns: /^dns:\/\/[^/\s:]+\/?$/ }
const hostOf = (url: string) => /^[a-z]+:\/\/([^/:\s]+)/.exec(url)?.[1] ?? ''

/** A number one can type freely: it counts while it is within its bounds, else the last that was stands. */
function Num({ label, hint, value, onChange, min, max }: { label: string; hint?: string; value: number; onChange: (v: number) => void; min: number; max: number }) {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  return (
    <Field label={label} hint={hint}>
      <Input
        type="number"
        step="any"
        min={min}
        max={max}
        value={text}
        aria-label={label}
        className="num"
        onChange={(e) => {
          setText(e.target.value)
          const n = Number(e.target.value)
          if (e.target.value && n >= min && n <= max) onChange(n)
        }}
        onBlur={() => setText(String(value))}
      />
    </Field>
  )
}

export function CheckDialog({ id, initial = BLANK, onClose }: { id?: string; initial?: Spec; onClose: () => void }) {
  const [s, setS] = useState(initial)
  // Until one names it, a check is called by its host.
  const [named, setNamed] = useState(!!initial.name)
  // Typed as text, so that a comma can begin the next tag.
  const [tagText, setTagText] = useState((initial.tags ?? []).join(', '))
  const [busy, setBusy] = useState<'trying' | 'saving'>()
  const [tried, setTried] = useState<Probe>()
  const [large, setLarge] = useState(false)
  const [recording, setRecording] = useState(false)
  // What was filled in for a kind one has left: looking at another does not cost the steps.
  const [left, setLeft] = useState<Partial<Record<Kind, Spec>>>({})
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const email = useApi<{ email: boolean }>('/v1/alerts').data?.email ?? false
  // Not known until the answer is here.
  const hasBrowser = useApi<{ browser: boolean }>('/v1/uptime').data?.browser
  const { answer: known, places, nameOf } = usePlaces()
  const kind = kindOf(s)
  const beat = kind === 'beat'
  const web = kind === 'web' || kind === 'browser' || kind === 'steps'
  const set = (change: Partial<Spec>) => setS({ ...s, ...change })
  const setUrl = (url: string, change?: Partial<Spec>) => set({ url, ...(!named && { name: hostOf(url) }), ...change })
  const valid = !!s.name.trim() && VALID[kind].test(s.url) && s.locations.length > 0 && (s.steps ?? []).every((x) => x.name.trim() && x.url.trim())

  const turnInto = (to: Kind) => {
    if (to === kind) return
    setTried(undefined)
    setLeft({ ...left, [kind]: s })
    if (left[to]) return setS({ ...left[to], name: s.name, channels: s.channels, severity: s.severity, tags: s.tags })
    if (to === 'beat') return set({ url: `heartbeat://${slugOf(s.name) || 'job'}`, steps: [], browser: null, dns: null, interval_seconds: 3600, grace_seconds: s.grace_seconds || 300, failures: 1 })
    const host = beat ? '' : hostOf(s.url)
    const url = to === 'tcp' ? `tcp://${host && `${host}:443`}` : to === 'dns' ? `dns://${host}` : web ? s.url : `https://${host}`
    set({
      url,
      steps: to === 'steps' ? [newStep(1, url)] : [],
      browser: to === 'browser' ? { wait_for: '', text_contains: '', max_load_ms: 0, actions: [] } : null,
      dns: to === 'dns' ? { type: 'A', expect: '', resolver: '' } : null,
      ...(beat && { interval_seconds: 60, failures: 2 }),
      ...(to === 'browser' && { timeout_ms: Math.max(s.timeout_ms, 20_000) }),
    })
  }
  const tryIt = async () => {
    setBusy('trying')
    setTried(undefined)
    setTried(await api<Probe>('/v1/uptime/try', {}, { method: 'POST', body: s }).catch((e: Error) => ({ ok: false, status: 0, duration_ms: 0, error: e.message })))
    setBusy(undefined)
  }
  const save = async () => {
    setBusy('saving')
    try {
      const saved = await api<{ id: string }>(id ? `/v1/uptime/${id}` : '/v1/uptime', {}, { method: id ? 'PUT' : 'POST', body: s })
      await queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/v1/uptime') })
      toast.success(id ? 'Check saved' : beat ? 'Check added: now have the job call it' : 'Check added: its first answer comes within a minute')
      onClose()
      // What the job has to call stands on the check's own page.
      if (!id && beat) navigate({ to: '/uptime/$id', params: { id: saved.id } })
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(undefined)
    }
  }

  const name = (
    <Field label="Name">
      <Input
        value={s.name}
        maxLength={200}
        autoFocus={beat}
        aria-label="Name"
        placeholder={beat ? 'Nightly backup' : 'Checkout API'}
        onChange={(e) => {
          setNamed(!!e.target.value)
          set({ name: e.target.value, ...(beat && !id && { url: `heartbeat://${slugOf(e.target.value) || 'job'}` }) })
        }}
      />
    </Field>
  )
  const b = s.browser
  const t = tried?.timings
  const froms = known.data ? [...new Set(['server', ...places.map((p) => p.id), ...s.locations])] : []
  const noBrowserThere = places.filter((p) => b && s.locations.includes(p.id) && !p.version?.includes('+browser')).map((p) => p.name)

  return (
    <Frame
      title={id ? `Edit ${initial.name}` : 'New check'}
      says={beat ? 'The job calls the check. It is down when a call is late, or says that the job failed.' : `Down after ${s.failures === 1 ? 'one failure' : `${s.failures} failures in a row`}, and up again with the first good answer.`}
      className="sm:max-w-4xl"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={!valid || !!busy}>{id ? 'Save check' : 'Add check'}</Button>
        </>
      }
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-5 sm:grid-cols-[15.5rem_minmax(0,1fr)]">
        {/* Beside the fields, and in sight while they scroll; on a phone the answer comes after them. */}
        <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-4 max-sm:contents sm:sticky sm:top-0 sm:self-start">
          <div role="group" aria-label="Kind of check" className="grid grid-cols-2 gap-0.5 rounded-xl bg-panel p-1.5 sm:grid-cols-1">
            {KINDS.map((k) => (
              <button key={k.kind} type="button" aria-pressed={k.kind === kind} onClick={() => turnInto(k.kind)} className={cn('rounded-lg px-3 py-1.5 text-left transition-colors', k.kind === kind ? 'bg-raised shadow-chosen' : 'hover:bg-foreground/5')}>
                <span className="block font-medium">{k.name}</span>
                <span className="hidden text-sm text-muted-foreground sm:block">{k.says}</span>
              </button>
            ))}
          </div>
          {!beat && (
            <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3 max-sm:order-2">
              <Button variant="outline" size="sm" disabled={!valid || !!busy} onClick={tryIt}>{busy === 'trying' ? 'Trying it…' : 'Try it now'}</Button>
              <div aria-live="polite" className="grid w-full grid-cols-[minmax(0,1fr)] gap-3">
                {tried && <State tone={tried.ok ? 'green' : 'red'} className="items-baseline *:last:whitespace-normal">{tried.ok ? `Answers${tried.status ? ` ${tried.status}` : ''} in ${duration(tried.duration_ms)}` : why(tried.error, s)}</State>}
                {tried?.cert_expires_at && <p className="text-sm text-muted-foreground">Its certificate ends on {dateOf(tried.cert_expires_at)}</p>}
                {t && <Facts className="text-sm" rows={[['First byte', duration(t.ttfb_ms)], ['Page ready', duration(t.dom_ms)], ['Largest paint', duration(t.lcp_ms)], ['Loaded', duration(t.load_ms)], ['Console errors', String(t.console_errors)], ['Failed requests', String(t.failed_requests)]]} />}
                {tried?.screenshot && <button type="button" aria-label={large ? 'Show the page small again' : 'Show the page large'} onClick={() => setLarge(!large)} className={large ? 'fixed inset-0 z-10 rounded-2xl bg-menu p-4' : 'overflow-hidden rounded-lg ring-1 ring-foreground/10'}><img src={`data:image/jpeg;base64,${tried.screenshot}`} alt="The page when the check failed" className={large ? 'size-full object-contain' : 'w-full'} /></button>}
              </div>
            </div>
          )}
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-5 max-sm:order-1">
          {beat ? (
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
              {name}
              <Num label="Late by up to, minutes" value={(s.grace_seconds ?? 0) / 60} onChange={(m) => set({ grace_seconds: Math.round(m * 60) })} min={0} max={1440} />
            </div>
          ) : kind === 'steps' ? (
            <>
              {name}
              <Field label="Steps">
                {/* The check goes by the address of its first step, unless it was given another. */}
                <StepsEditor steps={s.steps!} results={tried?.steps} onChange={(steps) => (s.url === s.steps![0]!.url ? setUrl(steps[0]!.url, { steps }) : set({ steps }))} />
              </Field>
            </>
          ) : (
            <div className="grid gap-4 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <Field label={kind === 'tcp' ? 'Host and port' : kind === 'dns' ? 'Domain' : 'Address'}>
                <Input
                  value={bare(s.url)}
                  autoFocus={!id}
                  aria-label="Address"
                  placeholder={kind === 'tcp' ? 'db.example.com:5432' : kind === 'dns' ? 'example.com' : 'https://api.example.com/health'}
                  onChange={(e) => setUrl(web ? e.target.value.trim() : `${kind}://${e.target.value.trim().replace(/^[a-z]+:\/\//, '')}`)}
                  onBlur={() => web && s.url && !s.url.includes('://') && setUrl(`https://${s.url}`)}
                />
              </Field>
              {name}
            </div>
          )}

          {kind === 'dns' && s.dns && (
            <div className="grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)]">
              <Field label="Record"><Segmented label="Record" value={s.dns.type} onChange={(type) => set({ dns: { ...s.dns!, type } })} options={DNS.map((v) => ({ value: v, label: v }))} /></Field>
              <Field label="An answer contains (optional)"><Input value={s.dns.expect} onChange={(e) => set({ dns: { ...s.dns!, expect: e.target.value } })} placeholder={s.dns.type === 'A' ? '203.0.113.10' : s.dns.type === 'TXT' ? 'v=spf1' : 'mail.example.com'} maxLength={200} aria-label="An answer contains" /></Field>
            </div>
          )}
          {b && (
            <>
              {hasBrowser === false && <p className="text-pretty text-warn">This server has no browser yet: set BROWSER_URL to a Chrome DevTools endpoint, a headless Chrome beside Opklar. Until then these checks fail, and say so.</p>}
              <Field label="The page must show (optional)"><Input value={b.text_contains} onChange={(e) => set({ browser: { ...b, text_contains: e.target.value } })} placeholder="Add to cart" maxLength={200} aria-label="The page must show" /></Field>
              <Field label="What it does there (optional)" hint={hasBrowser === false && 'Recording needs the browser as well.'}>
                <JourneyEditor actions={b.actions ?? []} results={tried?.actions} onChange={(actions) => set({ browser: { ...b, actions } })}>
                  <Button variant="outline" size="sm" disabled={!hasBrowser || !WEB.test(s.url)} onClick={() => setRecording(true)}>Record by clicking through it</Button>
                </JourneyEditor>
              </Field>
            </>
          )}

          <div className="flex flex-wrap gap-x-6 gap-y-5">
            <Field label={beat ? 'The job runs every' : 'Checked every'}>
              <Segmented label={beat ? 'The job runs every' : 'Checked every'} value={String(s.interval_seconds)} onChange={(v) => set({ interval_seconds: Number(v) })} options={[...new Set([...(beat ? BEATS : INTERVALS), s.interval_seconds])].sort((x, y) => x - y).map((i) => ({ value: String(i), label: every(i) }))} />
            </Field>
            {!beat && froms.length > 1 && (
              <Field label="From" hint={noBrowserThere.length > 0 ? <span className="text-warn">No browser in {noBrowserThere.join(', ')}: skipped there until its agent runs with BROWSER_URL.</span> : froms.length > 10 && 'From 10 of them at the most.'}>
                <Pills label="From" options={froms.map((f) => ({ value: f, label: nameOf(f) }))} value={s.locations} onChange={(locations) => locations.length <= 10 && set({ locations })} />
              </Field>
            )}
            {!beat && s.locations.length > 1 && (
              <Field label="Down when">
                <Segmented label="Down when" value={s.quorum} onChange={(quorum) => set({ quorum })} options={[{ value: 'any', label: 'one fails' }, { value: 'majority', label: 'most fail' }, { value: 'all', label: 'all fail' }]} />
              </Field>
            )}
          </div>

          <Field label="Who is told" hint="On-call routes add whoever is on call, by severity and tags.">
            <Channels channels={s.channels} email={email} onChange={(channels) => set({ channels })} />
          </Field>

          <Folded says={[s.enabled ? '' : 'paused', kind === 'web' && `${s.method}, expects ${s.expect_status}`, `${s.severity} after ${s.failures === 1 ? 'one failure' : `${s.failures} failures`}`, web && s.cert_warn_days > 0 && `certificate ${s.cert_warn_days} days ahead`, ...(s.tags ?? [])].filter(Boolean).join(', ')}>
            {kind === 'steps' && <Field label="Address it is known by" hint="Only a name for it: the steps say what is requested."><Input value={s.url} onChange={(e) => set({ url: e.target.value.trim() })} placeholder="https://api.example.com" aria-label="Address it is known by" /></Field>}
            {kind === 'web' && (
              <div className="grid gap-4 sm:grid-cols-[auto_7rem_minmax(0,1fr)]">
                <Field label="Asked with"><Segmented label="Asked with" value={s.method} onChange={(method) => set({ method })} options={[{ value: 'GET', label: 'GET' }, { value: 'HEAD', label: 'HEAD' }]} /></Field>
                <Field label="Status"><Input value={s.expect_status} onChange={(e) => set({ expect_status: e.target.value })} placeholder="2xx, 301" aria-label="Expected status" /></Field>
                <Field label="The answer contains"><Input value={s.body_contains} onChange={(e) => set({ body_contains: e.target.value })} placeholder={s.method === 'HEAD' ? 'HEAD has no answer to read' : 'ok'} maxLength={200} disabled={s.method === 'HEAD'} aria-label="The answer contains" /></Field>
              </div>
            )}
            {b && (
              <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_7rem_9rem]">
                <Field label="Waits for an element"><Input value={b.wait_for} onChange={(e) => set({ browser: { ...b, wait_for: e.target.value } })} placeholder="#checkout" aria-label="Waits for an element" /></Field>
                <Field label="Status"><Input value={s.expect_status} onChange={(e) => set({ expect_status: e.target.value })} placeholder="2xx, 301" aria-label="Expected status" /></Field>
                <Num label="Too slow after, seconds" hint={b.max_load_ms ? undefined : '0: never'} value={b.max_load_ms / 1000} onChange={(v) => set({ browser: { ...b, max_load_ms: Math.round(v * 1000) } })} min={0} max={60} />
              </div>
            )}
            {kind === 'dns' && s.dns && <Field label="Asks this resolver" hint="Empty: the one its machine uses."><Input value={s.dns.resolver} onChange={(e) => set({ dns: { ...s.dns!, resolver: e.target.value.trim() } })} placeholder="1.1.1.1" aria-label="Asks this resolver" /></Field>}
            <div className="grid gap-4 sm:grid-cols-3">
              {!beat && <Num label="Gives up after, seconds" value={s.timeout_ms / 1000} onChange={(v) => set({ timeout_ms: Math.round(v * 1000) })} min={1} max={30} />}
              <Num label="Down after, failures in a row" value={s.failures} onChange={(v) => set({ failures: Math.round(v) })} min={1} max={10} />
              {web && <Num label="Certificate warning, days" hint={s.cert_warn_days ? undefined : '0: never'} value={s.cert_warn_days} onChange={(v) => set({ cert_warn_days: Math.round(v) })} min={0} max={90} />}
            </div>
            <div className="grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)]">
              <Field label="Severity"><Segmented label="Severity" value={s.severity} onChange={(severity) => set({ severity })} options={[{ value: 'critical', label: 'Critical' }, { value: 'warning', label: 'Warning' }, { value: 'info', label: 'Info' }]} /></Field>
              <Field label="Tags">
                <Input
                  value={tagText}
                  placeholder="payments, env:prod"
                  aria-label="Tags"
                  onChange={(e) => {
                    setTagText(e.target.value)
                    set({ tags: [...new Set(e.target.value.split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 10) })
                  }}
                />
              </Field>
            </div>
            {kind === 'web' && <label className="flex items-center gap-3"><Switch on={s.follow_redirects} onChange={(follow_redirects) => set({ follow_redirects })} label="Follow redirects" />Follow redirects</label>}
            <label className="flex items-center gap-3"><Switch on={s.enabled} onChange={(enabled) => set({ enabled })} label="Check this address" />{s.enabled ? 'It runs' : 'Paused: it is not checked, and keeps its history'}</label>
          </Folded>
        </div>
      </div>
      {recording && b && (
        <JourneyRecorder
          url={s.url}
          onClose={() => setRecording(false)}
          onDone={(recorded) => {
            const all = [...(b.actions ?? []), ...recorded]
            set({ browser: { ...b, actions: all.slice(0, 20) } })
            setRecording(false)
            if (all.length > 20) toast.warning(`A check does 20 things at most: the last ${all.length - 20} were left out`)
            else toast.success(`${recorded.length} ${recorded.length === 1 ? 'action' : 'actions'} recorded`)
          }}
        />
      )}
    </Frame>
  )
}
