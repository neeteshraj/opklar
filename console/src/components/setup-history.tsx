// Settings, Setup history: every change to the project's setup, or one kind of it.
import { useState } from 'react'
import { FilterBar, FilterMenu } from '@/components/filters'
import { type Change, ChangeList, KIND_LABEL } from '@/components/history'
import { ShieldCheck } from '@/components/icons'
import { Empty } from '@/components/kit'
import { Section } from '@/components/settings-section'
import { useApi } from '@/lib/api'
import { ago } from '@/lib/format'

const LIMIT = 30
const KINDS = Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label: `${label[0]!.toUpperCase()}${label.slice(1)}s` }))

export function SetupHistory({ editable }: { editable: boolean }) {
  const [kind, setKind] = useState<string>()
  // The same answer the list below reads.
  const last = useApi<{ changes: Change[] }>(editable ? '/v1/history' : null, { limit: LIMIT }).data?.changes[0]
  return (
    <Section
      id="history"
      state={last && `Last changed ${ago(last.at)}`}
      lead="Who changed which alert, check, dashboard or page, and what it was before. Kept for 400 days."
    >
      {editable ? (
        <div className="grid max-w-[64rem] gap-5">
          <FilterBar><FilterMenu single label="Kind" options={KINDS} value={kind ? [kind] : []} onChange={(v) => setKind(v?.[0])} /></FilterBar>
          <ChangeList key={kind} kind={kind} limit={LIMIT} />
        </div>
      ) : (
        <Empty icon={<ShieldCheck />} title="Your role does not include this">The history shows settings as they were saved, the channels of alerts included. It takes the right to change alerts to see it.</Empty>
      )}
    </Section>
  )
}
