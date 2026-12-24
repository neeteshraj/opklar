// The console's map, and the grey sheet it is on: the project, the search, every page, and who is signed in.
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useRouterState } from '@tanstack/react-router'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Avatar } from '@/components/avatar'
import { ArrowLeft, BellRing, Bot, Braces, Broadcast, Bug, ChevronRight, ChevronsUpDown, CursorClick, Database, Filter, Fire, FlowArrow, FolderKanban, Funnel, Gauge, GitBranch, Globe, Heartbeat, type Icon, Inbox, KeyRound, LayoutGrid, LineChart, LogOut, MonitorPlay, Network, Plug, Repeat2, ScrollText, Search, Server, Settings, ShieldCheck, SidebarSimple, Siren, SlidersHorizontal, Target, Timer, UserRound, Users, Waypoints } from '@/components/icons'
import { Lamp, Tag } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { api } from '@/lib/api'
import { useSavePreferences } from '@/lib/preferences'
import { type Account, setProject, useCurrentProject } from '@/lib/session'
import { setTheme, useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

type Item = { to: string; label: string; icon: Icon }
type Area = { label: string; items: Item[] }

const OVERVIEW: Item = { to: '/overview', label: 'Overview', icon: LayoutGrid }
const AREAS: Area[] = [
  {
    label: 'Observe',
    items: [
      { to: '/services', label: 'Services', icon: Server },
      { to: '/traces', label: 'Traces', icon: Waypoints },
      { to: '/logs', label: 'Logs', icon: ScrollText },
      { to: '/metrics', label: 'Metrics', icon: LineChart },
      { to: '/exceptions', label: 'Exceptions', icon: Bug },
      { to: '/profiles', label: 'Profiles', icon: Fire },
      { to: '/llm', label: 'LLM calls', icon: Bot },
    ],
  },
  {
    label: 'Systems',
    items: [
      { to: '/service-map', label: 'Service map', icon: Network },
      { to: '/infrastructure', label: 'Infrastructure', icon: Database },
      { to: '/external', label: 'External APIs', icon: Globe },
      { to: '/deployments', label: 'Deployments', icon: GitBranch },
    ],
  },
  {
    label: 'Monitor',
    items: [
      { to: '/dashboards', label: 'Dashboards', icon: Gauge },
      { to: '/alerts', label: 'Alerts', icon: BellRing },
      { to: '/incidents', label: 'Incidents', icon: Siren },
      { to: '/oncall', label: 'On-call', icon: Users },
      { to: '/uptime', label: 'Uptime', icon: Heartbeat },
      { to: '/slos', label: 'SLOs', icon: Target },
    ],
  },
  {
    label: 'Product',
    items: [
      { to: '/replays', label: 'Replays', icon: MonitorPlay },
      { to: '/web-vitals', label: 'Web vitals', icon: Timer },
      { to: '/events', label: 'Events', icon: CursorClick },
      { to: '/funnels', label: 'Funnels', icon: Funnel },
      { to: '/retention', label: 'Retention', icon: Repeat2 },
      { to: '/people', label: 'People', icon: UserRound },
    ],
  },
  {
    label: 'Pipeline',
    items: [
      { to: '/live', label: 'Event stream', icon: Broadcast },
      { to: '/pipelines', label: 'Log pipelines', icon: Filter },
      { to: '/dead-letters', label: 'Dead letters', icon: Inbox },
      { to: '/usage', label: 'Usage', icon: FlowArrow },
    ],
  },
]
export const PAGES = [OVERVIEW, ...AREAS.flatMap((a) => a.items)]

export type SettingsSection = 'overview' | 'connect' | 'keys' | 'members' | 'roles' | 'sourcemaps' | 'secrets' | 'report' | 'setup' | 'history' | 'audit' | 'retention' | 'security' | 'provisioning' | 'account' | 'projects'
/** The settings, which take the place of the pages on the sheet while one is in them. */
export const SETTINGS: { label: string; items: { id: SettingsSection; label: string; icon: Icon }[] }[] = [
  {
    label: 'This project',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutGrid },
      { id: 'connect', label: 'Connect data', icon: Plug },
      { id: 'keys', label: 'API keys', icon: KeyRound },
      { id: 'members', label: 'Members', icon: Users },
      { id: 'roles', label: 'Roles and access', icon: ShieldCheck },
      { id: 'sourcemaps', label: 'Source maps', icon: Braces },
      { id: 'secrets', label: 'Secrets', icon: KeyRound },
      { id: 'report', label: 'Weekly report', icon: Inbox },
      { id: 'setup', label: 'Setup as a file', icon: Braces },
      { id: 'history', label: 'Setup history', icon: ScrollText },
      { id: 'audit', label: 'Audit log', icon: ScrollText },
    ],
  },
  {
    label: 'This server',
    items: [
      { id: 'retention', label: 'Data retention', icon: Database },
      { id: 'security', label: 'Security', icon: ShieldCheck },
      { id: 'provisioning', label: 'Provisioning', icon: Users },
    ],
  },
  {
    label: 'You',
    items: [
      { id: 'account', label: 'Account', icon: UserRound },
      { id: 'projects', label: 'Your projects', icon: FolderKanban },
    ],
  },
]

/** The page of the map a path belongs to: /services/checkout is under Services, a datastore under the service map. */
export function placeOf(path: string) {
  const within = path.startsWith('/datastores/') ? '/service-map' : path
  const item = PAGES.find((i) => within === i.to || within.startsWith(`${i.to}/`))
  return item ? { item, area: AREAS.find((a) => a.items.includes(item)), exact: path === item.to } : null
}

// Where the settings were opened from, to go back there.
let before = '/overview'

// The groups that are folded; at first the two that most people open least.
const FOLDED = 'opklar.nav.folded'
const readFolded = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(FOLDED) ?? '["Product","Pipeline"]')
  } catch {
    return []
  }
}

export function Sidebar({ account, firing, onSearch, onHide, onNavigate }: { account: Account; firing: number; onSearch: () => void; onHide: () => void; onNavigate?: () => void }) {
  const { pathname: path, searchStr, search } = useRouterState({ select: (r) => r.location })
  const here = placeOf(path)
  const inSettings = path === '/settings' || path === '/preferences'
  useEffect(() => {
    if (!inSettings) before = path + searchStr
  }, [inSettings, path, searchStr])
  const [folded, setFolded] = useState(readFolded)
  const fold = (label: string) => {
    const next = folded.includes(label) ? folded.filter((l) => l !== label) : [...folded, label]
    localStorage.setItem(FOLDED, JSON.stringify(next))
    setFolded(next)
  }
  // Opening a page of a folded group unfolds it, for as long as this window is open.
  const area = here?.area?.label
  useEffect(() => {
    if (area) setFolded((f) => f.filter((l) => l !== area))
  }, [area])
  // The row of the open page is in sight, however short the window. (In braces: newer browsers answer a promise, which an effect must not return.)
  const sheet = useRef<HTMLDivElement>(null)
  const section = (search as { section?: SettingsSection }).section ?? 'overview'
  const shown = !area || !folded.includes(area)
  useEffect(() => {
    sheet.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
  }, [path, section, shown])
  const mac = /Mac|iPhone|iPad/.test(navigator.platform)

  const alerts = firing > 0 && (
    <span className="num ml-auto flex items-center gap-1.5 text-xs font-semibold text-error" aria-label={`${firing} alert${firing === 1 ? '' : 's'} firing`}>
      <Lamp tone="red" />
      {firing}
    </span>
  )
  const row = (item: Item, on = here?.item === item, section?: SettingsSection) => (
    <Link
      key={section ?? item.to}
      to={item.to}
      search={section && { section }}
      onClick={onNavigate}
      aria-current={on ? 'page' : undefined}
      className={cn('flex h-[27px] shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-sm hover:bg-foreground/5', on && 'bg-raised font-medium shadow-chosen hover:bg-raised')}
    >
      <item.icon className={on ? undefined : 'text-muted-foreground'} />
      <span className="truncate">{item.label}</span>
      {item.to === '/alerts' && alerts}
    </Link>
  )
  return (
    <div ref={sheet} className="flex size-full flex-col rounded-xl bg-side p-2 shadow-hairline">
      <div className="flex h-9 shrink-0 items-center gap-0.5">
        <Link to="/" onClick={onNavigate} aria-label="Opklar, start page" className="grid size-9 shrink-0 place-items-center rounded-lg hover:bg-foreground/5"><Logo /></Link>
        <ProjectMenu account={account} />
        <Button variant="ghost" size="icon-sm" className="ml-auto text-muted-foreground hover:bg-foreground/5" aria-label="Hide the sidebar" onClick={onHide}><SidebarSimple /></Button>
      </div>
      <button type="button" onClick={onSearch} className="mt-2 flex h-8 shrink-0 items-center gap-2.5 rounded-lg bg-foreground/6 px-2.5 text-sm text-muted-foreground transition-colors hover:bg-foreground/10">
        <Search />
        Search
        <kbd className="ml-auto font-sans text-xs text-muted-foreground">{mac ? '⌘K' : 'Ctrl K'}</kbd>
      </button>
      {inSettings ? <SettingsNav path={path} section={section} row={row} onNavigate={onNavigate} /> : (
      <nav aria-label="Main" className={LIST}>
        {row(OVERVIEW)}
        {AREAS.map((a) => {
          const open = !folded.includes(a.label)
          return (
            <div key={a.label} className="grid shrink-0">
              <button type="button" aria-expanded={open} onClick={() => fold(a.label)} className="group flex h-[22px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground">
                {a.label}
                <ChevronRight className={cn('size-3 transition-transform duration-150', open && 'rotate-90 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100')} />
                {!open && a.label === 'Monitor' && alerts}
              </button>
              {open && a.items.map((i) => row(i))}
            </div>
          )
        })}
      </nav>
      )}
      <div className="flex shrink-0 items-center gap-1 border-t border-foreground/10 pt-2">
        <UserMenu account={account} onNavigate={onNavigate} />
        <Link to="/settings" onClick={onNavigate} aria-label="Settings" className={cn('ml-auto grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/5 hover:text-foreground', inSettings && 'bg-raised text-foreground shadow-chosen hover:bg-raised')}>
          <Settings className="size-[18px]" />
        </Link>
      </div>
    </div>
  )
}

const LIST = 'scrollbar-thin -mx-2 mt-3 flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-2 pt-px pb-2'

/** The settings in the place of the pages, and the way back to where one was. */
function SettingsNav({ path, section, row, onNavigate }: { path: string; section: SettingsSection; row: (item: Item, on: boolean, section?: SettingsSection) => ReactNode; onNavigate?: () => void }) {
  // The project of Opklar's own telemetry has no team of its own.
  const self = useCurrentProject()?.kind === 'self'
  const navigate = useNavigate()
  return (
    <nav aria-label="Settings" className={LIST}>
      <button type="button" onClick={() => (navigate({ href: before }), onNavigate?.())} className="flex h-[27px] shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium hover:bg-foreground/5"><ArrowLeft />Back to the pages</button>
      {SETTINGS.map((g) => (
        <div key={g.label} className="grid shrink-0">
          <h2 className="flex h-[22px] items-center px-2.5 text-xs font-medium text-muted-foreground">{g.label}</h2>
          {g.items.filter((i) => !(self && (i.id === 'members' || i.id === 'roles'))).map((i) => row({ ...i, to: '/settings' }, path === '/settings' && section === i.id, i.id))}
          {g.label === 'You' && row({ to: '/preferences', label: 'Preferences', icon: SlidersHorizontal }, path === '/preferences')}
        </div>
      ))}
    </nav>
  )
}

/** The project in use, and the others to switch to; its settings and keys. */
function ProjectMenu({ account }: { account: Account }) {
  const current = useCurrentProject()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const switchTo = (id: string) => {
    setProject(id)
    // Every cached answer belongs to the old project.
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'account' })
  }
  const readOnly = current?.scopes?.length === 0
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex h-9 min-w-0 items-center gap-1.5 rounded-lg px-1.5 text-left hover:bg-foreground/5 aria-expanded:bg-foreground/5">
        <span className="truncate font-semibold tracking-[-0.01em]">{current?.name ?? 'No project'}</span>
        {readOnly && <Tag tone="amber">read only</Tag>}
        <ChevronsUpDown className="size-3.5 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>Projects</DropdownMenuLabel>
        {account.projects.map((p) => (
          <DropdownMenuCheckboxItem key={p.id} checked={current?.id === p.id} onSelect={() => switchTo(p.id)}>
            <span className="flex-1 truncate">{p.name}</span>
            {p.kind === 'self' && <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><Lamp tone="green" />live</span>}
            {p.scopes?.length === 0 && <span className="text-xs text-muted-foreground">read only</span>}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate({ to: '/settings' })}>
          <Settings />
          Project settings and API keys
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Who is signed in: preferences, theme, sign out. */
function UserMenu({ account, onNavigate }: { account: Account; onNavigate?: () => void }) {
  const { choice } = useTheme()
  const savePreferences = useSavePreferences()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [leaving, setLeaving] = useState(false)
  const signOut = async () => {
    setLeaving(false)
    await api('/v1/auth/signout', {}, { method: 'POST' }).catch(() => {})
    setProject(null)
    // Signed out first, while the console still watches the account; then everything else is forgotten.
    // (Clearing first removed the very query the console watches, and it kept showing the old account.)
    queryClient.setQueryData(['account'], null)
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'account' })
    navigate({ to: '/sign-in', search: {}, replace: true })
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger aria-label={`Account: ${account.user.name}`} className="flex h-9 min-w-0 flex-1 items-center gap-2.5 rounded-lg pr-2.5 pl-1.5 text-left hover:bg-foreground/5 aria-expanded:bg-foreground/5">
          <Avatar user={account.user} className="size-6 text-xs" />
          <span className="truncate text-sm font-medium">{account.user.name}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="top" className="w-60">
          <DropdownMenuLabel className="truncate">{account.user.email}</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => (navigate({ to: '/preferences' }), onNavigate?.())}>
            <SlidersHorizontal />
            Your preferences
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Theme</DropdownMenuLabel>
          {([['light', 'Light'], ['dark', 'Dark'], ['system', 'As the system']] as const).map(([value, label]) => (
            <DropdownMenuCheckboxItem
              key={value}
              checked={choice === value}
              onSelect={() => {
                setTheme(value)
                savePreferences({ theme: value }).catch(() => {})
              }}
            >
              {label}
            </DropdownMenuCheckboxItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setLeaving(true)}>
            <LogOut />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={leaving} onOpenChange={setLeaving}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Sign out?</DialogTitle>
            <DialogDescription>This browser's session ends; sign in again to come back. Your other devices stay signed in.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLeaving(false)}>Cancel</Button>
            <Button onClick={signOut}>Sign out</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** The mark: a window's three lights, placed as the sign for "because" (public/icon.svg; its source is docs/brand/mark.svg). */
export function Logo({ className }: { className?: string }) {
  return <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" aria-hidden className={cn('size-5 shrink-0', className)} />
}
