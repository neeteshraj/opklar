'use client'

import Link from 'next/link'
import { useState } from 'react'

import { BREAKS } from './breaks'
import { Chart } from './chart'
import { Icon, Lights } from './mac'
import { Proof } from './proof'
import { moveTab, pressTab } from './tabs'

/** The window at the top of the home page: what broke on the left, why on the right. */
export function Why() {
  const [at, setAt] = useState(0)
  const b = BREAKS[at]!
  return (
    <div className="win why">
      <div className="side">
        <Lights />
        <div className="rows" role="tablist" aria-label="What broke" aria-orientation="vertical" onKeyDown={moveTab(at, setAt)}>
          {BREAKS.map((x, i) => (
            <button key={x.id} type="button" role="tab" id={`tab-${x.id}`} aria-controls="why" aria-selected={i === at} tabIndex={i === at ? 0 : -1} onClick={pressTab(i, setAt)}>
              <i className={`lamp ${x.light}`} />
              <b>{x.title}</b>
              <time>{x.at}</time>
              <span>{x.light === 'green' ? x.state : x.short}</span>
            </button>
          ))}
        </div>
        <p className="duty"><b aria-hidden="true">J</b><span><b>Jonas</b> is on call<br />until 09:00 tomorrow</span></p>
      </div>
      <div className="main" role="tabpanel" id="why" aria-labelledby={`tab-${b.id}`}>
        <div className="bar">
          <b>{b.title}</b>
          <span><i className={`lamp ${b.light}`} />{b.state}</span>
        </div>
        <div className={b.light === 'amber' ? 'answer watch' : 'answer'} key={b.id}>
          <h2>{b.cause}</h2>
          <Chart c={b.chart} />
          <ul className="proofs">
            {b.proofs.map((p) => (
              <li key={p.text}>
                <Link href={p.href}><Icon name={p.icon} />{p.from}</Link>
                <div className="proof" data-kind={p.picture.kind} aria-hidden="true"><Proof picture={p.picture} /></div>
                <p>{p.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}
