'use client'

import { useState } from 'react'
import { Highlight, type Lang } from './highlight'

export type Config = { id: string; label: string; file: string; note: string; code: string; lang: Lang }

/** Ready-to-paste setups, one per source, with a copy button. */
export function ConfigTabs({ configs }: { configs: Config[] }) {
  const [id, setId] = useState(configs[0]!.id)
  const [copied, setCopied] = useState(false)
  const c = configs.find((x) => x.id === id)!
  return (
    <div className="cfg">
      <div className="cfg-tabs" role="tablist" aria-label="Source">
        {configs.map((x) => (
          <button key={x.id} type="button" role="tab" aria-selected={x.id === id} onClick={() => { setId(x.id); setCopied(false) }}>
            {x.label}
          </button>
        ))}
      </div>
      <div className="cfg-panel" role="tabpanel">
        <div className="cfg-bar">
          <span className="mono">{c.file}</span>
          <button
            type="button"
            className="btn small"
            onClick={async () => {
              await navigator.clipboard.writeText(c.code).catch(() => {})
              setCopied(true)
              setTimeout(() => setCopied(false), 1600)
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <pre><Highlight code={c.code} lang={c.lang} /></pre>
        <p className="cfg-note">{c.note}</p>
      </div>
    </div>
  )
}
