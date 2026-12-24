import { Link } from '@tanstack/react-router'
import { useMembers } from '@/components/alert-lookups'
import { ArrowRight, X } from '@/components/icons'
import { Meter } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { type AlertRule, type DashboardSummary, useApi } from '@/lib/api'
import { type Preferences, usePreferences, useSavePreferences } from '@/lib/preferences'
import { useCurrentProject } from '@/lib/session'

type Usage = { days: { spans: number; logs: number; metric_points: number; events: number }[] }
type Item = { id: string; title: string; detail: string; done: boolean; to: string; search?: { section: string }; action: string; show?: boolean }

const sum = (u: Usage | undefined, k: keyof Usage['days'][number]) => (u?.days ?? []).reduce((n, d) => n + d[k], 0)
const personalised = (p: Preferences) => !!(p.theme || p.timezone || p.clock || p.range || p.home || p.density || p.wrap_logs !== undefined)

/**
 * What is left to set up, each item ticking itself off from the project's real state. Shown on the overview
 * until everything is done or the person puts it away.
 */
export function SetupChecklist() {
  const prefs = usePreferences()
  const save = useSavePreferences()
  const project = useCurrentProject()
  const hidden = prefs.checklist_hidden || project?.kind === 'self'
  const usage = useApi<Usage>(hidden ? null : '/v1/usage', { days: 30 }, { refetchInterval: 15_000 })
  const dashboards = useApi<{ dashboards: DashboardSummary[] }>(hidden ? null : '/v1/dashboards')
  const alerts = useApi<{ rules: AlertRule[] }>(hidden ? null : '/v1/alerts')
  const members = useMembers()
  const invites = useApi<{ invites: unknown[] }>(hidden || !project ? null : `/v1/projects/${project.id}/invites`, {}, { retry: false })
  if (hidden || !usage.data) return null

  const watch = prefs.watch ?? ['services', 'logs']
  const items: Item[] = [
    { id: 'traces', title: 'Send traces', detail: 'Requests, latency and errors per service.', done: sum(usage.data, 'spans') > 0, to: '/welcome', action: 'Connect', show: watch.includes('services') },
    { id: 'logs', title: 'Send logs', detail: 'Searchable, linked to the traces they belong to.', done: sum(usage.data, 'logs') > 0, to: '/welcome', action: 'Connect', show: watch.includes('logs') },
    { id: 'metrics', title: 'Watch your infrastructure', detail: 'Kubernetes or hosts through the OpenTelemetry Collector.', done: sum(usage.data, 'metric_points') > 0, to: '/welcome', action: 'Connect', show: watch.includes('infrastructure') },
    { id: 'events', title: 'Send product events', detail: 'For funnels and retention.', done: sum(usage.data, 'events') > 0, to: '/welcome', action: 'Connect', show: watch.includes('product') },
    { id: 'dashboard', title: 'Build a dashboard', detail: 'Start from a template in one click.', done: (dashboards.data?.dashboards.length ?? 0) > 0, to: '/dashboards', action: 'Open' },
    { id: 'alert', title: 'Add an alert rule', detail: 'Hear about a failing or slow service first.', done: (alerts.data?.rules.length ?? 0) > 0, to: '/alerts', action: 'Open' },
    { id: 'team', title: 'Invite a teammate', detail: 'With a role that fits what they do.', done: members.length > 1 || (invites.data?.invites.length ?? 0) > 0, to: '/settings', search: { section: 'members' }, action: 'Invite' },
    { id: 'prefs', title: 'Make it yours', detail: 'Time zone, clock, theme, start page.', done: personalised(prefs), to: '/preferences', action: 'Set' },
  ].filter((i) => i.show !== false)
  const done = items.filter((i) => i.done).length
  if (done === items.length) return null

  return (
    <section aria-labelledby="setup" className="rounded-xl bg-panel p-5">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id="setup" className="text-lg font-semibold tracking-[-0.012em]">Finish setting up</h2>
        <span className="num text-muted-foreground">{done} of {items.length} done</span>
        <span className="w-28" role="progressbar" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={done} aria-label="Setup progress"><Meter value={done / items.length} /></span>
        <span className="ml-auto flex items-center gap-1">
          <Button asChild variant="ghost" size="sm"><Link to="/welcome">Setup guide</Link></Button>
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Hide the checklist" onClick={() => save({ checklist_hidden: true })}><X /></Button>
        </span>
      </header>
      {/* What is done has gone from the list: only what is left asks for anything. */}
      <ul className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(15rem,1fr))] gap-x-8 gap-y-5">
        {items.filter((i) => !i.done).map((i) => (
          <li key={i.id} className="grid justify-items-start gap-0.5">
            <span className="font-medium">{i.title}</span>
            <span className="text-sm text-muted-foreground">{i.detail}</span>
            <Button asChild variant="link" size="sm" className="mt-1"><Link to={i.to} search={i.search as never}>{i.action} <ArrowRight /></Link></Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
