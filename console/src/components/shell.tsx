import { useQueryClient } from '@tanstack/react-query'
import { Link, Outlet, useNavigate } from '@tanstack/react-router'
import { Activity, Globe, Ship, Gauge, BellRing, Bug, Check, ChevronsUpDown, FolderKanban, Settings, Filter, Inbox, LayoutDashboard, LayoutGrid, LineChart, LogOut, type LucideIcon, Monitor, Moon, Network, Repeat2, Rows3, ScrollText, Server, SlidersHorizontal, Sun, Target, Waypoints, Zap } from '@/components/icons'
import { type ReactNode, useEffect, useState } from 'react'
import { CommandPalette, PaletteButton } from '@/components/palette'
import { toast } from 'sonner'
import { SignIn } from '@/components/sign-in'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { type AlertRule, api, useApi, whenSignedOut } from '@/lib/api'
import { type Account, clearInvite, confirming, pendingInvite, setProject, useAccount, useCurrentProject } from '@/lib/session'
import { useApplyPreferences, useSavePreferences } from '@/lib/preferences'
import { setTheme, useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

type Item = { to: string; label: string; icon: LucideIcon; count?: number }
const SECTIONS: { label: string; items: Item[] }[] = [
  {
    label: 'Observe',
    items: [
      { to: '/overview', label: 'Overview', icon: LayoutGrid },
      { to: '/services', label: 'Services', icon: Server },
      { to: '/traces', label: 'Traces', icon: Waypoints },
      { to: '/logs', label: 'Logs', icon: ScrollText },
      { to: '/exceptions', label: 'Exceptions', icon: Bug },
      { to: '/metrics', label: 'Metrics', icon: LineChart },
      { to: '/dashboards', label: 'Dashboards', icon: LayoutDashboard },
      { to: '/alerts', label: 'Alerts', icon: BellRing },
      { to: '/slos', label: 'SLOs', icon: Target },
      { to: '/service-map', label: 'Service map', icon: Network },
      { to: '/external', label: 'External APIs', icon: Globe },
      { to: '/infrastructure', label: 'Infrastructure', icon: Ship },
    ],
  },
  {
    label: 'Product',
    items: [
      { to: '/events', label: 'Events', icon: Zap },
      { to: '/funnels', label: 'Funnels', icon: Filter },
      { to: '/retention', label: 'Retention', icon: Repeat2 },
    ],
  },
  {
    label: 'Pipeline',
    items: [
      { to: '/live', label: 'Event stream', icon: Activity },
      { to: '/dead-letters', label: 'Dead letters', icon: Inbox },
      { to: '/usage', label: 'Usage', icon: Gauge },
    ],
  },
]

export function Shell() {
  const account = useAccount()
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
  if (account.isLoading) return <div className="grid min-h-svh place-items-center"><Logo className="size-8 animate-pulse" /></div>
  if (!account.data)
    return (
      <SignIn
        onDone={async (welcome) => {
          queryClient.clear()
          await account.refetch()
          if (welcome) navigate({ to: '/settings', search: { welcome: true } })
        }}
      />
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
  return (
    <div className="flex h-svh overflow-hidden">
      <nav aria-label="Main" className="flex w-[212px] shrink-0 flex-col border-r bg-sidebar">
        <Link to="/overview" className="flex h-12 items-center gap-2.5 border-b px-4 outline-none focus-visible:bg-sidebar-accent">
          <Logo />
          <span className="text-[14px] font-semibold tracking-[-0.01em]">Oriel</span>
        </Link>
        <div className="px-2 pt-3">
          <PaletteButton onClick={() => setPalette(true)} />
        </div>
        <CommandPalette pages={SECTIONS.flatMap((s) => s.items)} open={palette} onOpenChange={setPalette} />
        <div className="scrollbar-thin flex-1 overflow-y-auto px-2 py-3">
          {SECTIONS.map((section) => (
            <div key={section.label} className="mb-4">
              <div className="px-2 pb-1.5 text-[10.5px] font-medium tracking-[0.06em] text-faint uppercase">{section.label}</div>
              {section.items.map((item) => (
                <NavItem key={item.to} item={item.to === '/alerts' ? { ...item, count: firing } : item} />
              ))}
            </div>
          ))}
        </div>
        <div className="border-t p-2">
          <AccountMenu account={account} />
        </div>
      </nav>
      <main className="scrollbar-thin min-w-0 flex-1 overflow-y-auto">
        {account.user.verified === false && <ConfirmEmail email={account.user.email} />}
        <Outlet />
      </main>
    </div>
  )
}

function NavItem({ item }: { item: Item }) {
  // Link marks itself data-status="active" on its route and the routes below it.
  return (
    <Link
      to={item.to}
      className="group flex h-7 items-center gap-2.5 rounded-[4px] px-2 text-[13px] text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:bg-sidebar-accent data-[status=active]:bg-sidebar-accent data-[status=active]:text-foreground"
    >
      <item.icon className="size-[15px] shrink-0 text-faint group-data-[status=active]:text-primary" />
      {item.label}
      {!!item.count && (
        <span className="num ml-auto rounded-[3px] bg-error/15 px-1.5 text-[11px] leading-[18px] font-medium text-error" aria-label={`${item.count} firing`}>
          {item.count}
        </span>
      )}
    </Link>
  )
}

function AccountMenu({ account }: { account: Account }) {
  const { choice } = useTheme()
  const savePreferences = useSavePreferences()
  const current = useCurrentProject()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const switchTo = (id: string) => {
    setProject(id)
    // Every cached answer belongs to the old project.
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'account' })
  }
  const [leaving, setLeaving] = useState(false)
  const signOut = async () => {
    setLeaving(false)
    await api('/v1/auth/signout', {}, { method: 'POST' }).catch(() => {})
    setProject(null)
    queryClient.clear()
    queryClient.setQueryData(['account'], null)
  }
  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger className="flex h-10 w-full items-center gap-2.5 rounded-[4px] px-2 text-left outline-none hover:bg-sidebar-accent focus-visible:bg-sidebar-accent">
        <span className="grid size-6 shrink-0 place-items-center rounded-[4px] bg-primary/15 text-[11px] font-semibold text-primary uppercase">{account.user.name[0]}</span>
        <span className="grid min-w-0 flex-1 leading-tight">
          <span className="truncate text-[12.5px] text-foreground">{current?.name ?? 'No project'}</span>
          <span className="truncate text-[11px] text-faint">
            {current?.scopes?.length === 0 && <span className="text-warn">Read only · </span>}
            {account.user.email}
          </span>
        </span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-faint" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-60">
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
          Settings and API keys
        </DropdownMenuItem>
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

/** Oriel's mark (public/icon.svg; its source is docs/brand/oriel-mark.svg). */
export function Logo({ className }: { className?: string }) {
  return <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" aria-hidden className={cn('size-5 shrink-0', className)} />
}

/** The bar at the top of every page: title on the left, controls on the right. */
export function PageBar({ title, children, back }: { title: ReactNode; children?: ReactNode; back?: ReactNode }) {
  return (
    <div className="sticky top-0 z-20 flex h-12 items-center gap-3 border-b bg-background/95 px-4 backdrop-blur">
      {back}
      <h1 className="min-w-0 truncate text-[14px] font-medium">{title}</h1>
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
