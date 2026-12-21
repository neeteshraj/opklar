import { useQuery } from '@tanstack/react-query'
import { Eye, EyeOff, Loader2 } from '@/components/icons'
import { type ReactNode, useEffect, useState } from 'react'
import { NetBackground } from '@/components/net-background'
import { Logo } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { type Account, clearInvite, clearReset, type FreshKey, pendingInvite, pendingReset, rememberFreshKeys, setProject } from '@/lib/session'

type Mode = 'signin' | 'signup' | 'forgot' | 'reset'

/** Sign in, or create an account (and its first project and keys) where this server allows it. */
export function SignIn({ onDone }: { onDone: (welcome: boolean) => void }) {
  const config = useQuery({ queryKey: ['auth-config'], queryFn: () => api<{ signup: boolean; password_reset: boolean }>('/v1/auth/config'), staleTime: 60_000 })
  const resetToken = pendingReset()
  const [notice, setNotice] = useState<string | null>(null)
  const invite = pendingInvite()
  // Someone invited is most likely new here.
  const [mode, setMode] = useState<Mode>(resetToken ? 'reset' : invite ? 'signup' : 'signin')
  const go = (m: Mode) => {
    setMode(m)
    setError(null)
    setNotice(null)
  }
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [reveal, setReveal] = useState(false)
  const signup = mode === 'signup'
  const set = (field: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [field]: e.target.value })

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (mode === 'forgot') {
        await api('/v1/auth/password/forgot', {}, { method: 'POST', body: { email: form.email } })
        go('signin')
        setNotice('If an account uses that address, a link to choose a new password is on its way. It works for an hour.')
        return
      }
      if (mode === 'reset') {
        await api('/v1/auth/password/reset', {}, { method: 'POST', body: { token: resetToken, password: form.password } })
        clearReset()
        go('signin')
        setNotice('Password changed, and every other session signed out. Sign in with the new one.')
        return
      }
      if (signup) {
        const account = await api<{ project: { id: string }; keys: FreshKey[]; joined?: { id: string } }>('/v1/auth/signup', {}, { method: 'POST', body: { ...form, invite: invite ?? undefined } })
        setProject(account.joined?.id ?? account.project.id)
        rememberFreshKeys(account.keys)
        if (invite) clearInvite()
      } else {
        const account = await api<Account>('/v1/auth/signin', {}, { method: 'POST', body: { email: form.email, password: form.password } })
        setProject(account.projects[0]?.id ?? null)
        // Signed in: the shell takes up the invitation still in the address.
      }
      onDone(signup)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const choosing = signup || mode === 'reset'
  return (
    <main className="relative min-h-svh overflow-hidden bg-background">
      {/* The net fades out behind the headline, where it would cross the words. */}
      <NetBackground className="absolute inset-0 h-full w-full [mask-image:radial-gradient(ellipse_44%_34%_at_22%_24%,transparent_35%,black_100%)]" />
      <div className="relative grid min-h-svh lg:grid-cols-[minmax(0,1fr)_minmax(420px,500px)]">
      <Scene />
      <section className="flex flex-col items-center justify-center px-6 py-10">
        <div className="mb-8 flex items-center gap-2.5 self-start lg:hidden">
          <Logo className="size-7" />
          <span className="text-[16px] font-semibold tracking-[-0.02em]">Oriel</span>
        </div>
        <div className="flex w-full max-w-[400px] flex-col rounded-2xl border bg-card px-8 py-9 shadow-[0_40px_100px_-40px_rgba(0,0,0,0.55)]">
          <p className="num mb-6 inline-flex w-fit items-center gap-2 rounded-full border px-2.5 py-1 text-[11px] text-muted-foreground">
            <span className="size-1.5 rounded-full bg-ok" />
            {location.host}
          </p>
          <h1 className="text-[28px] leading-tight font-semibold tracking-[-0.03em]">{TITLE[mode]}</h1>
          <p className="mt-2 text-[13.5px] text-muted-foreground">{LEAD[mode]}</p>
          {notice && (
            <p role="status" className="mt-5 rounded-lg border border-ok/40 bg-ok/5 px-3 py-2.5 text-[12.5px]">
              {notice}
            </p>
          )}
          {invite && (
            <p role="status" className="mt-5 rounded-lg border border-primary/40 bg-accent/50 px-3 py-2.5 text-[12.5px]">
              You have been invited to a project. Create an account, or sign in, with the address the invitation was sent to.
            </p>
          )}
          <form className="mt-8 grid gap-4" onSubmit={submit}>
            {signup && (
              <Field id="name" label="Your name">
                <Input id="name" autoComplete="name" required maxLength={100} value={form.name} onChange={set('name')} className="h-10 rounded-lg bg-background" />
              </Field>
            )}
            {mode !== 'reset' && (
              <Field id="email" label="Email">
                <Input id="email" type="email" autoComplete="email" required maxLength={254} autoFocus value={form.email} onChange={set('email')} className="h-10 rounded-lg bg-background" placeholder="you@company.com" />
              </Field>
            )}
            {mode !== 'forgot' && (
              <Field
                id="password"
                label={mode === 'reset' ? 'New password' : 'Password'}
                aside={
                  mode === 'signin' && config.data?.password_reset ? (
                    <button type="button" className="text-[12px] text-muted-foreground hover:text-foreground" onClick={() => go('forgot')}>
                      Forgot it?
                    </button>
                  ) : undefined
                }
              >
                <div className="relative">
                  <Input
                    id="password"
                    type={reveal ? 'text' : 'password'}
                    autoComplete={choosing ? 'new-password' : 'current-password'}
                    autoFocus={mode === 'reset'}
                    required
                    minLength={choosing ? 12 : 1}
                    maxLength={256}
                    value={form.password}
                    onChange={set('password')}
                    aria-invalid={!!error}
                    aria-describedby={[error ? 'auth-error' : '', choosing ? 'password-length' : ''].filter(Boolean).join(' ') || undefined}
                    className="h-10 rounded-lg bg-background pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setReveal(!reveal)}
                    aria-label={reveal ? 'Hide password' : 'Show password'}
                    aria-pressed={reveal}
                    className="absolute top-1/2 right-1.5 grid size-7 -translate-y-1/2 place-items-center rounded-md text-faint hover:bg-secondary hover:text-foreground"
                  >
                    {reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
                {choosing && <LengthMeter length={form.password.length} />}
              </Field>
            )}
            {error && (
              <p id="auth-error" role="alert" className="text-[12.5px] text-error">
                {error}
              </p>
            )}
            <Button type="submit" className="mt-2 h-10 w-full rounded-lg text-[13.5px]" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              {SUBMIT[mode]}
            </Button>
          </form>
          {(mode === 'forgot' || mode === 'reset') && (
            <p className="mt-6 text-center text-[12.5px]">
              <button type="button" className="text-primary hover:underline" onClick={() => go('signin')}>
                Back to sign in
              </button>
            </p>
          )}
          {config.data?.signup && (mode === 'signin' || mode === 'signup') && (
            <p className="mt-6 text-center text-[12.5px] text-muted-foreground">
              {signup ? 'Already have an account? ' : 'New here? '}
              <button type="button" className="text-primary hover:underline" onClick={() => go(signup ? 'signin' : 'signup')}>
                {signup ? 'Sign in' : 'Create an account'}
              </button>
            </p>
          )}
          {!config.data?.signup && mode === 'signin' && <p className="mt-6 text-center text-[12px] text-faint">New here? Ask someone on your team for an invitation.</p>}
        </div>
        <p className="mt-6 text-[11.5px] text-faint">Self-hosted. Your telemetry stays on servers you run.</p>
      </section>
      </div>
    </main>
  )
}

/** Twelve characters is the floor; the bar fills towards twenty, where a passphrase usually lands. */
function LengthMeter({ length }: { length: number }) {
  const enough = length >= 12
  return (
    <div className="mt-1.5 flex items-center gap-2">
      <div className="h-1 flex-1 overflow-hidden rounded-full bg-secondary" aria-hidden>
        <div className={cn('h-full rounded-full transition-[width] duration-300', enough ? 'bg-ok' : 'bg-warn')} style={{ width: `${Math.min(100, (length / 20) * 100)}%` }} />
      </div>
      <span id="password-length" className={cn('num text-[11px]', enough ? 'text-ok' : 'text-faint')}>
        {enough ? 'long enough' : `${12 - length} more`}
      </span>
    </div>
  )
}

// ---------- the scene beside the form: Oriel's own pieces, moving as they do with real data ----------

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

function Scene() {
  return (
    // A picture of the product, not the product: nothing in it can be clicked, focused, selected or read out.
    <aside aria-hidden inert className="pointer-events-none relative hidden min-w-0 flex-col overflow-hidden px-12 py-8 select-none lg:flex xl:px-16">
      <div className="flex items-center gap-2.5">
        <Logo className="size-7" />
        <span className="text-[16px] font-semibold tracking-[-0.02em]">Oriel</span>
      </div>
      <div className="mt-[8vh] max-w-[640px]">
        <h2 className="text-[clamp(40px,4.4vw,60px)] leading-[1.02] font-semibold tracking-[-0.045em]">
          Every request,
          <br />
          <span className="text-muted-foreground">end to end.</span>
        </h2>
        <p className="mt-5 max-w-[480px] text-[15px] leading-relaxed text-muted-foreground">
          Traces, logs, metrics and exceptions from everything you run, joined so one click takes you from a slow page to the query behind it.
        </p>
      </div>
      <div className="mt-10 grid max-w-[880px] origin-left grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-4 [transform:perspective(1800px)_rotateY(9deg)_rotateX(3deg)]">
        <Card title="Service map" meta="last 15 minutes">
          <MiniMap />
        </Card>
        <Card title="Live tail" meta={<span className="flex items-center gap-1.5"><span className="size-1.5 animate-pulse rounded-full bg-ok motion-reduce:animate-none" />streaming</span>}>
          <LiveTail />
        </Card>
        <Card title="POST /checkout" meta="248 ms · 6 services">
          <Waterfall />
        </Card>
        <Card title="checkout" meta="last hour">
          <Figures />
        </Card>
      </div>
      <p className="num mt-auto pt-10 text-[11px] text-faint">OpenTelemetry in · ClickHouse underneath · MIT licensed</p>
    </aside>
  )
}

function Card({ title, meta, children }: { title: string; meta: ReactNode; children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl border bg-card/95 shadow-[0_24px_60px_-30px_rgba(0,0,0,0.5)]">
      <div className="flex h-8 items-center justify-between border-b px-3 text-[11.5px]">
        <span className="font-medium">{title}</span>
        <span className="text-faint">{meta}</span>
      </div>
      <div className="p-3">{children}</div>
    </div>
  )
}

// A small shop's map: positions in a 300×170 box, and what calls what, with how busy each call is.
const NODES = [
  { id: 'gateway', x: 20, y: 85, zone: 'ok' },
  { id: 'checkout', x: 115, y: 45, zone: 'ok' },
  { id: 'catalog', x: 115, y: 130, zone: 'ok' },
  { id: 'payments', x: 215, y: 20, zone: 'warn' },
  { id: 'postgres', x: 215, y: 85, zone: 'ok' },
  { id: 'redis', x: 215, y: 150, zone: 'ok' },
] as const
const EDGES = [
  ['gateway', 'checkout', 5],
  ['gateway', 'catalog', 4],
  ['checkout', 'payments', 2],
  ['checkout', 'postgres', 3],
  ['catalog', 'postgres', 2],
  ['catalog', 'redis', 6],
] as const
const ZONE = { ok: 'var(--ok)', warn: 'var(--warn)' } as const

function MiniMap() {
  const at = (id: string) => NODES.find((n) => n.id === id)!
  return (
    <svg viewBox="0 0 300 170" className="h-[170px] w-full">
      {EDGES.map(([from, to, busy]) => {
        const a = at(from)
        const b = at(to)
        const path = `M${a.x + 56} ${a.y} C ${a.x + 80} ${a.y}, ${b.x - 24} ${b.y}, ${b.x} ${b.y}`
        return (
          <g key={`${from}-${to}`}>
            <path d={path} fill="none" stroke="var(--border)" strokeWidth="1.2" />
            <g className="flow-dots">
              {Array.from({ length: busy }, (_, i) => (
                <circle key={i} r="1.8" fill="var(--s1)">
                  <animateMotion dur={`${3.2 - busy * 0.3}s`} repeatCount="indefinite" path={path} begin={`${-(i * (3.2 - busy * 0.3)) / busy}s`} />
                </circle>
              ))}
            </g>
          </g>
        )
      })}
      {NODES.map((n) => (
        <g key={n.id} transform={`translate(${n.x} ${n.y - 11})`}>
          <rect width="56" height="22" rx="5" fill="var(--card)" stroke="var(--border)" />
          <rect x="0" y="20" width="56" height="2" rx="1" fill={ZONE[n.zone]} />
          <text x="28" y="14.5" textAnchor="middle" fontSize="8.5" fill="var(--foreground)" fontFamily="var(--font-mono)">{n.id}</text>
        </g>
      ))}
    </svg>
  )
}

const LINES: [string, string, string][] = [
  ['info', 'checkout', 'order 81f2 placed, 3 items, $142.10'],
  ['info', 'gateway', 'POST /api/checkout 201 in 248ms'],
  ['warn', 'payments', 'provider slow: 812ms to authorise'],
  ['info', 'catalog', 'cache hit products:featured'],
  ['error', 'payments', 'card declined: insufficient_funds'],
  ['info', 'checkout', 'order 81f3 placed, 1 item, $18.00'],
  ['info', 'catalog', 'GET /products 200 in 22ms'],
  ['debug', 'redis', 'GET cart:7f3 hit 0.4ms'],
]
const TONE: Record<string, string> = { info: 'text-[var(--s2)]', warn: 'text-warn', error: 'text-error', debug: 'text-faint' }

function LiveTail() {
  const [n, setN] = useState(5)
  useEffect(() => {
    if (reduced()) return
    const t = setInterval(() => setN((x) => x + 1), 1600)
    return () => clearInterval(t)
  }, [])
  const shown = Array.from({ length: 6 }, (_, i) => n - 5 + i)
  return (
    <ul className="num grid h-[170px] content-end gap-1.5 overflow-hidden text-[10.5px]">
      {shown.map((k) => {
        const [level, service, text] = LINES[k % LINES.length]!
        const t = new Date(Date.UTC(2026, 0, 1, 14, 3, 0) + k * 1600)
        return (
          <li key={k} className="sign-in-line flex min-w-0 gap-2">
            <span className="shrink-0 text-faint">{t.toISOString().slice(14, 23)}</span>
            <span className={cn('w-9 shrink-0 uppercase', TONE[level])}>{level}</span>
            <span className="shrink-0 text-muted-foreground">{service}</span>
            <span className="truncate">{text}</span>
          </li>
        )
      })}
    </ul>
  )
}

const SPANS: { service: string; name: string; start: number; width: number; color: string; depth: number }[] = [
  { service: 'gateway', name: 'POST /checkout', start: 0, width: 100, color: 'var(--s1)', depth: 0 },
  { service: 'checkout', name: 'place order', start: 3, width: 86, color: 'var(--s2)', depth: 1 },
  { service: 'redis', name: '', start: 6, width: 4, color: 'var(--s6)', depth: 2 },
  { service: 'inventory', name: 'Reserve', start: 13, width: 24, color: 'var(--s7)', depth: 2 },
  { service: 'postgres', name: '', start: 22, width: 12, color: 'var(--s3)', depth: 3 },
  { service: 'payments', name: 'Charge', start: 40, width: 38, color: 'var(--s4)', depth: 2 },
]

function Waterfall() {
  return (
    <ol className="grid gap-1.5">
      {SPANS.map((s, i) => (
        <li key={s.service + i} className="grid grid-cols-[76px_1fr] items-center">
          <span className="truncate text-[10.5px] text-muted-foreground" style={{ paddingLeft: s.depth * 6 }}>{s.service}</span>
          <span className="relative h-[15px]">
            <span
              className="sign-in-span absolute inset-y-0 flex items-center overflow-hidden rounded-[4px] px-1.5 text-[9.5px] whitespace-nowrap text-white/95"
              style={{ left: `${s.start}%`, width: `${s.width}%`, background: s.color, animationDelay: `${200 + i * 120}ms` }}
            >
              {s.width > 20 && s.name}
            </span>
          </span>
        </li>
      ))}
    </ol>
  )
}

const FIGURES = [
  { label: 'requests', value: '1.42k/s', change: '+8%', points: '0,20 10,18 20,19 30,14 40,15 50,11 60,12 70,9 80,10 90,6 100,7', color: 'var(--s1)' },
  { label: 'p95', value: '184 ms', change: '−12%', points: '0,8 10,10 20,7 30,12 40,9 50,13 60,11 70,15 80,14 90,16 100,15', color: 'var(--s3)' },
  { label: 'errors', value: '0.21%', change: '−0.4 pt', points: '0,12 10,14 20,10 30,16 40,15 50,18 60,17 70,19 80,18 90,20 100,19', color: 'var(--s4)' },
  { label: 'apdex', value: '0.97', change: '+0.02', points: '0,9 10,8 20,9 30,7 40,6 50,7 60,5 70,6 80,4 90,5 100,4', color: 'var(--s5)' },
]

function Figures() {
  return (
    <div className="grid gap-2.5">
      {FIGURES.map((f, i) => (
        <div key={f.label} className="grid grid-cols-[56px_auto_1fr] items-center gap-3">
          <span className="text-[10.5px] text-muted-foreground">{f.label}</span>
          <span className="num text-[13px] font-medium whitespace-nowrap">
            {f.value}
            <span className="ml-1 text-[9.5px] font-normal text-ok">{f.change}</span>
          </span>
          <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="sign-in-draw h-6 w-full" style={{ animationDelay: `${400 + i * 150}ms` }}>
            <polyline points={f.points} fill="none" stroke={f.color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
      ))}
    </div>
  )
}

const TITLE: Record<Mode, string> = { signin: 'Sign in', signup: 'Create your account', forgot: 'Reset your password', reset: 'Choose a new password' }
const LEAD: Record<Mode, string> = {
  signin: 'Traces, logs, metrics and exceptions from everything you run.',
  signup: 'You get a project and the keys to send it telemetry from any language.',
  forgot: 'We email a link to choose a new one, if an account uses that address.',
  reset: 'Every other session is signed out once it is changed.',
}
const SUBMIT: Record<Mode, string> = { signin: 'Sign in', signup: 'Create account', forgot: 'Send the link', reset: 'Change password' }

function Field({ id, label, aside, children }: { id: string; label: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className="text-[12.5px] font-medium">
          {label}
        </label>
        {aside}
      </div>
      {children}
    </div>
  )
}
