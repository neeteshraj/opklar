// A dashboard as JSON: to edit all of it at once, copy it to another project or server, or keep it in a
// repository. The server checks it as it checks every save; what it refuses is said under the text.
import { useState } from 'react'
import { toast } from 'sonner'
import { Copy, Download, FileUp } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { DashboardPanel, DashboardVariable } from '@/lib/api'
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
  onSave: (body: { title: string; description: string; panels: DashboardPanel[]; variables: DashboardVariable[] }) => Promise<void>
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
          <DialogTitle className="[overflow-wrap:anywhere]">{title}</DialogTitle>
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
          className="scrollbar-thin h-[calc(var(--screen,100dvh)*0.55)] w-full resize-none rounded-xl bg-panel p-4 font-mono text-xs leading-[1.6]"
        />
        {error && <p role="alert" className="-mt-2 text-pretty text-error">{error}</p>}
        <DialogFooter className="flex-col gap-4 sm:justify-between">
          <span className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => navigator.clipboard.writeText(text).then(() => toast('Copied'))}><Copy /> Copy</Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const parsed = parseDashboard(text)
                download('body' in parsed ? parsed.body.title : 'dashboard', text)
              }}
            >
              <Download /> Download
            </Button>
            <Button asChild variant="outline" size="sm" className="cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring">
              <label>
                <FileUp /> Open a file
                <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => open(e.target.files?.[0])} />
              </label>
            </Button>
          </span>
          <span className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button onClick={save} disabled={busy}>{saveLabel}</Button>
          </span>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
