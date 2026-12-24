'use client'

import { useState } from 'react'

import { Copy } from './copy'
import { Lights } from './mac'

const WAYS = [
  {
    id: 'docker',
    label: 'Docker',
    text: 'mkdir opklar && cd opklar\ncurl -fsSLO https://raw.githubusercontent.com/neeteshraj/opklar/main/deploy/install.sh\nchmod +x install.sh\n./install.sh',
  },
  {
    id: 'kubernetes',
    label: 'Kubernetes',
    text: 'git clone https://github.com/neeteshraj/opklar && cd opklar\nhelm install opklar charts/opklar \\\n  --set kafka.brokers=redpanda:9092 \\\n  --set clickhouse.url=http://user:password@clickhouse:8123/opklar \\\n  --set redis.url=redis://redis:6379',
  },
]

/** The install commands, in the Terminal of a Mac. */
export function Terminal() {
  const [way, setWay] = useState(0)
  const w = WAYS[way]!
  return (
    <div className="win terminal">
      <div className="bar">
        <Lights />
        <div className="seg" role="group" aria-label="Install with">
          {WAYS.map((x, i) => <button key={x.id} type="button" aria-pressed={i === way} onClick={() => setWay(i)}>{x.label}</button>)}
        </div>
        <Copy text={w.text} />
      </div>
      <pre tabIndex={0} aria-label={`Install with ${w.label}`}>
        {w.text.split('\n').map((l, i) => <code key={i}>{!l.startsWith('  ') && <i>%</i>}{l}{'\n'}</code>)}
      </pre>
    </div>
  )
}
