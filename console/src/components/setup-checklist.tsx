import { Link } from '@tanstack/react-router'
import { ArrowRight, Check, X } from '@/components/icons'
import { type AlertRule, type DashboardSummary, useApi } from '@/lib/api'
import { type Preferences, usePreferences, useSavePreferences } from '@/lib/preferences'
import { useCurrentProject } from '@/lib/session'
import { cn } from '@/lib/utils'

type Usage = { days: { spans: number; logs: number; metric_points: number; events: number }[] }
type Item = { id: string; title: string; detail: string; done: boolean; to: string; action: string; show?: boolean }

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
  const members = useApi<{ members: unknown[] }>(hidden || !project ? null : `/v1/projects/${project.id}/members`)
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
    { id: 'team', title: 'Invite a teammate', detail: 'With a role that fits what they do.', done: (members.data?.members.length ?? 0) > 1 || (invites.data?.invites.length ?? 0) > 0, to: '/settings', action: 'Invite' },
    { id: 'prefs', title: 'Make it yours', detail: 'Time zone, clock, theme, start page.', done: personalised(prefs), to: '/preferences', action: 'Set' },
  ].filter((i) => i.show !== false)
  const done = items.filter((i) => i.done).length
  if (done === items.length) return null

  return (
    <section aria-labelledby="setup" className="relative overflow-hidden rounded-xl border bg-card">
      <div aria-hidden className="absolute inset-x-0 top-0 h-px bg-[image:var(--brand)]" />
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-4">
        <div className="grid gap-0.5">
          <h2 id="setup" className="text-[14px] font-semibold tracking-[-0.01em]">Finish setting up</h2>
          <p className="text-[12px] text-muted-foreground">{done} of {items.length} done. Each one ticks itself off.</p>
        </div>
        <div className="ml-auto flex items-center gap-3">
          <div className="h-1.5 w-40 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={done} aria-label="Setup progress">
            <div className="h-full rounded-full bg-[image:var(--brand)] transition-[width] duration-500" style={{ width: `${(done / items.length) * 100}%` }} />
          </div>
          <Link to="/welcome" className="text-[12px] text-primary hover:underline">Setup guide</Link>
          <button type="button" aria-label="Hide the checklist" onClick={() => save({ checklist_hidden: true })} className="grid size-6 place-items-center rounded-md text-faint hover:bg-secondary hover:text-foreground">
            <X className="size-3.5" />
          </button>
        </div>
      </header>
      <ul className="grid gap-px p-4 sm:grid-cols-2 xl:grid-cols-4">
        {items.map((i) => (
          <li key={i.id} className={cn('flex items-start gap-3 rounded-lg p-2.5', !i.done && 'hover:bg-row-hover')}>
            <span className={cn('mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border', i.done && 'border-ok bg-ok text-white')}>{i.done && <Check className="size-3" />}</span>
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className={cn('text-[13px] font-medium', i.done && 'text-muted-foreground line-through decoration-faint')}>{i.title}</span>
              <span className="text-[12px] text-muted-foreground">{i.detail}</span>
            </span>
            {!i.done && (
              <Link to={i.to} className="mt-0.5 flex shrink-0 items-center gap-1 text-[12px] text-primary hover:underline">
                {i.action} <ArrowRight className="size-3" />
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
