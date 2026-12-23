'use client'

import { useState } from 'react'

import { FRAMEWORKS } from '@/lib/replay-frameworks'
import { Code } from './code'
import type { Lang } from './highlight'
import { moveTab } from './tabs'

const langOf = (file: string): Lang => (file.startsWith('.env') ? 'env' : /\.tsx?$/.test(file) ? 'ts' : 'html')

/** Session replay in each framework: pick one, copy its files. */
export function FrameworkTabs({ console, ingest }: { console: string; ingest: string }) {
  const [at, setAt] = useState(0)
  const picked = FRAMEWORKS[at]!
  return (
    <>
      <div className="ways" role="tablist" aria-label="Framework" onKeyDown={moveTab(at, setAt)}>
        {FRAMEWORKS.map((f, i) => (
          <button key={f.id} type="button" role="tab" id={`way-${f.id}`} aria-controls="way" aria-selected={i === at} tabIndex={i === at ? 0 : -1} onClick={() => setAt(i)}>{f.label}</button>
        ))}
      </div>
      <div role="tabpanel" id="way" aria-labelledby={`way-${picked.id}`}>
        <p>{picked.note}</p>
        {picked.files({ console, ingest, key: '<ingest key>' }).map((f) => <Code key={f.file} file={f.file} lang={langOf(f.file)}>{f.code}</Code>)}
      </div>
    </>
  )
}
