// Recording a click path: the page, as the server's browser shows it, refreshed a few times a second.
// Clicks on it and typing go to the real page, and each becomes an action, as a person did it.
import { type CSSProperties, type KeyboardEvent, type MouseEvent, useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ActionList, type BrowserAction } from '@/components/api-steps'
import { ErrorBox, Field } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { useProjectId } from '@/lib/session'

const KEYS = new Set(['Enter', 'Tab', 'Escape', 'Backspace'])

export function JourneyRecorder({ url, onDone, onClose }: { url: string; onDone: (actions: BrowserAction[]) => void; onClose: () => void }) {
  const project = useProjectId()
  const [id, setId] = useState<string | null>(null)
  const [size, setSize] = useState({ width: 1280, height: 800 })
  const [frame, setFrame] = useState<string | null>(null)
  const [pageUrl, setPageUrl] = useState(url)
  // What is being typed over the page's own address, until one goes there.
  const [address, setAddress] = useState<string>()
  const [actions, setActions] = useState<BrowserAction[]>([])
  const [expect, setExpect] = useState('')
  const [error, setError] = useState<string | null>(null)
  const typed = useRef('')
  const flushTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const wheel = useRef(0)
  const page = useRef<HTMLDivElement>(null)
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
    let closed = false
    const end = () => void api(`/v1/uptime/recordings/${mine}`, {}, { method: 'DELETE' }).catch(() => {})
    api<{ id: string; width: number; height: number }>('/v1/uptime/recordings', {}, { method: 'POST', body: { url } })
      .then((r) => {
        mine = r.id
        if (closed) return end()
        setId(r.id)
        setSize({ width: r.width, height: r.height })
      })
      .catch((e: Error) => setError(e.message))
    return () => {
      closed = true
      if (mine && !done.current) end()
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

  const onKey = async (e: KeyboardEvent) => {
    // Tab and Escape go to the page; Shift and Tab together lead out of it.
    if (e.metaKey || e.ctrlKey || e.altKey || (e.shiftKey && e.key === 'Tab')) return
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

  const onClick = async (e: MouseEvent<HTMLImageElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    await flush()
    await send({ type: 'click', x: Math.round(((e.clientX - box.left) / box.width) * size.width), y: Math.round(((e.clientY - box.top) / box.height) * size.height) })
  }

  // A turn of the wheel is dozens of events: they go as one.
  const onWheel = (dy: number) => {
    if (!wheel.current) setTimeout(() => { void send({ type: 'scroll', dy: Math.round(wheel.current) }); wheel.current = 0 }, 120)
    wheel.current += dy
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
      <DialogContent
        className="h-full grid-rows-[auto_auto_minmax(0,1fr)] gap-4 p-4 sm:max-w-[calc(100%-2rem)] lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[auto_minmax(0,1fr)]"
        onOpenAutoFocus={(e) => { e.preventDefault(); page.current?.focus() }}
        // In the page, Escape is for the page.
        onEscapeKeyDown={(e) => { if (page.current?.contains(e.target as Node)) e.preventDefault() }}
      >
        <form
          className="flex flex-wrap items-center gap-x-4 gap-y-2 pr-10 pl-1 lg:col-span-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!address || !/^https?:\/\//.test(address)) return
            void send({ type: 'goto', url: address })
            setAddress(undefined)
          }}
        >
          <DialogTitle>Record a click path</DialogTitle>
          <span className="flex min-w-60 flex-1 gap-2">
            <Input value={address ?? pageUrl} onChange={(e) => setAddress(e.target.value)} aria-label="Address of the page" className="h-8 max-w-3xl text-sm" />
            <Button type="submit" variant="outline" size="sm" disabled={!address}>Go</Button>
          </span>
        </form>
        {error ? (
          <div className="lg:col-span-2"><ErrorBox error={error} /></div>
        ) : (
          <>
            {/* As large as its shape allows: a click lands on the same spot of the real page. */}
            <div className="grid min-h-0 content-start justify-items-center lg:[container-type:size]">
              {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the page's picture takes the keyboard, to type into the page. */}
              <div ref={page} role="application" tabIndex={0} aria-label="The page: click it, then type. Shift and Tab leave it." onKeyDown={onKey} onWheel={(e) => onWheel(e.deltaY)} className="w-full overflow-hidden rounded-xl bg-fill ring-1 ring-foreground/10 lg:w-(--fit)" style={{ aspectRatio: `${size.width} / ${size.height}`, '--fit': `min(100cqw, calc(100cqh * ${size.width / size.height}))` } as CSSProperties}>
                {frame ? (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: keys go to the wrapper, which holds focus.
                  <img src={frame} alt="The page in the recording browser" onClick={onClick} className="size-full cursor-pointer select-none" draggable={false} />
                ) : (
                  <span className="grid h-full place-items-center text-muted-foreground" aria-busy>{id ? 'Opening the page…' : 'Starting the browser…'}</span>
                )}
              </div>
            </div>
            <aside aria-label="Recorded steps" className="grid min-h-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(6rem,1fr)_auto_auto] gap-4 rounded-xl bg-side p-4">
              <div>
                <h3 className="text-base font-semibold">Steps</h3>
                <DialogDescription className="text-sm">Click and type on the page as a visitor would. Every step is written down here.</DialogDescription>
              </div>
              <div className="scrollbar-thin -mr-2 overflow-y-auto pr-2">
                {actions.length ? <ActionList actions={actions} /> : <p className="text-muted-foreground">Nothing yet</p>}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!expect.trim()) return
                  void send({ type: 'expect', text: expect.trim() })
                  setExpect('')
                }}
              >
                <Field label="Text that must show by now" hint={'A typed password is written down as {{secret.password}}, never as typed: save it in Settings, Secrets, as “password”.'}>
                  <div className="flex gap-2">
                    <Input value={expect} onChange={(e) => setExpect(e.target.value)} placeholder="Order confirmed" aria-label="Expect text" className="h-8 text-sm" />
                    <Button type="submit" variant="outline" size="sm" className="bg-foreground/7" disabled={!id || !expect.trim()}>Expect</Button>
                  </div>
                </Field>
              </form>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={onClose} className="hover:bg-foreground/5">Cancel</Button>
                <Button onClick={finish} disabled={!id || !actions.length}>Use these steps</Button>
              </div>
            </aside>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
