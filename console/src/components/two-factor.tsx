import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { encode } from 'uqr'
import { Check, Download, ShieldCheck } from '@/components/icons'
import { ErrorBox, Loading, Panel } from '@/components/kit'
import { CopyButton } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, useApi } from '@/lib/api'
import { ago } from '@/lib/format'

type Status = { enabled: boolean; since: string | null; recovery_left: number }
type Setup = { secret: string; uri: string }

/** A QR code drawn as SVG squares: no HTML injected, and crisp at any size. */
function Qr({ text }: { text: string }) {
  const { data, size } = useMemo(() => encode(text, { ecc: 'M', border: 2 }), [text])
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="size-44 rounded-lg bg-white p-1" shapeRendering="crispEdges" role="img" aria-label="QR code for your authenticator app">
      {data.flatMap((row, y) => row.map((on, x) => (on ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#111" /> : null)))}
    </svg>
  )
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const text = codes.join('\n')
  return (
    <div className="grid gap-3">
      <p className="text-[12.5px]">
        <strong>Save these recovery codes now.</strong> <span className="text-muted-foreground">Each signs you in once if you lose your phone. They are not shown again; Opklar keeps only their hashes.</span>
      </p>
      <ol className="num grid grid-cols-2 gap-x-6 gap-y-1 rounded-lg border bg-background px-4 py-3 text-[13px] sm:grid-cols-5">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <CopyButton value={text} label="Copy codes" />
        <Button
          size="sm"
          variant="outline"
          className="h-8"
          onClick={() => {
            const url = URL.createObjectURL(new Blob([`Opklar recovery codes for ${location.host}\n\n${text}\n`], { type: 'text/plain' }))
            Object.assign(document.createElement('a'), { href: url, download: `oriel-recovery-codes-${location.hostname}.txt` }).click()
            URL.revokeObjectURL(url)
          }}
        >
          <Download className="size-3.5" /> Download
        </Button>
        <Button size="sm" className="ml-auto h-8" onClick={onDone}>
          I have saved them
        </Button>
      </div>
    </div>
  )
}

/** Two-factor sign-in with an authenticator app: setting it up, new recovery codes, turning it off. */
export function TwoFactor({ required }: { required: boolean }) {
  const queryClient = useQueryClient()
  const { data, error, isLoading } = useApi<Status>('/v1/auth/me/2fa')
  const [setup, setSetup] = useState<Setup | null>(null)
  const [code, setCode] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [confirming, setConfirming] = useState<'disable' | 'recovery' | null>(null)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)

  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: ['/v1/auth/me/2fa'] }), queryClient.invalidateQueries({ queryKey: ['account'] })])
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const reset = () => {
    setCode('')
    setPassword('')
    setConfirming(null)
  }

  if (isLoading || !data) return <Panel title="Two-factor sign-in" bodyClassName="p-4">{error ? <ErrorBox error={error} /> : <Loading rows={2} />}</Panel>

  return (
    <Panel title="Two-factor sign-in" bodyClassName="grid gap-4 p-4">
      {codes ? (
        <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />
      ) : data.enabled ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <span className="grid size-9 place-items-center rounded-lg bg-ok/10 text-ok">
              <ShieldCheck className="size-4.5" />
            </span>
            <span className="grid gap-0.5">
              <span className="text-[13px] font-medium">On: a code from your authenticator app is asked for at every sign-in</span>
              <span className="text-[12px] text-muted-foreground">
                {data.since && `Since ${ago(data.since)}. `}
                {data.recovery_left} of 10 recovery codes left{data.recovery_left <= 3 && ': make new ones soon'}.
              </span>
            </span>
            {!confirming && (
              <div className="ml-auto flex gap-2">
                <Button size="sm" variant="outline" className="h-8" onClick={() => setConfirming('recovery')}>New recovery codes</Button>
                {!required && <Button size="sm" variant="outline" className="h-8 text-error hover:text-error" onClick={() => setConfirming('disable')}>Turn off</Button>}
              </div>
            )}
          </div>
          {confirming && (
            <form
              className="grid max-w-xl gap-3 rounded-lg border bg-background p-4"
              onSubmit={(e) => {
                e.preventDefault()
                run(async () => {
                  if (confirming === 'disable') {
                    await api('/v1/auth/me/2fa/disable', {}, { method: 'POST', body: { password, code } })
                    toast.success('Two-factor sign-in is off')
                  } else {
                    setCodes((await api<{ recovery: string[] }>('/v1/auth/me/2fa/recovery', {}, { method: 'POST', body: { password, code } })).recovery)
                  }
                  reset()
                  await refresh()
                })
              }}
            >
              <p className="text-[12.5px] text-muted-foreground">{confirming === 'disable' ? 'Confirm it is you to turn two-factor sign-in off.' : 'Confirm it is you. The current recovery codes stop working.'}</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <Input type="password" autoComplete="current-password" placeholder="Your password" aria-label="Your password" value={password} onChange={(e) => setPassword(e.target.value)} className="h-9" required />
                <Input autoComplete="one-time-code" placeholder="Code or recovery code" aria-label="Code from your authenticator, or a recovery code" value={code} onChange={(e) => setCode(e.target.value)} className="num h-9" required maxLength={16} />
              </div>
              <div className="flex gap-2">
                <Button type="submit" size="sm" className="h-8" variant={confirming === 'disable' ? 'destructive' : 'default'} disabled={busy}>
                  {confirming === 'disable' ? 'Turn off' : 'Make new codes'}
                </Button>
                <Button type="button" size="sm" variant="ghost" className="h-8" onClick={reset}>Cancel</Button>
              </div>
            </form>
          )}
        </>
      ) : setup ? (
        <div className="grid gap-6 md:grid-cols-[auto_minmax(0,1fr)]">
          <Qr text={setup.uri} />
          <form
            className="grid content-start gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              run(async () => {
                const { recovery } = await api<{ recovery: string[] }>('/v1/auth/me/2fa/enable', {}, { method: 'POST', body: { code } })
                setSetup(null)
                setCode('')
                setCodes(recovery)
                await refresh()
                toast.success('Two-factor sign-in is on')
              })
            }}
          >
            <ol className="grid gap-2 text-[12.5px]">
              <li><span className="num mr-2 text-faint">1</span>Scan the code with an authenticator app: 1Password, Google Authenticator, Microsoft Authenticator, Authy, Bitwarden…</li>
              <li>
                <span className="num mr-2 text-faint">2</span>Or type this key into it: <span className="num rounded border bg-background px-1.5 py-0.5 break-all select-all">{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</span>
              </li>
              <li><span className="num mr-2 text-faint">3</span>Enter the six-digit code the app shows.</li>
            </ol>
            <div className="flex flex-wrap items-center gap-2">
              <Input autoComplete="one-time-code" inputMode="numeric" pattern="\d{6}" maxLength={6} required autoFocus placeholder="123456" aria-label="Six-digit code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="num h-9 w-36 text-center text-[16px] tracking-[0.25em]" />
              <Button type="submit" size="sm" className="h-9" disabled={busy || code.length !== 6}>
                <Check className="size-3.5" /> Turn on
              </Button>
              <Button type="button" size="sm" variant="ghost" className="h-9" onClick={() => setSetup(null)}>Cancel</Button>
            </div>
          </form>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <span className="grid gap-0.5">
            <span className="text-[13px] font-medium">{required ? 'Required on this server, and not yet set up' : 'Off'}</span>
            <span className="max-w-2xl text-[12px] text-muted-foreground">
              Ask for a code from an authenticator app as well as your password, so a leaked password alone cannot open your account.
            </span>
          </span>
          <Button size="sm" className="ml-auto h-8" disabled={busy} onClick={() => run(async () => setSetup(await api<Setup>('/v1/auth/me/2fa/setup', {}, { method: 'POST' })))}>
            Set it up
          </Button>
        </div>
      )}
    </Panel>
  )
}
