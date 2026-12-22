// Recording a browser journey: the page, as the server's browser shows it, refreshed a few times a second.
// Clicks on it and typing go to the real page, and each becomes an action, as a person did it.
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { BrowserAction } from '@/components/api-steps'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { useProjectId } from '@/lib/session'

const KEYS = new Set(['Enter', 'Tab', 'Escape', 'Backspace'])
const label: Record<string, string> = { click: 'Click', type: 'Type into', press: 'Press', expect_text: 'Expect text', goto: 'Go to', wait_for: 'Wait for', wait_ms: 'Pause' }

export function JourneyRecorder({ url, onDone, onClose }: { url: string; onDone: (actions: BrowserAction[]) => void; onClose: () => void }) {
  const project = useProjectId()
  const [id, setId] = useState<string | null>(null)
  const [size, setSize] = useState({ width: 1280, height: 800 })
  const [frame, setFrame] = useState<string | null>(null)
  const [pageUrl, setPageUrl] = useState(url)
  const [address, setAddress] = useState(url)
  const [actions, setActions] = useState<BrowserAction[]>([])
  const [expect, setExpect] = useState('')
  const [error, setError] = useState<string | null>(null)
  const img = useRef<HTMLImageElement>(null)
  const typed = useRef('')
  const flushTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const done = useRef(false)

  const send = useCallback(
    async (input: object) => {
      if (!id) return
      try {
        const r = await api<{ actions: BrowserAction[]; url: string }>(`/v1/uptime/recordings/${id}/input`, {}, { method: 'POST', body: input })
        setActions(r.actions)
      } catch (e) {
        toast.error((e as Error).message)
      }
    },
    [id],
  )

  // Start, and end the recording whatever way the dialog closes.
  useEffect(() => {
    let mine: string | null = null
    api<{ id: string; width: number; height: number }>('/v1/uptime/recordings', {}, { method: 'POST', body: { url } })
      .then((r) => {
        mine = r.id
        setId(r.id)
        setSize({ width: r.width, height: r.height })
      })
      .catch((e: Error) => setError(e.message))
    return () => {
      if (mine && !done.current) void api(`/v1/uptime/recordings/${mine}`, {}, { method: 'DELETE' }).catch(() => {})
    }
  }, [url])

  // The page, a few times a second.
  useEffect(() => {
    if (!id) return
    let stop = false
    let last = ''
    const tick = async () => {
      while (!stop) {
        try {
          const r = await fetch(`/v1/uptime/recordings/${id}/frame`, { headers: project ? { 'x-oriel-project': project } : {}, credentials: 'same-origin' })
          if (r.status === 404) {
            setError('The recording closed (ten idle minutes, or the server restarted). Start again.')
            return
          }
          if (r.status === 200) {
            const next = URL.createObjectURL(await r.blob())
            setFrame(next)
            if (last) URL.revokeObjectURL(last)
            last = next
          }
          const u = r.headers.get('x-page-url')
          if (u) setPageUrl(decodeURI(u))
        } catch {
          // A missed frame: the next one follows.
        }
        await new Promise((ok) => setTimeout(ok, 300))
      }
    }
    void tick()
    return () => {
      stop = true
      if (last) URL.revokeObjectURL(last)
    }
  }, [id, project])

  const flush = useCallback(async () => {
    clearTimeout(flushTimer.current)
    if (!typed.current) return
    const text = typed.current
    typed.current = ''
    await send({ type: 'text', text })
  }, [send])

  const onKey = async (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (KEYS.has(e.key)) {
      e.preventDefault()
      await flush()
      await send({ type: 'key', key: e.key })
    } else if (e.key.length === 1) {
      e.preventDefault()
      typed.current += e.key
      clearTimeout(flushTimer.current)
      flushTimer.current = setTimeout(() => void flush(), 250)
    }
  }

  const onClick = async (e: React.MouseEvent<HTMLImageElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    await flush()
    await send({ type: 'click', x: Math.round(((e.clientX - box.left) / box.width) * size.width), y: Math.round(((e.clientY - box.top) / box.height) * size.height) })
  }

  const finish = async () => {
    await flush()
    if (!id) return onClose()
    try {
      const r = await api<{ actions: BrowserAction[] }>(`/v1/uptime/recordings/${id}`, {}, { method: 'DELETE' })
      done.current = true
      onDone(r.actions)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>Record a journey</DialogTitle>
          <DialogDescription>Click and type on the page as a visitor would; each step is written down. Add what must show with Expect text, then use the recording.</DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="rounded-md border border-error/40 bg-error/5 px-3 py-2 text-[12.5px] text-error">{error}</p>
        ) : (
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_280px]">
            <div className="grid gap-2">
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (/^https?:\/\//.test(address)) void send({ type: 'goto', url: address })
                }}
              >
                <Input value={address === url && pageUrl !== url ? pageUrl : address} onChange={(e) => setAddress(e.target.value)} aria-label="Address" className="num h-8 text-[12px]" />
                <Button type="submit" variant="outline" size="sm" className="h-8 text-[12px]">Go</Button>
              </form>
              {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the page's picture takes the keyboard, to type into the page. */}
              <div tabIndex={0} onKeyDown={onKey} onWheel={(e) => void send({ type: 'scroll', dy: Math.round(e.deltaY) })} className="relative overflow-hidden rounded-md border outline-none focus:ring-2 focus:ring-primary/50" style={{ aspectRatio: `${size.width} / ${size.height}` }}>
                {frame ? (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: keys go to the wrapper, which holds focus.
                  <img ref={img} src={frame} alt="The page in the recording browser" onClick={onClick} className="h-full w-full cursor-pointer select-none" draggable={false} />
                ) : (
                  <span className="grid h-full place-items-center text-[12px] text-muted-foreground">{id ? 'Opening the page…' : 'Starting the browser…'}</span>
                )}
              </div>
              <span className="text-[11.5px] text-faint">Click the page first to type into it. Enter, Tab, Escape and Backspace work; scroll with the wheel.</span>
            </div>
            <div className="grid content-start gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wide text-faint">Recorded</span>
              <ol className="grid max-h-[50vh] gap-1 overflow-y-auto text-[12px]">
                {actions.length ? (
                  actions.map((a, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: a recording only grows; position is identity.
                    <li key={i} className="flex gap-2">
                      <span className="num w-4 text-faint">{i + 1}</span>
                      <span className="min-w-0 break-words">
                        <span className="font-medium">{label[a.action] ?? a.action}</span> <span className="num text-muted-foreground">{a.selector ?? ''}</span>
                        {a.value && <span className="num block text-muted-foreground">{a.value}</span>}
                      </span>
                    </li>
                  ))
                ) : (
                  <li className="text-muted-foreground">Nothing yet.</li>
                )}
              </ol>
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!expect.trim()) return
                  void send({ type: 'expect', text: expect.trim() })
                  setExpect('')
                }}
              >
                <Input value={expect} onChange={(e) => setExpect(e.target.value)} placeholder="Text that must show" aria-label="Expect text" className="h-8 text-[12px]" />
                <Button type="submit" variant="outline" size="sm" className="h-8 text-[12px]">Expect</Button>
              </form>
              <span className="text-[11.5px] text-faint">What is typed into a password field is recorded as {'{{secret.password}}'}, never as typed: save the password under Settings, Secrets, as password.</span>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={finish} disabled={!id || !actions.length}>Use these actions</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
