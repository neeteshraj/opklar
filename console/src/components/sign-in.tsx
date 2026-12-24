import { useQuery } from '@tanstack/react-query'
import { Eye, EyeOff, Loader2 } from '@/components/icons'
import { type ReactNode, useEffect, useState } from 'react'
import { Lamp } from '@/components/kit'
import { Logo } from '@/components/sidebar'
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
  const [error, setError] = useState<string | null>(null)
  // Back from the identity provider with a refusal: shown once, then gone from the address.
  const [refused] = useState(() => new URLSearchParams(location.search).get('sso_error'))
  useEffect(() => {
    if (refused) history.replaceState(null, '', location.pathname)
  }, [refused])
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
  const sso = mode === 'signin' ? config.data?.sso : undefined
  // Single sign-on only: the password form stays out of the way until its owner asks for it.
  const ssoOnly = !!sso && !config.data?.password_signin && !passwordAnyway
  // What the window has in it depends on the server: it opens once that is known, and does not grow afterwards.
  if (config.isPending) return <div className="grid min-h-svh place-items-center bg-side"><Logo className="size-8 animate-pulse" /></div>
  return (
    <Entrance
      title={TITLE[mode]}
      note={LEAD[mode]}
      foot={
        mode === 'signin' || mode === 'signup' ? (
          config.data?.signup ? (
            <>
              {signup ? 'Already have an account? ' : 'New here? '}
              <TextButton onClick={() => go(signup ? 'signin' : 'signup')}>{signup ? 'Sign in' : 'Create an account'}</TextButton>
            </>
          ) : (
            config.data && 'New here? Ask someone on your team for an invitation.'
          )
        ) : (
          <TextButton onClick={() => go('signin')}>Back to sign in</TextButton>
        )
      }
    >
      {notice && <Notice>{notice}</Notice>}
      {invite && <Notice>You have been invited to a project. Create an account, or sign in, with the address the invitation was sent to.</Notice>}
      {refused && mode === 'signin' && <Problem>{refused}</Problem>}
      {sso && (
        <Button
          type="button"
          size="lg"
          variant={config.data?.password_signin ? 'outline' : 'default'}
          className="w-full text-base"
          onClick={() => {
            const next = new URLSearchParams(location.search).get('next')
            location.href = `/v1/auth/sso/start${next ? `?next=${encodeURIComponent(next)}` : ''}`
          }}
        >
          Continue with {sso.name}
        </Button>
      )}
      {sso && !ssoOnly && <p className="text-center text-sm text-muted-foreground">or with a password</p>}
      {ssoOnly && <p className="text-center text-sm text-muted-foreground"><TextButton onClick={() => setPasswordAnyway(true)}>Server owner? Sign in with your password</TextButton></p>}
      {!ssoOnly && (
        <form className="grid gap-4" onSubmit={submit}>
          {signup && (
            <Field id="name" label="Your name">
              <Input id="name" autoComplete="name" required maxLength={100} value={form.name} onChange={set('name')} className="h-11" />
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
                className="num h-12 text-center text-xl tracking-[0.3em]"
                placeholder="123456"
              />
              <span id="code-hint" className="text-sm text-muted-foreground">Lost your phone? A recovery code (xxxxx-xxxxx) works here too, once each.</span>
            </Field>
          )}
          {mode !== 'reset' && mode !== 'code' && (
            <Field id="email" label="Email">
              <Input id="email" type="email" autoComplete="email" required maxLength={254} autoFocus value={form.email} onChange={set('email')} className="h-11" placeholder="you@company.com" />
            </Field>
          )}
          {mode !== 'forgot' && mode !== 'code' && (
            <Field id="password" label={mode === 'reset' ? 'New password' : 'Password'} aside={mode === 'signin' && config.data?.password_reset ? <TextButton onClick={() => go('forgot')}>Forgot it?</TextButton> : undefined}>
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
                  className="h-11 pr-11"
                />
                <Button type="button" variant="ghost" size="icon-sm" onClick={() => setReveal(!reveal)} aria-label={reveal ? 'Hide password' : 'Show password'} aria-pressed={reveal} className="absolute top-1.5 right-1.5 text-muted-foreground">
                  {reveal ? <EyeOff /> : <Eye />}
                </Button>
              </div>
              {choosing && <PasswordLength length={form.password.length} />}
            </Field>
          )}
          {error && <Problem id="auth-error">{error}</Problem>}
          <Button type="submit" size="lg" className="mt-1 w-full text-base" disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            {SUBMIT[mode]}
          </Button>
        </form>
      )}
    </Entrance>
  )
}

/** The way in: one white window on a grey ground, before the console itself is there. */
export function Entrance({ title, note, children, foot, wide = false }: { title: string; note: string; children: ReactNode; foot?: ReactNode; wide?: boolean }) {
  return (
    <main className="flex min-h-svh flex-col items-center bg-side px-4 py-10">
      <div className={cn('my-auto grid w-full grid-cols-[minmax(0,1fr)] gap-7 rounded-2xl bg-background px-6 py-9 shadow-near sm:px-10', wide ? 'max-w-3xl' : 'max-w-[27rem]')}>
        <div>
          <Logo className="size-9" />
          <h1 className="mt-6 font-heading text-3xl font-semibold tracking-[-0.035em] text-balance">{title}</h1>
          <p className="mt-2 text-pretty text-muted-foreground">{note}</p>
        </div>
        {children}
        {foot && <div className="text-center text-sm text-muted-foreground">{foot}</div>}
      </div>
      <p className="mt-8 text-center text-sm text-balance text-muted-foreground">Opklar on {location.host}. What you send stays on this server.</p>
    </main>
  )
}

const TextButton = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} className="font-medium text-foreground underline decoration-faint underline-offset-3 hover:decoration-current">{children}</button>
)

const Notice = ({ children }: { children: ReactNode }) => (
  <p role="status" className="flex items-baseline gap-2.5 rounded-xl bg-panel px-4 py-3 text-sm text-pretty"><Lamp tone="green" className="translate-y-px" />{children}</p>
)

const Problem = ({ id, children }: { id?: string; children: string }) => <p id={id} role="alert" className="text-sm text-error first-letter:uppercase">{children}</p>

/** Twelve characters is the floor. */
function PasswordLength({ length }: { length: number }) {
  return (
    <span id="password-length" className={cn('num text-sm', length >= 12 ? 'text-ok' : 'text-muted-foreground')}>
      {length === 0 ? 'At least 12 characters' : length < 12 ? `${12 - length} more` : 'Long enough'}
    </span>
  )
}

const TITLE: Record<Mode, string> = { signin: 'Sign in', signup: 'Create your account', forgot: 'Reset your password', reset: 'Choose a new password', code: 'Enter your code' }
const LEAD: Record<Mode, string> = {
  signin: 'When it breaks, see why.',
  signup: 'You get a project and the keys to send it telemetry from any language.',
  forgot: 'We email a link to choose a new one, if an account uses that address.',
  reset: 'Every other session is signed out once it is changed.',
  code: 'Open your authenticator app and enter the six-digit code it shows for Opklar.',
}
const SUBMIT: Record<Mode, string> = { signin: 'Sign in', signup: 'Create account', forgot: 'Send the link', reset: 'Change password', code: 'Verify and sign in' }

function Field({ id, label, aside, children }: { id: string; label: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between text-sm">
        <label htmlFor={id} className="font-medium">{label}</label>
        {aside}
      </div>
      {children}
    </div>
  )
}
