import { useNavigate, useSearch } from '@tanstack/react-router'
import { SearchField } from '@/components/filters'
import { Server } from '@/components/icons'
import { Empty, Once, State } from '@/components/kit'
import { ServicesTable, standing } from '@/components/services-table'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { type ServiceSummary, useApi } from '@/lib/api'
import { iso } from '@/lib/time'

export function ServicesPage() {
  const range = useTimeRange()
  const { q = '' } = useSearch({ from: '/services' })
  const navigate = useNavigate({ from: '/services' })
  const services = useApi<{ services: ServiceSummary[] }>('/v1/services', { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 30_000 })
  const all = services.data?.services ?? []
  const stand = standing(all)
  return (
    <>
      <PageBar title="Services" state={stand && <State tone={stand.tone}>{stand.words}</State>}>
        <SearchField value={q} onChange={(v) => navigate({ search: (s) => ({ ...s, q: v || undefined }), replace: true })} placeholder="Find a service" />
        <TimeRangePicker />
      </PageBar>
      <div className="page">
        <Once of={[services]} rows={9}>
          <ServicesTable
            full
            services={all.filter((s) => s.service.toLowerCase().includes(q.toLowerCase()))}
            range={range}
            empty={all.length ? <Empty icon={<Server />} title="No service by that name" /> : <Empty icon={<Server />} title="No requests in this range">Services appear once they send traces over OpenTelemetry.</Empty>}
          />
        </Once>
      </div>
    </>
  )
}
