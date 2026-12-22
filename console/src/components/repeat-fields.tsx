// How often a window comes round (once, every day, every week) and an optional last day: for alert silence
// windows and status page maintenance. The server repeats it in UTC from the first window.
import { Segmented } from '@/components/kit'
import { Field } from '@/components/query-fields'
import { Input } from '@/components/ui/input'

export type RepeatValue = { repeat: 'none' | 'daily' | 'weekly'; until: string }

/** The body for the server: the last day, to its end in the browser's zone, as the time no occurrence starts after. */
export const repeatBody = (r: RepeatValue) => ({ repeat: r.repeat, until: r.repeat !== 'none' && r.until ? new Date(`${r.until}T23:59:59`).toISOString() : null })

/** "every week" for a window that repeats, as lists show it. */
export const everyText = (repeat?: string) => (repeat === 'weekly' ? 'every week' : repeat === 'daily' ? 'every day' : '')

export function RepeatFields({ value, onChange }: { value: RepeatValue; onChange: (v: RepeatValue) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Repeats">
        <div className="justify-self-start">
          <Segmented label="Repeats" value={value.repeat} onChange={(repeat) => onChange({ ...value, repeat })} options={[{ value: 'none', label: 'Once' }, { value: 'daily', label: 'Every day' }, { value: 'weekly', label: 'Every week' }]} />
        </div>
      </Field>
      {value.repeat !== 'none' && (
        <Field label="Until (optional, last day)">
          <Input type="date" value={value.until} onChange={(e) => onChange({ ...value, until: e.target.value })} className="h-8 text-[12.5px]" />
        </Field>
      )}
    </div>
  )
}
