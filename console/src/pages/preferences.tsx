import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { Panel, Segmented } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { Checkbox } from '@/components/ui/checkbox'
import { type DashboardSummary, useApi } from '@/lib/api'
import { formatTime } from '@/lib/display'
import { usePreferences, useSavePreferences } from '@/lib/preferences'
import { PRESETS, type Preset } from '@/lib/time'

const PAGES = [
  ['/overview', 'Overview'],
  ['/services', 'Services'],
  ['/traces', 'Traces'],
  ['/logs', 'Logs'],
  ['/exceptions', 'Exceptions'],
  ['/dashboards', 'Dashboards'],
  ['/service-map', 'Service map'],
  ['/infrastructure', 'Infrastructure'],
] as const

const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone
const ZONES = Intl.supportedValuesOf('timeZone')

/** One person's settings for the console, saved to their account as they change. */
export function PreferencesPage() {
  const p = usePreferences()
  const save = useSavePreferences()
  const dashboards = useApi<{ dashboards: DashboardSummary[] }>('/v1/dashboards').data?.dashboards ?? []
  const set = (change: Parameters<typeof save>[0]) =>
    save(change).then(
      () => toast.success('Saved', { id: 'preferences', duration: 1200 }),
      (e: Error) => toast.error(e.message),
    )
  const select = 'h-7 rounded-md border bg-panel px-2 text-[12.5px] outline-none focus-visible:ring-2 focus-visible:ring-ring'

  return (
    <>
      <PageBar title="Preferences" />
      <div className="mx-auto grid w-full max-w-3xl gap-3 p-4">
        <p className="text-[12.5px] text-muted-foreground">Yours alone, and the same in every browser you sign in from. Changes are saved as you make them.</p>

        <Panel title="Appearance" bodyClassName="divide-y">
          <Row label="Theme">
            <Segmented label="Theme" value={p.theme ?? 'system'} onChange={(v) => set({ theme: v })} options={[{ value: 'system', label: 'System' }, { value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }]} />
          </Row>
          <Row label="Density" hint="Compact fits more table and log rows on the screen.">
            <Segmented label="Density" value={p.density ?? 'comfortable'} onChange={(v) => set({ density: v })} options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} />
          </Row>
        </Panel>

        <Panel title="Time" bodyClassName="divide-y">
          <Row label="Time zone" hint={`Every time and chart axis is shown in it. Now: ${formatTime(Date.now(), { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })}.`}>
            <select aria-label="Time zone" className={select} value={p.timezone ?? ''} onChange={(e) => set({ timezone: e.target.value || null })}>
              <option value="">This browser's ({browserZone})</option>
              <option value="UTC">UTC</option>
              {/* A zone saved in another browser may go by an older name here (Asia/Kathmandu, Asia/Katmandu). */}
              {p.timezone && p.timezone !== 'UTC' && !ZONES.includes(p.timezone) && <option value={p.timezone}>{p.timezone.replaceAll('_', ' ')}</option>}
              {ZONES.filter((z) => z !== 'UTC').map((z) => (
                <option key={z} value={z}>{z.replaceAll('_', ' ')}</option>
              ))}
            </select>
          </Row>
          <Row label="Clock">
            <Segmented label="Clock" value={p.clock ?? '24h'} onChange={(v) => set({ clock: v })} options={[{ value: '24h', label: '24-hour' }, { value: '12h', label: '12-hour' }]} />
          </Row>
          <Row label="Default time range" hint="What a page shows when its link names no range. Pages that can show less keep to their limit.">
            <select aria-label="Default time range" className={select} value={p.range ?? ''} onChange={(e) => set({ range: (e.target.value as Preset) || null })}>
              <option value="">Each page's own</option>
              {(Object.keys(PRESETS) as Preset[]).map((k) => (
                <option key={k} value={k}>{PRESETS[k].label}</option>
              ))}
            </select>
          </Row>
        </Panel>

        <Panel title="Pages" bodyClassName="divide-y">
          <Row label="Start page" hint="Where the console opens.">
            <select aria-label="Start page" className={select} value={p.home ?? ''} onChange={(e) => set({ home: e.target.value || null })}>
              <option value="">Overview</option>
              {PAGES.slice(1).map(([path, label]) => (
                <option key={path} value={path}>{label}</option>
              ))}
              {dashboards.length > 0 && (
                <optgroup label="Dashboards">
                  {dashboards.map((d) => (
                    <option key={d.id} value={`/dashboards/${d.id}`}>{d.title}</option>
                  ))}
                </optgroup>
              )}
            </select>
          </Row>
          <Row label="Wrap long log lines" hint="Show each log line in full instead of cutting it at the edge.">
            <Checkbox aria-label="Wrap long log lines" checked={!!p.wrap_logs} onCheckedChange={(v) => set({ wrap_logs: v === true })} />
          </Row>
        </Panel>
      </div>
    </>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-3 py-3">
      <div className="min-w-0">
        <div className="text-[13px]">{label}</div>
        {hint && <div className="text-[12px] text-muted-foreground">{hint}</div>}
      </div>
      {children}
    </div>
  )
}
