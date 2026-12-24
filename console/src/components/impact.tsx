import { Link } from '@tanstack/react-router'
import { type ReactNode, useState } from 'react'
import { Avatar } from '@/components/avatar'
import { Play } from '@/components/icons'
import { DataTable, Empty, Meter, Once, Panel, Stat } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { useApi } from '@/lib/api'
import { clock, compact, moment } from '@/lib/format'
import { cn } from '@/lib/utils'

type Person = { person: string; failures: number; first_at: string; last_at: string; ops: string[]; doing: string | null }
type Impact = {
  people: number
  failures: number
  affected: Person[]
  failing: { what: string; people: number; failures: number }[]
  doing: { event_name: string; people: number }[]
}

/** The server names an operation "payment · POST /charge". */
const plain = (what: string) => what.replace(' · ', ', ')
const FIRST = 8

/**
 * Who an incident touched: the people whose requests failed in the window (of these services), or who hit an
 * exception group; what failed for them; and what they were doing just before. Each person opens their timeline.
 */
export function ImpactPanel({ from, to, services = [], fingerprint, title = 'Who was affected', note }: { from: string; to: string; services?: string[]; fingerprint?: string; title?: string; note?: string }) {
  const impact = useApi<Impact>('/v1/people/impact', { from, to, service: services.length ? services : undefined, fingerprint })
  const [all, setAll] = useState(false)
  // The same thing failed for all of them: a line under their number says it, and no column.
  const same = impact.data?.failing.length === 1 ? plain(impact.data.failing[0]!.what) : ''
  return (
    <Panel title={title} actions={note && <span className="text-sm text-muted-foreground">{note}</span>}>
      <Once of={[impact]} rows={4}>
        {impact.data?.people ? (
          <div className="@container grid grid-cols-[minmax(0,1fr)] gap-6">
            <div className={cn('grid grid-cols-[minmax(0,1fr)] gap-x-11 gap-y-6', same ? '@3xl:grid-cols-[11rem_minmax(0,1fr)]' : '@3xl:grid-cols-[8rem_repeat(2,minmax(0,1fr))]')}>
              <Stat
                label={impact.data.people === 1 ? 'Person' : 'People'}
                value={compact(impact.data.people)}
                hint={<span className="block text-pretty whitespace-normal">{compact(impact.data.failures)} {impact.data.failures === 1 ? 'failure' : 'failures'}{same && `${impact.data.failures === 1 ? '' : ', all'} in ${same}`}</span>}
              />
              {!same && <Bars title="What failed for them" of={impact.data.people} rows={impact.data.failing.map((f) => [plain(f.what), f.people])} />}
              <Bars title="What they were doing" wide={!!same} of={impact.data.people} rows={impact.data.doing.map((d) => [d.event_name, d.people])}>They sent no product events around it.</Bars>
            </div>
            <Affected impact={impact.data} span={{ from, to }} first={all ? undefined : FIRST} />
            {!all && impact.data.affected.length > FIRST ? (
              <Button variant="ghost" size="sm" className="-mt-3 -ml-3.5 justify-self-start text-muted-foreground" onClick={() => setAll(true)}>{impact.data.affected.length - FIRST} more</Button>
            ) : (
              impact.data.people > impact.data.affected.length && <p className="text-sm text-muted-foreground">The {impact.data.affected.length} who hit the most failures are listed.</p>
            )}
          </div>
        ) : (
          <Empty slim title="Nobody we know of">
            Either nothing failed for anyone, or your servers do not say for whom: give their spans <code className="font-mono text-xs">enduser.id</code> or <code className="font-mono text-xs">user.id</code>.
          </Empty>
        )}
      </Once>
    </Panel>
  )
}

/** How many of the people each of these holds for, as bars of ink; two beside each other where there is room (`wide`). */
function Bars({ title, rows, of, wide, children }: { title: string; rows: [name: string, people: number][]; of: number; wide?: boolean; children?: ReactNode }) {
  return (
    <div className={cn('grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-x-11 gap-y-3', wide && '@3xl:grid-cols-2')}>
      <h3 className="col-span-full text-sm text-muted-foreground">{title}</h3>
      {rows.length
        ? rows.map(([name, people]) => (
            <div key={name} className="grid gap-1.5">
              <div className="flex items-baseline justify-between gap-4">
                <span className="truncate font-medium" title={name}>{name}</span>
                <span className="num">{compact(people)}</span>
              </div>
              <Meter value={people / of} />
            </div>
          ))
        : <p className="col-span-full text-muted-foreground">{children}</p>}
    </div>
  )
}

function Affected({ impact: { affected, failing }, span, first = Infinity }: { impact: Impact; span: { from: string; to: string }; first?: number }) {
  // Sorted only once all of them stand here: of a part, the first hit would not be the first.
  const sort = (by: (a: Person) => string | number) => (affected.length > first ? undefined : by)
  return (
    <DataTable
      rows={affected.slice(0, first)}
      rowKey={(a) => a.person}
      columns={[
        {
          key: 'person',
          header: 'Person',
          cell: (a) => (
            <Link to="/people/$id" params={{ id: a.person }} search={span} className="flex w-fit items-center gap-3 hover:underline">
              <Avatar user={{ id: a.person, name: a.person }} className="size-6 bg-fill text-xs text-foreground" />
              <span className="max-w-[32ch] truncate" title={a.person}>{a.person}</span>
            </Link>
          ),
          sort: sort((a) => a.person),
        },
        // Where the same thing failed for all of them it is said above.
        ...(failing.length > 1 ? [{ key: 'ops', header: 'What failed', cell: (a: Person) => <span className="block max-w-[44ch] truncate" title={a.ops.map(plain).join('\n')}>{a.ops.map(plain).join('; ')}</span> }] : []),
        ...(affected.some((a) => a.doing) ? [{ key: 'doing', header: 'Was doing', cell: (a: Person) => a.doing, sort: sort((a) => a.doing ?? '') }] : []),
        { key: 'failures', header: 'Failures', align: 'right', cell: (a) => compact(a.failures), sort: sort((a) => a.failures) },
        { key: 'first', header: 'First hit', align: 'right', cell: (a) => <time dateTime={a.first_at} title={clock(a.first_at)}>{moment(a.first_at)}</time>, sort: sort((a) => a.first_at) },
        {
          key: 'replays',
          header: '',
          align: 'right',
          width: '7rem',
          cell: (a) => <Button asChild variant="ghost" size="xs" className="-mr-2.5"><Link to="/replays" search={{ person: a.person, ...span }} aria-label={`Replays of ${a.person}`}><Play /> Replays</Link></Button>,
        },
      ]}
    />
  )
}
