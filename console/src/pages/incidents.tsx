import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import { useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, ArrowLeft } from '@/components/icons'
import { type Column, DataTable, Empty, ErrorBox, Loading, Panel } from '@/components/kit'
import { MetricView } from '@/components/metric-chart'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { api, type PanelQuery, useApi } from '@/lib/api'
import { ago, clock, duration } from '@/lib/format'
import { useCan } from '@/lib/session'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

type Incident = {
  id: string
  rule_id: string
  started: string
  ended: string | null
  end_state: string | null
  first: string
  last: string
  firings: number
  acked_by?: string
  rule: { id: string; name: string; severity: string; query?: PanelQuery } | null
}
type Item = { at: string; kind: 'fired' | 'grew' | 'resolved' | 'nodata' | 'action' | 'deploy' | 'exception' | 'note'; text: string; actor?: string; link?: Record<string, string>; bad?: boolean }

const SEVERITY: Record<string, string> = { critical: 'bg-error/15 text-error', warning: 'bg-warn/15 text-warn', info: 'bg-secondary text-muted-foreground' }
const lasted = (i: Incident) => (i.ended ? Date.parse(i.ended) : Date.now()) - Date.parse(i.started)

function Status({ i }: { i: Incident }) {
  if (!i.ended) return <span className="rounded-[3px] bg-error/15 px-1.5 py-0.5 text-[11px] font-medium text-error">{i.acked_by ? 'Acknowledged' : 'Firing'}</span>
  return <span className="rounded-[3px] bg-ok/15 px-1.5 py-0.5 text-[11px] font-medium text-ok">{i.end_state === 'nodata' ? 'Ended: no data' : 'Resolved'}</span>
}

export function IncidentsPage() {
  const range = useTimeRange('7d', '90d')
  const navigate = useNavigate()
  const { data, error, isLoading } = useApi<{ incidents: Incident[] }>('/v1/incidents', { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 30_000 })
  const rows = data?.incidents ?? []
  const open = rows.filter((i) => !i.ended).length
  const columns: Column<Incident>[] = [
    { key: 'status', header: 'Status', cell: (i) => <Status i={i} />, width: '130px', sort: (i) => (i.ended ? 1 : 0) },
    {
      key: 'rule',
      header: 'Incident',
      cell: (i) => (
        <span className="grid min-w-0 gap-0.5">
          <span className="flex items-center gap-2 font-medium">
            {i.rule ? i.rule.name : <span className="text-faint">A deleted rule</span>}
            {i.rule && <span className={cn('rounded-[3px] px-1.5 text-[10.5px] font-medium', SEVERITY[i.rule.severity] ?? SEVERITY.info)}>{i.rule.severity}</span>}
          </span>
          <span className="truncate text-[12px] text-muted-foreground">{i.last}</span>
        </span>
      ),
    },
    { key: 'started', header: 'Began', cell: (i) => <span className="grid"><span className="num">{clock(i.started)}</span><span className="text-[11.5px] text-faint">{ago(i.started)}</span></span>, sort: (i) => i.started, width: '170px' },
    { key: 'lasted', header: 'Lasted', cell: (i) => <span className="num">{duration(lasted(i))}{i.ended ? '' : ' so far'}</span>, sort: lasted, align: 'right', width: '130px' },
  ]
  return (
    <>
      <PageBar title="Incidents">
        <TimeRangePicker fallback="7d" max="90d" />
      </PageBar>
      <div className="grid gap-4 p-4">
        <div className="flex items-center gap-3 text-[12px] text-muted-foreground">
          {open > 0 && <span className="rounded-full bg-error/12 px-2.5 py-0.5 font-medium text-error">{open} still firing</span>}
          <span>Each time an alert rule starts firing until it resolves, with everything that happened around it.</span>
        </div>
        <ErrorBox error={error} />
        <Panel bodyClassName="p-0">
          {isLoading ? (
            <Loading rows={6} />
          ) : (
            <DataTable
              rows={rows}
              columns={columns}
              rowKey={(i) => i.id}
              initialSort={{ key: 'status', desc: false }}
              onRowClick={(i) => navigate({ to: '/incidents/$id', params: { id: i.id } })}
              empty={
                <Empty icon={<AlertTriangle className="size-5" />} title="No incidents in this period">
                  An incident begins when an alert rule starts firing. <Link to="/alerts" className="underline">Alert rules</Link>
                </Empty>
              }
            />
          )}
        </Panel>
      </div>
    </>
  )
}

const KIND: Record<Item['kind'], { label: string; tone: string }> = {
  fired: { label: 'Fired', tone: 'bg-error' },
  grew: { label: 'Spread', tone: 'bg-error' },
  resolved: { label: 'Resolved', tone: 'bg-ok' },
  nodata: { label: 'No data', tone: 'bg-faint' },
  action: { label: 'Action', tone: 'bg-primary' },
  deploy: { label: 'Deploy', tone: 'bg-foreground/60' },
  exception: { label: 'New exception', tone: 'bg-warn' },
  note: { label: 'Note', tone: 'bg-muted-foreground' },
}

export function IncidentPage() {
  const { id } = useParams({ from: '/incidents/$id' })
  const { data, error, isLoading } = useApi<{ incident: Incident; timeline: Item[] }>(`/v1/incidents/${encodeURIComponent(id)}`, {}, { refetchInterval: 30_000 })
  const canWrite = useCan('alerts:write')
  const queryClient = useQueryClient()
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  if (isLoading) return <Loading rows={8} />
  if (!data) return <ErrorBox error={error} />
  const { incident: i, timeline } = data
  const end = i.ended ? Date.parse(i.ended) : Date.now()
  // The chart: from an hour before to a quarter hour after.
  const chartRange = { from: Date.parse(i.started) - 60 * 60_000, to: Math.min(Date.now(), end + 15 * 60_000) }
  const addNote = async () => {
    setSaving(true)
    try {
      await api(`/v1/incidents/${encodeURIComponent(id)}/notes`, {}, { method: 'POST', body: { text: note } })
      setNote('')
      await queryClient.invalidateQueries({ queryKey: [`/v1/incidents/${encodeURIComponent(id)}`] })
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }
  return (
    <>
      <PageBar
        back={
          <Link to="/incidents" aria-label="All incidents" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground">
            <ArrowLeft className="size-4" />
          </Link>
        }
        title={i.rule?.name ?? 'A deleted rule'}
      >
        {i.rule && (
          <Link to="/alerts/$id" params={{ id: i.rule.id }} search={{}} className="inline-flex h-7 items-center rounded-md border px-2.5 text-[12px] text-muted-foreground hover:text-foreground">
            The alert rule
          </Link>
        )}
      </PageBar>
      <div className="grid gap-4 p-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[12.5px]">
          <Status i={i} />
          {i.rule && <span className={cn('rounded-[3px] px-1.5 py-0.5 text-[11px] font-medium', SEVERITY[i.rule.severity] ?? SEVERITY.info)}>{i.rule.severity}</span>}
          <span className="text-muted-foreground">
            Began <span className="num text-foreground">{clock(i.started)}</span> ({ago(i.started)})
          </span>
          <span className="text-muted-foreground">
            {i.ended ? 'Lasted' : 'Firing for'} <span className="num text-foreground">{duration(lasted(i))}</span>
          </span>
          {i.acked_by && <span className="text-muted-foreground">Acknowledged by {i.acked_by}</span>}
        </div>
        <ErrorBox error={error} />
        {i.rule?.query && (
          <Panel title="What the rule watches" bodyClassName="p-3">
            <MetricView query={i.rule.query} range={chartRange} height={200} />
          </Panel>
        )}
        <Panel title="Timeline" bodyClassName="p-0">
          <ol className="divide-y">
            {timeline.map((t, k) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two entries can share a time and text; their order is fixed.
              <li key={k} className="grid grid-cols-[150px_120px_minmax(0,1fr)] items-start gap-3 px-4 py-2.5 text-[12.5px]">
                <span className="num text-muted-foreground">{clock(t.at)}</span>
                <span className="flex items-center gap-1.5 text-[11.5px] font-medium">
                  <i className={cn('size-1.5 shrink-0 rounded-full', KIND[t.kind].tone)} />
                  {KIND[t.kind].label}
                </span>
                <span className={cn('min-w-0 break-words', t.bad && 'text-foreground', t.kind === 'note' && 'whitespace-pre-wrap')}>
                  {t.actor && <span className="font-medium">{t.actor} </span>}
                  {t.link?.fingerprint ? (
                    <Link to="/exceptions/$fingerprint" params={{ fingerprint: t.link.fingerprint }} search={{}} className="hover:underline">
                      {t.text}
                    </Link>
                  ) : t.link?.service ? (
                    <Link to="/deployments" search={{ service: t.link.service }} className="hover:underline">
                      {t.text}
                    </Link>
                  ) : (
                    t.text
                  )}
                </span>
              </li>
            ))}
          </ol>
          {canWrite && (
            <div className="grid gap-2 border-t p-4">
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note: what you found, what you tried, what fixed it" aria-label="Note" className="min-h-20 text-[12.5px]" maxLength={4000} />
              <div>
                <Button size="sm" className="h-8 text-[12.5px]" disabled={!note.trim() || saving} onClick={addNote}>
                  {saving ? 'Adding…' : 'Add note'}
                </Button>
              </div>
            </div>
          )}
        </Panel>
      </div>
    </>
  )
}
