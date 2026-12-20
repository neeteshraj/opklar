'use client'

import { KeyRound, Loader2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { setKey } from '@/lib/key'

export function SignIn() {
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <main className="relative grid min-h-svh place-items-center overflow-hidden px-4">
      <div
        aria-hidden
        className="pointer-events-none absolute -top-40 left-1/2 h-[480px] w-[720px] -translate-x-1/2 rounded-full opacity-60 blur-3xl"
        style={{ background: 'radial-gradient(closest-side, color-mix(in oklab, var(--primary) 35%, transparent), transparent)' }}
      />
      <form
        className="rise relative w-full max-w-sm rounded-2xl border bg-card p-7 shadow-card"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError(null)
          // Check the key before keeping it.
          localStorage.setItem('splitstream.queryKey', value.trim())
          try {
            await api('/v1/whoami')
            setKey(value.trim())
          } catch {
            setKey(null)
            setError('That key was not accepted. Use a query key, not an ingest key.')
          } finally {
            setBusy(false)
          }
        }}
      >
        <span className="mb-5 grid size-10 place-items-center rounded-xl bg-primary text-primary-foreground shadow-sm">
          <KeyRound className="size-5" aria-hidden />
        </span>
        <h1 className="text-xl font-semibold tracking-[-0.02em]">Sign in to SplitStream</h1>
        <p className="mt-1.5 text-[13px] text-muted-foreground">Use a query API key. It stays in this browser and is sent only to this server.</p>
        <label htmlFor="key" className="mt-6 mb-1.5 block text-[12px] font-medium text-muted-foreground">
          Query key
        </label>
        <Input
          id="key"
          name="key"
          type="password"
          autoComplete="current-password"
          required
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={!!error}
          aria-describedby={error ? 'key-error' : undefined}
          className="h-10"
        />
        {error && (
          <p id="key-error" role="alert" className="mt-2 text-[12.5px] text-bad">
            {error}
          </p>
        )}
        <Button type="submit" className="mt-5 h-10 w-full" disabled={busy || !value.trim()}>
          {busy && <Loader2 className="animate-spin" />}
          Open console
        </Button>
      </form>
    </main>
  )
}
