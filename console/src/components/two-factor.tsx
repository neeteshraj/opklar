import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, type ReactNode, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { encode } from 'uqr'
import { Check, Download } from '@/components/icons'
import { CopyButton, ErrorBox, Field, Group, GroupRow, Loading, State } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api, useApi } from '@/lib/api'
import { dateOf } from '@/lib/format'
import { useAccount } from '@/lib/session'
import { cn } from '@/lib/utils'

type Status = { enabled: boolean; since: string | null; recovery_left: number }
type Codes = { recovery: string[] }
/** What the server answered, as a sentence. */
const sentence = (err: unknown) => (err as Error).message.replace(/^./, (c) => c.toUpperCase())

/**
 * Two-factor sign-in with an authenticator app: setting it up, new recovery codes, turning it off. Where the server
 * demands it and this person has none yet, the steps are all there is on the screen, and stand open on it.
 */
export function TwoFactor({ required }: { required: boolean }) {
  const queryClient = useQueryClient()
  const account = useAccount().data
  const { data, error } = useApi<Status>('/v1/auth/me/2fa')
  const [settingUp, setSettingUp] = useState(false)
  const [asking, setAsking] = useState<'off' | 'codes'>()
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: ['/v1/auth/me/2fa'] }), queryClient.invalidateQueries({ queryKey: ['account'] })])
  const alone = required && !account?.user.two_factor
  const steps = (
    <SetUp
      onCancel={alone ? undefined : () => setSettingUp(false)}
      onDone={async () => {
        await refresh()
        setSettingUp(false)
        toast.success('Two-factor sign-in is on')
      }}
    />
  )
  if (alone) return steps
  return (
    <Group title="Two-factor sign-in">
      {!data ? (
        <div className="py-4">{error ? <ErrorBox error={error} /> : <Loading rows={1} />}</div>
      ) : settingUp ? (
        steps
      ) : data.enabled ? (
        <>
          <GroupRow label={<State tone="green">On{data.since && ` since ${dateOf(data.since)}`}</State>} hint={`Every sign-in asks for a code from your app${required ? '. This server wants that of everyone.' : ''}`}>
            {!required && <Button variant="outline" size="sm" onClick={() => setAsking('off')}>Turn off</Button>}
          </GroupRow>
          <GroupRow
            label="Recovery codes"
            hint={data.recovery_left > 3 ? `${data.recovery_left} of 10 left. Each signs you in once without your phone.` : <State tone="amber">{data.recovery_left || 'None'} of 10 left, so make new ones soon</State>}
          >
            <Button variant="outline" size="sm" onClick={() => setAsking('codes')}>Make new ones</Button>
          </GroupRow>
        </>
      ) : (
        <GroupRow label="Off" hint="On, each sign-in also asks for a code from an app on your phone. Your password alone then opens nothing.">
          <Button variant="outline" size="sm" onClick={() => setSettingUp(true)}>Set it up</Button>
        </GroupRow>
      )}
      {asking && <Confirm turnOff={asking === 'off'} onClose={() => setAsking(undefined)} onDone={refresh} />}
    </Group>
  )
}

/** Three steps, all in sight from the start: the code to scan, the code to type, and the recovery codes to keep. */
function SetUp({ onCancel, onDone }: { onCancel?: () => void; onDone: () => Promise<void> }) {
  const queryClient = useQueryClient()
  // A new key each time this opens. It counts once a first code has shown that the app has it.
  const setup = useQuery({ queryKey: ['2fa-setup'], queryFn: () => api<{ secret: string; uri: string }>('/v1/auth/me/2fa/setup', {}, { method: 'POST' }), staleTime: Number.POSITIVE_INFINITY, gcTime: 0, retry: false })
  const [code, setCode] = useState('')
  const [wrong, setWrong] = useState('')
  const [busy, setBusy] = useState(false)
  const [codes, setCodes] = useState<string[]>()
  const turnOn = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      setCodes((await api<Codes>('/v1/auth/me/2fa/enable', {}, { method: 'POST', body: { code } })).recovery)
      // The account counts as read just now: read again, it would open the console over the codes before they are kept.
      queryClient.setQueryData(['account'], (a: unknown) => a)
    } catch (err) {
      setWrong(sentence(err))
    }
    setBusy(false)
  }
  if (setup.error) return <div className="py-4"><ErrorBox error={setup.error} /></div>
  return (
    <ol className="divide-y">
      <Step n={1} title="Scan this with your authenticator app" done={!!codes}>
        <div className="flex flex-wrap items-start gap-x-6 gap-y-4 pt-3">
          {setup.data ? <Qr text={setup.data.uri} /> : <div className="placeholder size-40 rounded-lg" aria-busy aria-label="Loading" />}
          <div className="grid flex-1 basis-60 gap-2">
            <p className="text-sm text-pretty text-muted-foreground">Any app for sign-in codes will do: 1Password, Bitwarden, Google Authenticator, Microsoft Authenticator. Without a camera, type this key into it:</p>
            {setup.data && (
              <span className="flex items-center rounded-lg bg-foreground/5 py-1.5 pr-1 pl-3">
                <code className="min-w-0 flex-1 font-mono text-sm select-all">{setup.data.secret.replace(/(.{4})(?=.)/g, '$1 ')}</code>
                <CopyButton value={setup.data.secret} label="the key" />
              </span>
            )}
          </div>
        </div>
      </Step>
      <Step n={2} title="Type the six digits it shows" done={!!codes}>
        <form className="flex flex-wrap items-center gap-2 pt-3" onSubmit={turnOn}>
          <Input
            autoFocus
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="\d{6}"
            maxLength={6}
            required
            placeholder="123456"
            aria-label="Six-digit code"
            aria-invalid={!!wrong}
            aria-describedby={wrong ? 'code-wrong' : undefined}
            value={code}
            onChange={(e) => (setCode(e.target.value.replace(/\D/g, '')), setWrong(''))}
            className="num h-9 w-36 text-center text-lg tracking-[0.2em]"
          />
          <Button type="submit" disabled={busy || code.length < 6 || !setup.data}>Turn on</Button>
          {onCancel && <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>}
          {wrong && <p id="code-wrong" role="alert" className="basis-full text-sm text-pretty text-error">{wrong}</p>}
        </form>
      </Step>
      <Step n={3} title="Keep the recovery codes" waits={!codes}>
        {codes ? <Recovery codes={codes} onKept={onDone} /> : <p className="text-sm text-muted-foreground">They sign you in should you lose your phone. You get them once the digits are right.</p>}
      </Step>
    </ol>
  )
}

/** A numbered step: what it shows goes away once it is done, and its name is quiet while it waits. */
function Step({ n, title, done = false, waits = false, children }: { n: number; title: string; done?: boolean; waits?: boolean; children: ReactNode }) {
  return (
    <li className="flex gap-4 py-5">
      <span className="num grid size-[26px] shrink-0 place-items-center rounded-full bg-foreground/7 text-sm font-semibold">{done ? <Check /> : n}</span>
      <div className="min-w-0 flex-1 pt-[3px]">
        <h3 className={cn('font-semibold', (done || waits) && 'font-medium text-muted-foreground')}>{title}</h3>
        {!done && children}
      </div>
    </li>
  )
}

/** A QR code drawn as squares: no HTML put into the page, and sharp at any size. Black on white, or a camera cannot read it. */
function Qr({ text }: { text: string }) {
  const { data, size } = useMemo(() => encode(text, { ecc: 'M', border: 2 }), [text])
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="size-40 shrink-0 rounded-lg bg-white" shapeRendering="crispEdges" role="img" aria-label="QR code for your authenticator app">
      {data.flatMap((row, y) => row.map((on, x) => on && <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#000" />))}
    </svg>
  )
}

/** The codes, once: to copy, to save as a file, and gone once one says they are kept. */
function Recovery({ codes, onKept }: { codes: string[]; onKept: () => void }) {
  const text = codes.join('\n')
  const download = () => {
    const url = URL.createObjectURL(new Blob([`Opklar recovery codes for ${location.host}\n\n${text}\n`], { type: 'text/plain' }))
    Object.assign(document.createElement('a'), { href: url, download: `opklar-recovery-codes-${location.hostname}.txt` }).click()
    URL.revokeObjectURL(url)
  }
  return (
    <div className="@container grid gap-4">
      <p className="text-pretty text-muted-foreground">Each signs you in once, should you lose your phone. They are shown only now: put them where you keep your passwords.</p>
      <ol className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-lg bg-foreground/5 px-4 py-3.5 font-mono text-sm @xl:grid-cols-5">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={download}><Download /> Save as a file</Button>
        <CopyButton value={text} label="the codes" />
        <Button className="ml-auto" onClick={onKept}>I have kept them</Button>
      </div>
    </div>
  )
}

/** Asks who one is before it is turned off, or before new recovery codes take the place of the old ones; then it shows those. */
function Confirm({ turnOff, onClose, onDone }: { turnOff: boolean; onClose: () => void; onDone: () => Promise<unknown> }) {
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [codes, setCodes] = useState<string[]>()
  const done = async () => {
    await onDone()
    onClose()
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      const answer = await api<Partial<Codes>>(`/v1/auth/me/2fa/${turnOff ? 'disable' : 'recovery'}`, {}, { method: 'POST', body: { password, code } })
      if (answer.recovery) setCodes(answer.recovery)
      else {
        await done()
        toast.success('Two-factor sign-in is off')
      }
    } catch (err) {
      setError(sentence(err))
    }
    setBusy(false)
  }
  const badPassword = /password/i.test(error)
  return (
    // The new codes are shown only once: nothing but the button closes this then.
    <Dialog open onOpenChange={(open) => !open && !codes && onClose()}>
      <DialogContent showCloseButton={!codes}>
        <DialogHeader>
          <DialogTitle>{turnOff ? 'Turn off two-factor sign-in?' : codes ? 'Your new recovery codes' : 'Make new recovery codes'}</DialogTitle>
          {!codes && <DialogDescription>{turnOff ? 'Your password alone then opens your account.' : 'The ones you have now stop working.'}</DialogDescription>}
        </DialogHeader>
        {codes ? (
          <Recovery codes={codes} onKept={done} />
        ) : (
          <form className="grid gap-5" onSubmit={submit}>
            <Field label="Your password" error={badPassword && error}>
              <Input autoFocus type="password" autoComplete="current-password" required value={password} onChange={(e) => (setPassword(e.target.value), setError(''))} aria-label="Your password" aria-invalid={badPassword} />
            </Field>
            <Field label="Code" hint="From your authenticator app, or one of your recovery codes" error={!badPassword && error}>
              <Input autoComplete="one-time-code" required minLength={6} maxLength={16} value={code} onChange={(e) => (setCode(e.target.value), setError(''))} aria-label="Code" aria-invalid={!!error && !badPassword} className="num" />
            </Field>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
              <Button type="submit" variant={turnOff ? 'destructive' : 'default'} disabled={busy}>{turnOff ? 'Turn off' : 'Make new codes'}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
