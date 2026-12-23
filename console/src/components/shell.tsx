import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router'
import { Activity, AlertTriangle, Bot, Users, UserRound, Globe, GitBranch, Ship, Gauge, BellRing, Bug, Check, ChevronsUpDown, FolderKanban, Settings, Filter, Inbox, LayoutDashboard, LayoutGrid, LineChart, LogOut, type LucideIcon, Monitor, Moon, Network, Play, Repeat2, Rows3, ScrollText, Server, SlidersHorizontal, Sun, Target, Waypoints, Zap } from '@/components/icons'
import { type ReactNode, useEffect, useState } from 'react'
import { CommandPalette, PaletteButton } from '@/components/palette'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { SignIn } from '@/components/sign-in'
import { TwoFactor } from '@/components/two-factor'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { type AlertRule, api, useApi, whenSignedOut } from '@/lib/api'
import { type Account, clearInvite, confirming, pendingInvite, setProject, useAccount, useCurrentProject } from '@/lib/session'
import { useApplyPreferences, useSavePreferences } from '@/lib/preferences'
import { setTheme, useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

type Item = { to: string; label: string; icon: LucideIcon }
type Area = { label: string; items: Item[] }

// The console's map: a handful of areas along the top, each with its pages as tabs beneath.
const AREAS: Area[] = [
  {
    label: 'Observe',
    items: [
      { to: '/overview', label: 'Overview', icon: LayoutGrid },
      { to: '/services', label: 'Services', icon: Server },
      { to: '/traces', label: 'Traces', icon: Waypoints },
      { to: '/logs', label: 'Logs', icon: ScrollText },
      { to: '/metrics', label: 'Metrics', icon: LineChart },
      { to: '/exceptions', label: 'Exceptions', icon: Bug },
      { to: '/profiles', label: 'Profiles', icon: Zap },
      { to: '/web-vitals', label: 'Web vitals', icon: Gauge },
      { to: '/llm', label: 'LLM', icon: Bot },
    ],
  },
  {
    label: 'Systems',
    items: [
      { to: '/service-map', label: 'Service map', icon: Network },
      { to: '/infrastructure', label: 'Infrastructure', icon: Ship },
      { to: '/external', label: 'External APIs', icon: Globe },
      { to: '/deployments', label: 'Deployments', icon: GitBranch },
    ],
  },
  {
    label: 'Monitor',
    items: [
      { to: '/dashboards', label: 'Dashboards', icon: LayoutDashboard },
      { to: '/alerts', label: 'Alerts', icon: BellRing },
      { to: '/incidents', label: 'Incidents', icon: AlertTriangle },
      { to: '/oncall', label: 'On-call', icon: Users },
      { to: '/uptime', label: 'Uptime', icon: Globe },
      { to: '/slos', label: 'SLOs', icon: Target },
    ],
  },
  {
    label: 'Product',
    items: [
      { to: '/events', label: 'Events', icon: Zap },
      { to: '/funnels', label: 'Funnels', icon: Filter },
      { to: '/retention', label: 'Retention', icon: Repeat2 },
      { to: '/people', label: 'People', icon: UserRound },
      { to: '/replays', label: 'Replays', icon: Play },
    ],
  },
  {
    label: 'Pipeline',
    items: [
      { to: '/live', label: 'Event stream', icon: Activity },
      { to: '/pipelines', label: 'Log pipelines', icon: Filter },
      { to: '/dead-letters', label: 'Dead letters', icon: Inbox },
      { to: '/usage', label: 'Usage', icon: Gauge },
    ],
  },
]

/** The area a path belongs to, and the page within it: /services/checkout is in Observe, under Services. */
function placeOf(path: string) {
  for (const area of AREAS) {
    const item = area.items.find((i) => path === i.to || path.startsWith(`${i.to}/`))
    if (item) return { area, item, exact: path === item.to }
  }
  return null
}

/** Where to go after signing in: a page of the console only, never another site. */
export function safeNext(next: unknown) {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') && !next.includes('\\') && !next.startsWith('/sign-in') ? next : null
}

export function Shell() {
  const account = useAccount()
  const config = useQuery({ queryKey: ['auth-config'], queryFn: () => api<{ require_2fa?: boolean }>('/v1/auth/config'), staleTime: 60_000, enabled: !!account.data })
  const location = useRouterState({ select: (r) => r.location })
  useApplyPreferences()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  // Any request that finds the session gone sends the console back to sign-in.
  useEffect(() => whenSignedOut(() => queryClient.setQueryData(['account'], null)), [queryClient])
  // Opened an email confirmation link: confirmed whether or not this browser is signed in.
  useEffect(() => {
    void confirming.then((err) => {
      if (err === null) toast.success('Your email address is confirmed')
      else if (err) toast.error(err.message)
    })
  }, [])
  // Signed out (by choice, or the session ended): the address says so, and remembers the page to come back to.
  const signedOut = !account.isLoading && !account.data
  useEffect(() => {
    if (!signedOut || location.pathname === '/sign-in') return
    const here = `${location.pathname}${location.searchStr}`
    navigate({ to: '/sign-in', search: { next: location.pathname === '/' ? undefined : here }, replace: true })
  }, [signedOut, location.pathname, location.searchStr, navigate])
  if (account.isLoading) return <div className="grid min-h-svh place-items-center"><Logo className="size-8 animate-pulse" /></div>
  if (!account.data)
    return (
      <SignIn
        onDone={async (welcome) => {
          const next = welcome ? '/welcome' : safeNext((location.search as { next?: unknown }).next)
          // In the address before the account loads: /sign-in's own redirect reads it there, and may run last.
          if (welcome) await navigate({ to: '/sign-in', search: { next: '/welcome' }, replace: true })
          queryClient.clear()
          await account.refetch()
          if (next) navigate({ href: next, replace: true })
          else navigate({ to: '/', replace: true })
        }}
      />
    )
  // The server requires two-factor sign-in and this account has none yet: setting it up is all that is open.
  if (config.data?.require_2fa && !account.data.user.two_factor)
    return (
      <main className="grid min-h-svh place-items-center bg-background px-6 py-10">
        <div className="grid w-full max-w-3xl gap-5">
          <div className="flex items-center gap-2.5">
            <Logo className="size-7" />
            <span className="text-[16px] font-semibold tracking-[-0.02em]">Opklar</span>
            <button
              type="button"
              className="ml-auto text-[12.5px] text-muted-foreground hover:text-foreground"
              onClick={async () => {
                await api('/v1/auth/signout', {}, { method: 'POST' }).catch(() => {})
                queryClient.setQueryData(['account'], null)
              }}
            >
              Sign out
            </button>
          </div>
          <div className="grid gap-1.5">
            <h1 className="text-[26px] font-semibold tracking-[-0.03em]">Set up two-factor sign-in</h1>
            <p className="text-[13.5px] text-muted-foreground">This server asks everyone for a code from an authenticator app as well as their password. Set it up once, then the console opens.</p>
          </div>
          <TwoFactor required />
        </div>
      </main>
    )
  return <SignedIn account={account.data} />
}

function SignedIn({ account }: { account: Account }) {
  const queryClient = useQueryClient()
  // Opened an invitation link while signed in (or just signed in with one): join, and switch to it.
  useEffect(() => {
    const invite = pendingInvite()
    if (!invite) return
    clearInvite()
    api<{ project: { id: string; name: string } }>('/v1/auth/invites/accept', {}, { method: 'POST', body: { invite } }).then(
      async ({ project }) => {
        setProject(project.id)
        await queryClient.invalidateQueries({ queryKey: ['account'] })
        toast.success(`You joined ${project.name}`)
      },
      (err: Error) => toast.error(err.message),
    )
  }, [queryClient])
  // Rules firing now, counted beside Alerts wherever you are.
  const { data: alerts } = useApi<{ rules: AlertRule[] }>('/v1/alerts', {}, { refetchInterval: 30_000 })
  const firing = alerts?.rules.filter((r) => r.enabled && r.state?.state === 'firing').length ?? 0
  const [palette, setPalette] = useState(false)
  const path = useRouterState({ select: (r) => r.location.pathname })
  const here = placeOf(path)
  // The getting-started journey has the screen to itself.
  if (path === '/welcome') return <main className="h-svh overflow-y-auto"><Outlet /></main>
  return (
    <div className="flex h-svh flex-col overflow-hidden">
      <header className="relative z-30 flex h-11 shrink-0 items-center gap-1 border-b bg-chrome px-3">
        <Link to="/" className="mr-1 flex h-8 items-center gap-2 rounded-md px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Opklar, start page">
          <Logo />
          <span className="text-[14px] font-semibold tracking-[-0.02em]">Opklar</span>
        </Link>
        <span className="mx-1 h-5 w-px bg-border" aria-hidden />
        <ProjectMenu account={account} />
        <nav aria-label="Areas" className="ml-2 flex h-full items-stretch">
          {AREAS.map((area) => {
            const active = here?.area === area
            return (
              <Link
                key={area.label}
                to={area.items[0]!.to}
                aria-current={active ? 'true' : undefined}
                className={cn(
                  'relative flex items-center px-3 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground',
                  active && 'text-foreground after:absolute after:inset-x-3 after:bottom-[-1px] after:h-[2px] after:bg-foreground',
                )}
              >
                {area.label}
                {area.label === 'Monitor' && firing > 0 && (
                  <span className="num ml-1.5 rounded-full bg-error/15 px-1.5 text-[10.5px] leading-4 font-medium text-error" aria-label={`${firing} alerts firing`}>
                    {firing}
                  </span>
                )}
              </Link>
            )
          })}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <PaletteButton onClick={() => setPalette(true)} />
          <UserMenu account={account} />
        </div>
        <CommandPalette pages={AREAS.flatMap((a) => a.items)} open={palette} onOpenChange={setPalette} />
      </header>
      {account.user.verified === false && <ConfirmEmail email={account.user.email} />}
      <main className="scrollbar-thin min-w-0 flex-1 overflow-y-auto">
        <Outlet />
      </main>
    </div>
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
      <DropdownMenuTrigger className="flex h-8 max-w-[260px] items-center gap-2 rounded-md px-2 text-left text-[13px] outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring">
        <span className="truncate font-medium">{current?.name ?? 'No project'}</span>
        {readOnly && <span className="shrink-0 rounded-[3px] border border-warn/40 px-1 text-[10.5px] text-warn">read only</span>}
        <ChevronsUpDown className="size-3.5 shrink-0 text-faint" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="text-[11px] font-medium text-faint uppercase">Projects</DropdownMenuLabel>
        {account.projects.map((p) => (
          <DropdownMenuItem key={p.id} className="text-[12.5px]" onSelect={() => switchTo(p.id)}>
            <FolderKanban />
            <span className="flex-1 truncate">{p.name}</span>
            {p.kind === 'self' && <span className="rounded-[3px] bg-ok/15 px-1 text-[10px] font-medium text-ok">live</span>}
            {p.scopes?.length === 0 && <span className="text-[11px] text-faint">read only</span>}
            {current?.id === p.id && <Check className="text-primary" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-[12.5px]" onSelect={() => navigate({ to: '/settings' })}>
          <Settings />
          Project settings and API keys
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Who is signed in: preferences, theme, sign out. */
function UserMenu({ account }: { account: Account }) {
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
      <DropdownMenuTrigger aria-label={`Account: ${account.user.name}`} className="rounded-full outline-none ring-offset-2 ring-offset-background focus-visible:ring-2 focus-visible:ring-ring">
        <Avatar user={account.user} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <div className="px-2 py-1.5">
          <div className="truncate text-[12.5px] font-medium">{account.user.name}</div>
          <div className="truncate text-[11.5px] text-faint">{account.user.email}</div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-[12.5px]" onSelect={() => navigate({ to: '/preferences' })}>
          <SlidersHorizontal />
          Your preferences
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {([['light', Sun, 'Light'], ['dark', Moon, 'Dark'], ['system', Monitor, 'System']] as const).map(([value, Icon, label]) => (
          <DropdownMenuItem key={value} className="text-[12.5px]" onSelect={() => {
            setTheme(value)
            savePreferences({ theme: value }).catch(() => {})
          }}>
            <Icon />
            {label}
            {choice === value && <span className="ml-auto text-faint">✓</span>}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-[12.5px]" onSelect={() => setLeaving(true)}>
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
          <Button variant="outline" size="sm" onClick={() => setLeaving(false)}>
            Cancel
          </Button>
          <Button size="sm" onClick={signOut}>
            Sign out
          </Button>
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

/**
 * The second row under the areas: on an area's own pages, their tabs; deeper in (one service, one trace), the
 * page it belongs to and this one's title. The page's controls sit on the right.
 */
export function PageBar({ title, children, back }: { title: ReactNode; children?: ReactNode; back?: ReactNode }) {
  const path = useRouterState({ select: (r) => r.location.pathname })
  const here = placeOf(path)
  return (
    <div className="sticky top-0 z-20 flex h-10 items-center gap-3 border-b bg-background/90 px-4 backdrop-blur-md">
      {here?.exact ? (
        <>
          <h1 className="sr-only">{title}</h1>
          <nav aria-label={here.area.label} className="-mb-px flex h-full items-stretch gap-1">
            {here.area.items.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="relative flex items-center gap-1.5 px-2 text-[12.5px] text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground data-[status=active]:text-foreground data-[status=active]:after:absolute data-[status=active]:after:inset-x-2 data-[status=active]:after:bottom-0 data-[status=active]:after:h-[2px] data-[status=active]:after:bg-primary"
              >
                <item.icon className="size-3.5 text-faint" />
                {item.label}
              </Link>
            ))}
          </nav>
        </>
      ) : (
        <div className="flex min-w-0 items-center gap-2 text-[13px]">
          {back}
          {here && (
            <>
              <Link to={here.item.to} className="shrink-0 text-muted-foreground hover:text-foreground">
                {here.item.label}
              </Link>
              <span className="text-faint" aria-hidden>/</span>
            </>
          )}
          <h1 className="min-w-0 truncate font-medium">{title}</h1>
        </div>
      )}
      <div className="ml-auto flex items-center gap-2">{children}</div>
    </div>
  )
}

export const Icons = { Rows3 }

/** Until the address is confirmed: where the link went, and a way to send another. */
function ConfirmEmail({ email }: { email: string }) {
  const [sending, setSending] = useState(false)
  const resend = () => {
    setSending(true)
    api('/v1/auth/verify/resend', {}, { method: 'POST' })
      .then(() => toast.success(`Sent a new link to ${email}`), (err: Error) => toast.error(err.message))
      .finally(() => setSending(false))
  }
  return (
    <div role="status" className="flex items-center gap-3 border-b bg-warn/10 px-6 py-2 text-[13px]">
      <span className="size-1.5 shrink-0 rounded-full bg-warn" aria-hidden />
      <span className="text-muted-foreground">
        <span className="text-foreground">{email}</span> is not confirmed yet, so you cannot invite people. Open the link we emailed you.
      </span>
      <button type="button" onClick={resend} disabled={sending} className="ml-auto shrink-0 font-medium text-primary hover:underline disabled:opacity-50">
        {sending ? 'Sending…' : 'Send a new link'}
      </button>
    </div>
  )
}
