// Settings, Setup history: every change to the project's setup, or one kind of it.
import { useState } from 'react'
import { ChangeList, KIND_LABEL } from '@/components/history'
import { Panel, Segmented } from '@/components/kit'

export function SetupHistory({ editable }: { editable: boolean }) {
  const [kind, setKind] = useState('')
  if (!editable) return <Panel bodyClassName="p-5 text-[12.5px] text-faint">The setup history shows settings as they were saved, channels included: it needs permission to change alerts.</Panel>
  return (
    <Panel bodyClassName="grid gap-3 p-5">
      <div className="justify-self-start">
        <Segmented label="Kind" value={kind} onChange={setKind} options={[{ value: '', label: 'Everything' }, ...Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label: `${label[0]!.toUpperCase()}${label.slice(1)}s` }))]} />
      </div>
      <ChangeList key={kind} kind={kind || undefined} limit={30} />
    </Panel>
  )
}
