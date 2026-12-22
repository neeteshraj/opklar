'use client'

import { useState } from 'react'
import { FRAMEWORKS } from '@/lib/replay-frameworks'
import { Highlight, type Lang } from './highlight'

const langOf = (file: string): Lang => (file.startsWith('.env') ? 'env' : /\.tsx?$/.test(file) ? 'ts' : 'html')

/** Session replay in each framework: pick one, copy its files. */
export function FrameworkTabs({ console, ingest }: { console: string; ingest: string }) {
  const [id, setId] = useState(FRAMEWORKS[0]!.id)
  const [copied, setCopied] = useState('')
  const picked = FRAMEWORKS.find((f) => f.id === id)!
  return (
    <div className="cfg fw">
      <div className="cfg-tabs" role="tablist" aria-label="Framework">
        {FRAMEWORKS.map((f) => (
          <button key={f.id} type="button" role="tab" aria-selected={f.id === id} onClick={() => { setId(f.id); setCopied('') }}>
            {f.label}
          </button>
        ))}
      </div>
      <div className="cfg-panel" role="tabpanel">
        <p className="cfg-note">{picked.note}</p>
        {picked.files({ console, ingest, key: '<ingest key>' }).map((f) => (
          <div key={f.file}>
            <div className="cfg-bar">
              <span className="mono">{f.file}</span>
              <button
                type="button"
                className="btn small"
                onClick={async () => {
                  await navigator.clipboard.writeText(f.code).catch(() => {})
                  setCopied(f.file)
                  setTimeout(() => setCopied(''), 1600)
                }}
              >
                {copied === f.file ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre><Highlight code={f.code} lang={langOf(f.file)} /></pre>
          </div>
        ))}
      </div>
    </div>
  )
}
