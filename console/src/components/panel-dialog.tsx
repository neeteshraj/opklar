import { useState } from 'react'
import { PanelBody, PanelName, TILE } from '@/components/dashboard-panel'
import { happens, nameOf, WIDTHS } from '@/components/dashboard-rules'
import { Field, Segmented } from '@/components/kit'
import { isReady, QueryEditor } from '@/components/query-fields'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { DashboardPanel, PanelQuery, PanelView } from '@/lib/api'
import { cn } from '@/lib/utils'

const VIEWS: { value: PanelView; label: string }[] = [
  { value: 'line', label: 'Line' },
  { value: 'bar', label: 'Bars' },
  { value: 'stat', label: 'Number' },
  { value: 'pie', label: 'Donut' },
  { value: 'toplist', label: 'Top list' },
  { value: 'table', label: 'Table' },
]

/** Adding or changing a panel: what it shows on the left, and on the right the tile as it will stand on a page this wide. */
export function PanelDialog({ initial, creating, range, page = 1168, onClose, onSave }: { initial: DashboardPanel; creating: boolean; range: { from: number; to: number }; page?: number; onClose: () => void; onSave: (p: DashboardPanel) => void }) {
  const [p, setP] = useState(initial)
  const set = (patch: Partial<DashboardPanel>) => setP((p) => ({ ...p, ...patch }))
  const ready = isReady(p.query)
  // What is counted as it happens starts as bars, what is measured as a line.
  const ask = (query: PanelQuery) => set({ query, ...(query.source !== p.query.source && (p.view === 'line' || p.view === 'bar') && { view: happens(query) ? 'bar' : 'line' }) })
  const save = () => ready && onSave({ ...p, title: p.title.trim() })
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined} className="gap-6 pb-0 sm:max-w-[72rem]">
        <DialogHeader><DialogTitle>{creating ? 'Add a panel' : 'Edit the panel'}</DialogTitle></DialogHeader>
        <div className="@container">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-6 @4xl:grid-cols-[minmax(0,1fr)_36rem]">
            {/* On a phone the tile comes first: one sees what each field does. */}
            <section aria-label="Preview" className="min-w-0 self-start @4xl:sticky @4xl:top-0 @4xl:col-start-2 @4xl:row-start-1">
              {/* As wide as it will be. Where panels stand under each other (@4xl), that is the whole width. */}
              <div className={cn(TILE, 'max-w-full')} style={{ width: page < 896 ? undefined : ((page + 14) * p.width) / 12 - 14 }}>
                <PanelName>{ready ? nameOf(p) : p.title.trim() || 'New panel'}</PanelName>
                {ready ? <PanelBody query={p.query} view={p.view} width={p.width} range={range} /> : <p className="text-muted-foreground">The panel appears once there is something to show.</p>}
              </div>
            </section>
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-5">
              <QueryEditor query={p.query} range={range} onChange={ask} />
              <Field label="Show as"><Segmented label="Show as" value={p.view} onChange={(view) => set({ view })} options={VIEWS} /></Field>
              <Field label="Width"><Segmented label="Width" value={`${p.width}`} onChange={(w) => set({ width: Number(w) as DashboardPanel['width'] })} options={WIDTHS.map(([w, label]) => ({ value: `${w}`, label }))} /></Field>
              <Field label="Name"><Input value={p.title} onChange={(e) => set({ title: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && save()} placeholder={ready ? nameOf({ ...p, title: '' }) : undefined} aria-label="Name" maxLength={200} /></Field>
            </div>
          </div>
        </div>
        <DialogFooter className="sticky bottom-0 -mx-6 border-t bg-menu px-6 py-4">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!ready} onClick={save}>{creating ? 'Add panel' : 'Save panel'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
