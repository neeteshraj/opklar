// Small pieces that the lists of visits and the player share, kept apart from rrweb so that the lists do not load it.
import { Fragment } from 'react'
import type { Tone } from '@/components/kit'
import { compact } from '@/lib/format'

export const mmss = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}`

export function browserOf(ua: string) {
  const name = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${name} on ${os}` : name
}

/** The server did not answer, or broke. A request it refused (4xx) is worth a look, not an alarm. */
export const broke = (status: number) => status === 0 || status >= 500

export type Wrong = { n: number; what: string; tone: 'red' | 'amber' }
/** What went wrong in a visit, the worst first. What did not happen is not listed. */
export function wrongsOf(v: { rage: number; errors: number; dead: number; failed?: { status: number; failed?: boolean }[] }): Wrong[] {
  const all: Wrong[] = [
    { n: v.rage, what: 'rage click', tone: 'red' },
    { n: v.errors, what: 'error', tone: 'red' },
    { n: v.failed?.length ?? 0, what: 'failed request', tone: v.failed?.some((r) => r.failed || broke(r.status)) ? 'red' : 'amber' },
    { n: v.dead, what: 'dead click', tone: 'amber' },
  ]
  return all.filter((w) => w.n > 0).sort((a, b) => Number(b.tone === 'red') - Number(a.tone === 'red'))
}
export const many = (n: number, what: string) => `${compact(n)} ${what}${n === 1 ? '' : 's'}`

/** A number of what went wrong, in the middle of quiet words. */
export const INK = { red: 'font-semibold text-error', amber: 'font-semibold text-warn' }
export const Wrongs = ({ of }: { of: Wrong[] }) =>
  of.map((w, i) => <Fragment key={w.what}>{i > 0 && ', '}<span className="num whitespace-nowrap"><span className={INK[w.tone]}>{compact(w.n)}</span> {w.what}{w.n === 1 ? '' : 's'}</span></Fragment>)

/** How many visits went wrong, for the title line. With `most` of them the server may have left out older ones. */
export function standOfVisits(all: Wrong[][], most = Infinity): { tone: Tone; words: string } | null {
  if (!all.length) return null
  const wrong = all.filter((w) => w.length)
  const of = all.length >= most ? `the latest ${all.length}` : all.length
  if (!wrong.length) return { tone: 'green', words: `Nothing went wrong in ${of} visit${all.length === 1 ? '' : 's'}` }
  return { tone: wrong.some((w) => w[0]!.tone === 'red') ? 'red' : 'amber', words: wrong.length === all.length ? `${many(all.length, 'visit')} went wrong` : `${wrong.length} of ${of} visits went wrong` }
}
