// Cmd+K: jump to any page, service, dashboard, alert or trace from anywhere.
import { useNavigate } from '@tanstack/react-router'
import { BellRing, LayoutDashboard, type Icon, Moon, Server, Settings, SlidersHorizontal, Sun, Waypoints } from '@/components/icons'
import { useEffect, useState } from 'react'
import { Lamp } from '@/components/kit'
import { SETTINGS } from '@/components/sidebar'
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from '@/components/ui/command'
import { type AlertRule, type DashboardSummary, useApi } from '@/lib/api'
import { setTheme, useTheme } from '@/lib/theme'
import { iso } from '@/lib/time'

type Page = { to: string; label: string; icon: Icon }

export function CommandPalette({ pages, open, onOpenChange }: { pages: Page[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate()
  const theme = useTheme()
  const [query, setQuery] = useState('')
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        onOpenChange(!open)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onOpenChange])
  // Fetched on first open, then kept: the lists change rarely while the palette is in use.
  const [day] = useState(() => ({ from: iso(Date.now() - 86_400_000), to: iso(Date.now()) }))
  const services = useApi<{ services: { service: string }[] }>(open ? '/v1/services' : null, day, { staleTime: 60_000 })
  const dashboards = useApi<{ dashboards: DashboardSummary[] }>(open ? '/v1/dashboards' : null, {}, { staleTime: 60_000 })
  const alerts = useApi<{ rules: AlertRule[] }>(open ? '/v1/alerts' : null, {}, { staleTime: 60_000 })

  const go = (to: string, params?: Record<string, string>, search?: Record<string, string>) => {
    onOpenChange(false)
    setQuery('')
    navigate({ to, params, search } as never)
  }
  const traceId = query.trim().toLowerCase()
  const isTrace = /^[0-9a-f]{32}$/.test(traceId)
  const dark = theme.resolved === 'dark'

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Go to" description="Search pages, services, dashboards and alerts, or paste a trace id">
      <CommandInput value={query} onValueChange={setQuery} placeholder="Search, or paste a trace id" />
      <CommandList className="max-h-[420px]">
        <CommandEmpty>Nothing by that name.</CommandEmpty>
        {isTrace && (
          <CommandGroup heading="Trace">
            <CommandItem value={traceId} onSelect={() => go('/traces/$traceId', { traceId })}>
              <Waypoints /> Open trace <span className="truncate font-mono text-sm text-muted-foreground">{traceId}</span>
            </CommandItem>
          </CommandGroup>
        )}
        <CommandGroup heading="Pages">
          {pages.map((p) => (
            <CommandItem key={p.to} value={`page ${p.label}`} onSelect={() => go(p.to)}>
              <p.icon /> {p.label}
            </CommandItem>
          ))}
          <CommandItem value="page settings" onSelect={() => go('/settings')}>
            <Settings /> Settings
          </CommandItem>
          {/* The settings by name, once something is typed. */}
          {query && SETTINGS.flatMap((g) => g.items).filter((i) => i.id !== 'overview').map((i) => (
            <CommandItem key={i.id} value={`settings ${i.label}`} onSelect={() => go('/settings', undefined, { section: i.id })}>
              <i.icon /> {i.label} <span className="text-muted-foreground">in Settings</span>
            </CommandItem>
          ))}
          <CommandItem value="page preferences theme accent time zone density" onSelect={() => go('/preferences')}>
            <SlidersHorizontal /> Your preferences
          </CommandItem>
        </CommandGroup>
        {!!services.data?.services.length && (
          <CommandGroup heading="Services">
            {services.data.services.map((s) => (
              <CommandItem key={s.service} value={`service ${s.service}`} onSelect={() => go('/services/$service', { service: s.service })}>
                <Server /> {s.service}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {!!dashboards.data?.dashboards.length && (
          <CommandGroup heading="Dashboards">
            {dashboards.data.dashboards.map((d) => (
              <CommandItem key={d.id} value={`dashboard ${d.title} ${d.id}`} onSelect={() => go('/dashboards/$id', { id: d.id })}>
                <LayoutDashboard /> {d.title}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {!!alerts.data?.rules.length && (
          <CommandGroup heading="Alerts">
            {alerts.data.rules.map((r) => (
              <CommandItem key={r.id} value={`alert ${r.name} ${r.id}`} onSelect={() => go('/alerts/$id', { id: r.id })}>
                <BellRing /> {r.name}
                {r.state?.state === 'firing' && <CommandShortcut className="flex items-center gap-2"><Lamp tone="red" />firing</CommandShortcut>}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        <CommandGroup heading="Actions">
          <CommandItem value="theme toggle dark light" onSelect={() => (setTheme(dark ? 'light' : 'dark'), onOpenChange(false))}>
            {dark ? <Sun /> : <Moon />} Switch to {dark ? 'light' : 'dark'} theme
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  )
}
