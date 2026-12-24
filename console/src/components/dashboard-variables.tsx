import { useState } from 'react'
import { variableName } from '@/components/dashboard-rules'
import { Trash2 } from '@/components/icons'
import { Field } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { DashboardVariable } from '@/lib/api'

const COMMON = [
  ['deployment.environment.name', 'Environment'],
  ['k8s.namespace.name', 'Namespace'],
  ['k8s.cluster.name', 'Cluster'],
  ['host.name', 'Host'],
  ['service.version', 'Version'],
  ['cloud.region', 'Region'],
] as const
/** The server takes no more. */
const MOST = 8

/** The filters a dashboard has of its own, beside the service: those that are there, and one more. */
export function Variables({ variables, onChange, onClose }: { variables: DashboardVariable[]; onChange: (v: DashboardVariable[]) => void; onClose: () => void }) {
  const [label, setLabel] = useState('')
  const [key, setKey] = useState('')
  const known = /^[A-Za-z0-9_.\-/]{1,128}$/.test(key)
  const add = () => {
    onChange([...variables, { name: variableName(label, variables.map((v) => v.name)), label: label.trim(), key }])
    onClose()
  }
  const common = COMMON.filter(([k]) => !variables.some((v) => v.key === k))
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{variables.length ? 'Variables' : 'Add a variable'}</DialogTitle>
          <DialogDescription>A filter above the panels. It narrows all of them to one value of an attribute.</DialogDescription>
        </DialogHeader>
        {variables.length > 0 && (
          <ul className="divide-y rounded-xl bg-panel pr-2 pl-4">
            {variables.map((v) => (
              <li key={v.name} className="flex min-h-11 items-center gap-3">
                <span className="shrink-0 font-semibold">{v.label}</span>
                <code className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground" title={v.key}>{v.key}</code>
                <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:bg-foreground/7" aria-label={`Remove ${v.label}`} onClick={() => onChange(variables.filter((x) => x !== v))}><Trash2 /></Button>
              </li>
            ))}
          </ul>
        )}
        {variables.length < MOST ? (
          <form id="variable" className="grid gap-5" onSubmit={(e) => { e.preventDefault(); if (known && label.trim()) add() }}>
            {common.length > 0 && (
              <div role="group" aria-label="Often used" className="flex flex-wrap gap-1.5">
                {common.map(([k, words]) => <Button key={k} type="button" variant="outline" size="xs" aria-pressed={key === k} className="aria-pressed:bg-foreground aria-pressed:text-background" onClick={() => { setKey(k); setLabel(words) }}>{words}</Button>)}
              </div>
            )}
            <Field label="Attribute" hint="Any attribute of a record, or of what sent it." error={key && !known && 'Letters, digits and _ . - / only.'}>
              <Input value={key} onChange={(e) => setKey(e.target.value.trim())} placeholder="deployment.environment.name" aria-label="Attribute" spellCheck={false} maxLength={128} className="font-mono text-sm" />
            </Field>
            <Field label="Name"><Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Environment" aria-label="Name" maxLength={60} /></Field>
          </form>
        ) : (
          <p className="text-muted-foreground">A dashboard has {MOST} at most. Remove one to add another.</p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Close</Button>
          {variables.length < MOST && <Button type="submit" form="variable" disabled={!known || !label.trim()}>Add variable</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
