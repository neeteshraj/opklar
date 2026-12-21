import { useQuery } from '@tanstack/react-query'
import { Loader2 } from '@/components/icons'
import { useState } from 'react'
import { Logo } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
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

  return (
    <main className="grid min-h-svh place-items-center bg-background px-4">
      <div className="w-full max-w-[360px]">
        <div className="mb-8 flex items-center gap-2.5">
          <Logo className="size-7" />
          <span className="text-[16px] font-semibold tracking-[-0.01em]">Oriel</span>
        </div>
        <h1 className="text-[18px] font-semibold tracking-[-0.01em]">{TITLE[mode]}</h1>
        <p className="mt-1 text-[12.5px] text-muted-foreground">{LEAD[mode]}</p>
        {notice && (
          <p role="status" className="mt-4 rounded-md border border-ok/40 bg-ok/5 px-3 py-2 text-[12.5px]">
            {notice}
          </p>
        )}
        {invite && (
          <p role="status" className="mt-4 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-[12.5px]">
            You have been invited to a project. Create an account, or sign in, with the address the invitation was sent to.
          </p>
        )}
        <form className="mt-6 grid gap-3" onSubmit={submit}>
          {signup && (
            <Field id="name" label="Your name">
              <Input id="name" autoComplete="name" required maxLength={100} value={form.name} onChange={set('name')} className="h-9 rounded-md" />
            </Field>
          )}
          {mode !== 'reset' && (
            <Field id="email" label="Email">
              <Input id="email" type="email" autoComplete="email" required maxLength={254} autoFocus value={form.email} onChange={set('email')} className="h-9 rounded-md" />
            </Field>
          )}
          {mode !== 'forgot' && (
          <Field id="password" label={mode === 'reset' ? 'New password' : 'Password'} hint={signup || mode === 'reset' ? 'At least 12 characters; a passphrase is easiest.' : undefined}>
            <Input
              id="password"
              type="password"
              autoComplete={signup || mode === 'reset' ? 'new-password' : 'current-password'}
              autoFocus={mode === 'reset'}
              required
              minLength={signup || mode === 'reset' ? 12 : 1}
              maxLength={256}
              value={form.password}
              onChange={set('password')}
              aria-invalid={!!error}
              aria-describedby={error ? 'auth-error' : undefined}
              className="h-9 rounded-md"
            />
          </Field>
          )}
          {mode === 'signin' && config.data?.password_reset && (
            <button type="button" className="-mt-1 justify-self-end text-[12px] text-muted-foreground hover:text-foreground" onClick={() => go('forgot')}>
              Forgot password?
            </button>
          )}
          {error && (
            <p id="auth-error" role="alert" className="text-[12px] text-error">
              {error}
            </p>
          )}
          <Button type="submit" className="mt-1 h-9 w-full rounded-md" disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            {SUBMIT[mode]}
          </Button>
        </form>
        {(mode === 'forgot' || mode === 'reset') && (
          <p className="mt-5 text-center text-[12.5px]">
            <button type="button" className="text-primary hover:underline" onClick={() => go('signin')}>
              Back to sign in
            </button>
          </p>
        )}
        {config.data?.signup && (mode === 'signin' || mode === 'signup') && (
          <p className="mt-5 text-center text-[12.5px] text-muted-foreground">
            {signup ? 'Already have an account? ' : 'New here? '}
            <button
              type="button"
              className="text-primary hover:underline"
              onClick={() => {
                setMode(signup ? 'signin' : 'signup')
                setError(null)
              }}
            >
              {signup ? 'Sign in' : 'Create an account'}
            </button>
          </p>
        )}
      </div>
    </main>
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

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-[12px] text-muted-foreground">
        {label}
      </label>
      {children}
      {hint && <span className="text-[11.5px] text-faint">{hint}</span>}
    </div>
  )
}
