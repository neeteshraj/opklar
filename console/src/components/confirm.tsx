import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

/** `title` is the question ("Delete “Checkout”?"), `body` what follows from a yes, `action` the word on the button ("Delete"). */
type Question = { title: string; body?: string; action: string }
let ask: (q: Question) => Promise<boolean> = async () => false

/** Asks before something that cannot be taken back: `if (!(await confirmed({ … }))) return`. */
export const confirmed = (q: Question) => ask(q)

/** Where `confirmed` asks. It stands once, beside the pages. */
export function Confirm() {
  const [asked, setAsked] = useState<Question & { answer: (yes: boolean) => void }>()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    ask = (q) =>
      new Promise((answer) => {
        setAsked({ ...q, answer })
        setOpen(true)
      })
  }, [])
  const close = (yes: boolean) => {
    setOpen(false)
    asked?.answer(yes)
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close(false)}>
      {/* What was asked stays while the dialog fades. */}
      {asked && (
        <DialogContent role="alertdialog" showCloseButton={false} className="sm:max-w-sm">
          <DialogHeader className="pr-0">
            <DialogTitle className="[overflow-wrap:anywhere]">{asked.title}</DialogTitle>
            {asked.body && <DialogDescription>{asked.body}</DialogDescription>}
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => close(false)}>Cancel</Button>
            <Button variant="destructive" onClick={() => close(true)}>{asked.action}</Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  )
}
