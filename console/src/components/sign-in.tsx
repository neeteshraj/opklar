import { useQuery } from '@tanstack/react-query'
import { Eye, EyeOff, Loader2 } from '@/components/icons'
import { useState } from 'react'
import { NetBackground } from '@/components/net-background'
import { RequestJourney } from '@/components/request-journey'
import { Logo } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { type Account, clearInvite, clearReset, type FreshKey, pendingInvite, pendingReset, rememberFreshKeys, setProject } from '@/lib/session'

type Mode = 'signin' | 'signup' | 'forgot' | 'reset' | 'code'

/** Sign in, or create an account (and its first project and keys) where this server allows it. */
export function SignIn({ onDone }: { onDone: (welcome: boolean) => void }) {
  const config = useQuery({ queryKey: ['auth-config'], queryFn: () => api<{ signup: boolean; password_reset: boolean; sso: { name: string } | null; password_signin: boolean }>('/v1/auth/config'), staleTime: 60_000 })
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
  const [form, setForm] = useState({ name: '', email: '', password: '', code: '' })
  // The second step of a two-factor sign-in: what the password step answered with.
  const [challenge, setChallenge] = useState('')
  // Back from the identity provider with a refusal: shown once, then gone from the address.
  const [error, setError] = useState<string | null>(() => {
    const message = new URLSearchParams(location.search).get('sso_error')
    if (message) history.replaceState(null, '', location.pathname)
    return message
  })
  const [passwordAnyway, setPasswordAnyway] = useState(false)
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
      if (mode === 'code') {
        const account = await api<Account>('/v1/auth/signin/code', {}, { method: 'POST', body: { challenge, code: form.code } })
        setProject(account.projects[0]?.id ?? null)
        onDone(false)
        return
      }
      if (signup) {
        const account = await api<{ project: { id: string }; keys: FreshKey[]; joined?: { id: string } }>('/v1/auth/signup', {}, { method: 'POST', body: { name: form.name, email: form.email, password: form.password, invite: invite ?? undefined } })
        setProject(account.joined?.id ?? account.project.id)
        rememberFreshKeys(account.keys)
        if (invite) clearInvite()
      } else {
        const answer = await api<Account | { two_factor: true; challenge: string }>('/v1/auth/signin', {}, { method: 'POST', body: { email: form.email, password: form.password } })
        if ('challenge' in answer) {
          setChallenge(answer.challenge)
          go('code')
          return
        }
        const account = answer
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
          <span className="text-[16px] font-semibold tracking-[-0.02em]">Opklar</span>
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
          {config.data?.sso && mode === 'signin' && (
            <div className="mt-8 grid gap-4">
              <Button
                type="button"
                variant={config.data.password_signin ? 'outline' : 'default'}
                className="h-10 w-full rounded-lg text-[13.5px]"
                onClick={() => {
                  const next = new URLSearchParams(location.search).get('next')
                  location.href = `/v1/auth/sso/start${next ? `?next=${encodeURIComponent(next)}` : ''}`
                }}
              >
                Continue with {config.data.sso.name}
              </Button>
              {config.data.password_signin || passwordAnyway ? (
                <div className="flex items-center gap-3 text-[11.5px] text-faint">
                  <span className="h-px flex-1 bg-border" />
                  or with a password
                  <span className="h-px flex-1 bg-border" />
                </div>
              ) : (
                <button type="button" className="text-center text-[12px] text-muted-foreground hover:text-foreground" onClick={() => setPasswordAnyway(true)}>
                  Server owner? Sign in with your password
                </button>
              )}
            </div>
          )}
          {error && mode === 'signin' && config.data?.sso && !config.data.password_signin && !passwordAnyway && (
            <p role="alert" className="mt-4 text-[12.5px] text-error">{error}</p>
          )}
          {!(mode === 'signin' && config.data?.sso && !config.data.password_signin && !passwordAnyway) && (
          <form className={cn('grid gap-4', config.data?.sso && mode === 'signin' ? 'mt-4' : 'mt-8')} onSubmit={submit}>
            {signup && (
              <Field id="name" label="Your name">
                <Input id="name" autoComplete="name" required maxLength={100} value={form.name} onChange={set('name')} className="h-10 rounded-lg bg-background" />
              </Field>
            )}
            {mode === 'code' && (
              <Field id="code" label="Code">
                <Input
                  id="code"
                  autoComplete="one-time-code"
                  inputMode="text"
                  required
                  autoFocus
                  maxLength={16}
                  value={form.code}
                  onChange={set('code')}
                  aria-invalid={!!error}
                  aria-describedby={error ? 'auth-error' : 'code-hint'}
                  className="num h-11 rounded-lg bg-background text-center text-[18px] tracking-[0.3em]"
                  placeholder="123456"
                />
                <span id="code-hint" className="text-[11.5px] text-faint">Lost your phone? A recovery code (xxxxx-xxxxx) works here too, once each.</span>
              </Field>
            )}
            {mode !== 'reset' && mode !== 'code' && (
              <Field id="email" label="Email">
                <Input id="email" type="email" autoComplete="email" required maxLength={254} autoFocus value={form.email} onChange={set('email')} className="h-10 rounded-lg bg-background" placeholder="you@company.com" />
              </Field>
            )}
            {mode !== 'forgot' && mode !== 'code' && (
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
          )}
          {(mode === 'forgot' || mode === 'reset' || mode === 'code') && (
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

// ---------- the scene beside the form: Opklar's own pieces, moving as they do with real data ----------

function Scene() {
  return (
    // A picture of the product, not the product: nothing in it can be clicked, focused, selected or read out.
    <aside aria-hidden inert className="pointer-events-none relative hidden min-w-0 flex-col overflow-hidden px-12 py-8 select-none lg:flex xl:px-16">
      <div className="flex items-center gap-2.5">
        <Logo className="size-7" />
        <span className="text-[16px] font-semibold tracking-[-0.02em]">Opklar</span>
      </div>
      <div className="mt-[4vh] max-w-[640px]">
        <h2 className="text-[clamp(38px,4vw,56px)] leading-[1.02] font-semibold tracking-[-0.045em]">
          Every request,
          <br />
          <span className="text-muted-foreground">end to end.</span>
        </h2>
        <p className="mt-5 max-w-[480px] text-[15px] leading-relaxed text-muted-foreground">
          Traces, logs, metrics and exceptions from everything you run, joined so one click takes you from a slow page to the query behind it.
        </p>
      </div>
      <div className="mt-4 w-full max-w-[900px]">
        <RequestJourney />
      </div>
      <p className="num mt-auto pt-10 text-[11px] text-faint">OpenTelemetry in · ClickHouse underneath · MIT licensed</p>
    </aside>
  )
}

const TITLE: Record<Mode, string> = { signin: 'Sign in', signup: 'Create your account', forgot: 'Reset your password', reset: 'Choose a new password', code: 'Enter your code' }
const LEAD: Record<Mode, string> = {
  signin: 'Traces, logs, metrics and exceptions from everything you run.',
  signup: 'You get a project and the keys to send it telemetry from any language.',
  forgot: 'We email a link to choose a new one, if an account uses that address.',
  reset: 'Every other session is signed out once it is changed.',
  code: 'Open your authenticator app and enter the six-digit code it shows for Opklar.',
}
const SUBMIT: Record<Mode, string> = { signin: 'Sign in', signup: 'Create account', forgot: 'Send the link', reset: 'Change password', code: 'Verify and sign in' }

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
