import { useQuery } from '@tanstack/react-query'
import { Eye, EyeOff, Loader2 } from '@/components/icons'
import { useState } from 'react'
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
    <main className="grid min-h-svh bg-background lg:grid-cols-[minmax(420px,5fr)_7fr]">
      <section className="flex flex-col px-6 py-6 sm:px-12">
        <div className="flex items-center gap-2.5">
          <Logo className="size-7" />
          <span className="text-[16px] font-semibold tracking-[-0.02em]">Oriel</span>
        </div>
        <div className="mx-auto flex w-full max-w-[380px] flex-1 flex-col justify-center py-12">
          <h1 className="text-[26px] font-semibold tracking-[-0.03em]">{TITLE[mode]}</h1>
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
          <form className="mt-7 grid gap-4" onSubmit={submit}>
            {signup && (
              <Field id="name" label="Your name">
                <Input id="name" autoComplete="name" required maxLength={100} value={form.name} onChange={set('name')} className="h-10 rounded-lg" />
              </Field>
            )}
            {mode !== 'reset' && (
              <Field id="email" label="Email">
                <Input id="email" type="email" autoComplete="email" required maxLength={254} autoFocus value={form.email} onChange={set('email')} className="h-10 rounded-lg" placeholder="you@company.com" />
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
                    className="h-10 rounded-lg pr-10"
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
            <Button type="submit" className="mt-1 h-10 w-full rounded-lg text-[13.5px]" disabled={busy}>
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
        </div>
        <p className="text-[11.5px] text-faint">Self-hosted: your telemetry stays on servers you run.</p>
      </section>
      <Showcase />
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

// A request through a small shop, as Oriel draws it: the mark's bars, grown into a trace.
const SPANS: { service: string; name: string; start: number; width: number; color: string; depth: number }[] = [
  { service: 'ingress-nginx', name: 'GET /checkout', start: 0, width: 100, color: 'var(--s1)', depth: 0 },
  { service: 'checkout', name: 'POST /orders', start: 3, width: 86, color: 'var(--s2)', depth: 1 },
  { service: 'redis', name: 'GET cart:7f3', start: 6, width: 5, color: 'var(--s6)', depth: 2 },
  { service: 'inventory', name: 'Reserve · gRPC', start: 13, width: 24, color: 'var(--s7)', depth: 2 },
  { service: 'postgres', name: 'UPDATE stock', start: 22, width: 12, color: 'var(--s3)', depth: 3 },
  { service: 'payment', name: 'Charge', start: 40, width: 38, color: 'var(--s4)', depth: 2 },
  { service: 'orders', name: 'publish orders.placed', start: 80, width: 6, color: 'var(--s5)', depth: 2 },
]

const POINTS = [
  ['Every signal, joined', 'Traces, logs, metrics and exceptions, one click from each other.'],
  ['OpenTelemetry from end to end', 'Any language, any collector, no agent of ours to install.'],
  ['Yours to run', 'ClickHouse underneath, on your own servers, with nothing sent anywhere else.'],
] as const

function Showcase() {
  return (
    <aside aria-hidden className="relative hidden overflow-hidden border-l bg-chrome lg:flex lg:flex-col lg:justify-center lg:px-14">
      <div className="relative mx-auto w-full max-w-[620px]">
        <div className="rounded-lg border bg-card p-5">
          <div className="mb-4 flex items-center gap-2 text-[12px]">
            <span className="size-2 rounded-full bg-ok" />
            <span className="font-medium">POST /checkout</span>
            <span className="num ml-auto text-faint">248 ms · 7 spans · 6 services</span>
          </div>
          <div className="num mb-2 grid grid-cols-[150px_1fr] text-[10px] text-faint">
            <span />
            <span className="flex justify-between">
              <span>0</span>
              <span>62</span>
              <span>124</span>
              <span>186</span>
              <span>248 ms</span>
            </span>
          </div>
          <ol className="grid gap-1.5">
            {SPANS.map((s, i) => (
              <li key={s.name} className="grid grid-cols-[150px_1fr] items-center">
                <span className="truncate text-[11.5px]" style={{ paddingLeft: s.depth * 10 }}>
                  <span className="text-muted-foreground">{s.service}</span>
                </span>
                <span className="relative h-5">
                  <span
                    className="sign-in-span absolute inset-y-0 flex items-center overflow-hidden rounded-[5px] px-2 text-[10.5px] whitespace-nowrap text-white/95"
                    style={{ left: `${s.start}%`, width: `${s.width}%`, background: s.color, animationDelay: `${150 + i * 110}ms` }}
                  >
                    {s.width > 18 && s.name}
                  </span>
                </span>
              </li>
            ))}
          </ol>
          <div className="mt-4 flex items-center gap-2 border-t pt-3 text-[11.5px] text-muted-foreground">
            <span className="rounded-full bg-accent px-2 py-0.5 text-accent-foreground">critical path</span>
            payment.Charge took 38% of the request
          </div>
        </div>
        <ul className="mt-10 grid gap-5">
          {POINTS.map(([title, text]) => (
            <li key={title} className="flex gap-3">
              <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-primary" />
              <span>
                <span className="block text-[14px] font-medium">{title}</span>
                <span className="text-[13px] text-muted-foreground">{text}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </aside>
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
