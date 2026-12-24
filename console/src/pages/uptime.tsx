import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { useState } from 'react'
import { toast } from 'sonner'
import { FilterBar, FilterMenu, SearchField } from '@/components/filters'
import { Heartbeat, MoreHorizontal, Plus } from '@/components/icons'
import { type Column, DataTable, Empty, Lamp, Once, State, Tag, type Tone } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TransferItems } from '@/components/transfer'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { api, useApi } from '@/lib/api'
import { duration, fmt, percent } from '@/lib/format'
import { useCan } from '@/lib/session'
import { cn } from '@/lib/utils'
import { CheckDialog } from './uptime-dialog'
import { Strip, usePlaces } from './uptime-parts'
import { Places } from './uptime-places'
import { StatusPages } from './uptime-status'
import { slotsOf } from './uptime-strip'
import { about, type Check, expiring, reachOf, standing, upSince, whole } from './uptime-words'

export { CheckPage } from './uptime-check'

type Row = Check & ReturnType<typeof standing>
const ORDER: Tone[] = ['red', 'amber', 'green', 'grey']
const HOUR = 3_600_000

/** How all of them stand, in the words a colleague would use. */
function overall(checks: Row[]): { tone: Tone; words: string } | undefined {
  const [red, amber, green, grey] = ORDER.map((tone) => checks.filter((c) => c.tone === tone)) as [Row[], Row[], Row[], Row[]]
  if (red.length) return { tone: 'red', words: red.length > 2 ? `${red.length} of ${checks.length} are down` : `${red.map((c) => c.name).join(' and ')} ${red.length > 1 ? 'are' : 'is'} down` }
  if (amber.length) return { tone: 'amber', words: amber.length > 1 ? `${amber.length} need a look` : `${amber[0]!.name} needs a look` }
  const paused = grey.filter((c) => !c.enabled).length
  const quiet = [grey.length > paused && `${grey.length - paused} waiting`, paused && `${paused} paused`].filter(Boolean).join(', ')
  if (green.length) return { tone: 'green', words: quiet ? `${green.length} up, ${quiet}` : green.length > 1 ? `All ${green.length} are up` : `${green[0]!.name} is up` }
  if (quiet) return { tone: 'grey', words: quiet }
}

function columnsFor(rows: Row[]): Column<Row>[] {
  const columns: Column<Row>[] = [
    {
      key: 'name',
      header: 'Check',
      // No wider than what the others leave, however long a name is. Where there is no room for them all, half the page.
      width: '45%',
      cell: (c) => (
        <span className="flex w-[52cqw] gap-2.5 py-2 @2xl:w-0 @2xl:min-w-full">
          <Lamp tone={c.tone} says={c.words} className="mt-[5.5px]" />
          <span className="min-w-0">
            <span className="flex items-center gap-2">
              <span className="max-w-full shrink-0 truncate font-semibold" title={c.name}>{c.name}</span>
              {/* The name comes first: a tag there is no room for wraps out of sight, even the first, as an empty box stands before it. */}
              <span className="-ml-2 flex h-5 min-w-0 flex-wrap gap-2 overflow-hidden before:h-5 before:w-0 @max-2xl:hidden">{c.tags?.map((t) => <Tag key={t}>{t}</Tag>)}</span>
            </span>
            <span className={cn('block truncate text-sm font-normal text-muted-foreground', c.wrong && '@max-2xl:hidden')} title={about(c)}>{about(c)}</span>
            {/* On a phone the column with the answer is out of sight. */}
            {c.wrong && <span className={cn('block truncate text-sm font-normal @2xl:hidden', c.tone === 'red' ? 'text-error' : 'text-warn')}>{c.wrong.replace(/^its /, '')}</span>}
          </span>
        </span>
      ),
      sort: (c) => c.name,
    },
    {
      key: 'day',
      header: 'Last 24 hours',
      cell: (c) => {
        const [n, failed] = c.bars.reduce(([n, failed], b) => [n + b.n, failed + b.failed], [0, 0] as [number, number])
        return <Strip slots={slotsOf(c.bars, { step: HOUR, count: 24, reach: reachOf(c), upSince: upSince(c) })} down={c.tone === 'red'} label={`Last 24 hours: ${failed ? `${fmt(failed)} of ${fmt(n)} checks failed` : n ? `all ${fmt(n)} checks passed` : 'not checked yet'}`} className="w-[39cqw] @2xl:w-[min(20rem,28cqw)]" />
      },
      sort: (c) => c.uptime.day ?? -1,
      width: '22rem',
    },
    {
      key: 'answer',
      header: 'Answer',
      cell: (c) => {
        const fine = c.tone === 'green' || c.tone === 'amber'
        return (
          <span className="ml-auto block max-w-[34ch] min-w-24 @2xl:max-w-[min(34ch,20cqw)]">
            {fine && c.response.avg_ms !== null && <span className="block">{duration(c.response.avg_ms)}</span>}
            {c.wrong && !c.cert && <span className={cn('block truncate', c.tone === 'red' ? 'font-semibold text-error' : 'text-sm text-warn')} title={c.wrong}>{c.wrong}</span>}
            {!fine && <span className={cn('block', c.wrong && 'text-sm')}>{c.words}</span>}
          </span>
        )
      },
      sort: (c) => c.response.avg_ms ?? 0,
      align: 'right',
    },
    { key: 'month', header: 'Up, 30 days', cell: (c) => <span className={cn((c.uptime.month ?? 1) < 0.95 && 'font-semibold text-error')}>{percent(c.uptime.month)}</span>, sort: (c) => c.uptime.month ?? -1, align: 'right' },
  ]
  // Only once there is one to renew: until then a column of dates says nothing.
  if (rows.some((c) => expiring(c) !== null))
    columns.push({
      key: 'certificate',
      header: 'Certificate',
      cell: (c) => {
        const days = expiring(c)
        return days === null ? '' : <span className="font-semibold text-warn">{days < 0 ? 'ended' : days ? `${days} ${days === 1 ? 'day' : 'days'} left` : 'ends today'}</span>
      },
      sort: (c) => -(expiring(c) ?? Number.POSITIVE_INFINITY),
      align: 'right',
    })
  return columns
}

export function UptimePage() {
  const answer = useApi<{ checks: Check[] }>('/v1/uptime', {}, { refetchInterval: 15_000 })
  const canEdit = useCan('alerts:write')
  const navigate = useNavigate()
  const search = useSearch({ from: '/uptime' })
  const queryClient = useQueryClient()
  const { nameOf } = usePlaces()
  const [adding, setAdding] = useState(false)
  const all = (answer.data?.checks ?? []).map(whole).map((c): Row => ({ ...c, ...standing(c, nameOf) })).sort((a, b) => ORDER.indexOf(a.tone) - ORDER.indexOf(b.tone) || a.name.localeCompare(b.name))
  const tags = [...new Set(all.flatMap((c) => c.tags ?? []))].sort((a, b) => a.localeCompare(b))
  const q = (search.q ?? '').trim().toLowerCase()
  const shown = all.filter((c) => (!search.tag || c.tags?.includes(search.tag)) && (!q || c.name.toLowerCase().includes(q) || c.url.toLowerCase().includes(q)))
  const filter = (change: { q?: string; tag?: string }) => navigate({ to: '/uptime', search: { ...search, ...change }, replace: true })
  const known = shown.filter((c) => c.uptime.day !== null)
  // An old answer does not say how they stand now.
  const state = !answer.error && overall(all)
  const none = answer.data && !all.length

  const setAll = async (enabled: boolean) => {
    try {
      const { changed } = await api<{ changed: number }>('/v1/uptime/enabled', {}, { method: 'POST', body: { tag: search.tag, enabled } })
      toast.success(`${changed} ${changed === 1 ? 'check' : 'checks'} ${enabled ? 'resumed' : 'paused'}`)
      await queryClient.invalidateQueries({ queryKey: ['/v1/uptime'] })
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  const add = <Button size="sm" onClick={() => setAdding(true)}><Plus /> New check</Button>

  return (
    <>
      <PageBar title="Uptime" state={state && <State tone={state.tone}>{state.words}</State>}>
        {canEdit && (
          <>
            {!none && add}
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" size="icon-sm" aria-label="More"><MoreHorizontal /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <TransferItems path="/v1/uptime" file="uptime-checks" what="check" onImported={() => queryClient.invalidateQueries({ queryKey: ['/v1/uptime'] })} />
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </PageBar>
      <div className="page @container">
        <section aria-label="Checks" className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {all.length > 0 && (
            <FilterBar>
              <SearchField value={search.q ?? ''} onChange={(v) => filter({ q: v || undefined })} placeholder="Find a check" />
              {tags.length > 0 && <FilterMenu single label="Tag" options={tags.map((t) => ({ value: t, count: all.filter((c) => c.tags?.includes(t)).length }))} value={search.tag ? [search.tag] : []} onChange={(v) => filter({ tag: v?.[0] })} />}
              {canEdit && search.tag && shown.some((c) => c.enabled) && <Button size="sm" variant="ghost" onClick={() => setAll(false)}>Pause all tagged {search.tag}</Button>}
              {canEdit && search.tag && shown.some((c) => !c.enabled) && <Button size="sm" variant="ghost" onClick={() => setAll(true)}>Resume all tagged {search.tag}</Button>}
              {known.length > 0 && <span className="num ml-auto text-sm text-muted-foreground">{percent(known.reduce((n, c) => n + c.uptime.day!, 0) / known.length)} up over the last 24 hours</span>}
            </FilterBar>
          )}
          <Once of={[answer]} rows={6}>
            <DataTable
              rows={shown}
              columns={columnsFor(shown)}
              rowKey={(c) => c.id}
              onRowClick={(c) => navigate({ to: '/uptime/$id', params: { id: c.id } })}
              empty={
                all.length ? <Empty title="No check like that">Clear the search, or choose another tag.</Empty> : (
                  <Empty icon={<Heartbeat />} title="Nothing is checked yet">
                    Give an address, a port or a job, and hear about it when it stops answering, gets slow, or its certificate is about to end.
                    {canEdit && <div className="pt-5">{add}</div>}
                  </Empty>
                )
              }
            />
          </Once>
        </section>
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-14 gap-y-11 @4xl:grid-cols-2">
          <StatusPages checks={all} canEdit={canEdit} />
          <Places checks={answer.data && all} canEdit={canEdit} />
        </div>
      </div>
      {adding && <CheckDialog onClose={() => setAdding(false)} />}
    </>
  )
}
