import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Bug, LayoutDashboard, LayoutGrid, Network, ScrollText, Search, Server, Ship, Waypoints } from '@/components/icons'
import { PageBar } from '@/components/shell'
import { Input } from '@/components/ui/input'
import { type DashboardSummary, useApi } from '@/lib/api'
import { formatTime } from '@/lib/display'
import { ACCENTS, type Accent, usePreferences, useSavePreferences } from '@/lib/preferences'
import { PRESETS, type Preset } from '@/lib/time'
import { cn } from '@/lib/utils'

const PAGES = [
  ['/overview', 'Overview', LayoutGrid],
  ['/services', 'Services', Server],
  ['/traces', 'Traces', Waypoints],
  ['/logs', 'Logs', ScrollText],
  ['/exceptions', 'Exceptions', Bug],
  ['/dashboards', 'Dashboards', LayoutDashboard],
  ['/service-map', 'Service map', Network],
  ['/infrastructure', 'Infrastructure', Ship],
] as const

const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone
const ZONES = Intl.supportedValuesOf('timeZone')
/** The time in a zone now, and its offset, as people read them: 17:05 GMT+5:45. */
function zoneNow(zone: string, hour12: boolean) {
  try {
    return new Intl.DateTimeFormat(undefined, { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12, timeZoneName: 'shortOffset' }).format(Date.now())
  } catch {
    return ''
  }
}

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
  const hour12 = p.clock === '12h'

  return (
    <>
      <PageBar title="Preferences" />
      <div className="mx-auto grid w-full max-w-5xl gap-10 px-6 py-8">
        <header className="flex flex-wrap items-end justify-between gap-6">
          <div className="grid gap-2">
            <h1 className="text-[26px] font-semibold tracking-tight">Make the console yours</h1>
            <p className="max-w-xl text-[13.5px] text-muted-foreground">Yours alone, and the same in every browser you sign in from. Every change is saved the moment you make it.</p>
          </div>
          <LiveClock zone={p.timezone ?? browserZone} hour12={hour12} />
        </header>

        <Section title="Appearance" text="How the console looks: its colours, and how much it fits on a screen.">
          <Choice label="Theme">
            <div className="grid grid-cols-3 gap-3">
              {(['system', 'light', 'dark'] as const).map((t) => (
                <Tile key={t} on={(p.theme ?? 'system') === t} onClick={() => set({ theme: t })} label={t === 'system' ? 'Match the system' : t === 'light' ? 'Light' : 'Dark'}>
                  <ThemePreview theme={t} />
                </Tile>
              ))}
            </div>
          </Choice>
          <Choice label="Accent" hint="The colour of buttons, links, selections and focus rings.">
            <div className="flex flex-wrap gap-3">
              {(Object.keys(ACCENTS) as Accent[]).map((a) => {
                const on = (p.accent ?? 'violet') === a
                return (
                  <button key={a} type="button" aria-pressed={on} aria-label={a} title={a} onClick={() => set({ accent: a === 'violet' ? null : a })} className="group grid justify-items-center gap-1.5">
                    <span className={cn('grid size-10 place-items-center rounded-full ring-offset-2 ring-offset-background transition-transform group-hover:scale-105', on && 'ring-2 ring-foreground')} style={{ background: `linear-gradient(135deg, ${ACCENTS[a][0]} 50%, ${ACCENTS[a][1]} 50%)` }}>
                      {on && <span className="size-2.5 rounded-full bg-white" />}
                    </span>
                    <span className={cn('text-[11.5px] capitalize', on ? 'text-foreground' : 'text-muted-foreground')}>{a}</span>
                  </button>
                )
              })}
            </div>
          </Choice>
          <Choice label="Text size" hint="Scales the whole console, for a large screen or for reading comfort.">
            <div className="grid grid-cols-4 gap-3">
              {(['90', '100', '110', '125'] as const).map((s) => (
                <Tile key={s} on={(p.scale ?? '100') === s} onClick={() => set({ scale: s === '100' ? null : s })} label={s === '100' ? 'Default' : `${s}%`}>
                  <span className="font-semibold tracking-tight" style={{ fontSize: `${(Number(s) / 100) * 22}px` }}>Aa</span>
                </Tile>
              ))}
            </div>
          </Choice>
          <Choice label="Density" hint="Compact fits more table and log rows on the screen.">
            <div className="grid grid-cols-2 gap-3">
              {(['comfortable', 'compact'] as const).map((d) => (
                <Tile key={d} on={(p.density ?? 'comfortable') === d} onClick={() => set({ density: d })} label={d === 'comfortable' ? 'Comfortable' : 'Compact'}>
                  <div className={cn('grid w-full px-4 py-2', d === 'compact' ? 'gap-1' : 'gap-2.5')}>
                    {[70, 52, 84, 60, 76].map((w, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <i className="size-1.5 shrink-0 rounded-full bg-ok/70" />
                        <i className="h-1.5 rounded-full bg-muted-foreground/30" style={{ width: `${w}%` }} />
                      </div>
                    ))}
                  </div>
                </Tile>
              ))}
            </div>
          </Choice>
        </Section>

        <Section title="Motion" text="Charts that slide, panels that fade, the background on the sign-in page.">
          <Choice label="Animations">
            <div className="grid grid-cols-2 gap-3">
              {(['system', 'reduce'] as const).map((m) => (
                <Tile key={m} on={(p.motion ?? 'system') === m} onClick={() => set({ motion: m === 'system' ? null : m })} label={m === 'system' ? 'As the system says' : 'Reduce motion'}>
                  <span className="flex items-center gap-2">
                    {[0, 1, 2].map((i) => (
                      <i key={i} className={cn('size-2.5 rounded-full bg-primary', m === 'system' && 'animate-bounce')} style={{ animationDelay: `${i * 120}ms`, opacity: 1 - i * 0.25 }} />
                    ))}
                  </span>
                </Tile>
              ))}
            </div>
          </Choice>
        </Section>

        <Section title="Time" text="Every time, table and chart axis follows these.">
          <Choice label="Time zone" hint={`Shown everywhere: ${zoneNow(p.timezone ?? browserZone, hour12)} now.`}>
            <ZonePicker value={p.timezone ?? null} hour12={hour12} onChange={(timezone) => set({ timezone })} />
          </Choice>
          <Choice label="Clock">
            <div className="grid grid-cols-2 gap-3">
              {(['24h', '12h'] as const).map((c) => (
                <Tile key={c} on={(p.clock ?? '24h') === c} onClick={() => set({ clock: c })} label={c === '24h' ? '24-hour' : '12-hour'}>
                  <span className="num text-[26px] font-medium tracking-tight">
                    {c === '24h' ? '17:05' : '5:05'}
                    {c === '12h' && <span className="ml-1 text-[13px] text-muted-foreground">PM</span>}
                  </span>
                </Tile>
              ))}
            </div>
          </Choice>
          <Choice label="Times in tables" hint="When something happened, in lists and tables: how long ago, or the time on the clock.">
            <div className="grid grid-cols-2 gap-3">
              {(['relative', 'exact'] as const).map((t) => (
                <Tile key={t} on={(p.times ?? 'relative') === t} onClick={() => set({ times: t === 'relative' ? null : t })} label={t === 'relative' ? 'How long ago' : 'Clock time'}>
                  <span className="num text-[18px] font-medium">{t === 'relative' ? '3m ago' : formatTime(Date.now() - 180_000, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                </Tile>
              ))}
            </div>
          </Choice>
          <Choice label="Start pages live" hint="Every browser session opens with live mode on, refreshing this often. Switching it off holds for the session.">
            <div className="flex flex-wrap gap-1.5">
              <Chip on={!p.live} onClick={() => set({ live: null })}>Off</Chip>
              {([5, 10, 30, 60] as const).map((s) => (
                <Chip key={s} on={p.live === s} onClick={() => set({ live: s })}>
                  <i className="size-1.5 rounded-full bg-ok" /> every {s < 60 ? `${s}s` : 'minute'}
                </Chip>
              ))}
            </div>
          </Choice>
          <Choice label="Default time range" hint="What a page shows when its link names no range. Pages that can show less keep to their limit.">
            <div className="flex flex-wrap gap-1.5">
              <Chip on={!p.range} onClick={() => set({ range: null })}>Each page’s own</Chip>
              {(Object.keys(PRESETS) as Preset[]).map((k) => (
                <Chip key={k} on={p.range === k} onClick={() => set({ range: k })}>{PRESETS[k].label.replace('Last ', '')}</Chip>
              ))}
            </div>
          </Choice>
        </Section>

        <Section title="Pages" text="Where the console opens, and how logs read.">
          <Choice label="Start page" hint="Where the console opens after you sign in.">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {PAGES.map(([path, label, Icon], i) => {
                const on = i === 0 ? !p.home || p.home === path : p.home === path
                return (
                  <button key={path} type="button" aria-pressed={on} onClick={() => set({ home: i === 0 ? null : path })} className={cn('flex items-center gap-2.5 rounded-lg border bg-card px-3 py-2.5 text-left text-[12.5px] transition-colors hover:border-primary/40', on && 'border-primary bg-primary/5 ring-1 ring-primary')}>
                    <Icon className={cn('size-4', on ? 'text-primary' : 'text-faint')} />
                    {label}
                  </button>
                )
              })}
            </div>
            {dashboards.length > 0 && (
              <div className="mt-1 grid gap-1.5">
                <span className="text-[11.5px] text-muted-foreground">Or one of your dashboards</span>
                <div className="flex flex-wrap gap-1.5">
                  {dashboards.map((d) => (
                    <Chip key={d.id} on={p.home === `/dashboards/${d.id}`} onClick={() => set({ home: `/dashboards/${d.id}` })}>
                      <LayoutDashboard className="size-3" /> {d.title}
                    </Chip>
                  ))}
                </div>
              </div>
            )}
          </Choice>
          <Choice label="Long log lines" hint="Show each line in full, or cut it at the edge of the table.">
            <div className="grid gap-3">
              <div className="flex items-center gap-3 text-[13px]">
                <Switch on={!!p.wrap_logs} onChange={(v) => set({ wrap_logs: v })} label="Wrap long log lines" />
                {p.wrap_logs ? 'Wrapped, in full' : 'Cut at the edge'}
              </div>
              <div className="num rounded-lg border bg-card px-3 py-2.5 text-[11.5px] leading-relaxed">
                <span className="text-faint">10:42:07 </span>
                <span className="text-error">ERROR </span>
                <span className={cn('text-muted-foreground', p.wrap_logs ? 'break-words' : 'block truncate')}>payments · card declined for order o-9930: issuer returned insufficient_funds after 2 retries; customer u_42 notified by email, order held</span>
              </div>
            </div>
          </Choice>
        </Section>
      </div>
    </>
  )
}

/** A settings group: its name and purpose on the left, its choices on the right. */
function Section({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <section className="grid gap-6 border-t pt-8 md:grid-cols-[220px_minmax(0,1fr)] md:gap-10">
      <div className="grid content-start gap-1.5">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        <p className="text-[12.5px] text-muted-foreground">{text}</p>
      </div>
      <div className="grid gap-7">{children}</div>
    </section>
  )
}

function Choice({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-3">
      <div className="grid gap-0.5">
        <span className="text-[13px] font-medium">{label}</span>
        {hint && <span className="text-[12px] text-muted-foreground">{hint}</span>}
      </div>
      {children}
    </div>
  )
}

/** A choice shown as a picture with a caption; the chosen one is ringed. */
function Tile({ on, onClick, label, children }: { on: boolean; onClick: () => void; label: string; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className="group grid gap-2 text-left">
      <span className={cn('grid h-24 place-items-center overflow-hidden rounded-lg border bg-card transition-all group-hover:border-primary/40', on && 'border-primary ring-2 ring-primary/30')}>{children}</span>
      <span className={cn('flex items-center gap-2 text-[12.5px]', on ? 'text-foreground' : 'text-muted-foreground')}>
        <i className={cn('grid size-3.5 place-items-center rounded-full border', on && 'border-primary bg-primary')}>{on && <i className="size-1.5 rounded-full bg-white" />}</i>
        {label}
      </span>
    </button>
  )
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={cn('inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12.5px] transition-colors', on ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:border-primary/40 hover:text-foreground')}>
      {children}
    </button>
  )
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} className={cn('relative h-5 w-9 shrink-0 rounded-full transition-colors', on ? 'bg-primary' : 'bg-muted-foreground/30')}>
      <i className={cn('absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform', on && 'translate-x-4')} />
    </button>
  )
}

/** A small picture of the console in a theme; "system" shows both, split. */
function ThemePreview({ theme }: { theme: 'system' | 'light' | 'dark' }) {
  const page = (dark: boolean) => (
    <div className={cn('flex h-full w-full flex-col gap-1.5 p-2.5', dark ? 'bg-[#0c0d10]' : 'bg-[#f6f5f1]')}>
      <div className="flex items-center gap-1">
        <i className="size-2 rounded-sm bg-[#7262ff]" />
        <i className={cn('h-1.5 w-8 rounded-full', dark ? 'bg-white/20' : 'bg-black/15')} />
      </div>
      <div className="grid flex-1 grid-cols-3 gap-1">
        {[0, 1, 2].map((i) => (
          <div key={i} className={cn('rounded-[3px] border p-1', dark ? 'border-white/10 bg-[#121318]' : 'border-black/10 bg-white')}>
            <i className={cn('block h-1 w-3/4 rounded-full', dark ? 'bg-white/25' : 'bg-black/20')} />
            <i className="mt-1 block h-2 w-1/2 rounded-sm bg-[#7262ff]/60" />
          </div>
        ))}
      </div>
    </div>
  )
  if (theme !== 'system') return page(theme === 'dark')
  return (
    <div className="relative h-full w-full">
      {page(false)}
      <div className="absolute inset-0" style={{ clipPath: 'polygon(55% 0, 100% 0, 100% 100%, 45% 100%)' }}>{page(true)}</div>
    </div>
  )
}

/** Search every time zone; each shows the time there now. */
function ZonePicker({ value, hour12, onChange }: { value: string | null; hour12: boolean; onChange: (zone: string | null) => void }) {
  const [q, setQ] = useState('')
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase().replaceAll(' ', '_')
    const all = ['UTC', ...ZONES.filter((z) => z !== 'UTC')]
    return (needle ? all.filter((z) => z.toLowerCase().includes(needle)) : all).slice(0, 60)
  }, [q])
  const row = (zone: string | null, label: string, sub: string) => {
    const on = value === zone
    return (
      <button key={zone ?? 'browser'} type="button" aria-pressed={on} onClick={() => onChange(zone)} className={cn('flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-left text-[12.5px] hover:bg-secondary', on && 'bg-primary/10 text-primary')}>
        <span className="truncate">{label}</span>
        <span className={cn('num shrink-0 text-[11.5px]', on ? 'text-primary' : 'text-faint')}>{sub}</span>
      </button>
    )
  }
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <label className="relative block border-b">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-faint" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a city or zone" aria-label="Find a time zone" className="h-10 rounded-none border-0 bg-transparent pl-8 text-[13px] shadow-none focus-visible:ring-0" />
      </label>
      <div className="grid max-h-56 gap-0.5 overflow-y-auto p-1.5">
        {!q && row(null, `This browser’s zone (${browserZone.replaceAll('_', ' ')})`, zoneNow(browserZone, hour12))}
        {/* A zone saved in another browser may go by an older name here (Asia/Kathmandu, Asia/Katmandu). */}
        {!q && value && !ZONES.includes(value) && value !== 'UTC' && row(value, value.replaceAll('_', ' '), zoneNow(value, hour12))}
        {shown.map((z) => row(z, z.replaceAll('_', ' ').replaceAll('/', ' / '), zoneNow(z, hour12)))}
        {!shown.length && <p className="px-2.5 py-3 text-[12.5px] text-muted-foreground">No zone matches “{q}”.</p>}
      </div>
    </div>
  )
}

/** The time now, as the console will show it. */
function LiveClock({ zone, hour12 }: { zone: string; hour12: boolean }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="grid gap-1 rounded-xl border bg-card px-5 py-3 text-right">
      <span className="num text-[28px] leading-none font-medium tracking-tight">{formatTime(now, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
      <span className="text-[11.5px] text-muted-foreground">{zone.replaceAll('_', ' ')} · {hour12 ? '12-hour' : '24-hour'} clock</span>
    </div>
  )
}
