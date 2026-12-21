import { Link } from '@tanstack/react-router'
import { UserRound } from '@/components/icons'
import { DataTable, Empty, ErrorBox, Loading, Panel } from '@/components/kit'
import { useApi } from '@/lib/api'
import { clock, compact } from '@/lib/format'

type Impact = {
  people: number
  failures: number
  affected: { person: string; failures: number; first_at: string; last_at: string; ops: string[]; doing: string | null }[]
  failing: { what: string; people: number; failures: number }[]
  doing: { event_name: string; people: number }[]
}

/**
 * Who an incident touched: the people whose requests failed in the window (of these services), or who hit an
 * exception group; what they were doing just before; and what failed for them. Each person opens their timeline.
 */
export function ImpactPanel({ from, to, services = [], fingerprint, title = 'Who was affected', note }: { from: string; to: string; services?: string[]; fingerprint?: string; title?: string; note?: string }) {
  const { data, error, isLoading } = useApi<Impact>('/v1/people/impact', { from, to, service: services.length ? services : undefined, fingerprint })
  const span = { from, to }
  return (
    <Panel
      title={<span className="flex items-center gap-2">{title}{data && data.people > 0 && <span className="num font-normal text-error">{compact(data.people)} {data.people === 1 ? 'person' : 'people'}</span>}</span>}
      actions={note && <span className="text-[11.5px] text-faint">{note}</span>}
      bodyClassName="grid gap-3 p-3"
    >
      <ErrorBox error={error} />
      {isLoading || !data ? (
        <Loading rows={4} />
      ) : data.people === 0 ? (
        <Empty icon={<UserRound className="size-5" />} title="Nobody identifiable was affected">
          Either nobody hit it, or the failing requests carry no user. Set <span className="num">enduser.id</span> (or <span className="num">user.id</span>) on server spans to see who an incident touched.
        </Empty>
      ) : (
        <>
          <p className="text-[12.5px] text-muted-foreground">
            <span className="text-foreground">{compact(data.people)} {data.people === 1 ? 'person' : 'people'}</span> hit {compact(data.failures)} {data.failures === 1 ? 'failure' : 'failures'}
            {data.doing[0] && <> — most were in the middle of <span className="num text-foreground">{data.doing[0].event_name}</span></>}.
          </p>
          <div className="grid gap-3 lg:grid-cols-2">
            <div className="grid content-start gap-1.5 rounded-md border bg-background p-3">
              <span className="text-[12px] font-medium">What they were doing</span>
              {data.doing.length ? (
                data.doing.map((d) => (
                  <div key={d.event_name} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 text-[12px]">
                    <span className="relative h-5 overflow-hidden rounded-[3px] bg-secondary">
                      <span className="absolute inset-y-0 left-0 bg-primary/25" style={{ width: `${(d.people / data.people) * 100}%` }} />
                      <span className="num relative px-2 leading-5">{d.event_name}</span>
                    </span>
                    <span className="num text-muted-foreground">{compact(d.people)}</span>
                  </div>
                ))
              ) : (
                <span className="text-[12px] text-muted-foreground">They sent no product events around it.</span>
              )}
            </div>
            <div className="grid content-start gap-1.5 rounded-md border bg-background p-3">
              <span className="text-[12px] font-medium">What failed for them</span>
              {data.failing.map((f) => (
                <div key={f.what} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 text-[12px]">
                  <span className="num truncate" title={f.what}>{f.what}</span>
                  <span className="num text-error">{compact(f.people)} {f.people === 1 ? 'person' : 'people'}</span>
                </div>
              ))}
            </div>
          </div>
          <DataTable
            rows={data.affected}
            rowKey={(a) => a.person}
            initialSort={{ key: 'failures', desc: true }}
            columns={[
              {
                key: 'person',
                header: 'Person',
                cell: (a) => (
                  <Link to="/people/$id" params={{ id: a.person }} search={span} className="num flex items-center gap-2 hover:text-primary hover:underline">
                    <span className="grid size-5 shrink-0 place-items-center rounded-full bg-accent text-[10px] font-semibold text-accent-foreground uppercase">{a.person[0]}</span>
                    <span className="max-w-[28ch] truncate">{a.person}</span>
                  </Link>
                ),
                sort: (a) => a.person,
              },
              { key: 'doing', header: 'Doing', cell: (a) => <span className="num text-muted-foreground">{a.doing ?? '–'}</span>, sort: (a) => a.doing ?? '' },
              { key: 'failures', header: 'Failures', align: 'right', cell: (a) => <span className="num text-error">{a.failures}</span>, sort: (a) => a.failures },
              { key: 'first', header: 'First hit', align: 'right', cell: (a) => <span className="text-muted-foreground">{clock(a.first_at)}</span>, sort: (a) => a.first_at },
            ]}
          />
          {data.people > data.affected.length && <p className="text-[11.5px] text-faint">The {data.affected.length} most affected are listed.</p>}
        </>
      )}
    </Panel>
  )
}
