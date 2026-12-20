import { Link, Outlet } from '@tanstack/react-router'
import { Activity, Beaker, BellRing, Bug, Filter, Inbox, LayoutDashboard, LineChart, LogOut, type LucideIcon, Monitor, Moon, Network, Repeat2, Rows3, ScrollText, Server, Sun, Waypoints, Zap } from 'lucide-react'
import type { ReactNode } from 'react'
import { SignIn } from '@/components/sign-in'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { type AlertRule, type Experiment, useApi } from '@/lib/api'
import { setKey, useKey } from '@/lib/key'
import { setTheme, useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

type Item = { to: string; label: string; icon: LucideIcon; count?: number }
const SECTIONS: { label: string; items: Item[] }[] = [
  {
    label: 'Observe',
    items: [
      { to: '/services', label: 'Services', icon: Server },
      { to: '/traces', label: 'Traces', icon: Waypoints },
      { to: '/logs', label: 'Logs', icon: ScrollText },
      { to: '/exceptions', label: 'Exceptions', icon: Bug },
      { to: '/metrics', label: 'Metrics', icon: LineChart },
      { to: '/dashboards', label: 'Dashboards', icon: LayoutDashboard },
      { to: '/alerts', label: 'Alerts', icon: BellRing },
      { to: '/service-map', label: 'Service map', icon: Network },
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
    ],
  },
]

export function Shell() {
  const key = useKey()
  if (!key) return <SignIn />
  return <SignedIn />
}

function SignedIn() {
  const { data: me } = useApi<{ project_id: string }>('/v1/whoami')
  // Experiments are an optional module: listed only for projects that run them.
  const { data: experiments } = useApi<{ experiments: Experiment[] }>('/v1/experiments', {}, { staleTime: 60_000 })
  const sections = experiments?.experiments.length
    ? SECTIONS.map((s) => (s.label === 'Product' ? { ...s, items: [...s.items, { to: '/experiments', label: 'Experiments', icon: Beaker }] } : s))
    : SECTIONS
  // Rules firing now, counted beside Alerts wherever you are.
  const { data: alerts } = useApi<{ rules: AlertRule[] }>('/v1/alerts', {}, { refetchInterval: 30_000 })
  const firing = alerts?.rules.filter((r) => r.enabled && r.state?.state === 'firing').length ?? 0
  return (
    <div className="flex h-svh overflow-hidden">
      <nav aria-label="Main" className="flex w-[212px] shrink-0 flex-col border-r bg-sidebar">
        <Link to="/services" className="flex h-12 items-center gap-2.5 border-b px-4 outline-none focus-visible:bg-sidebar-accent">
          <Logo />
          <span className="text-[14px] font-semibold tracking-[-0.01em]">Oriel</span>
        </Link>
        <div className="scrollbar-thin flex-1 overflow-y-auto px-2 py-3">
          {sections.map((section) => (
            <div key={section.label} className="mb-4">
              <div className="px-2 pb-1.5 text-[10.5px] font-medium tracking-[0.06em] text-faint uppercase">{section.label}</div>
              {section.items.map((item) => (
                <NavItem key={item.to} item={item.to === '/alerts' ? { ...item, count: firing } : item} />
              ))}
            </div>
          ))}
        </div>
        <div className="border-t p-2">
          <AccountMenu project={me?.project_id} />
        </div>
      </nav>
      <main className="scrollbar-thin min-w-0 flex-1 overflow-y-auto">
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

function AccountMenu({ project }: { project?: string }) {
  const { choice } = useTheme()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex h-8 w-full items-center gap-2 rounded-[4px] px-2 text-left outline-none hover:bg-sidebar-accent focus-visible:bg-sidebar-accent">
        <span className="grid size-5 place-items-center rounded-[3px] bg-secondary text-[10px] font-semibold uppercase">{project?.[0] ?? '·'}</span>
        <span className="num min-w-0 flex-1 truncate text-[12px] text-muted-foreground">{project ?? '…'}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-48">
        {([['light', Sun, 'Light'], ['dark', Moon, 'Dark'], ['system', Monitor, 'System']] as const).map(([value, Icon, label]) => (
          <DropdownMenuItem key={value} className="text-[12.5px]" onSelect={() => setTheme(value)}>
            <Icon />
            {label}
            {choice === value && <span className="ml-auto text-faint">✓</span>}
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem className="text-[12.5px]" onSelect={() => setKey(null)}>
          <LogOut />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Oriel's mark (public/icon.svg, drawn from docs/brand/oriel-logo.png). */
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
