import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { Logo } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { setKey } from '@/lib/key'

export function SignIn() {
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <main className="grid min-h-svh place-items-center bg-background px-4">
      <form
        className="w-full max-w-[340px]"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError(null)
          localStorage.setItem('oriel.queryKey', value.trim())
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
        <div className="mb-8 flex items-center gap-2.5">
          <Logo className="size-7" />
          <span className="text-[16px] font-semibold tracking-[-0.01em]">Oriel</span>
        </div>
        <h1 className="text-[15px] font-medium">Sign in</h1>
        <p className="mt-1 text-[12.5px] text-muted-foreground">Use a query API key. It stays in this browser and is sent only to this server.</p>
        <label htmlFor="key" className="mt-6 mb-1.5 block text-[12px] text-muted-foreground">
          Query key
        </label>
        <Input
          id="key"
          type="password"
          autoComplete="current-password"
          required
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={!!error}
          aria-describedby={error ? 'key-error' : undefined}
          className="num h-9 rounded-md"
        />
        {error && (
          <p id="key-error" role="alert" className="mt-2 text-[12px] text-error">
            {error}
          </p>
        )}
        <Button type="submit" className="mt-4 h-9 w-full rounded-md" disabled={busy || !value.trim()}>
          {busy && <Loader2 className="animate-spin" />}
          Continue
        </Button>
      </form>
    </main>
  )
}
