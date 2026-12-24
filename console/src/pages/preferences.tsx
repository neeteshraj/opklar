import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { type Choice, Choices, focusList } from '@/components/event-picker'
import { ChevronsUpDown } from '@/components/icons'
import { Group, GroupRow, Segmented, Switch } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { PAGES, placeOf } from '@/components/sidebar'
import { FIELD } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { type DashboardSummary, useApi } from '@/lib/api'
import { formatTime, hourOf } from '@/lib/display'
import { LIVE_EVERY } from '@/lib/live'
import { ACCENTS, type Accent, usePreferences, useSavePreferences } from '@/lib/preferences'
import { setTheme, type ThemeChoice, useTheme } from '@/lib/theme'
import { PRESETS, type Preset } from '@/lib/time'
import { cn } from '@/lib/utils'

const THEMES: [ThemeChoice, string][] = [['light', 'Light'], ['dark', 'Dark'], ['system', 'As the system']]
const areaOf = (to: string) => placeOf(to)?.area?.label
const AREAS = [...new Set(PAGES.map((p) => areaOf(p.to)))]

/** One person's settings for the console, saved to their account as they change. */
export function PreferencesPage() {
  const p = usePreferences()
  const save = useSavePreferences()
  const theme = useTheme()
  const shade = theme.resolved === 'dark' ? 1 : 0
  const set = (change: Parameters<typeof save>[0]) =>
    save(change).then(
      () => toast.success('Saved', { id: 'preferences', duration: 1200 }),
      (e: Error) => toast.error(e.message),
    )

  return (
    <>
      <PageBar title="Preferences" state="Yours alone, saved as you change them" />
      <div className="page max-w-[calc(46rem+2*var(--page-x))]">
        <Group title="Look">
          <GroupRow label="Theme" className="items-start">
            <div role="group" aria-label="Theme" className="grid w-80 max-w-full grid-cols-3 gap-4">
              {THEMES.map(([t, label]) => (
                <button key={t} type="button" aria-pressed={theme.choice === t} onClick={() => (setTheme(t), set({ theme: t }))} className="group grid gap-2 rounded-lg text-sm text-muted-foreground aria-pressed:font-medium aria-pressed:text-foreground">
                  <span className="relative block aspect-[104/66] overflow-hidden rounded-lg ring-offset-2 ring-offset-panel group-aria-pressed:ring-2 group-aria-pressed:ring-ring">
                    <Picture theme={t === 'dark' ? 'dark' : 'light'} accent={p.accent} />
                    {t === 'system' && <Picture theme="dark" accent={p.accent} className="[clip-path:inset(0_0_0_50%)]" />}
                    <span className="absolute inset-0 rounded-lg shadow-hairline" />
                  </span>
                  {label}
                </button>
              ))}
            </div>
          </GroupRow>
          <GroupRow label="Accent" hint="The colour of buttons and links">
            <div role="group" aria-label="Accent" className="flex gap-3">
              {(Object.keys(ACCENTS) as Accent[]).map((a) => (
                <button key={a} type="button" aria-pressed={(p.accent ?? 'ink') === a} aria-label={a} title={a} onClick={() => set({ accent: a === 'ink' ? null : a })} className="size-6 rounded-full ring-foreground ring-offset-2 ring-offset-panel aria-pressed:ring-2" style={{ background: ACCENTS[a][shade] }} />
              ))}
            </div>
          </GroupRow>
          <GroupRow label="Text size" hint="Of everything in the console">
            <Segmented label="Text size" value={p.scale ?? '100'} onChange={(s) => set({ scale: s === '100' ? null : s })} options={(['90', '100', '110', '125'] as const).map((value) => ({ value, label: `${value}%` }))} />
          </GroupRow>
          <GroupRow label="Rows" hint="Compact fits more lines of a table or a log on the screen">
            <Segmented label="Rows" value={p.density ?? 'comfortable'} onChange={(density) => set({ density })} options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} />
          </GroupRow>
          <GroupRow label="Reduce motion" hint="Nothing slides or fades, also where your system allows it">
            <Switch label="Reduce motion" on={p.motion === 'reduce'} onChange={(on) => set({ motion: on ? 'reduce' : null })} />
          </GroupRow>
        </Group>

        <Group title="Time">
          <GroupRow label="Time zone" hint={<>Now it is <Now /></>}>
            <ZonePicker value={p.timezone} onChange={(timezone) => set({ timezone })} />
          </GroupRow>
          <GroupRow label="Clock">
            <Segmented label="Clock" value={p.clock ?? '24h'} onChange={(clock) => set({ clock })} options={[{ value: '24h', label: '17:05' }, { value: '12h', label: '5:05 PM' }]} />
          </GroupRow>
          <GroupRow label="When something happened" hint="In tables and lists">
            <Segmented
              label="When something happened"
              value={p.times ?? 'relative'}
              onChange={(t) => set({ times: t === 'relative' ? null : t })}
              options={[{ value: 'relative', label: '3 min ago' }, { value: 'exact', label: <Now back={180_000} /> }]}
            />
          </GroupRow>
        </Group>

        <Group title="Pages">
          <GroupRow label="Start page" hint="What opens after you sign in">
            <StartPage value={p.home ?? '/overview'} onChange={(home) => set({ home: home === '/overview' ? null : home })} />
          </GroupRow>
          <GroupRow label="Time range" hint="For a page whose address names none. One that cannot go back that far keeps to its limit.">
            <Pop label="Time range" value={p.range ?? 'own'} onChange={(v) => set({ range: v === 'own' ? null : (v as Preset) })}>
              <SelectItem value="own">Each page’s own</SelectItem>
              {(Object.keys(PRESETS) as Preset[]).map((k) => <SelectItem key={k} value={k}>{PRESETS[k].label}</SelectItem>)}
            </Pop>
          </GroupRow>
          <GroupRow label="Refresh by itself" hint="How a new tab begins. What you choose on a page then holds for that tab.">
            <Pop label="Refresh by itself" value={String(p.live ?? 0)} onChange={(v) => set({ live: (Number(v) || null) as typeof p.live | null })}>
              <SelectItem value="0">Off</SelectItem>
              {LIVE_EVERY.map((s) => <SelectItem key={s} value={String(s)}>{s < 60 ? `Every ${s} seconds` : 'Every minute'}</SelectItem>)}
            </Pop>
          </GroupRow>
          <GroupRow
            label="Wrap long log lines"
            hint={<code className={cn('block font-mono text-xs leading-5', !p.wrap_logs && 'truncate')}>card declined for order o-9930: the bank answered insufficient_funds after 2 retries, the order is held and a mail is on its way</code>}
          >
            <Switch label="Wrap long log lines" on={!!p.wrap_logs} onChange={(wrap_logs) => set({ wrap_logs })} />
          </GroupRow>
        </Group>
      </div>
    </>
  )
}

/** A choice out of a list, as wide as the others below it. */
const Pop = ({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode }) => (
  <Select value={value} onValueChange={onChange}>
    <SelectTrigger className="w-64" aria-label={label}><SelectValue /></SelectTrigger>
    <SelectContent>{children}</SelectContent>
  </Select>
)

/** Any page of the sidebar, or one of the dashboards. */
function StartPage({ value, onChange }: { value: string; onChange: (path: string) => void }) {
  const { data } = useApi<{ dashboards: DashboardSummary[] }>('/v1/dashboards')
  const dashboards = (data?.dashboards ?? []).map((d) => ({ to: `/dashboards/${d.id}`, label: d.title }))
  const known = [...PAGES, ...dashboards].some((x) => x.to === value)
  return (
    <Pop label="Start page" value={value} onChange={onChange}>
      {AREAS.map((area) => (
        <SelectGroup key={area ?? ''}>
          {area && <SelectLabel>{area}</SelectLabel>}
          {PAGES.filter((x) => areaOf(x.to) === area).map((x) => <SelectItem key={x.to} value={x.to}>{x.label}</SelectItem>)}
        </SelectGroup>
      ))}
      <SelectGroup>
        <SelectLabel>Your dashboards</SelectLabel>
        {dashboards.map((d) => <SelectItem key={d.to} value={d.to}>{d.label}</SelectItem>)}
        {!known && <SelectItem value={value}>{data ? 'A dashboard that is gone' : 'A dashboard'}</SelectItem>}
      </SelectGroup>
    </Pop>
  )
}

const BROWSER = 'browser'
const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone
const ZONES = ['UTC', ...Intl.supportedValuesOf('timeZone').filter((z) => z !== 'UTC')]
const spaced = (zone: string) => zone.replaceAll('_', ' ')

/** Every time zone with the time there now, and first of all the one this browser is in. */
function ZonePicker({ value, onChange }: { value?: string; onChange: (zone: string | null) => void }) {
  const [open, setOpen] = useState(false)
  const own = `This browser’s, ${spaced(browserZone)}`
  const options = useMemo(() => {
    const one = (zone: string): Choice => ({ value: zone, label: spaced(zone), note: <There zone={zone} /> })
    // One saved in another browser may go by an older name here (Asia/Kathmandu, Asia/Katmandu).
    return [{ ...one(browserZone), value: BROWSER, label: own }, ...(value && !ZONES.includes(value) ? [one(value)] : []), ...ZONES.map(one)]
  }, [value, own])
  const shown = value ? spaced(value) : own
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger role="combobox" aria-label={`Time zone: ${shown}`} className={cn(FIELD, 'flex h-9 w-64 items-center justify-between gap-2 pr-2 pl-3 text-left')}>
        <span className="truncate">{shown}</span>
        <ChevronsUpDown className="size-3.5 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-1rem)] gap-0 p-1.5" onOpenAutoFocus={focusList}>
        <Choices value={value ?? BROWSER} options={options} find="Find a city or a zone" onPick={(z) => { onChange(z === BROWSER ? null : z); setOpen(false) }} />
      </PopoverContent>
    </Popover>
  )
}

/** What the clock says in a zone, and how far that is from UTC: 17:05 GMT+5:45. */
const There = ({ zone }: { zone: string }) => new Intl.DateTimeFormat(undefined, { timeZone: zone, hour: '2-digit', minute: '2-digit', ...hourOf(), timeZoneName: 'shortOffset' }).format(Date.now())

/** The time now, or as long ago as `back` says, the way the console shows it with these settings. */
function Now({ back = 0 }: { back?: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return <span className="num">{formatTime(now - back, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
}

// A picture of a theme has that theme's colours (index.css), whatever the page around it has.
const PAINT = {
  light: { page: '#ffffff', sheet: '#eceef1', ink: '#0c0e12', quiet: '#c9ced6' },
  dark: { page: '#17191c', sheet: '#2a2d32', ink: '#f2f3f5', quiet: '#4a4f58' },
}
/** The console in small: the grey sheet with the pages, and an open page with a state, a button, a chart and a list. */
function Picture({ theme, accent = 'ink', className }: { theme: 'light' | 'dark'; accent?: Accent; className?: string }) {
  const { page, sheet, ink, quiet } = PAINT[theme]
  const bar = (x: number, y: number, width: number, fill: string, height = 3) => <rect x={x} y={y} width={width} height={height} rx={height / 2} fill={fill} />
  return (
    <svg viewBox="0 0 104 66" className={cn('absolute inset-0 size-full', className)} aria-hidden>
      <rect width="104" height="66" fill={page} />
      <rect x="4" y="4" width="26" height="58" rx="4" fill={sheet} />
      {[10, 18, 24, 30, 36].map((y, i) => <g key={y}>{bar(8, y, [12, 16, 13, 17, 11][i]!, i ? quiet : ink)}</g>)}
      {bar(37, 9, 20, ink, 4)}
      <circle cx="62.5" cy="11" r="2" fill="#28c840" />
      {bar(84, 7, 14, ACCENTS[accent][theme === 'dark' ? 1 : 0], 8)}
      <path d="M37 35 45 31 53 33 61 24 69 28 77 26 85 30 98 21" fill="none" stroke={ink} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      <path d="M37 40.5H98M37 50.5H98" stroke={sheet} />
      {bar(37, 44, 18, quiet)}
      {bar(88, 44, 10, quiet)}
      {bar(37, 54, 24, quiet)}
      {bar(88, 54, 10, quiet)}
    </svg>
  )
}
