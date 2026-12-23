'use client'

import { useState } from 'react'

import { Copy } from './copy'
import { Highlight, type Lang } from './highlight'
import { Icon, Lights } from './mac'
import { moveTab, pressTab } from './tabs'

export type Setup = { label: string; logo?: string; icon?: string; file: string; note: React.ReactNode; code: string; lang: Lang }

/** What can send, in a Dock. Pressing one opens the file that sets it up. */
export function Dock({ setups }: { setups: Setup[] }) {
  const [at, setAt] = useState(0)
  const s = setups[at]!
  return (
    <>
      <div className="dock" role="tablist" aria-label="What sends to it" onKeyDown={moveTab(at, setAt)}>
        {setups.map((x, i) => (
          <button key={x.label} type="button" role="tab" id={`from-${i}`} aria-controls="setup" aria-selected={i === at} tabIndex={i === at ? 0 : -1} onClick={pressTab(i, setAt)}>
            {x.logo ? <svg className="i" aria-hidden="true"><use href={`/logos.svg#${x.logo}`} /></svg> : <Icon name={x.icon!} />}
            {x.label}
          </button>
        ))}
      </div>
      <div className="win file" role="tabpanel" id="setup" aria-labelledby={`from-${at}`}>
        <div className="bar"><Lights /><b>{s.file}</b><Copy text={s.code} /></div>
        <pre tabIndex={0} aria-label={s.file}><Highlight code={s.code} lang={s.lang} /></pre>
        <p>{s.note}</p>
      </div>
    </>
  )
}
