import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { draftFrom, RuleDialog } from '@/components/alert-dialog'
import { usePeople, useUnits } from '@/components/alert-lookups'
import { Silences } from '@/components/alert-silences'
import { capital, hasNoData, isFiring, lightOf, printOf, ruleWords, standOf, valueWords } from '@/components/alert-words'
import { Avatar } from '@/components/avatar'
import { BellRing, MoreHorizontal, Plus } from '@/components/icons'
import { type Column, DataTable, Empty, Group, GroupRow, Lamp, Once, Panel, State, type Tone } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TransferItems } from '@/components/transfer'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { type AlertEvent, type AlertRule, api, useApi } from '@/lib/api'
import { ago } from '@/lib/format'
import { useCan } from '@/lib/session'
import { cn } from '@/lib/utils'
import { Story } from './alert-page'

export { AlertPage } from './alert-page'

/** Rules worth having on any project, from what every OpenTelemetry app sends. */
const STARTERS = [
  {
    name: 'A service is failing',
    description: 'Any service with more than 5% of its requests failing over 5 minutes.',
    query: { source: 'traces', measure: 'error_rate', group_by: 'service' },
    condition: { type: 'threshold', reduce: 'avg', window_minutes: 5, op: 'above', threshold: 0.05 },
  },
  {
    name: 'A service is slow',
    description: 'Any service whose p95 latency is over 1 second for 5 minutes.',
    query: { source: 'traces', measure: 'p95', group_by: 'service' },
    condition: { type: 'threshold', reduce: 'avg', window_minutes: 5, op: 'above', threshold: 1000 },
  },
  {
    name: 'A deploy made things worse',
    description: 'Any service whose error rate or p95 got clearly worse in the half hour after a deploy.',
    query: { source: 'traces', measure: 'error_rate' },
    condition: { type: 'deploy', window_minutes: 60 },
  },
  {
    name: 'A new kind of exception',
    description: 'An exception never seen before in this project.',
    query: { source: 'exceptions', measure: 'count' },
    condition: { type: 'new', window_minutes: 15 },
  },
  {
    name: 'Error logs spike',
    description: 'Error and fatal logs well above the six hours before.',
    query: { source: 'logs', measure: 'count', level: ['error', 'fatal'] },
    condition: { type: 'anomaly', reduce: 'avg', window_minutes: 10, direction: 'above', sensitivity: 3, baseline_hours: 6 },
  },
].map((r) => ({ ...r, channels: [] }))

function standing(rules: AlertRule[]): { tone: Tone; words: string } {
  const firing = rules.filter(isFiring)
  if (firing.length) return { tone: firing.some((r) => lightOf(r) === 'red') ? 'red' : 'amber', words: `${firing.length} firing` }
  const silent = rules.filter((r) => r.enabled && hasNoData(r)).length
  if (silent) return { tone: 'grey', words: `${silent} without data` }
  return rules.some((r) => r.enabled) ? { tone: 'green', words: 'All quiet' } : { tone: 'grey', words: rules.length ? 'All switched off' : 'Nothing is watched yet' }
}

/** Every rule, those that fire first; what is to be silent ahead of time; and what happened of late. */
export function AlertsPage() {
  const search = useSearch({ from: '/alerts' })
  const navigate = useNavigate({ from: '/alerts' })
  const list = useApi<{ rules: AlertRule[] }>('/v1/alerts', {}, { refetchInterval: 15_000 })
  const events = useApi<{ events: AlertEvent[] }>('/v1/alerts/events', { limit: 50 }, { refetchInterval: 15_000 })
  const canEdit = useCan('alerts:write')
  const queryClient = useQueryClient()
  const rules = list.data?.rules ?? []
  const none = !!list.data && !rules.length
  const state = list.data && standing(rules)
  const open = (id: string) => navigate({ to: '/alerts/$id', params: { id } })
  const creating = canEdit && search.create ? draftFrom(search) : null
  return (
    <>
      <PageBar title="Alerts" state={state && <State tone={state.tone}>{state.words}</State>}>
        {canEdit && (
          <>
            <Button size="sm" onClick={() => navigate({ search: { create: true } })}><Plus /> New alert</Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" size="icon-sm" aria-label="More"><MoreHorizontal /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <TransferItems path="/v1/alerts" file="alert-rules" what="alert rule" onImported={() => queryClient.invalidateQueries({ queryKey: ['/v1/alerts'] })} />
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </PageBar>
      <div className="page">
        <Once of={[list]} rows={8}>{rules.length ? <Rules rules={rules} events={events.data?.events ?? []} onOpen={open} /> : <Starters canEdit={canEdit} onAdded={open} />}</Once>
        <Silences canEdit={canEdit} idle={none} />
        {(!none || !!events.data?.events.length) && <Panel title="Recent activity"><Once of={[events]}><Story events={events.data?.events ?? []} rules={rules} named /></Once></Panel>}
      </div>
      {creating && <RuleDialog initial={creating} onClose={() => navigate({ search: {}, replace: true })} onSaved={(r) => open(r.id)} />}
    </>
  )
}

const SEVERITIES = ['critical', 'warning', 'info']
function Rules({ rules, events, onOpen }: { rules: AlertRule[]; events: AlertEvent[]; onOpen: (id: string) => void }) {
  const person = usePeople()
  const unit = useUnits()
  const rows = rules
    .map((r) => {
      const stand = standOf(r)
      const print = printOf(r.query, unit(r.query))
      const fired = events.find((e) => e.rule_id === r.id && e.state === 'firing')
      const taker = isFiring(r) && r.state!.acked_at ? person(r.state!.acked_by ?? 'Someone') : undefined
      return {
        r,
        ...stand,
        how: stand.words === 'quiet' && fired ? `fired ${ago(fired.at)}` : stand.words,
        says: capital(ruleWords(r.query, r.condition, print.limit)),
        value: isFiring(r) ? valueWords(r, print) : '',
        taker,
        // Nobody has to take what is silent.
        open: stand.rank === 0 && !taker,
      }
    })
    .sort((a, b) => a.rank - b.rank || Number(b.tone === 'red') - Number(a.tone === 'red') || (a.rank ? 0 : Date.parse(b.r.state!.since) - Date.parse(a.r.state!.since)) || a.r.name.localeCompare(b.r.name))
    // The first press on a header puts the greatest at the top: the one that stands first here.
    .map((row, i, all) => ({ ...row, worst: all.length - i }))
  return (
    <div className="@container">
      {/* On a narrow page what the columns say stands under the name. */}
      <div className="@max-3xl:[&_:is(th,td):not(:first-child)]:hidden">
        <DataTable
          rows={rows}
          rowKey={({ r }) => r.id}
          onRowClick={({ r }) => onOpen(r.id)}
          columns={[
            {
              key: 'rule',
              header: 'Rule',
              width: '100%',
              cell: ({ r, tone, rank, how, says, value, taker }) => (
                <span className="flex w-0 min-w-full gap-3 py-2.5 whitespace-normal">
                  <Lamp tone={tone} says={rank === 0 ? 'firing' : undefined} className="mt-[5.5px]" />
                  <span className="grid min-w-0">
                    <span className="font-semibold text-pretty @3xl:truncate">{r.name}</span>
                    <span className="line-clamp-2 text-sm font-normal text-pretty text-muted-foreground @3xl:line-clamp-1" title={says}>{says}</span>
                    <span className="num text-sm font-normal text-foreground @3xl:hidden">{r.severity ?? 'warning'}, {value && <><Value tone={tone}>{value}</Value>, </>}{how}{taker && `, ${taker.first} is on it`}</span>
                  </span>
                </span>
              ),
              sort: ({ r }) => r.name.toLowerCase(),
            },
            { key: 'severity', header: 'Severity', width: '6.5rem', cell: ({ r }) => r.severity ?? 'warning', sort: ({ r }) => -SEVERITIES.indexOf(r.severity ?? 'warning') },
            ...(rows.some((r) => r.value)
              ? ([
                  { key: 'value', header: 'Now', align: 'right', cell: ({ value, tone }) => <Value tone={tone}>{value}</Value> },
                  {
                    key: 'who',
                    header: <span className="pl-4">On it</span>,
                    width: '9rem',
                    cell: ({ taker, open }) => <span className="pl-4">{taker ? <span className="inline-flex items-center gap-2" title={taker.name}><Avatar user={taker} className="size-6 text-xs" />{taker.first}</span> : open && 'nobody yet'}</span>,
                  },
                ] satisfies Column<(typeof rows)[number]>[])
              : []),
            { key: 'state', header: 'State', width: '12rem', cell: ({ r, how }) => <span className="num" title={r.window?.reason}>{how}</span>, sort: ({ worst }) => worst },
          ]}
        />
      </div>
    </div>
  )
}

const Value = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={cn('font-semibold', tone === 'red' ? 'text-error' : 'text-warn')}>{children}</span>

/** No rule yet: a few that suit any project, one click each. */
function Starters({ canEdit, onAdded }: { canEdit: boolean; onAdded: (id: string) => void }) {
  return (
    <div className="grid justify-items-center">
      <Empty icon={<BellRing />} title="Nothing is watched yet">An alert watches a number in your metrics, traces, logs or exceptions, and tells someone by email, chat or pager when it goes wrong.</Empty>
      {canEdit && (
        <Group title="Good ones to begin with" note="None of them tells anyone until you open it and add a channel, or a route under On-call takes it." className="w-full max-w-[46rem]">
          {STARTERS.map((r) => (
            <GroupRow key={r.name} label={r.name} hint={r.description}>
              <Button variant="outline" size="sm" className="hover:bg-foreground/10" aria-label={`Add “${r.name}”`} onClick={() => api<{ id: string }>('/v1/alerts', {}, { method: 'POST', body: r }).then(({ id }) => onAdded(id), (e: Error) => toast.error(e.message))}>Add</Button>
            </GroupRow>
          ))}
        </Group>
      )}
    </div>
  )
}
