// A dashboard as JSON: to edit all of it at once, copy it to another project or server, or keep it in a
// repository. The server checks it as it checks every save; what it refuses is said under the text.
import { useState } from 'react'
import { Copy, Download, FileUp } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { DashboardPanel } from '@/lib/api'
import { download, parseDashboard } from '@/lib/dashboard-json'

/**
 * Edit (with `initial`) or import (without) a dashboard as JSON. `onSave` sends it; an error it throws, such
 * as the server's validation message, is shown and the dialog stays open.
 */
export function DashboardJsonDialog({
  initial,
  title,
  description,
  saveLabel,
  onSave,
  onClose,
}: {
  initial: string
  title: string
  description: string
  saveLabel: string
  onSave: (body: { title: string; description: string; panels: DashboardPanel[] }) => Promise<void>
  onClose: () => void
}) {
  const [text, setText] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    const parsed = parseDashboard(text)
    if ('error' in parsed) return setError(parsed.error)
    setBusy(true)
    setError(null)
    try {
      await onSave(parsed.body)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const open = async (file: File | undefined) => {
    if (!file) return
    setText(await file.text())
    setError(null)
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <textarea
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setError(null)
          }}
          onKeyDown={(e) => {
            // Tab indents, as in an editor; Cmd/Ctrl+Enter saves.
            if (e.key === 'Tab') {
              e.preventDefault()
              const el = e.currentTarget
              const { selectionStart: start, selectionEnd: end } = el
              setText(`${text.slice(0, start)}  ${text.slice(end)}`)
              requestAnimationFrame(() => el.setSelectionRange(start + 2, start + 2))
            } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void save()
          }}
          spellCheck={false}
          aria-label="Dashboard JSON"
          aria-invalid={!!error}
          className="num scrollbar-thin h-[55vh] w-full resize-none rounded-md border bg-background p-3 text-[12px] leading-[1.55] outline-none focus-visible:border-primary/60 aria-invalid:border-error/60"
        />
        {error && <p role="alert" className="text-[12.5px] text-error">{error}</p>}
        <DialogFooter className="sm:justify-between">
          <span className="flex gap-2">
            <Button variant="outline" size="sm" className="gap-1.5" onClick={() => navigator.clipboard.writeText(text)}>
              <Copy className="size-3.5" /> Copy
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => {
                const parsed = parseDashboard(text)
                download('body' in parsed ? parsed.body.title : 'dashboard', text)
              }}
            >
              <Download className="size-3.5" /> Download
            </Button>
            <Button asChild variant="outline" size="sm" className="cursor-pointer gap-1.5">
              <label>
                <FileUp className="size-3.5" /> Open a file
                <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => open(e.target.files?.[0])} />
              </label>
            </Button>
          </span>
          <span className="flex gap-2">
            <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
            <Button size="sm" onClick={save} disabled={busy}>{busy ? 'Saving…' : saveLabel}</Button>
          </span>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
